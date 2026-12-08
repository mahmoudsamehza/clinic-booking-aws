/**
 * Single-table DynamoDB design (see docs/data-model.md).
 *
 *  PK                    SK                        what
 *  USER#<sub>            PROFILE                   user profile (GSI1: ROLE#<role> / name)
 *  USER#<sub>            NOTIF#<iso>#<id>          in-app notification (TTL)
 *  DOCTOR#<sub>          AVAIL#<weekday>           weekly availability window
 *  DOCTOR#<sub>          SLOT#<startIso>           slot lock -> prevents double booking
 *  DOCTOR#<sub>          PATIENT#<sub>             care relationship (doctor may read records)
 *  APPT#<id>             META                      appointment (GSI1: DOCTOR#<sub> / <startIso>)
 *  PATIENT#<sub>         APPT#<startIso>#<id>      patient's copy for listing
 *  PATIENT#<sub>         RECORD#<iso>#<id>         medical record entry
 *  AUDIT#<yyyy-mm-dd>    <iso>#<id>                audit log (TTL)
 *  DSR#<sub>             <iso>                     data-subject (privacy) request (GSI1: DSR / <iso>)
 */
import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE, transactWrite, ConditionFailed } from './client';
import { config } from '../config';
import type { Role } from '../auth/rbac';

export interface Profile {
  sub: string;
  email: string;
  name: string;
  role: Role;
  phone?: string;
  specialty?: string;
  slotMinutes?: number;
  emailOptIn?: boolean;
  disabled?: boolean;
  consentVersion?: string;
  consentAt?: string;
  createdAt: string;
}

export type ApptStatus = 'pending' | 'confirmed' | 'cancelled' | 'completed';

export interface Appointment {
  id: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  start: string; // ISO UTC
  end: string;
  reason: string;
  status: ApptStatus;
  reminderSent?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Availability {
  doctorId: string;
  weekday: number; // 0 = Sunday
  start: string; // HH:MM clinic time
  end: string;
}

export interface MedicalRecord {
  id: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  diagnosis: string;
  notes: string;
  createdAt: string;
}

export interface Notification {
  id: string;
  message: string;
  createdAt: string;
  read: boolean;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  target?: string;
  detail?: string;
}

const now = () => new Date().toISOString();
const ttlIn = (days: number) => Math.floor(Date.now() / 1000) + days * 86400;
const strip = <T>(item: Record<string, any> | undefined): T | undefined => {
  if (!item) return undefined;
  const { PK, SK, GSI1PK, GSI1SK, ttl, ...rest } = item;
  return rest as T;
};

// ---------- users ----------

export async function putProfile(p: Profile) {
  await ddb.send(new PutCommand({
    TableName: TABLE(),
    Item: { PK: `USER#${p.sub}`, SK: 'PROFILE', GSI1PK: `ROLE#${p.role}`, GSI1SK: p.name.toLowerCase(), ...p },
  }));
}

export async function getProfile(sub: string) {
  const r = await ddb.send(new GetCommand({ TableName: TABLE(), Key: { PK: `USER#${sub}`, SK: 'PROFILE' } }));
  return strip<Profile>(r.Item);
}

export async function listByRole(role: Role) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(), IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :pk',
    ExpressionAttributeValues: { ':pk': `ROLE#${role}` },
  }));
  return (r.Items ?? []).map((i) => strip<Profile>(i)!);
}

export async function updateProfileFields(sub: string, fields: Partial<Profile>) {
  const p = await getProfile(sub);
  if (!p) throw new Error('profile not found');
  await putProfile({ ...p, ...fields, sub });
}

// ---------- availability ----------

export async function setAvailability(a: Availability) {
  await ddb.send(new PutCommand({
    TableName: TABLE(),
    Item: { PK: `DOCTOR#${a.doctorId}`, SK: `AVAIL#${a.weekday}`, ...a },
  }));
}

export async function deleteAvailability(doctorId: string, weekday: number) {
  await ddb.send(new DeleteCommand({ TableName: TABLE(), Key: { PK: `DOCTOR#${doctorId}`, SK: `AVAIL#${weekday}` } }));
}

export async function getAvailability(doctorId: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
    ExpressionAttributeValues: { ':pk': `DOCTOR#${doctorId}`, ':sk': 'AVAIL#' },
  }));
  return (r.Items ?? []).map((i) => strip<Availability>(i)!).sort((a, b) => a.weekday - b.weekday);
}

/** Start times already locked for a doctor in [fromIso, toIso). */
export async function lockedSlots(doctorId: string, fromIso: string, toIso: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk AND SK BETWEEN :a AND :b',
    ExpressionAttributeValues: { ':pk': `DOCTOR#${doctorId}`, ':a': `SLOT#${fromIso}`, ':b': `SLOT#${toIso}` },
    ProjectionExpression: 'SK',
  }));
  return new Set((r.Items ?? []).map((i) => String(i.SK).slice(5)));
}

// ---------- appointments ----------

export class SlotTaken extends Error {
  constructor() { super('This slot has just been booked by someone else.'); }
}

/**
 * Books a slot atomically: the slot lock uses attribute_not_exists, so two
 * concurrent requests for the same doctor+start can never both succeed.
 */
export async function createAppointment(input: Omit<Appointment, 'id' | 'createdAt' | 'updatedAt' | 'status'>) {
  const id = randomUUID();
  const ts = now();
  const appt: Appointment = { ...input, id, status: 'pending', createdAt: ts, updatedAt: ts };
  try {
    await transactWrite([
      {
        Put: {
          TableName: TABLE(),
          Item: { PK: `DOCTOR#${appt.doctorId}`, SK: `SLOT#${appt.start}`, appointmentId: id },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        Put: {
          TableName: TABLE(),
          Item: { PK: `APPT#${id}`, SK: 'META', GSI1PK: `DOCTOR#${appt.doctorId}`, GSI1SK: appt.start, ...appt },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        Put: {
          TableName: TABLE(),
          Item: { PK: `PATIENT#${appt.patientId}`, SK: `APPT#${appt.start}#${id}`, ...appt },
        },
      },
      {
        Put: {
          TableName: TABLE(),
          Item: { PK: `DOCTOR#${appt.doctorId}`, SK: `PATIENT#${appt.patientId}`, since: ts },
        },
      },
    ]);
  } catch (err) {
    if (err instanceof ConditionFailed) throw new SlotTaken();
    throw err;
  }
  return appt;
}

export async function getAppointment(id: string) {
  const r = await ddb.send(new GetCommand({ TableName: TABLE(), Key: { PK: `APPT#${id}`, SK: 'META' } }));
  return strip<Appointment>(r.Item);
}

/** Updates status on both copies; cancelling also releases the slot lock. */
export async function setAppointmentStatus(appt: Appointment, status: ApptStatus) {
  const ts = now();
  const set = {
    UpdateExpression: 'SET #s = :s, updatedAt = :u',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':s': status, ':u': ts },
  };
  const items: any[] = [
    { Update: { TableName: TABLE(), Key: { PK: `APPT#${appt.id}`, SK: 'META' }, ...set } },
    { Update: { TableName: TABLE(), Key: { PK: `PATIENT#${appt.patientId}`, SK: `APPT#${appt.start}#${appt.id}` }, ...set } },
  ];
  if (status === 'cancelled') {
    items.push({ Delete: { TableName: TABLE(), Key: { PK: `DOCTOR#${appt.doctorId}`, SK: `SLOT#${appt.start}` } } });
  }
  await transactWrite(items);
  return { ...appt, status, updatedAt: ts };
}

export async function markReminderSent(appt: Appointment) {
  // conditional so overlapping scheduler runs never send twice
  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE(),
      Key: { PK: `APPT#${appt.id}`, SK: 'META' },
      UpdateExpression: 'SET reminderSent = :t',
      ConditionExpression: 'attribute_not_exists(reminderSent)',
      ExpressionAttributeValues: { ':t': true },
    }));
    return true;
  } catch (err: any) {
    if (err?.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}

export async function patientAppointments(patientId: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
    ExpressionAttributeValues: { ':pk': `PATIENT#${patientId}`, ':sk': 'APPT#' },
    ScanIndexForward: false,
  }));
  return (r.Items ?? []).map((i) => strip<Appointment>(i)!);
}

export async function doctorAppointments(doctorId: string, fromIso: string, toIso: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(), IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK BETWEEN :a AND :b',
    ExpressionAttributeValues: { ':pk': `DOCTOR#${doctorId}`, ':a': fromIso, ':b': toIso },
  }));
  return (r.Items ?? []).map((i) => strip<Appointment>(i)!);
}

export async function hasCareRelationship(doctorId: string, patientId: string) {
  const r = await ddb.send(new GetCommand({
    TableName: TABLE(), Key: { PK: `DOCTOR#${doctorId}`, SK: `PATIENT#${patientId}` },
  }));
  return Boolean(r.Item);
}

export async function doctorPatients(doctorId: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
    ExpressionAttributeValues: { ':pk': `DOCTOR#${doctorId}`, ':sk': 'PATIENT#' },
  }));
  return (r.Items ?? []).map((i) => String(i.SK).slice(8));
}

// ---------- medical records ----------

export async function addRecord(rec: Omit<MedicalRecord, 'id' | 'createdAt'>) {
  const item: MedicalRecord = { ...rec, id: randomUUID(), createdAt: now() };
  await ddb.send(new PutCommand({
    TableName: TABLE(),
    Item: { PK: `PATIENT#${rec.patientId}`, SK: `RECORD#${item.createdAt}#${item.id}`, ...item },
  }));
  return item;
}

export async function patientRecords(patientId: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
    ExpressionAttributeValues: { ':pk': `PATIENT#${patientId}`, ':sk': 'RECORD#' },
    ScanIndexForward: false,
  }));
  return (r.Items ?? []).map((i) => strip<MedicalRecord>(i)!);
}

// ---------- notifications ----------

export async function addNotification(userId: string, message: string) {
  const ts = now();
  await ddb.send(new PutCommand({
    TableName: TABLE(),
    Item: {
      PK: `USER#${userId}`, SK: `NOTIF#${ts}#${randomUUID()}`,
      message, createdAt: ts, read: false, ttl: ttlIn(config.notificationRetentionDays),
    },
  }));
}

export async function listNotifications(userId: string, limit = 20) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
    ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':sk': 'NOTIF#' },
    ScanIndexForward: false, Limit: limit,
  }));
  return (r.Items ?? []).map((i) => ({ id: String(i.SK), message: i.message, createdAt: i.createdAt, read: i.read } as Notification));
}

export async function markNotificationsRead(userId: string, ids: string[]) {
  for (const sk of ids) {
    await ddb.send(new UpdateCommand({
      TableName: TABLE(), Key: { PK: `USER#${userId}`, SK: sk },
      UpdateExpression: 'SET #r = :t', ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeNames: { '#r': 'read' }, ExpressionAttributeValues: { ':t': true },
    })).catch(() => undefined);
  }
}

// ---------- audit ----------

export async function audit(actor: string, action: string, target?: string, detail?: string) {
  const at = now();
  const id = randomUUID();
  await ddb.send(new PutCommand({
    TableName: TABLE(),
    Item: {
      PK: `AUDIT#${at.slice(0, 10)}`, SK: `${at}#${id}`,
      id, at, actor, action, target, detail, ttl: ttlIn(config.auditRetentionDays),
    },
  }));
}

export async function auditForDay(day: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk',
    ExpressionAttributeValues: { ':pk': `AUDIT#${day}` },
    ScanIndexForward: false, Limit: 200,
  }));
  return (r.Items ?? []).map((i) => strip<AuditEntry>(i)!);
}

// ---------- privacy ----------

export interface DataSubjectRequest {
  sub: string;
  at: string;
  kind: 'export' | 'delete';
  note: string;
  status: 'open' | 'completed';
  completedAt?: string;
}

export async function addDataSubjectRequest(sub: string, kind: 'export' | 'delete', note: string) {
  const at = now();
  // export requests are fulfilled instantly (self-service download); deletions wait for an admin
  const status = kind === 'export' ? 'completed' : 'open';
  await ddb.send(new PutCommand({
    TableName: TABLE(),
    Item: {
      PK: `DSR#${sub}`, SK: at, GSI1PK: 'DSR', GSI1SK: at,
      sub, kind, note, status, at, ...(status === 'completed' ? { completedAt: at } : {}),
    },
  }));
}

/** All privacy requests, newest first (admin view). */
export async function listDataSubjectRequests(limit = 200) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(), IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :pk',
    ExpressionAttributeValues: { ':pk': 'DSR' },
    ScanIndexForward: false, Limit: limit,
  }));
  return (r.Items ?? []).map((i) => ({ ...strip<DataSubjectRequest>(i)!, sub: String(i.PK).slice(4) }));
}

export async function completeDataSubjectRequests(sub: string) {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE(),
    KeyConditionExpression: 'PK = :pk',
    ExpressionAttributeValues: { ':pk': `DSR#${sub}` },
  }));
  const ts = now();
  for (const i of r.Items ?? []) {
    if (i.status === 'completed') continue;
    await ddb.send(new UpdateCommand({
      TableName: TABLE(), Key: { PK: i.PK, SK: i.SK },
      UpdateExpression: 'SET #s = :c, completedAt = :t',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':c': 'completed', ':t': ts },
    }));
  }
}

async function deletePartition(pk: string, skPrefix?: string) {
  let start: Record<string, any> | undefined;
  let n = 0;
  do {
    const r = await ddb.send(new QueryCommand({
      TableName: TABLE(),
      KeyConditionExpression: skPrefix ? 'PK = :pk AND begins_with(SK, :sk)' : 'PK = :pk',
      ExpressionAttributeValues: { ':pk': pk, ...(skPrefix ? { ':sk': skPrefix } : {}) },
      ProjectionExpression: 'PK, SK',
      ExclusiveStartKey: start,
    }));
    for (const i of r.Items ?? []) {
      await ddb.send(new DeleteCommand({ TableName: TABLE(), Key: { PK: i.PK, SK: i.SK } }));
      n++;
    }
    start = r.LastEvaluatedKey;
  } while (start);
  return n;
}

export interface EraseResult { deletedItems: number; cancelledAppointments: Appointment[] }

/**
 * Permanently erases a user's personal data (right to erasure).
 *  - patient: profile, notifications, appointments (both copies), records,
 *    care links; future bookings are cancelled and their slots freed.
 *  - doctor: profile, notifications, availability, slot locks, care links;
 *    future bookings are cancelled for the patient. Records the doctor wrote
 *    stay in the patients' files (they are the patients' health data).
 * Privacy requests are kept, marked completed, as proof the request was handled.
 */
export async function eraseUserData(profile: Profile): Promise<EraseResult> {
  const sub = profile.sub;
  const nowIso = now();
  let deleted = 0;
  const cancelled: Appointment[] = [];
  const active = (a: Appointment) => (a.status === 'pending' || a.status === 'confirmed') && a.start > nowIso;

  if (profile.role === 'patient') {
    for (const a of await patientAppointments(sub)) {
      if (active(a)) {
        await ddb.send(new DeleteCommand({ TableName: TABLE(), Key: { PK: `DOCTOR#${a.doctorId}`, SK: `SLOT#${a.start}` } }));
        cancelled.push(a);
      }
      await ddb.send(new DeleteCommand({ TableName: TABLE(), Key: { PK: `APPT#${a.id}`, SK: 'META' } }));
      await ddb.send(new DeleteCommand({ TableName: TABLE(), Key: { PK: `DOCTOR#${a.doctorId}`, SK: `PATIENT#${sub}` } }));
      deleted += 2;
    }
    deleted += await deletePartition(`PATIENT#${sub}`);
  }

  if (profile.role === 'doctor') {
    for (const a of await doctorAppointments(sub, '0', '9')) {
      if (active(a)) {
        await setAppointmentStatus(a, 'cancelled');
        cancelled.push(a);
      }
    }
    deleted += await deletePartition(`DOCTOR#${sub}`);
  }

  deleted += await deletePartition(`USER#${sub}`);
  await completeDataSubjectRequests(sub);
  return { deletedItems: deleted, cancelledAppointments: cancelled };
}

export async function exportUserData(sub: string) {
  const [profile, appointments, records, notifications] = await Promise.all([
    getProfile(sub), patientAppointments(sub), patientRecords(sub), listNotifications(sub, 100),
  ]);
  return { exportedAt: now(), profile, appointments, records, notifications };
}

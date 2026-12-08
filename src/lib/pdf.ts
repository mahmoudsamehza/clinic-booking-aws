// Builds the patient's "download my data" export as a readable PDF (pure JS, no native deps).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Appointment, MedicalRecord, Notification, Profile } from '../db/repo';
import { formatLocal } from './time';

export interface ExportData {
  exportedAt: string;
  profile?: Profile;
  appointments: Appointment[];
  records: MedicalRecord[];
  notifications: Notification[];
}

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 50;
const TEAL = rgb(0.05, 0.42, 0.45);
const GREY = rgb(0.4, 0.4, 0.4);
const INK = rgb(0.1, 0.1, 0.1);

// Standard PDF fonts only cover WinAnsi; replace anything else so drawing never throws.
const clean = (s: unknown) =>
  String(s ?? '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
    .replace(/[\r\t]/g, ' ')
    .replace(/[^\x20-\x7E\n\xA0-\xFF]/g, '?');

export async function buildExportPdf(data: ExportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('My clinic data');
  doc.setCreator('Clinic Booking');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const newPage = () => { page = doc.addPage([PAGE_W, PAGE_H]); y = PAGE_H - MARGIN; };
  const ensure = (h: number) => { if (y - h < MARGIN) newPage(); };

  const wrap = (text: string, f: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    for (const para of clean(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (f.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
        if (line) out.push(line);
        line = word;
        while (f.widthOfTextAtSize(line, size) > width && line.length > 1) { // very long word
          let cut = line.length - 1;
          while (cut > 1 && f.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      out.push(line);
    }
    return out;
  };

  const text = (s: string, opts: { f?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; indent?: number; gap?: number } = {}) => {
    const f = opts.f ?? font, size = opts.size ?? 10.5, indent = opts.indent ?? 0;
    const lh = size * 1.4;
    for (const line of wrap(s, f, size, PAGE_W - 2 * MARGIN - indent)) {
      ensure(lh);
      page.drawText(line, { x: MARGIN + indent, y: y - size, size, font: f, color: opts.color ?? INK });
      y -= lh;
    }
    y -= opts.gap ?? 0;
  };

  const heading = (s: string) => {
    ensure(40);
    y -= 10;
    text(s, { f: bold, size: 14, color: TEAL, gap: 2 });
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.6, color: TEAL });
    y -= 8;
  };

  const field = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    text(`${label}: ${value}`);
  };

  // Title
  text('My clinic data', { f: bold, size: 22, color: TEAL, gap: 2 });
  text(`Exported ${formatLocal(data.exportedAt)} (clinic time). This file contains everything the clinic holds about you.`, { size: 9.5, color: GREY, gap: 6 });

  // Profile
  heading('Profile');
  const p = data.profile;
  if (p) {
    field('Name', p.name);
    field('Email', p.email);
    field('Phone', p.phone);
    field('Role', p.role);
    field('Email reminders', p.emailOptIn === undefined ? undefined : p.emailOptIn ? 'On' : 'Off');
    field('Consent', p.consentVersion ? `version ${p.consentVersion}${p.consentAt ? `, given ${formatLocal(p.consentAt)}` : ''}` : undefined);
    field('Account created', formatLocal(p.createdAt));
    field('Account ID', p.sub);
  } else text('No profile found.', { color: GREY });

  // Appointments
  heading(`Appointments (${data.appointments.length})`);
  if (!data.appointments.length) text('No appointments.', { color: GREY });
  for (const a of data.appointments) {
    ensure(50);
    text(`${formatLocal(a.start)} with ${a.doctorName}`, { f: bold });
    text(`Status: ${a.status}${a.reason ? `   Reason: ${a.reason}` : ''}`, { indent: 12 });
    text(`Booked ${formatLocal(a.createdAt)}`, { indent: 12, size: 9, color: GREY, gap: 6 });
  }

  // Medical records
  heading(`Medical records (${data.records.length})`);
  if (!data.records.length) text('No medical records.', { color: GREY });
  for (const r of data.records) {
    ensure(50);
    text(`${formatLocal(r.createdAt)}, ${r.doctorName}`, { size: 9, color: GREY });
    text(r.diagnosis, { f: bold });
    if (r.notes) text(r.notes, { indent: 12 });
    y -= 6;
  }

  // Notifications
  heading(`Notifications (${data.notifications.length})`);
  if (!data.notifications.length) text('No notifications.', { color: GREY });
  for (const n of data.notifications) {
    text(`${formatLocal(n.createdAt)}  ${n.message}`, { gap: 3 });
  }

  // Page numbers
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(label, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(label, 8), y: 28, size: 8, font, color: GREY });
    pg.drawText('Clinic Booking', { x: MARGIN, y: 28, size: 8, font, color: GREY });
  });

  return doc.save();
}

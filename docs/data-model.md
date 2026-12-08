# DynamoDB data model (single table)

Table keys: `PK` (partition), `SK` (sort). One global index `GSI1` (`GSI1PK`, `GSI1SK`). TTL attribute: `ttl`.

- `USER#<sub>` / `PROFILE`: profile (name, email, role, specialty, consent). GSI1: `ROLE#<role>` / lowercase name, to list doctors, patients, admins
- `USER#<sub>` / `NOTIF#<time>#<id>`: in-app notification, expires after 90 days
- `DOCTOR#<sub>` / `AVAIL#<weekday>`: weekly hours (clinic time, Cairo)
- `DOCTOR#<sub>` / `SLOT#<startUtc>`: **slot lock**. Written with `attribute_not_exists(PK)` in the same transaction as the appointment, so a slot can only be taken once. Deleted when the appointment is cancelled
- `DOCTOR#<sub>` / `PATIENT#<sub>`: care relationship, created on booking. Doctors may only read records of patients with this item
- `APPT#<id>` / `META`: appointment. GSI1: `DOCTOR#<sub>` / start time, for the doctor's schedule and reminders
- `PATIENT#<sub>` / `APPT#<start>#<id>`: patient's copy for listing (kept in sync by transactions)
- `PATIENT#<sub>` / `RECORD#<time>#<id>`: medical record entry
- `AUDIT#<yyyy-mm-dd>` / `<time>#<id>`: audit event, expires after 1 year
- `DSR#<sub>` / `<time>`: privacy request (export / deletion). GSI1: `DSR` / time, so admins can list all requests without a scan

Access patterns are all `GetItem` or `Query`; there is no `Scan`, so cost stays flat as data grows.

// Synthetic demo users. Names and data are invented; no real patients.
import type { AuthProvider } from '../src/auth/provider';
import { AuthError } from '../src/auth/provider';
import { putProfile, setAvailability } from '../src/db/repo';
import type { Role } from '../src/auth/rbac';

const PEOPLE: { email: string; name: string; role: Role; specialty?: string }[] = [
  { email: 'admin@clinic.example', name: 'Admin User', role: 'admin' },
  { email: 'dr.salma@clinic.example', name: 'Dr. Salma Fathy', role: 'doctor', specialty: 'General practice' },
  { email: 'dr.karim@clinic.example', name: 'Dr. Karim Adel', role: 'doctor', specialty: 'Pediatrics' },
  { email: 'dr.nour@clinic.example', name: 'Dr. Nour Hassan', role: 'doctor', specialty: 'Dermatology' },
  { email: 'patient1@clinic.example', name: 'Omar Test', role: 'patient' },
  { email: 'patient2@clinic.example', name: 'Mona Test', role: 'patient' },
  { email: 'patient3@clinic.example', name: 'Youssef Test', role: 'patient' },
];

export async function seedDemo(provider: AuthProvider, password: string) {
  const created: string[] = [];
  for (const p of PEOPLE) {
    let sub: string;
    try {
      sub = await provider.createUser(p.email, password, p.name, p.role);
    } catch (err) {
      if (err instanceof AuthError && err.code === 'exists') { created.push(`${p.email} (exists, skipped)`); continue; }
      throw err;
    }
    const ts = new Date().toISOString();
    await putProfile({
      sub, email: p.email, name: p.name, role: p.role, specialty: p.specialty,
      slotMinutes: p.role === 'doctor' ? 30 : undefined, createdAt: ts,
      ...(p.role === 'patient' ? { consentVersion: 'seed', consentAt: ts } : {}),
    });
    if (p.role === 'doctor') {
      // Sun-Thu, the Egyptian work week
      for (const weekday of [0, 1, 2, 3, 4]) await setAvailability({ doctorId: sub, weekday, start: '09:00', end: '15:00' });
    }
    created.push(`${p.email} (${p.role})`);
  }
  return created;
}

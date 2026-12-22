import { openDb, ensureAdminPassword, setSetting, type DB } from '../src/db';
import { timeToMin } from '../src/util';

export const MONDAY = '2026-12-21'; // segunda-feira
export const SUNDAY = '2026-12-27'; // domingo

export interface Fixture {
  db: DB;
  barberA: number;
  barberB: number;
  corte: number; // 45 min, R$ 50, sem sinal
  vip: number; // 60 min, R$ 100, sinal 50%
}

function insertHours(db: DB, barberId: number): void {
  const insert = db.prepare(
    'INSERT INTO barber_hours (barber_id, weekday, start_min, end_min, lunch_start_min, lunch_end_min) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (let weekday = 1; weekday <= 6; weekday++) {
    insert.run(barberId, weekday, timeToMin('09:00'), timeToMin('19:00'), timeToMin('12:00'), timeToMin('13:00'));
  }
}

/** Banco em memória com 2 barbeiros e 2 serviços, seg–sáb 9h–19h, almoço 12h–13h. */
export function makeFixture(): Fixture {
  const db = openDb(':memory:');
  ensureAdminPassword(db);
  setSetting(db, 'shop_name', 'Barbearia Teste');
  setSetting(db, 'shop_city', 'BRASILIA');
  setSetting(db, 'pix_key', 'teste@barbearia.com.br');

  const bA = db.prepare('INSERT INTO barbers (name, commission_pct) VALUES (?, ?)').run('Barbeiro A', 50);
  const bB = db.prepare('INSERT INTO barbers (name, commission_pct) VALUES (?, ?)').run('Barbeiro B', 40);
  const barberA = Number(bA.lastInsertRowid);
  const barberB = Number(bB.lastInsertRowid);
  insertHours(db, barberA);
  insertHours(db, barberB);

  const sCorte = db
    .prepare('INSERT INTO services (name, duration_min, price_cents, deposit_pct) VALUES (?, ?, ?, ?)')
    .run('Corte', 45, 5000, 0);
  const sVip = db
    .prepare('INSERT INTO services (name, duration_min, price_cents, deposit_pct) VALUES (?, ?, ?, ?)')
    .run('VIP', 60, 10000, 50);

  return { db, barberA, barberB, corte: Number(sCorte.lastInsertRowid), vip: Number(sVip.lastInsertRowid) };
}

export function bookInput(f: Fixture, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    serviceId: f.corte,
    barberId: f.barberA,
    date: MONDAY,
    startMin: timeToMin('09:00'),
    clientName: 'Cliente Um',
    clientPhone: '61 99999-0001',
    ...overrides,
  };
}

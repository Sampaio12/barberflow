import { join } from 'node:path';
import { openDb, ensureAdminPassword, setSetting, getSetting, type DB } from './db';
import { timeToMin } from './util';

/** Popula o banco com uma barbearia de demonstração (idempotente por nome). */
export function seed(db: DB): void {
  ensureAdminPassword(db);
  setSetting(db, 'shop_name', 'Barbearia Demo');
  setSetting(db, 'shop_city', 'BRASILIA');
  if (!getSetting(db, 'pix_key', '')) {
    // Chave Pix de demonstração — troque pela chave real da loja no painel.
    setSetting(db, 'pix_key', 'demo@barberflow.com.br');
  }

  const services: Array<[string, number, number, number]> = [
    // nome, duração (min), preço (centavos), % de sinal
    ['Corte', 45, 5000, 0],
    ['Barba', 30, 4000, 0],
    ['Corte + Barba', 75, 8000, 30],
    ['Pigmentação', 30, 3500, 0],
    ['Sobrancelha', 15, 2000, 0],
    ['VIP (corte + barba + massagem)', 105, 15000, 50],
  ];
  const insertService = db.prepare(
    'INSERT INTO services (name, duration_min, price_cents, deposit_pct) VALUES (?, ?, ?, ?)',
  );
  const serviceCount = db.prepare('SELECT COUNT(*) AS n FROM services').get() as { n: number };
  if (serviceCount.n === 0) {
    for (const s of services) insertService.run(...s);
  }

  const barbers: Array<[string, number]> = [
    ['Rafael Cortes', 50],
    ['Diego Navalha', 50],
    ['Bruno Estilo', 60],
  ];
  const insertBarber = db.prepare('INSERT INTO barbers (name, commission_pct) VALUES (?, ?)');
  const insertHours = db.prepare(
    'INSERT OR IGNORE INTO barber_hours (barber_id, weekday, start_min, end_min, lunch_start_min, lunch_end_min) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const barberCount = db.prepare('SELECT COUNT(*) AS n FROM barbers').get() as { n: number };
  if (barberCount.n === 0) {
    for (const [name, commission] of barbers) {
      const info = insertBarber.run(name, commission);
      const barberId = Number(info.lastInsertRowid);
      // Segunda a sábado (1–6), 9h–19h, almoço 12h–13h
      for (let weekday = 1; weekday <= 6; weekday++) {
        insertHours.run(barberId, weekday, timeToMin('09:00'), timeToMin('19:00'), timeToMin('12:00'), timeToMin('13:00'));
      }
    }
  }

  const planCount = db.prepare('SELECT COUNT(*) AS n FROM plans').get() as { n: number };
  if (planCount.n === 0) {
    db.prepare('INSERT INTO plans (name, price_cents, cuts_per_month) VALUES (?, ?, ?)').run(
      'Clube Mensal — 4 cortes',
      15990,
      4,
    );
  }
}

if (require.main === module) {
  const dbPath = process.env.BARBERFLOW_DB || join(__dirname, '..', 'data', 'barberflow.db');
  const db = openDb(dbPath);
  seed(db);
  console.log('Seed concluído: barbearia demo criada (3 barbeiros, 6 serviços, 1 plano).');
  console.log('Login do admin: senha definida em BARBERFLOW_ADMIN_PASSWORD ou "admin123" (dev).');
}

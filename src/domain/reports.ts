import type { DB } from '../db';
import { monthOf } from '../util';

export interface DayReport {
  date: string;
  revenue_cents: number;
  appointments_completed: number;
  appointments_total: number;
  avg_ticket_cents: number;
}

export interface MonthReport {
  month: string;
  revenue_cents: number;
  appointments_completed: number;
  avg_ticket_cents: number;
}

export interface BarberReport {
  barber_id: number;
  barber_name: string;
  completed: number;
  revenue_cents: number;
  commission_cents: number;
}

function revenueBetween(db: DB, fromIso: string, toIso: string): number {
  const row = db
    .prepare(
      'SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payments WHERE paid_at >= ? AND paid_at < ?',
    )
    .get(fromIso, toIso) as { total: number };
  return row.total;
}

function dayRange(date: string): [string, string] {
  return [`${date}T00:00:00.000Z`, `${date}T23:59:59.999Z`];
}

function monthRange(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return [`${month}-01T00:00:00.000Z`, `${next}-01T00:00:00.000Z`];
}

export function dayReport(db: DB, date: string): DayReport {
  const [from, to] = dayRange(date);
  const revenue = revenueBetween(db, from, to);
  const completed = db
    .prepare("SELECT COUNT(*) AS n FROM appointments WHERE date = ? AND status = 'concluido'")
    .get(date) as { n: number };
  const total = db.prepare('SELECT COUNT(*) AS n FROM appointments WHERE date = ?').get(date) as {
    n: number;
  };
  return {
    date,
    revenue_cents: revenue,
    appointments_completed: completed.n,
    appointments_total: total.n,
    avg_ticket_cents: completed.n > 0 ? Math.round(revenue / completed.n) : 0,
  };
}

export function monthReport(db: DB, month: string): MonthReport {
  const [from, to] = monthRange(month);
  const revenue = revenueBetween(db, from, to);
  const completed = db
    .prepare(
      "SELECT COUNT(*) AS n FROM appointments WHERE substr(date, 1, 7) = ? AND status = 'concluido'",
    )
    .get(month) as { n: number };
  return {
    month,
    revenue_cents: revenue,
    appointments_completed: completed.n,
    avg_ticket_cents: completed.n > 0 ? Math.round(revenue / completed.n) : 0,
  };
}

export function barberReports(db: DB, month: string): BarberReport[] {
  const rows = db
    .prepare(
      `SELECT b.id AS barber_id, b.name AS barber_name,
              COUNT(p.id) AS completed,
              COALESCE(SUM(p.amount_cents), 0) AS revenue,
              COALESCE(SUM(p.commission_cents), 0) AS commission
       FROM barbers b
       LEFT JOIN appointments a ON a.barber_id = b.id AND substr(a.date, 1, 7) = ?
       LEFT JOIN payments p ON p.appointment_id = a.id
       GROUP BY b.id, b.name
       ORDER BY b.id`,
    )
    .all(month) as unknown as Array<{
    barber_id: number;
    barber_name: string;
    completed: number;
    revenue: number;
    commission: number;
  }>;
  return rows.map((r) => ({
    barber_id: r.barber_id,
    barber_name: r.barber_name,
    completed: r.completed,
    revenue_cents: r.revenue,
    commission_cents: r.commission,
  }));
}

/** Taxa de falta: faltas / (concluídos + faltas) no mês. 0 quando não há base. */
export function noShowRate(db: DB, month: string): number {
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'faltou' THEN 1 ELSE 0 END) AS missed,
         SUM(CASE WHEN status IN ('concluido', 'faltou') THEN 1 ELSE 0 END) AS base
       FROM appointments WHERE substr(date, 1, 7) = ?`,
    )
    .get(month) as { missed: number | null; base: number | null };
  if (!row.base) return 0;
  return Math.round(((row.missed ?? 0) / row.base) * 1000) / 10; // percentual com 1 casa
}

export interface FullReport {
  day: DayReport;
  month: MonthReport;
  barbers: BarberReport[];
  no_show_rate_pct: number;
  subscriptions_revenue_cents: number;
}

export function fullReport(db: DB, date: string): FullReport {
  const month = monthOf(date);
  const [from, to] = monthRange(month);
  const subRevenue = db
    .prepare(
      `SELECT COALESCE(SUM(p.price_cents), 0) AS total FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id WHERE s.month = ?`,
    )
    .get(month) as { total: number };
  void from;
  void to;
  return {
    day: dayReport(db, date),
    month: monthReport(db, month),
    barbers: barberReports(db, month),
    no_show_rate_pct: noShowRate(db, month),
    subscriptions_revenue_cents: subRevenue.total,
  };
}

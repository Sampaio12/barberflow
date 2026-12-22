import { describe, it, expect } from 'vitest';
import { makeFixture, MONDAY } from './helpers';
import { dayReport, monthReport, barberReports, noShowRate } from '../src/domain/reports';
import { upsertClient } from '../src/domain/loyalty';

function insertAppointment(
  f: ReturnType<typeof makeFixture>,
  opts: { barber: number; status: string; date?: string; price?: number },
): number {
  const client = upsertClient(f.db, 'Cliente', `61 90000-${Math.floor(Math.random() * 9000 + 1000)}`);
  const info = f.db
    .prepare(
      `INSERT INTO appointments (code, client_id, barber_id, service_id, date, start_min, end_min, status, price_cents, created_at)
       VALUES (?, ?, ?, ?, ?, 540, 585, ?, ?, datetime('now'))`,
    )
    .run(`BF-T${Math.floor(Math.random() * 1e6)}`, client.id, opts.barber, f.corte, opts.date ?? MONDAY, opts.status, opts.price ?? 5000);
  return Number(info.lastInsertRowid);
}

function insertPayment(f: ReturnType<typeof makeFixture>, apptId: number, amount: number, commission: number, paidAt: string): void {
  f.db
    .prepare('INSERT INTO payments (appointment_id, method, amount_cents, commission_cents, paid_at) VALUES (?, ?, ?, ?, ?)')
    .run(apptId, 'pix', amount, commission, paidAt);
}

describe('Relatórios', () => {
  it('faturamento do dia soma os pagamentos do dia e calcula o ticket médio', () => {
    const f = makeFixture();
    const a1 = insertAppointment(f, { barber: f.barberA, status: 'concluido' });
    const a2 = insertAppointment(f, { barber: f.barberA, status: 'concluido' });
    insertPayment(f, a1, 5000, 2500, `${MONDAY}T10:00:00.000Z`);
    insertPayment(f, a2, 7000, 3500, `${MONDAY}T15:00:00.000Z`);
    const r = dayReport(f.db, MONDAY);
    expect(r.revenue_cents).toBe(12000);
    expect(r.appointments_completed).toBe(2);
    expect(r.avg_ticket_cents).toBe(6000);
  });

  it('faturamento do mês agrega todos os dias do mês', () => {
    const f = makeFixture();
    const a1 = insertAppointment(f, { barber: f.barberA, status: 'concluido', date: '2026-12-05' });
    const a2 = insertAppointment(f, { barber: f.barberB, status: 'concluido', date: '2026-12-20' });
    insertPayment(f, a1, 5000, 2500, '2026-12-05T10:00:00.000Z');
    insertPayment(f, a2, 5000, 2000, '2026-12-20T10:00:00.000Z');
    const r = monthReport(f.db, '2026-12');
    expect(r.revenue_cents).toBe(10000);
    expect(r.appointments_completed).toBe(2);
    expect(r.avg_ticket_cents).toBe(5000);
  });

  it('relatório por barbeiro separa atendimentos, receita e comissão', () => {
    const f = makeFixture();
    const a1 = insertAppointment(f, { barber: f.barberA, status: 'concluido' });
    const a2 = insertAppointment(f, { barber: f.barberB, status: 'concluido' });
    insertPayment(f, a1, 5000, 2500, `${MONDAY}T10:00:00.000Z`);
    insertPayment(f, a2, 8000, 3200, `${MONDAY}T11:00:00.000Z`);
    const rows = barberReports(f.db, '2026-12');
    const ra = rows.find((r) => r.barber_id === f.barberA)!;
    const rb = rows.find((r) => r.barber_id === f.barberB)!;
    expect(ra.completed).toBe(1);
    expect(ra.revenue_cents).toBe(5000);
    expect(ra.commission_cents).toBe(2500);
    expect(rb.completed).toBe(1);
    expect(rb.revenue_cents).toBe(8000);
    expect(rb.commission_cents).toBe(3200);
  });

  it('taxa de falta = faltas / (concluídos + faltas)', () => {
    const f = makeFixture();
    insertAppointment(f, { barber: f.barberA, status: 'concluido' });
    insertAppointment(f, { barber: f.barberA, status: 'concluido' });
    insertAppointment(f, { barber: f.barberA, status: 'concluido' });
    insertAppointment(f, { barber: f.barberA, status: 'faltou' });
    expect(noShowRate(f.db, '2026-12')).toBe(25);
  });

  it('taxa de falta é 0 sem atendimentos finalizados', () => {
    const f = makeFixture();
    insertAppointment(f, { barber: f.barberA, status: 'agendado' });
    expect(noShowRate(f.db, '2026-12')).toBe(0);
  });

  it('dia sem movimento retorna zeros', () => {
    const f = makeFixture();
    const r = dayReport(f.db, MONDAY);
    expect(r.revenue_cents).toBe(0);
    expect(r.appointments_completed).toBe(0);
    expect(r.avg_ticket_cents).toBe(0);
  });
});

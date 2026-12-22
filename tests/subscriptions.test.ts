import { describe, it, expect } from 'vitest';
import { makeFixture, MONDAY } from './helpers';
import { createBooking, cancelBooking } from '../src/domain/booking';
import { upsertClient, usableSubscription, creditsLeft, getSubscriptionForMonth } from '../src/domain/loyalty';
import { timeToMin, currentMonth } from '../src/util';

function makePlan(f: ReturnType<typeof makeFixture>): number {
  const info = f.db
    .prepare('INSERT INTO plans (name, price_cents, cuts_per_month) VALUES (?, ?, ?)')
    .run('Clube 2 cortes', 9000, 2);
  return Number(info.lastInsertRowid);
}

function subscribe(f: ReturnType<typeof makeFixture>, clientId: number, planId: number): void {
  const plan = f.db.prepare('SELECT cuts_per_month FROM plans WHERE id = ?').get(planId) as { cuts_per_month: number };
  f.db
    .prepare('INSERT INTO subscriptions (client_id, plan_id, month, credits_total, credits_used) VALUES (?, ?, ?, ?, 0)')
    .run(clientId, planId, currentMonth(), plan.cuts_per_month);
}

// Nota: MONDAY é 2026-12-21; as assinaturas de teste usam o mês corrente do
// relógio do sistema quando ele coincide. Para independência do relógio, os
// agendamentos abaixo usam a data de hoje no mês corrente.
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

describe('Clube de assinatura', () => {
  it('assinante agenda consumindo crédito e sem pagar o serviço', () => {
    const f = makeFixture();
    const planId = makePlan(f);
    const client = upsertClient(f.db, 'Assinante', '61 95555-0001');
    subscribe(f, client.id, planId);
    const date = todayIso();
    // garante expediente no dia de hoje copiando os horários de segunda
    const weekday = new Date(`${date}T12:00:00`).getDay();
    if (weekday === 0) {
      f.db.prepare(
        'INSERT OR IGNORE INTO barber_hours (barber_id, weekday, start_min, end_min, lunch_start_min, lunch_end_min) VALUES (?, 0, ?, ?, ?, ?)',
      ).run(f.barberA, timeToMin('09:00'), timeToMin('19:00'), timeToMin('12:00'), timeToMin('13:00'));
    }
    const { appointment, usedSubscription } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date, startMin: timeToMin('10:00'),
      clientName: 'Assinante', clientPhone: '61 95555-0001',
    });
    expect(usedSubscription).toBe(true);
    expect(appointment.price_cents).toBe(0);
    expect(appointment.subscription_id).not.toBeNull();
    const sub = getSubscriptionForMonth(f.db, client.id, currentMonth())!;
    expect(creditsLeft(sub)).toBe(1); // plano de 2: usou 1
    void MONDAY;
  });

  it('sem créditos restantes, o agendamento volta ao preço normal', () => {
    const f = makeFixture();
    const planId = makePlan(f);
    const client = upsertClient(f.db, 'Assinante', '61 95555-0001');
    subscribe(f, client.id, planId);
    // consome os 2 créditos manualmente
    const sub = usableSubscription(f.db, client.id, todayIso())!;
    f.db.prepare('UPDATE subscriptions SET credits_used = credits_total WHERE id = ?').run(sub.id);
    const date = todayIso();
    const weekday = new Date(`${date}T12:00:00`).getDay();
    if (weekday === 0) {
      f.db.prepare(
        'INSERT OR IGNORE INTO barber_hours (barber_id, weekday, start_min, end_min, lunch_start_min, lunch_end_min) VALUES (?, 0, ?, ?, ?, ?)',
      ).run(f.barberA, timeToMin('09:00'), timeToMin('19:00'), timeToMin('12:00'), timeToMin('13:00'));
    }
    const { appointment, usedSubscription } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date, startMin: timeToMin('10:00'),
      clientName: 'Assinante', clientPhone: '61 95555-0001',
    });
    expect(usedSubscription).toBe(false);
    expect(appointment.price_cents).toBe(5000);
  });

  it('cancelar agendamento de assinante devolve o crédito', () => {
    const f = makeFixture();
    const planId = makePlan(f);
    const client = upsertClient(f.db, 'Assinante', '61 95555-0001');
    subscribe(f, client.id, planId);
    const date = todayIso();
    const weekday = new Date(`${date}T12:00:00`).getDay();
    if (weekday === 0) {
      f.db.prepare(
        'INSERT OR IGNORE INTO barber_hours (barber_id, weekday, start_min, end_min, lunch_start_min, lunch_end_min) VALUES (?, 0, ?, ?, ?, ?)',
      ).run(f.barberA, timeToMin('09:00'), timeToMin('19:00'), timeToMin('12:00'), timeToMin('13:00'));
    }
    const { appointment } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date, startMin: timeToMin('10:00'),
      clientName: 'Assinante', clientPhone: '61 95555-0001',
    });
    let sub = getSubscriptionForMonth(f.db, client.id, currentMonth())!;
    expect(creditsLeft(sub)).toBe(1);
    cancelBooking(f.db, appointment);
    sub = getSubscriptionForMonth(f.db, client.id, currentMonth())!;
    expect(creditsLeft(sub)).toBe(2);
  });
});

import { describe, it, expect } from 'vitest';
import { makeFixture, MONDAY } from './helpers';
import { createBooking, checkout } from '../src/domain/booking';
import {
  upsertClient,
  awardPoint,
  hasFreeCut,
  redeemFreeCut,
  getClientByPhone,
  POINTS_FOR_FREE_CUT,
} from '../src/domain/loyalty';
import { timeToMin } from '../src/util';

describe('Fidelidade', () => {
  it('1 ponto por atendimento concluído, acumulando', () => {
    const f = makeFixture();
    const client = upsertClient(f.db, 'Fiel', '61 97777-1111');
    expect(awardPoint(f.db, client.id)).toBe(1);
    expect(awardPoint(f.db, client.id)).toBe(2);
    expect(hasFreeCut(f.db, client.id)).toBe(false);
  });

  it('com 10 pontos o corte grátis fica disponível e o resgate consome 10', () => {
    const f = makeFixture();
    const client = upsertClient(f.db, 'Fiel', '61 97777-1111');
    for (let i = 0; i < POINTS_FOR_FREE_CUT; i++) awardPoint(f.db, client.id);
    expect(hasFreeCut(f.db, client.id)).toBe(true);
    expect(redeemFreeCut(f.db, client.id)).toBe(true);
    expect(getClientByPhone(f.db, client.phone)!.points).toBe(0);
    expect(hasFreeCut(f.db, client.id)).toBe(false);
  });

  it('resgate sem saldo suficiente falha', () => {
    const f = makeFixture();
    const client = upsertClient(f.db, 'Novo', '61 97777-2222');
    awardPoint(f.db, client.id);
    expect(redeemFreeCut(f.db, client.id)).toBe(false);
  });

  it('agendar com resgate zera o preço e baixa os pontos', () => {
    const f = makeFixture();
    const client = upsertClient(f.db, 'Fiel', '61 97777-1111');
    for (let i = 0; i < POINTS_FOR_FREE_CUT; i++) awardPoint(f.db, client.id);
    const { appointment, usedFreeCut } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('09:00'),
      clientName: 'Fiel', clientPhone: '61 97777-1111', redeemFreeCut: true,
    });
    expect(usedFreeCut).toBe(true);
    expect(appointment.price_cents).toBe(0);
    expect(getClientByPhone(f.db, client.phone)!.points).toBe(0);
  });

  it('pedir resgate sem pontos suficientes é rejeitado', () => {
    const f = makeFixture();
    expect(() =>
      createBooking(f.db, {
        serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('09:00'),
        clientName: 'Novo', clientPhone: '61 97777-3333', redeemFreeCut: true,
      }),
    ).toThrowError(/10 pontos/);
  });

  it('ciclo completo: 10 atendimentos concluidos geram o corte gratis', () => {
    const f = makeFixture();
    const times = ['09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];
    times.forEach((t, i) => {
      const barber = i % 2 === 0 ? f.barberA : f.barberB;
      const { appointment } = createBooking(f.db, {
        serviceId: f.corte, barberId: barber, date: MONDAY, startMin: timeToMin(t),
        clientName: 'Fiel', clientPhone: '61 97777-1111',
      });
      checkout(f.db, appointment, 'pix');
    });
    // 9 concluídos até aqui; o 10º fecha o ciclo
    const tenth = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: '2026-12-22', startMin: timeToMin('09:00'),
      clientName: 'Fiel', clientPhone: '61 97777-1111',
    });
    checkout(f.db, tenth.appointment, 'pix');
    const client = getClientByPhone(f.db, '5561977771111')!;
    expect(client.points).toBe(10);
    expect(hasFreeCut(f.db, client.id)).toBe(true);
  });
});

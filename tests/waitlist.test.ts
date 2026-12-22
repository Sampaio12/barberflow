import { describe, it, expect } from 'vitest';
import { makeFixture, MONDAY } from './helpers';
import { createBooking, cancelBooking } from '../src/domain/booking';
import { addToWaitlist, promoteFromWaitlist, listWaitlist } from '../src/domain/waitlist';
import { timeToMin } from '../src/util';

describe('Lista de espera', () => {
  it('ao cancelar, o primeiro compatível da fila é promovido e marcado como avisado', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Cliente Um', clientPhone: '61 99999-0001',
    });
    addToWaitlist(f.db, {
      clientName: 'Da Fila', phone: '61 96666-0001', serviceId: f.corte,
      barberId: f.barberA, date: MONDAY, desiredMin: timeToMin('10:00'),
    });
    const { promotion } = cancelBooking(f.db, appointment);
    expect(promotion).toBeDefined();
    expect(promotion!.entry.client_name).toBe('Da Fila');
    expect(promotion!.entry.status).toBe('notified');
    expect(promotion!.availableTime).toBe('10:00');
    const waiting = listWaitlist(f.db, 'waiting');
    expect(waiting).toHaveLength(0);
  });

  it('promoção gera link wa.me com mensagem da vaga', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Cliente Um', clientPhone: '61 99999-0001',
    });
    addToWaitlist(f.db, {
      clientName: 'Da Fila', phone: '61 96666-0001', serviceId: f.corte,
      barberId: null, date: MONDAY, desiredMin: timeToMin('10:00'),
    });
    const { promotion } = cancelBooking(f.db, appointment);
    expect(promotion!.whatsappUrl).toMatch(/^https:\/\/wa\.me\/5561966660001\?text=/);
    const text = decodeURIComponent(promotion!.whatsappUrl.split('text=')[1]);
    expect(text).toContain('Da Fila');
    expect(text).toContain('Corte');
    expect(text).toContain('10:00');
  });

  it('entrada incompatível (horário continua ocupado) não é promovida', () => {
    const f = makeFixture();
    // Ocupa 10:00 e 11:00 com o barbeiro A
    const first = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Um', clientPhone: '61 99999-0001',
    });
    createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('11:00'),
      clientName: 'Dois', clientPhone: '61 99999-0002',
    });
    // Fila quer 11:00 com o barbeiro A — cancelar o de 10:00 não libera 11:00
    addToWaitlist(f.db, {
      clientName: 'Da Fila', phone: '61 96666-0001', serviceId: f.corte,
      barberId: f.barberA, date: MONDAY, desiredMin: timeToMin('11:00'),
    });
    const { promotion } = cancelBooking(f.db, first.appointment);
    expect(promotion).toBeUndefined();
    expect(listWaitlist(f.db, 'waiting')).toHaveLength(1);
  });

  it('entrada sem horário desejado é promovida para o primeiro slot livre do dia', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('18:00'),
      clientName: 'Um', clientPhone: '61 99999-0001',
    });
    addToWaitlist(f.db, {
      clientName: 'Flexível', phone: '61 96666-0002', serviceId: f.corte,
      barberId: f.barberA, date: MONDAY, desiredMin: null,
    });
    const promotion = promoteFromWaitlist(f.db, MONDAY, 'Barbearia Teste');
    expect(promotion).toBeDefined();
    expect(promotion!.availableTime).toBe('09:00');
    void appointment;
  });

  it('respeita a ordem da fila: o primeiro compatível ganha a vaga', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Um', clientPhone: '61 99999-0001',
    });
    addToWaitlist(f.db, {
      clientName: 'Primeiro', phone: '61 96666-0001', serviceId: f.corte,
      barberId: f.barberA, date: MONDAY, desiredMin: timeToMin('10:00'),
    });
    addToWaitlist(f.db, {
      clientName: 'Segundo', phone: '61 96666-0002', serviceId: f.corte,
      barberId: f.barberA, date: MONDAY, desiredMin: timeToMin('10:00'),
    });
    const { promotion } = cancelBooking(f.db, appointment);
    expect(promotion!.entry.client_name).toBe('Primeiro');
    const waiting = listWaitlist(f.db, 'waiting');
    expect(waiting).toHaveLength(1);
    expect(waiting[0].client_name).toBe('Segundo');
  });
});

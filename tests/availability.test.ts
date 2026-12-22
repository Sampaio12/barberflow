import { describe, it, expect } from 'vitest';
import { makeFixture, MONDAY, SUNDAY } from './helpers';
import { getService, getAvailability, freeSlotsForBarber } from '../src/domain/availability';
import { createBooking } from '../src/domain/booking';
import { timeToMin } from '../src/util';

describe('Disponibilidade', () => {
  it('gera slots a cada 15 min dentro do expediente', () => {
    const f = makeFixture();
    const service = getService(f.db, f.corte)!;
    const slots = freeSlotsForBarber(f.db, f.barberA, service, MONDAY);
    expect(slots[0]).toBe(timeToMin('09:00'));
    expect(slots).toContain(timeToMin('09:15'));
    // último início possível: 19:00 - 45min = 18:15
    expect(slots[slots.length - 1]).toBe(timeToMin('18:15'));
  });

  it('nenhum slot cruza o almoço (12h–13h)', () => {
    const f = makeFixture();
    const service = getService(f.db, f.corte)!;
    const slots = freeSlotsForBarber(f.db, f.barberA, service, MONDAY);
    // corte de 45 min: 11:30 terminaria 12:15 (dentro do almoço) -> fora
    expect(slots).not.toContain(timeToMin('11:30'));
    expect(slots).not.toContain(timeToMin('12:00'));
    expect(slots).not.toContain(timeToMin('12:45'));
    // 11:15 termina 12:00 em ponto -> livre; 13:00 livre
    expect(slots).toContain(timeToMin('11:15'));
    expect(slots).toContain(timeToMin('13:00'));
  });

  it('domingo sem expediente retorna vazio', () => {
    const f = makeFixture();
    const service = getService(f.db, f.corte)!;
    expect(freeSlotsForBarber(f.db, f.barberA, service, SUNDAY)).toEqual([]);
  });

  it('folga de dia inteiro zera os slots', () => {
    const f = makeFixture();
    f.db
      .prepare('INSERT INTO barber_blocks (barber_id, date, start_min, end_min, reason) VALUES (?, ?, NULL, NULL, ?)')
      .run(f.barberA, MONDAY, 'Folga');
    const service = getService(f.db, f.corte)!;
    expect(freeSlotsForBarber(f.db, f.barberA, service, MONDAY)).toEqual([]);
  });

  it('bloqueio parcial remove só os horários que cruzam', () => {
    const f = makeFixture();
    f.db
      .prepare('INSERT INTO barber_blocks (barber_id, date, start_min, end_min, reason) VALUES (?, ?, ?, ?, ?)')
      .run(f.barberA, MONDAY, timeToMin('15:00'), timeToMin('16:00'), 'Médico');
    const service = getService(f.db, f.corte)!;
    const slots = freeSlotsForBarber(f.db, f.barberA, service, MONDAY);
    expect(slots).not.toContain(timeToMin('14:30')); // terminaria 15:15
    expect(slots).not.toContain(timeToMin('15:00'));
    expect(slots).toContain(timeToMin('14:15')); // termina 15:00 em ponto
    expect(slots).toContain(timeToMin('16:00'));
  });

  it('agendamento existente bloqueia horários sobrepostos só daquele barbeiro', () => {
    const f = makeFixture();
    createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Cliente Um', clientPhone: '61 99999-0001',
    });
    const service = getService(f.db, f.corte)!;
    const slotsA = freeSlotsForBarber(f.db, f.barberA, service, MONDAY);
    expect(slotsA).not.toContain(timeToMin('09:30')); // terminaria 10:15
    expect(slotsA).not.toContain(timeToMin('10:00'));
    expect(slotsA).not.toContain(timeToMin('10:30'));
    expect(slotsA).toContain(timeToMin('10:45')); // logo após o fim (10:45)
    const slotsB = freeSlotsForBarber(f.db, f.barberB, service, MONDAY);
    expect(slotsB).toContain(timeToMin('10:00')); // outro barbeiro segue livre
  });

  it('agendamento cancelado volta a liberar o horário', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Cliente Um', clientPhone: '61 99999-0001',
    });
    f.db.prepare("UPDATE appointments SET status = 'cancelado' WHERE id = ?").run(appointment.id);
    const service = getService(f.db, f.corte)!;
    expect(freeSlotsForBarber(f.db, f.barberA, service, MONDAY)).toContain(timeToMin('10:00'));
  });

  it('modo "qualquer um" une os horários e indica barbeiros livres', () => {
    const f = makeFixture();
    createBooking(f.db, {
      serviceId: f.corte, barberId: f.barberA, date: MONDAY, startMin: timeToMin('10:00'),
      clientName: 'Cliente Um', clientPhone: '61 99999-0001',
    });
    const service = getService(f.db, f.corte)!;
    const availability = getAvailability(f.db, service, MONDAY);
    const at10 = availability.find((s) => s.time === '10:00');
    expect(at10).toBeDefined();
    expect(at10!.barberIds).toEqual([f.barberB]); // só o B livre às 10:00
    const at9 = availability.find((s) => s.time === '09:00');
    expect(at9!.barberIds).toEqual([f.barberA, f.barberB]);
  });
});

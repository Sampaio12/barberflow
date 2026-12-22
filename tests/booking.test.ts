import { describe, it, expect } from 'vitest';
import { makeFixture, MONDAY } from './helpers';
import {
  createBooking,
  cancelBooking,
  rescheduleBooking,
  checkout,
  setStatus,
  markDepositPaid,
  getAppointmentByCode,
  BookingError,
} from '../src/domain/booking';
import { getClientByPhone } from '../src/domain/loyalty';
import { verifyPixPayload } from '../src/domain/pix';
import { timeToMin } from '../src/util';

const base = (f: ReturnType<typeof makeFixture>, over = {}) => ({
  serviceId: f.corte,
  barberId: f.barberA,
  date: MONDAY,
  startMin: timeToMin('09:00'),
  clientName: 'Cliente Um',
  clientPhone: '61 99999-0001',
  ...over,
});

describe('Fluxo de agendamento', () => {
  it('cria agendamento com código BF-XXXX e status agendado', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, base(f));
    expect(appointment.code).toMatch(/^BF-[A-Z0-9]{4}$/);
    expect(appointment.status).toBe('agendado');
    expect(appointment.end_min).toBe(timeToMin('09:45'));
    expect(appointment.price_cents).toBe(5000);
    expect(appointment.deposit_status).toBe('none');
  });

  it('cadastra o cliente automaticamente pelo telefone normalizado', () => {
    const f = makeFixture();
    createBooking(f.db, base(f));
    const client = getClientByPhone(f.db, '5561999990001');
    expect(client).toBeDefined();
    expect(client!.name).toBe('Cliente Um');
  });

  it('rejeita conflito de horário para o mesmo barbeiro (409)', () => {
    const f = makeFixture();
    createBooking(f.db, base(f));
    expect(() => createBooking(f.db, base(f, { clientPhone: '61 98888-0002', clientName: 'Outro' })))
      .toThrowError(BookingError);
    try {
      createBooking(f.db, base(f, { clientPhone: '61 98888-0002', clientName: 'Outro' }));
    } catch (e) {
      expect((e as BookingError).status).toBe(409);
    }
  });

  it('modo "qualquer um" escolhe o primeiro barbeiro livre', () => {
    const f = makeFixture();
    createBooking(f.db, base(f)); // ocupa o A às 9h
    const second = createBooking(f.db, base(f, { barberId: null, clientPhone: '61 98888-0002', clientName: 'Outro' }));
    expect(second.appointment.barber_id).toBe(f.barberB);
  });

  it('serviço com sinal gera payload Pix válido e sinal pendente', () => {
    const f = makeFixture();
    const { appointment, pixPayload } = createBooking(f.db, base(f, { serviceId: f.vip }));
    expect(appointment.deposit_cents).toBe(5000); // 50% de R$ 100
    expect(appointment.deposit_status).toBe('pending');
    expect(pixPayload).toBeDefined();
    expect(verifyPixPayload(pixPayload!)).toBe(true);
    expect(pixPayload).toContain('teste@barbearia.com.br');
  });

  it('marcar sinal pago confirma o agendamento', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, base(f, { serviceId: f.vip }));
    const updated = markDepositPaid(f.db, appointment);
    expect(updated.deposit_status).toBe('paid');
    expect(updated.status).toBe('confirmado');
  });

  it('cancelar libera o horário para outro cliente', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, base(f));
    cancelBooking(f.db, appointment);
    const again = createBooking(f.db, base(f, { clientPhone: '61 98888-0002', clientName: 'Outro' }));
    expect(again.appointment.barber_id).toBe(f.barberA);
    expect(getAppointmentByCode(f.db, appointment.code)!.status).toBe('cancelado');
  });

  it('remarcar move o agendamento mantendo o código', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, base(f));
    const moved = rescheduleBooking(f.db, appointment, { date: MONDAY, startMin: timeToMin('14:00') });
    expect(moved.code).toBe(appointment.code);
    expect(moved.start_min).toBe(timeToMin('14:00'));
    // horário antigo livre de novo, novo ocupado
    expect(() => createBooking(f.db, base(f, { startMin: timeToMin('14:00'), clientPhone: '61 98888-0002', clientName: 'Outro' }))).toThrowError(BookingError);
    const ok = createBooking(f.db, base(f, { clientPhone: '61 98888-0002', clientName: 'Outro' }));
    expect(ok.appointment.start_min).toBe(timeToMin('09:00'));
  });

  it('remarcar para horário ocupado falha', () => {
    const f = makeFixture();
    createBooking(f.db, base(f, { startMin: timeToMin('15:00') }));
    const { appointment } = createBooking(f.db, base(f));
    expect(() => rescheduleBooking(f.db, appointment, { date: MONDAY, startMin: timeToMin('15:00') })).toThrowError(BookingError);
  });

  it('checkout registra pagamento, comissão de 50% e 1 ponto', () => {
    const f = makeFixture();
    const { appointment, client } = createBooking(f.db, base(f));
    const result = checkout(f.db, appointment, 'pix');
    expect(result.payment.amount_cents).toBe(5000);
    expect(result.payment.commission_cents).toBe(2500); // 50% de R$ 50
    expect(result.appointment.status).toBe('concluido');
    expect(result.pointsNow).toBe(1);
    const pay = f.db.prepare('SELECT * FROM payments WHERE appointment_id = ?').get(appointment.id) as { method: string };
    expect(pay.method).toBe('pix');
    void client;
  });

  it('comissão respeita o percentual do barbeiro (40%)', () => {
    const f = makeFixture();
    const { appointment } = createBooking(f.db, base(f, { barberId: f.barberB }));
    const result = checkout(f.db, appointment, 'dinheiro');
    expect(result.payment.commission_cents).toBe(2000); // 40% de R$ 50
  });

  it('marcar falta incrementa o contador de faltas do cliente', () => {
    const f = makeFixture();
    const { appointment, client } = createBooking(f.db, base(f));
    setStatus(f.db, appointment, 'faltou');
    const after = getClientByPhone(f.db, client.phone)!;
    expect(after.no_shows).toBe(1);
    expect(getAppointmentByCode(f.db, appointment.code)!.status).toBe('faltou');
  });

  it('telefone inválido é rejeitado', () => {
    const f = makeFixture();
    expect(() => createBooking(f.db, base(f, { clientPhone: '123' }))).toThrowError(BookingError);
  });
});

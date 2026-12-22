import type { DB } from '../db';
import { getSetting } from '../db';
import { getService, getBarber, isSlotFree, firstFreeBarber } from './availability';
import {
  upsertClient,
  usableSubscription,
  consumeCredit,
  refundCredit,
  redeemFreeCut,
  awardPoint,
  registerNoShow,
  type ClientRow,
} from './loyalty';
import { promoteFromWaitlist, buildWaLink, type Promotion } from './waitlist';
import { buildPixPayload } from './pix';
import { generateCode, minToTime, formatBRL, formatDateBR, normalizePhone } from '../util';

export type AppointmentStatus = 'agendado' | 'confirmado' | 'concluido' | 'cancelado' | 'faltou';
export const APPOINTMENT_STATUSES: AppointmentStatus[] = [
  'agendado',
  'confirmado',
  'concluido',
  'cancelado',
  'faltou',
];

export interface AppointmentRow {
  id: number;
  code: string;
  client_id: number;
  barber_id: number;
  service_id: number;
  date: string;
  start_min: number;
  end_min: number;
  status: string;
  price_cents: number;
  deposit_cents: number;
  deposit_status: string;
  subscription_id: number | null;
  free_cut: number;
  created_at: string;
}

export class BookingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function getAppointmentByCode(db: DB, code: string): AppointmentRow | undefined {
  return db.prepare('SELECT * FROM appointments WHERE code = ?').get(code.toUpperCase()) as
    | AppointmentRow
    | undefined;
}

export function getAppointmentById(db: DB, id: number): AppointmentRow | undefined {
  return db.prepare('SELECT * FROM appointments WHERE id = ?').get(id) as AppointmentRow | undefined;
}

export interface BookingResult {
  appointment: AppointmentRow;
  client: ClientRow;
  pixPayload?: string;
  usedSubscription: boolean;
  usedFreeCut: boolean;
}

export interface CreateBookingInput {
  serviceId: number;
  barberId?: number | null; // null/undefined = qualquer um
  date: string;
  startMin: number;
  clientName: string;
  clientPhone: string;
  redeemFreeCut?: boolean;
}

/** Cria um agendamento validando o horário em tempo real (anti-conflito). */
export function createBooking(db: DB, input: CreateBookingInput): BookingResult {
  const service = getService(db, input.serviceId);
  if (!service || service.active !== 1) throw new BookingError('Serviço não encontrado.', 404);

  let barberId: number;
  if (input.barberId) {
    const barber = getBarber(db, input.barberId);
    if (!barber || barber.active !== 1) throw new BookingError('Barbeiro não encontrado.', 404);
    if (!isSlotFree(db, barber.id, service, input.date, input.startMin)) {
      throw new BookingError('Este horário acabou de ser ocupado. Escolha outro, por favor.', 409);
    }
    barberId = barber.id;
  } else {
    const found = firstFreeBarber(db, service, input.date, input.startMin);
    if (!found) throw new BookingError('Não há barbeiro livre neste horário.', 409);
    barberId = found;
  }

  const phone = normalizePhone(input.clientPhone);
  if (phone.length < 12) throw new BookingError('Telefone inválido. Use DDD + número.');
  const client = upsertClient(db, input.clientName.trim(), phone);

  // Preço: assinatura consome crédito; fidelidade pode trocar 10 pontos por corte grátis.
  let price = service.price_cents;
  let subscriptionId: number | null = null;
  let freeCut = 0;

  const sub = usableSubscription(db, client.id, input.date);
  if (sub) {
    consumeCredit(db, sub.id);
    subscriptionId = sub.id;
    price = 0;
  } else if (input.redeemFreeCut) {
    if (!redeemFreeCut(db, client.id)) {
      throw new BookingError('Você ainda não tem 10 pontos para o corte grátis.');
    }
    freeCut = 1;
    price = 0;
  }

  const depositCents =
    price > 0 && service.deposit_pct > 0 ? Math.round((price * service.deposit_pct) / 100) : 0;

  let code = generateCode();
  while (getAppointmentByCode(db, code)) code = generateCode();

  const info = db
    .prepare(
      `INSERT INTO appointments
         (code, client_id, barber_id, service_id, date, start_min, end_min, status,
          price_cents, deposit_cents, deposit_status, subscription_id, free_cut, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      code,
      client.id,
      barberId,
      service.id,
      input.date,
      input.startMin,
      input.startMin + service.duration_min,
      price,
      depositCents,
      depositCents > 0 ? 'pending' : 'none',
      subscriptionId,
      freeCut,
      new Date().toISOString(),
    );

  const appointment = getAppointmentById(db, Number(info.lastInsertRowid)) as AppointmentRow;

  let pixPayload: string | undefined;
  if (depositCents > 0) {
    const pixKey = getSetting(db, 'pix_key', '');
    if (pixKey) {
      pixPayload = buildPixPayload({
        key: pixKey,
        merchantName: getSetting(db, 'shop_name', 'BarberFlow'),
        merchantCity: getSetting(db, 'shop_city', 'BRASILIA'),
        amountCents: depositCents,
        txid: code,
      });
    }
  }

  return {
    appointment,
    client,
    pixPayload,
    usedSubscription: subscriptionId !== null,
    usedFreeCut: freeCut === 1,
  };
}

/** Cancela (por código) e tenta promover alguém da lista de espera. */
export function cancelBooking(
  db: DB,
  appointment: AppointmentRow,
): { appointment: AppointmentRow; promotion?: Promotion } {
  if (appointment.status === 'cancelado') throw new BookingError('Agendamento já cancelado.');
  if (appointment.status === 'concluido') throw new BookingError('Atendimento já concluído.');
  db.prepare("UPDATE appointments SET status = 'cancelado' WHERE id = ?").run(appointment.id);
  if (appointment.subscription_id) refundCredit(db, appointment.subscription_id);
  const updated = getAppointmentById(db, appointment.id) as AppointmentRow;
  const promotion = promoteFromWaitlist(db, appointment.date, getSetting(db, 'shop_name', 'BarberFlow'));
  return { appointment: updated, promotion };
}

/** Remarca para nova data/horário (e barbeiro, se informado), validando conflito. */
export function rescheduleBooking(
  db: DB,
  appointment: AppointmentRow,
  input: { date: string; startMin: number; barberId?: number | null },
): AppointmentRow {
  if (appointment.status === 'cancelado' || appointment.status === 'concluido') {
    throw new BookingError('Não é possível remarcar um agendamento encerrado.');
  }
  const service = getService(db, appointment.service_id);
  if (!service) throw new BookingError('Serviço não encontrado.', 404);

  let barberId = input.barberId ?? appointment.barber_id;
  if (input.barberId === null) {
    const found = firstFreeBarber(db, service, input.date, input.startMin);
    if (!found) throw new BookingError('Não há barbeiro livre neste horário.', 409);
    barberId = found;
  } else if (!isSlotFree(db, barberId, service, input.date, input.startMin, appointment.id)) {
    throw new BookingError('Este horário está ocupado. Escolha outro, por favor.', 409);
  }

  db.prepare('UPDATE appointments SET date = ?, start_min = ?, end_min = ?, barber_id = ? WHERE id = ?').run(
    input.date,
    input.startMin,
    input.startMin + service.duration_min,
    barberId,
    appointment.id,
  );
  return getAppointmentById(db, appointment.id) as AppointmentRow;
}

/** Marca o sinal como pago e confirma o agendamento. */
export function markDepositPaid(db: DB, appointment: AppointmentRow): AppointmentRow {
  db.prepare(
    "UPDATE appointments SET deposit_status = 'paid', status = 'confirmado' WHERE id = ?",
  ).run(appointment.id);
  return getAppointmentById(db, appointment.id) as AppointmentRow;
}

export type PaymentMethod = 'pix' | 'dinheiro' | 'cartao' | 'assinatura';

export interface CheckoutResult {
  appointment: AppointmentRow;
  payment: { method: string; amount_cents: number; commission_cents: number };
  pointsNow: number;
}

/** Conclui o atendimento: registra pagamento, comissão do barbeiro e ponto de fidelidade. */
export function checkout(
  db: DB,
  appointment: AppointmentRow,
  method: PaymentMethod,
): CheckoutResult {
  if (appointment.status === 'concluido') throw new BookingError('Atendimento já concluído.');
  if (appointment.status === 'cancelado') throw new BookingError('Agendamento cancelado.');
  const barber = getBarber(db, appointment.barber_id);
  const commissionPct = barber ? barber.commission_pct : 0;

  const service = getService(db, appointment.service_id);
  const baseForCommission = service ? service.price_cents : appointment.price_cents;
  const commission = Math.round((baseForCommission * commissionPct) / 100);
  const amount = appointment.subscription_id ? 0 : appointment.price_cents;
  const finalMethod = appointment.subscription_id ? 'assinatura' : method;

  db.prepare("UPDATE appointments SET status = 'concluido' WHERE id = ?").run(appointment.id);
  db.prepare(
    'INSERT INTO payments (appointment_id, method, amount_cents, commission_cents, paid_at) VALUES (?, ?, ?, ?, ?)',
  ).run(appointment.id, finalMethod, amount, commission, new Date().toISOString());
  const pointsNow = awardPoint(db, appointment.client_id);

  return {
    appointment: getAppointmentById(db, appointment.id) as AppointmentRow,
    payment: { method: finalMethod, amount_cents: amount, commission_cents: commission },
    pointsNow,
  };
}

/** Mudança de status pelo admin (confirmado/faltou etc.), com efeitos colaterais. */
export function setStatus(
  db: DB,
  appointment: AppointmentRow,
  status: AppointmentStatus,
): { appointment: AppointmentRow; promotion?: Promotion } {
  if (status === 'cancelado') return cancelBooking(db, appointment);
  if (status === 'concluido') {
    const r = checkout(db, appointment, 'pix');
    return { appointment: r.appointment };
  }
  if (status === 'faltou') {
    db.prepare("UPDATE appointments SET status = 'faltou' WHERE id = ?").run(appointment.id);
    registerNoShow(db, appointment.client_id);
    if (appointment.subscription_id) refundCredit(db, appointment.subscription_id);
    return { appointment: getAppointmentById(db, appointment.id) as AppointmentRow };
  }
  db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(status, appointment.id);
  return { appointment: getAppointmentById(db, appointment.id) as AppointmentRow };
}

// ---------- Mensagens de WhatsApp ----------

export interface AppointmentView extends AppointmentRow {
  time: string;
  client_name: string;
  client_phone: string;
  service_name: string;
  barber_name: string;
}

export function appointmentView(db: DB, a: AppointmentRow): AppointmentView {
  const client = db.prepare('SELECT name, phone FROM clients WHERE id = ?').get(a.client_id) as
    | { name: string; phone: string }
    | undefined;
  const service = getService(db, a.service_id);
  const barber = getBarber(db, a.barber_id);
  return {
    ...a,
    time: minToTime(a.start_min),
    client_name: client ? client.name : '',
    client_phone: client ? client.phone : '',
    service_name: service ? service.name : '',
    barber_name: barber ? barber.name : '',
  };
}

export function confirmationMessage(shopName: string, v: AppointmentView): string {
  return (
    `Olá, ${v.client_name}! Seu horário na ${shopName} está reservado. ` +
    `${v.service_name} com ${v.barber_name}, ${formatDateBR(v.date)} às ${v.time}. ` +
    `Código: ${v.code}. Qualquer imprevisto, é só chamar aqui.`
  );
}

export function reminderMessage(shopName: string, v: AppointmentView): string {
  return (
    `Olá, ${v.client_name}! Lembrete da ${shopName}: seu ${v.service_name} com ${v.barber_name} ` +
    `é ${formatDateBR(v.date)} às ${v.time}. Te esperamos! Se precisar remarcar, responda aqui.`
  );
}

export function whatsappLinkFor(db: DB, a: AppointmentRow, kind: 'confirm' | 'reminder'): string {
  const v = appointmentView(db, a);
  const shopName = getSetting(db, 'shop_name', 'BarberFlow');
  const msg = kind === 'confirm' ? confirmationMessage(shopName, v) : reminderMessage(shopName, v);
  return buildWaLink(v.client_phone, msg);
}

export function depositMessage(v: AppointmentView): string {
  return `Sinal para garantir seu horário: ${formatBRL(v.deposit_cents)} via Pix.`;
}

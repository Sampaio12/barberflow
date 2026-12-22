import type { Router } from '../router';
import { num, str } from '../router';
import { getSetting } from '../db';
import { getService, getAvailability } from '../domain/availability';
import {
  createBooking,
  cancelBooking,
  rescheduleBooking,
  getAppointmentByCode,
  appointmentView,
  whatsappLinkFor,
  BookingError,
  type AppointmentRow,
} from '../domain/booking';
import { addToWaitlist } from '../domain/waitlist';
import {
  getClientByPhone,
  hasFreeCut,
  getSubscriptionForMonth,
  creditsLeft,
  POINTS_FOR_FREE_CUT,
} from '../domain/loyalty';
import { timeToMin, isValidDate, normalizePhone, currentMonth } from '../util';

function findOwnedAppointment(
  db: Parameters<typeof getAppointmentByCode>[0],
  code: string,
  phone: string,
): AppointmentRow {
  const appt = getAppointmentByCode(db, code);
  if (!appt) throw new BookingError('Agendamento não encontrado.', 404);
  const client = db.prepare('SELECT phone FROM clients WHERE id = ?').get(appt.client_id) as
    | { phone: string }
    | undefined;
  if (!client || client.phone !== normalizePhone(phone)) {
    throw new BookingError('Código e telefone não conferem.', 403);
  }
  return appt;
}

export function registerPublicRoutes(router: Router): void {
  router.get('/api/shop', (ctx) => {
    ctx.json(200, {
      name: getSetting(ctx.db, 'shop_name', 'BarberFlow'),
      city: getSetting(ctx.db, 'shop_city', ''),
    });
  });

  router.get('/api/services', (ctx) => {
    const rows = ctx.db
      .prepare('SELECT * FROM services WHERE active = 1 ORDER BY id')
      .all();
    ctx.json(200, { services: rows });
  });

  router.get('/api/barbers', (ctx) => {
    const rows = ctx.db.prepare('SELECT id, name FROM barbers WHERE active = 1 ORDER BY id').all();
    ctx.json(200, { barbers: rows });
  });

  router.get('/api/plans', (ctx) => {
    const rows = ctx.db.prepare('SELECT * FROM plans WHERE active = 1 ORDER BY id').all();
    ctx.json(200, { plans: rows });
  });

  router.get('/api/availability', (ctx) => {
    const serviceId = num(ctx.query.get('serviceId'), 'serviceId');
    const date = ctx.query.get('date') || '';
    if (!isValidDate(date)) throw new BookingError('Data inválida.');
    const service = getService(ctx.db, serviceId);
    if (!service || service.active !== 1) throw new BookingError('Serviço não encontrado.', 404);
    const barberRaw = ctx.query.get('barberId');
    const barberId = barberRaw && barberRaw !== 'any' ? num(barberRaw, 'barberId') : undefined;
    const slots = getAvailability(ctx.db, service, date, barberId);
    ctx.json(200, { date, serviceId, slots });
  });

  router.post('/api/bookings', (ctx) => {
    const date = str(ctx.body.date, 'date');
    if (!isValidDate(date)) throw new BookingError('Data inválida.');
    const barberRaw = ctx.body.barberId;
    const result = createBooking(ctx.db, {
      serviceId: num(ctx.body.serviceId, 'serviceId'),
      barberId: barberRaw === undefined || barberRaw === null || barberRaw === 'any' ? null : num(barberRaw, 'barberId'),
      date,
      startMin: timeToMin(str(ctx.body.time, 'time')),
      clientName: str(ctx.body.name, 'name'),
      clientPhone: str(ctx.body.phone, 'phone'),
      redeemFreeCut: ctx.body.redeemFreeCut === true,
    });
    const view = appointmentView(ctx.db, result.appointment);
    ctx.json(201, {
      appointment: view,
      pixPayload: result.pixPayload ?? null,
      usedSubscription: result.usedSubscription,
      usedFreeCut: result.usedFreeCut,
      whatsappConfirmUrl: whatsappLinkFor(ctx.db, result.appointment, 'confirm'),
    });
  });

  router.post('/api/bookings/lookup', (ctx) => {
    const appt = findOwnedAppointment(
      ctx.db,
      str(ctx.body.code, 'code'),
      str(ctx.body.phone, 'phone'),
    );
    ctx.json(200, { appointment: appointmentView(ctx.db, appt) });
  });

  router.post('/api/bookings/cancel', (ctx) => {
    const appt = findOwnedAppointment(
      ctx.db,
      str(ctx.body.code, 'code'),
      str(ctx.body.phone, 'phone'),
    );
    const { appointment, promotion } = cancelBooking(ctx.db, appt);
    ctx.json(200, {
      appointment: appointmentView(ctx.db, appointment),
      waitlistPromotion: promotion
        ? { name: promotion.entry.client_name, time: promotion.availableTime, whatsappUrl: promotion.whatsappUrl }
        : null,
    });
  });

  router.post('/api/bookings/reschedule', (ctx) => {
    const appt = findOwnedAppointment(
      ctx.db,
      str(ctx.body.code, 'code'),
      str(ctx.body.phone, 'phone'),
    );
    const date = str(ctx.body.date, 'date');
    if (!isValidDate(date)) throw new BookingError('Data inválida.');
    const barberRaw = ctx.body.barberId;
    const updated = rescheduleBooking(ctx.db, appt, {
      date,
      startMin: timeToMin(str(ctx.body.time, 'time')),
      barberId:
        barberRaw === undefined ? undefined : barberRaw === null || barberRaw === 'any' ? null : num(barberRaw, 'barberId'),
    });
    ctx.json(200, { appointment: appointmentView(ctx.db, updated) });
  });

  router.post('/api/waitlist', (ctx) => {
    const date = str(ctx.body.date, 'date');
    if (!isValidDate(date)) throw new BookingError('Data inválida.');
    const barberRaw = ctx.body.barberId;
    const timeRaw = ctx.body.time;
    const entry = addToWaitlist(ctx.db, {
      clientName: str(ctx.body.name, 'name'),
      phone: str(ctx.body.phone, 'phone'),
      serviceId: num(ctx.body.serviceId, 'serviceId'),
      barberId: barberRaw === undefined || barberRaw === null || barberRaw === 'any' ? null : num(barberRaw, 'barberId'),
      date,
      desiredMin: typeof timeRaw === 'string' && timeRaw ? timeToMin(timeRaw) : null,
    });
    ctx.json(201, { entry });
  });

  router.get('/api/client', (ctx) => {
    const phone = normalizePhone(ctx.query.get('phone') || '');
    const client = getClientByPhone(ctx.db, phone);
    if (!client) {
      ctx.json(200, { found: false });
      return;
    }
    const sub = getSubscriptionForMonth(ctx.db, client.id, currentMonth());
    const history = ctx.db
      .prepare(
        `SELECT a.code, a.date, a.start_min, a.status, s.name AS service_name
         FROM appointments a JOIN services s ON s.id = a.service_id
         WHERE a.client_id = ? ORDER BY a.date DESC, a.start_min DESC LIMIT 20`,
      )
      .all(client.id);
    ctx.json(200, {
      found: true,
      client: { id: client.id, name: client.name, phone: client.phone, points: client.points, no_shows: client.no_shows },
      pointsForFreeCut: POINTS_FOR_FREE_CUT,
      freeCutAvailable: hasFreeCut(ctx.db, client.id),
      subscription: sub ? { creditsLeft: creditsLeft(sub), creditsTotal: sub.credits_total, month: sub.month } : null,
      history,
    });
  });
}

import type { Router, Ctx } from '../router';
import { num, str } from '../router';
import {
  checkAdminPassword,
  createSession,
  destroySession,
  isValidSession,
  hashPassword,
  getSetting,
  setSetting,
} from '../db';
import {
  getAppointmentById,
  appointmentView,
  setStatus,
  checkout,
  markDepositPaid,
  whatsappLinkFor,
  BookingError,
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  type PaymentMethod,
} from '../domain/booking';
import { upsertClient } from '../domain/loyalty';
import { listWaitlist } from '../domain/waitlist';
import { fullReport } from '../domain/reports';
import { timeToMin, isValidDate, normalizePhone, todayStr, currentMonth } from '../util';

function requireAuth(ctx: Ctx): void {
  const header = ctx.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!isValidSession(ctx.db, token)) {
    throw new BookingError('Sessão expirada ou inválida. Faça login novamente.', 401);
  }
}

/** Registra uma rota admin já protegida por sessão. */
function admin(router: Router, method: 'get' | 'post' | 'put' | 'delete', pattern: string, handler: (ctx: Ctx) => void): void {
  router[method](pattern, (ctx) => {
    requireAuth(ctx);
    handler(ctx);
  });
}

export function registerAdminRoutes(router: Router): void {
  router.post('/api/admin/login', (ctx) => {
    const password = str(ctx.body.password, 'password');
    if (!checkAdminPassword(ctx.db, password)) {
      throw new BookingError('Senha incorreta.', 401);
    }
    const token = createSession(ctx.db);
    ctx.json(200, { token, shopName: getSetting(ctx.db, 'shop_name', 'BarberFlow') });
  });

  admin(router, 'post', '/api/admin/logout', (ctx) => {
    const header = ctx.headers.authorization || '';
    if (header.startsWith('Bearer ')) destroySession(ctx.db, header.slice(7));
    ctx.json(200, { ok: true });
  });

  admin(router, 'post', '/api/admin/password', (ctx) => {
    const current = str(ctx.body.currentPassword, 'currentPassword');
    const next = str(ctx.body.newPassword, 'newPassword');
    if (next.length < 6) throw new BookingError('A nova senha precisa de ao menos 6 caracteres.');
    if (!checkAdminPassword(ctx.db, current)) throw new BookingError('Senha atual incorreta.', 401);
    ctx.db
      .prepare('UPDATE admin_auth SET password_hash = ? WHERE id = 1')
      .run(hashPassword(next));
    ctx.json(200, { ok: true });
  });

  // ---------- Configurações ----------
  admin(router, 'get', '/api/admin/settings', (ctx) => {
    ctx.json(200, {
      shop_name: getSetting(ctx.db, 'shop_name', 'BarberFlow'),
      shop_city: getSetting(ctx.db, 'shop_city', ''),
      pix_key: getSetting(ctx.db, 'pix_key', ''),
    });
  });

  admin(router, 'put', '/api/admin/settings', (ctx) => {
    for (const key of ['shop_name', 'shop_city', 'pix_key'] as const) {
      if (typeof ctx.body[key] === 'string') setSetting(ctx.db, key, String(ctx.body[key]));
    }
    ctx.json(200, { ok: true });
  });

  // ---------- Serviços ----------
  admin(router, 'get', '/api/admin/services', (ctx) => {
    ctx.json(200, { services: ctx.db.prepare('SELECT * FROM services ORDER BY id').all() });
  });

  admin(router, 'post', '/api/admin/services', (ctx) => {
    const info = ctx.db
      .prepare('INSERT INTO services (name, duration_min, price_cents, deposit_pct) VALUES (?, ?, ?, ?)')
      .run(
        str(ctx.body.name, 'name'),
        num(ctx.body.durationMin, 'durationMin'),
        num(ctx.body.priceCents, 'priceCents'),
        ctx.body.depositPct === undefined ? 0 : num(ctx.body.depositPct, 'depositPct'),
      );
    ctx.json(201, { id: Number(info.lastInsertRowid) });
  });

  admin(router, 'put', '/api/admin/services/:id', (ctx) => {
    const id = num(ctx.params.id, 'id');
    ctx.db
      .prepare(
        'UPDATE services SET name = ?, duration_min = ?, price_cents = ?, deposit_pct = ?, active = ? WHERE id = ?',
      )
      .run(
        str(ctx.body.name, 'name'),
        num(ctx.body.durationMin, 'durationMin'),
        num(ctx.body.priceCents, 'priceCents'),
        ctx.body.depositPct === undefined ? 0 : num(ctx.body.depositPct, 'depositPct'),
        ctx.body.active === false ? 0 : 1,
        id,
      );
    ctx.json(200, { ok: true });
  });

  admin(router, 'delete', '/api/admin/services/:id', (ctx) => {
    ctx.db.prepare('UPDATE services SET active = 0 WHERE id = ?').run(num(ctx.params.id, 'id'));
    ctx.json(200, { ok: true });
  });

  // ---------- Barbeiros ----------
  admin(router, 'get', '/api/admin/barbers', (ctx) => {
    const barbers = ctx.db.prepare('SELECT * FROM barbers ORDER BY id').all() as unknown as Array<{ id: number }>;
    const withHours = barbers.map((b) => ({
      ...b,
      hours: ctx.db.prepare('SELECT * FROM barber_hours WHERE barber_id = ? ORDER BY weekday').all(b.id),
    }));
    ctx.json(200, { barbers: withHours });
  });

  admin(router, 'post', '/api/admin/barbers', (ctx) => {
    const info = ctx.db
      .prepare('INSERT INTO barbers (name, commission_pct) VALUES (?, ?)')
      .run(str(ctx.body.name, 'name'), ctx.body.commissionPct === undefined ? 50 : num(ctx.body.commissionPct, 'commissionPct'));
    ctx.json(201, { id: Number(info.lastInsertRowid) });
  });

  admin(router, 'put', '/api/admin/barbers/:id', (ctx) => {
    const id = num(ctx.params.id, 'id');
    ctx.db
      .prepare('UPDATE barbers SET name = ?, commission_pct = ?, active = ? WHERE id = ?')
      .run(
        str(ctx.body.name, 'name'),
        num(ctx.body.commissionPct, 'commissionPct'),
        ctx.body.active === false ? 0 : 1,
        id,
      );
    ctx.json(200, { ok: true });
  });

  admin(router, 'delete', '/api/admin/barbers/:id', (ctx) => {
    ctx.db.prepare('UPDATE barbers SET active = 0 WHERE id = ?').run(num(ctx.params.id, 'id'));
    ctx.json(200, { ok: true });
  });

  admin(router, 'put', '/api/admin/barbers/:id/hours', (ctx) => {
    const id = num(ctx.params.id, 'id');
    const hours = ctx.body.hours;
    if (!Array.isArray(hours)) throw new BookingError("Campo 'hours' deve ser uma lista.");
    ctx.db.prepare('DELETE FROM barber_hours WHERE barber_id = ?').run(id);
    const insert = ctx.db.prepare(
      'INSERT INTO barber_hours (barber_id, weekday, start_min, end_min, lunch_start_min, lunch_end_min) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const h of hours as Array<Record<string, unknown>>) {
      insert.run(
        id,
        num(h.weekday, 'weekday'),
        timeToMin(str(h.start as string, 'start')),
        timeToMin(str(h.end as string, 'end')),
        typeof h.lunchStart === 'string' && h.lunchStart ? timeToMin(h.lunchStart) : null,
        typeof h.lunchEnd === 'string' && h.lunchEnd ? timeToMin(h.lunchEnd) : null,
      );
    }
    ctx.json(200, { ok: true });
  });

  admin(router, 'get', '/api/admin/barbers/:id/blocks', (ctx) => {
    const blocks = ctx.db
      .prepare('SELECT * FROM barber_blocks WHERE barber_id = ? ORDER BY date')
      .all(num(ctx.params.id, 'id'));
    ctx.json(200, { blocks });
  });

  admin(router, 'post', '/api/admin/barbers/:id/blocks', (ctx) => {
    const id = num(ctx.params.id, 'id');
    const date = str(ctx.body.date, 'date');
    if (!isValidDate(date)) throw new BookingError('Data inválida.');
    const fullDay = ctx.body.fullDay === true;
    const info = ctx.db
      .prepare('INSERT INTO barber_blocks (barber_id, date, start_min, end_min, reason) VALUES (?, ?, ?, ?, ?)')
      .run(
        id,
        date,
        fullDay ? null : timeToMin(str(ctx.body.start as string, 'start')),
        fullDay ? null : timeToMin(str(ctx.body.end as string, 'end')),
        typeof ctx.body.reason === 'string' ? ctx.body.reason : '',
      );
    ctx.json(201, { id: Number(info.lastInsertRowid) });
  });

  admin(router, 'delete', '/api/admin/blocks/:id', (ctx) => {
    ctx.db.prepare('DELETE FROM barber_blocks WHERE id = ?').run(num(ctx.params.id, 'id'));
    ctx.json(200, { ok: true });
  });

  // ---------- Agendamentos ----------
  admin(router, 'get', '/api/admin/appointments', (ctx) => {
    const date = ctx.query.get('date') || todayStr();
    const rows = ctx.db
      .prepare('SELECT * FROM appointments WHERE date = ? ORDER BY start_min')
      .all(date) as unknown as Array<Parameters<typeof appointmentView>[1]>;
    ctx.json(200, { appointments: rows.map((a) => appointmentView(ctx.db, a)) });
  });

  admin(router, 'post', '/api/admin/appointments/:id/status', (ctx) => {
    const appt = getAppointmentById(ctx.db, num(ctx.params.id, 'id'));
    if (!appt) throw new BookingError('Agendamento não encontrado.', 404);
    const status = str(ctx.body.status, 'status') as AppointmentStatus;
    if (!APPOINTMENT_STATUSES.includes(status)) throw new BookingError('Status inválido.');
    const result = setStatus(ctx.db, appt, status);
    ctx.json(200, {
      appointment: appointmentView(ctx.db, result.appointment),
      waitlistPromotion: result.promotion
        ? { name: result.promotion.entry.client_name, time: result.promotion.availableTime, whatsappUrl: result.promotion.whatsappUrl }
        : null,
    });
  });

  admin(router, 'post', '/api/admin/appointments/:id/checkout', (ctx) => {
    const appt = getAppointmentById(ctx.db, num(ctx.params.id, 'id'));
    if (!appt) throw new BookingError('Agendamento não encontrado.', 404);
    const method = (typeof ctx.body.method === 'string' ? ctx.body.method : 'pix') as PaymentMethod;
    if (!['pix', 'dinheiro', 'cartao', 'assinatura'].includes(method)) {
      throw new BookingError('Forma de pagamento inválida.');
    }
    const result = checkout(ctx.db, appt, method);
    ctx.json(200, {
      appointment: appointmentView(ctx.db, result.appointment),
      payment: result.payment,
      pointsNow: result.pointsNow,
    });
  });

  admin(router, 'post', '/api/admin/appointments/:id/deposit-paid', (ctx) => {
    const appt = getAppointmentById(ctx.db, num(ctx.params.id, 'id'));
    if (!appt) throw new BookingError('Agendamento não encontrado.', 404);
    const updated = markDepositPaid(ctx.db, appt);
    ctx.json(200, { appointment: appointmentView(ctx.db, updated) });
  });

  admin(router, 'get', '/api/admin/appointments/:id/whatsapp', (ctx) => {
    const appt = getAppointmentById(ctx.db, num(ctx.params.id, 'id'));
    if (!appt) throw new BookingError('Agendamento não encontrado.', 404);
    const kind = ctx.query.get('kind') === 'reminder' ? 'reminder' : 'confirm';
    ctx.json(200, { url: whatsappLinkFor(ctx.db, appt, kind) });
  });

  // ---------- Clientes ----------
  admin(router, 'get', '/api/admin/clients', (ctx) => {
    const clients = ctx.db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM appointments a WHERE a.client_id = c.id AND a.status = 'concluido') AS visits
         FROM clients c ORDER BY c.name`,
      )
      .all();
    ctx.json(200, { clients });
  });

  admin(router, 'get', '/api/admin/clients/:id/history', (ctx) => {
    const id = num(ctx.params.id, 'id');
    const history = ctx.db
      .prepare(
        `SELECT a.*, s.name AS service_name, b.name AS barber_name
         FROM appointments a
         JOIN services s ON s.id = a.service_id
         JOIN barbers b ON b.id = a.barber_id
         WHERE a.client_id = ? ORDER BY a.date DESC, a.start_min DESC`,
      )
      .all(id);
    ctx.json(200, { history });
  });

  // ---------- Planos e assinaturas ----------
  admin(router, 'get', '/api/admin/plans', (ctx) => {
    ctx.json(200, { plans: ctx.db.prepare('SELECT * FROM plans ORDER BY id').all() });
  });

  admin(router, 'post', '/api/admin/plans', (ctx) => {
    const info = ctx.db
      .prepare('INSERT INTO plans (name, price_cents, cuts_per_month) VALUES (?, ?, ?)')
      .run(str(ctx.body.name, 'name'), num(ctx.body.priceCents, 'priceCents'), num(ctx.body.cutsPerMonth, 'cutsPerMonth'));
    ctx.json(201, { id: Number(info.lastInsertRowid) });
  });

  admin(router, 'put', '/api/admin/plans/:id', (ctx) => {
    const id = num(ctx.params.id, 'id');
    ctx.db
      .prepare('UPDATE plans SET name = ?, price_cents = ?, cuts_per_month = ?, active = ? WHERE id = ?')
      .run(
        str(ctx.body.name, 'name'),
        num(ctx.body.priceCents, 'priceCents'),
        num(ctx.body.cutsPerMonth, 'cutsPerMonth'),
        ctx.body.active === false ? 0 : 1,
        id,
      );
    ctx.json(200, { ok: true });
  });

  admin(router, 'delete', '/api/admin/plans/:id', (ctx) => {
    ctx.db.prepare('UPDATE plans SET active = 0 WHERE id = ?').run(num(ctx.params.id, 'id'));
    ctx.json(200, { ok: true });
  });

  admin(router, 'post', '/api/admin/subscriptions', (ctx) => {
    const planId = num(ctx.body.planId, 'planId');
    const plan = ctx.db.prepare('SELECT * FROM plans WHERE id = ?').get(planId) as
      | { cuts_per_month: number }
      | undefined;
    if (!plan) throw new BookingError('Plano não encontrado.', 404);
    let clientId: number;
    if (ctx.body.clientId !== undefined) {
      clientId = num(ctx.body.clientId, 'clientId');
    } else {
      const phone = normalizePhone(str(ctx.body.phone, 'phone'));
      const client = upsertClient(ctx.db, str(ctx.body.name, 'name'), phone);
      clientId = client.id;
    }
    const month = typeof ctx.body.month === 'string' && /^\d{4}-\d{2}$/.test(ctx.body.month)
      ? ctx.body.month
      : currentMonth();
    const info = ctx.db
      .prepare(
        `INSERT INTO subscriptions (client_id, plan_id, month, credits_total, credits_used)
         VALUES (?, ?, ?, ?, 0)
         ON CONFLICT(client_id, month) DO UPDATE SET plan_id = excluded.plan_id, credits_total = excluded.credits_total`,
      )
      .run(clientId, planId, month, plan.cuts_per_month);
    ctx.json(201, { id: Number(info.lastInsertRowid), clientId, month });
  });

  admin(router, 'get', '/api/admin/subscriptions', (ctx) => {
    const month = ctx.query.get('month') || currentMonth();
    const rows = ctx.db
      .prepare(
        `SELECT s.*, c.name AS client_name, c.phone AS client_phone, p.name AS plan_name
         FROM subscriptions s
         JOIN clients c ON c.id = s.client_id
         JOIN plans p ON p.id = s.plan_id
         WHERE s.month = ? ORDER BY c.name`,
      )
      .all(month);
    ctx.json(200, { subscriptions: rows, month });
  });

  // ---------- Lista de espera ----------
  admin(router, 'get', '/api/admin/waitlist', (ctx) => {
    ctx.json(200, { entries: listWaitlist(ctx.db, ctx.query.get('status') || undefined) });
  });

  admin(router, 'post', '/api/admin/waitlist/:id/status', (ctx) => {
    const status = str(ctx.body.status, 'status');
    if (!['waiting', 'notified', 'booked', 'expired'].includes(status)) {
      throw new BookingError('Status inválido.');
    }
    ctx.db.prepare('UPDATE waitlist SET status = ? WHERE id = ?').run(status, num(ctx.params.id, 'id'));
    ctx.json(200, { ok: true });
  });

  // ---------- Relatórios ----------
  admin(router, 'get', '/api/admin/reports', (ctx) => {
    const date = ctx.query.get('date') || todayStr();
    if (!isValidDate(date)) throw new BookingError('Data inválida.');
    ctx.json(200, fullReport(ctx.db, date));
  });
}

import type { DB } from '../db';
import { minToTime, weekdayOf } from '../util';

export interface ServiceRow {
  id: number;
  name: string;
  duration_min: number;
  price_cents: number;
  deposit_pct: number;
  active: number;
}

export interface BarberRow {
  id: number;
  name: string;
  commission_pct: number;
  active: number;
}

interface HoursRow {
  start_min: number;
  end_min: number;
  lunch_start_min: number | null;
  lunch_end_min: number | null;
}

interface BlockRow {
  start_min: number | null;
  end_min: number | null;
}

interface ApptRow {
  start_min: number;
  end_min: number;
}

export const STEP_MIN = 15;
export const BLOCKING_STATUSES = ['agendado', 'confirmado'];

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function getService(db: DB, id: number): ServiceRow | undefined {
  return db.prepare('SELECT * FROM services WHERE id = ?').get(id) as ServiceRow | undefined;
}

export function getBarber(db: DB, id: number): BarberRow | undefined {
  return db.prepare('SELECT * FROM barbers WHERE id = ?').get(id) as BarberRow | undefined;
}

export function listActiveBarbers(db: DB): BarberRow[] {
  return db.prepare('SELECT * FROM barbers WHERE active = 1 ORDER BY id').all() as unknown as BarberRow[];
}

/**
 * Horários livres (em minutos) de um barbeiro para um serviço numa data.
 * Respeita expediente, almoço, bloqueios/folgas e agendamentos existentes.
 * `ignoreAppointmentId` permite remarcar sem conflitar consigo mesmo.
 */
export function freeSlotsForBarber(
  db: DB,
  barberId: number,
  service: ServiceRow,
  date: string,
  ignoreAppointmentId?: number,
): number[] {
  const weekday = weekdayOf(date);
  const hours = db
    .prepare('SELECT * FROM barber_hours WHERE barber_id = ? AND weekday = ?')
    .get(barberId, weekday) as HoursRow | undefined;
  if (!hours) return []; // não trabalha neste dia da semana

  const blocks = db
    .prepare('SELECT start_min, end_min FROM barber_blocks WHERE barber_id = ? AND date = ?')
    .all(barberId, date) as unknown as BlockRow[];
  if (blocks.some((b) => b.start_min === null || b.end_min === null)) return []; // folga o dia todo

  const appts = db
    .prepare(
      `SELECT start_min, end_min FROM appointments
       WHERE barber_id = ? AND date = ? AND status IN ('agendado','confirmado')
       AND (? IS NULL OR id <> ?)`,
    )
    .all(barberId, date, ignoreAppointmentId ?? null, ignoreAppointmentId ?? null) as unknown as ApptRow[];

  const duration = service.duration_min;
  const slots: number[] = [];
  for (let start = hours.start_min; start + duration <= hours.end_min; start += STEP_MIN) {
    const end = start + duration;
    if (
      hours.lunch_start_min !== null &&
      hours.lunch_end_min !== null &&
      overlaps(start, end, hours.lunch_start_min, hours.lunch_end_min)
    ) {
      continue;
    }
    if (blocks.some((b) => b.start_min !== null && b.end_min !== null && overlaps(start, end, b.start_min, b.end_min))) {
      continue;
    }
    if (appts.some((a) => overlaps(start, end, a.start_min, a.end_min))) {
      continue;
    }
    slots.push(start);
  }
  return slots;
}

/** Verdadeiro se o horário específico está livre para o barbeiro. */
export function isSlotFree(
  db: DB,
  barberId: number,
  service: ServiceRow,
  date: string,
  startMin: number,
  ignoreAppointmentId?: number,
): boolean {
  return freeSlotsForBarber(db, barberId, service, date, ignoreAppointmentId).includes(startMin);
}

export interface AvailabilitySlot {
  time: string;
  startMin: number;
  barberIds: number[];
}

/**
 * Disponibilidade combinada. Com barbeiro específico, só os horários dele.
 * Sem barbeiro ("qualquer um"), um horário aparece se ao menos um barbeiro
 * estiver livre, e `barberIds` diz quais estão livres naquele horário.
 */
export function getAvailability(
  db: DB,
  service: ServiceRow,
  date: string,
  barberId?: number,
): AvailabilitySlot[] {
  const barbers = barberId ? [getBarber(db, barberId)].filter((b): b is BarberRow => !!b && b.active === 1) : listActiveBarbers(db);
  const byStart = new Map<number, number[]>();
  for (const barber of barbers) {
    for (const start of freeSlotsForBarber(db, barber.id, service, date)) {
      const arr = byStart.get(start) ?? [];
      arr.push(barber.id);
      byStart.set(start, arr);
    }
  }
  return [...byStart.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([startMin, barberIds]) => ({ time: minToTime(startMin), startMin, barberIds }));
}

/** Primeiro barbeiro livre no horário (menor id) — usado no modo "qualquer um". */
export function firstFreeBarber(
  db: DB,
  service: ServiceRow,
  date: string,
  startMin: number,
): number | undefined {
  for (const barber of listActiveBarbers(db)) {
    if (isSlotFree(db, barber.id, service, date, startMin)) return barber.id;
  }
  return undefined;
}

import type { DB } from '../db';
import { getService, isSlotFree, freeSlotsForBarber, listActiveBarbers } from './availability';
import { minToTime, normalizePhone, formatDateBR } from '../util';

export interface WaitlistRow {
  id: number;
  client_name: string;
  phone: string;
  service_id: number;
  barber_id: number | null;
  date: string;
  desired_min: number | null;
  status: string;
  created_at: string;
}

export function addToWaitlist(
  db: DB,
  input: {
    clientName: string;
    phone: string;
    serviceId: number;
    barberId?: number | null;
    date: string;
    desiredMin?: number | null;
  },
): WaitlistRow {
  const info = db
    .prepare(
      `INSERT INTO waitlist (client_name, phone, service_id, barber_id, date, desired_min, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?)`,
    )
    .run(
      input.clientName,
      normalizePhone(input.phone),
      input.serviceId,
      input.barberId ?? null,
      input.date,
      input.desiredMin ?? null,
      new Date().toISOString(),
    );
  return db.prepare('SELECT * FROM waitlist WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as WaitlistRow;
}

export function listWaitlist(db: DB, status?: string): WaitlistRow[] {
  if (status) {
    return db
      .prepare('SELECT * FROM waitlist WHERE status = ? ORDER BY id')
      .all(status) as unknown as WaitlistRow[];
  }
  return db.prepare('SELECT * FROM waitlist ORDER BY id DESC').all() as unknown as WaitlistRow[];
}

export interface Promotion {
  entry: WaitlistRow;
  availableTime: string;
  barberId: number;
  whatsappUrl: string;
}

/** A entrada da fila consegue ser atendida agora? Devolve horário/barbeiro se sim. */
function matchEntry(db: DB, entry: WaitlistRow): { startMin: number; barberId: number } | undefined {
  const service = getService(db, entry.service_id);
  if (!service || service.active !== 1) return undefined;

  const candidateBarbers = entry.barber_id
    ? [entry.barber_id]
    : listActiveBarbers(db).map((b) => b.id);

  for (const barberId of candidateBarbers) {
    if (entry.desired_min !== null) {
      if (isSlotFree(db, barberId, service, entry.date, entry.desired_min)) {
        return { startMin: entry.desired_min, barberId };
      }
    } else {
      const slots = freeSlotsForBarber(db, barberId, service, entry.date);
      if (slots.length > 0) return { startMin: slots[0], barberId };
    }
  }
  return undefined;
}

export function waitlistMessage(
  shopName: string,
  entry: WaitlistRow,
  serviceName: string,
  time: string,
): string {
  return (
    `Olá, ${entry.client_name}! Aqui é da ${shopName}. ` +
    `Abriu uma vaga para ${serviceName} no dia ${formatDateBR(entry.date)} às ${time}. ` +
    `Quer garantir? Responda esta mensagem que a gente reserva pra você!`
  );
}

export function buildWaLink(phone: string, message: string): string {
  return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(message)}`;
}

/**
 * Chamado após um cancelamento: promove o primeiro da fila (mesma data) que
 * consiga ser atendido no cenário atual, marca como 'notified' e devolve o
 * link de WhatsApp para o admin avisar com 1 clique.
 */
export function promoteFromWaitlist(db: DB, date: string, shopName: string): Promotion | undefined {
  const waiting = db
    .prepare("SELECT * FROM waitlist WHERE date = ? AND status = 'waiting' ORDER BY id")
    .all(date) as unknown as WaitlistRow[];

  for (const entry of waiting) {
    const match = matchEntry(db, entry);
    if (!match) continue;
    db.prepare("UPDATE waitlist SET status = 'notified' WHERE id = ?").run(entry.id);
    const service = getService(db, entry.service_id);
    const time = minToTime(match.startMin);
    const message = waitlistMessage(shopName, entry, service ? service.name : 'atendimento', time);
    return {
      entry: { ...entry, status: 'notified' },
      availableTime: time,
      barberId: match.barberId,
      whatsappUrl: buildWaLink(entry.phone, message),
    };
  }
  return undefined;
}

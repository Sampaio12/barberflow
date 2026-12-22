import type { DB } from '../db';
import { monthOf, normalizePhone } from '../util';

export const POINTS_FOR_FREE_CUT = 10;

export interface ClientRow {
  id: number;
  name: string;
  phone: string;
  points: number;
  no_shows: number;
  created_at: string;
}

/** Busca o cliente pelo telefone; cria automaticamente se ainda não existir. */
export function upsertClient(db: DB, name: string, phone: string): ClientRow {
  phone = normalizePhone(phone);
  const existing = db.prepare('SELECT * FROM clients WHERE phone = ?').get(phone) as
    | ClientRow
    | undefined;
  if (existing) {
    if (name && existing.name !== name) {
      db.prepare('UPDATE clients SET name = ? WHERE id = ?').run(name, existing.id);
      existing.name = name;
    }
    return existing;
  }
  const info = db
    .prepare('INSERT INTO clients (name, phone, created_at) VALUES (?, ?, ?)')
    .run(name, phone, new Date().toISOString());
  return db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as ClientRow;
}

export function getClientByPhone(db: DB, phone: string): ClientRow | undefined {
  return db.prepare('SELECT * FROM clients WHERE phone = ?').get(normalizePhone(phone)) as ClientRow | undefined;
}

export function getClientById(db: DB, id: number): ClientRow | undefined {
  return db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as ClientRow | undefined;
}

/** Cliente tem corte grátis disponível? (10+ pontos acumulados) */
export function hasFreeCut(db: DB, clientId: number): boolean {
  const client = getClientById(db, clientId);
  return !!client && client.points >= POINTS_FOR_FREE_CUT;
}

/** Credita 1 ponto por atendimento concluído. Retorna o novo saldo. */
export function awardPoint(db: DB, clientId: number): number {
  db.prepare('UPDATE clients SET points = points + 1 WHERE id = ?').run(clientId);
  const client = getClientById(db, clientId);
  return client ? client.points : 0;
}

/** Consome 10 pontos para um corte grátis. Retorna false se saldo insuficiente. */
export function redeemFreeCut(db: DB, clientId: number): boolean {
  if (!hasFreeCut(db, clientId)) return false;
  db.prepare('UPDATE clients SET points = points - ? WHERE id = ?').run(POINTS_FOR_FREE_CUT, clientId);
  return true;
}

export function registerNoShow(db: DB, clientId: number): void {
  db.prepare('UPDATE clients SET no_shows = no_shows + 1 WHERE id = ?').run(clientId);
}

// ---------- Clube de assinatura ----------

export interface SubscriptionRow {
  id: number;
  client_id: number;
  plan_id: number;
  month: string;
  credits_total: number;
  credits_used: number;
}

export function getSubscriptionForMonth(
  db: DB,
  clientId: number,
  month: string,
): SubscriptionRow | undefined {
  return db
    .prepare('SELECT * FROM subscriptions WHERE client_id = ? AND month = ?')
    .get(clientId, month) as SubscriptionRow | undefined;
}

export function creditsLeft(sub: SubscriptionRow): number {
  return Math.max(0, sub.credits_total - sub.credits_used);
}

/** Assinatura do mês do agendamento com crédito sobrando, se existir. */
export function usableSubscription(
  db: DB,
  clientId: number,
  appointmentDate: string,
): SubscriptionRow | undefined {
  const sub = getSubscriptionForMonth(db, clientId, monthOf(appointmentDate));
  return sub && creditsLeft(sub) > 0 ? sub : undefined;
}

export function consumeCredit(db: DB, subscriptionId: number): void {
  db.prepare('UPDATE subscriptions SET credits_used = credits_used + 1 WHERE id = ?').run(subscriptionId);
}

export function refundCredit(db: DB, subscriptionId: number): void {
  db.prepare(
    'UPDATE subscriptions SET credits_used = MAX(0, credits_used - 1) WHERE id = ?',
  ).run(subscriptionId);
}

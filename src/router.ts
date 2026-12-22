import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DB } from './db';
import { BookingError } from './domain/booking';

export interface Ctx {
  db: DB;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  headers: IncomingMessage['headers'];
  json: (status: number, obj: unknown) => void;
}

type Handler = (ctx: Ctx) => void;

interface Route {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler): void {
    const keys: string[] = [];
    const regex = new RegExp(
      '^' +
        pattern.replace(/:[^/]+/g, (m) => {
          keys.push(m.slice(1));
          return '([^/]+)';
        }) +
        '$',
    );
    this.routes.push({ method, regex, keys, handler });
  }

  get(pattern: string, h: Handler): void {
    this.add('GET', pattern, h);
  }
  post(pattern: string, h: Handler): void {
    this.add('POST', pattern, h);
  }
  put(pattern: string, h: Handler): void {
    this.add('PUT', pattern, h);
  }
  delete(pattern: string, h: Handler): void {
    this.add('DELETE', pattern, h);
  }

  dispatch(db: DB, req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>): boolean {
    const url = new URL(req.url || '/', 'http://localhost');
    const path = url.pathname;
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const match = route.regex.exec(path);
      if (!match) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(match[i + 1]);
      });
      const ctx: Ctx = {
        db,
        params,
        query: url.searchParams,
        body,
        headers: req.headers,
        json: (status, obj) => {
          const data = JSON.stringify(obj);
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(data);
        },
      };
      try {
        route.handler(ctx);
      } catch (err) {
        if (err instanceof BookingError) {
          ctx.json(err.status, { error: err.message });
        } else if (err instanceof Error) {
          ctx.json(400, { error: err.message });
        } else {
          ctx.json(500, { error: 'Erro interno.' });
        }
      }
      return true;
    }
    return false;
  }
}

export function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('Corpo muito grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

export function num(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new BookingError(`Campo '${field}' inválido.`);
  return n;
}

export function str(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BookingError(`Campo '${field}' é obrigatório.`);
  }
  return value;
}

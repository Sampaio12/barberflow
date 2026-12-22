import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
import { openDb, ensureAdminPassword, type DB } from './db';
import { Router, readJsonBody } from './router';
import { registerPublicRoutes } from './routes/public';
import { registerAdminRoutes } from './routes/admin';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export function buildRouter(): Router {
  const router = new Router();
  registerPublicRoutes(router);
  registerAdminRoutes(router);
  return router;
}

async function serveStatic(publicDir: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url || '/', 'http://localhost');
  let path = decodeURIComponent(url.pathname);
  if (path === '/') path = '/index.html';
  if (path === '/admin') path = '/admin.html';
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '');
  const file = join(publicDir, safe);
  if (!file.startsWith(publicDir) || !existsSync(file)) return false;
  const data = await readFile(file);
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(data);
  return true;
}

export function startServer(db: DB, port: number): ReturnType<typeof createServer> {
  const router = buildRouter();
  const publicDir = join(__dirname, '..', 'public');
  const server = createServer(async (req, res) => {
    try {
      if ((req.url || '').startsWith('/api/')) {
        const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readJsonBody(req);
        const handled = router.dispatch(db, req, res, body);
        if (!handled) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Rota não encontrada.' }));
        }
        return;
      }
      const served = await serveStatic(publicDir, req, res);
      if (!served) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Não encontrado.');
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Erro interno.' }));
    }
  });
  server.listen(port, () => {
    console.log(`BarberFlow rodando em http://localhost:${port}`);
    console.log(`Página de agendamento: http://localhost:${port}/`);
    console.log(`Painel do admin:      http://localhost:${port}/admin`);
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3030);
  const dbPath = process.env.BARBERFLOW_DB || join(__dirname, '..', 'data', 'barberflow.db');
  const db = openDb(dbPath);
  ensureAdminPassword(db);
  startServer(db, port);
}

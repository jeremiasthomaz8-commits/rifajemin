import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { databasePath, loadConfig } from './setup.mjs';
import { makeApi, json, securityHeaders } from './api-handler.mjs';
import { DemoError, openStore } from './store.mjs';
import { createMercadoPago } from './mercado-pago.mjs';

const publicFolder = fileURLToPath(new URL('./public/', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp', '.woff2': 'font/woff2'
};

export function makeServer({ store, config, reconcileMs = 5000, provider, demo = false }) {
  const api = makeApi({ config, demo, provider, accessStore: work => work(store) });
  const timer = demo ? setInterval(() => {
    try {
      store.reconcile();
    } catch {
      console.error('A conciliação de pagamentos de teste será tentada novamente.');
    }
  }, reconcileMs) : null;
  timer?.unref();

  const server = createServer(async (req, res) => {
    let response;
    try {
      const url = new URL('http://' + req.headers.host + req.url);
      const path = url.pathname;
      if (path.startsWith('/api/')) {
        const method = req.method;
        const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(req);
        const request = new Request(url, { method, headers: req.headers, body, duplex: 'half' });
        response = await api(request, { client: req.socket.remoteAddress });
      } else {
        if (!['GET', 'HEAD'].includes(req.method)) throw new DemoError(405, 'Método não permitido.');
        const page = path === '/' || path === '/painel' || path === '/sorteio' || /^\/pedido\/[A-Za-z0-9._-]+$/.test(path);
        const file = resolve(publicFolder, page ? 'index.html' : '.' + path);
        if (!file.startsWith(resolve(publicFolder) + sep) || !types[extname(file)]) {
          throw new DemoError(404, 'Página não encontrada.');
        }
        const buffer = await readFile(file).catch(() => { throw new DemoError(404, 'Página não encontrada.'); });
        res.writeHead(200, { ...securityHeaders, 'Content-Type': types[extname(file)], 'Cache-Control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : buffer);
      }
    } catch (error) {
      response = error instanceof DemoError ? json({ message: error.message }, error.status)
        : json({ message: 'Não foi possível concluir. Tente novamente.' }, 500);
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  });
  server.once('close', () => clearInterval(timer));
  return server;
}

function main() {
  let config;
  try {
    config = loadConfig();
  } catch {
    console.error('Execute npm run setup para preparar a demonstração local.');
    process.exitCode = 1;
    return;
  }
  const holdMinutes = Number(process.env.RIFA_HOLD_MINUTES ?? '30');
  const port = Number(process.env.PORT ?? '4173');
  if (!Number.isInteger(holdMinutes) || holdMinutes < 1 || holdMinutes > 120 ||
      !Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error('Configure uma reserva de 1 a 120 minutos e uma porta de 1024 a 65535.');
    process.exitCode = 1;
    return;
  }
  const store = openStore({ path: databasePath(), secret: config.secret, holdMs: holdMinutes * 60_000 });
  const provider = createMercadoPago({ token: process.env.MP_ACCESS_TOKEN, webhookSecret: process.env.MP_WEBHOOK_SECRET,
    callbackToken: process.env.MP_WEBHOOK_ROUTE_TOKEN });
  const server = makeServer({ store, config, provider });
  server.once('close', () => store.close());
  server.listen(port, '127.0.0.1', () => console.log(`Demonstração privada aberta em http://127.0.0.1:${port}/`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

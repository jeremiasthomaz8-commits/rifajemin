import { timingSafeEqual } from 'node:crypto';
import { hashCredential } from './setup.mjs';
import { DemoError } from './store.mjs';
import { makePresentsRoutes } from './presents-api.mjs';

export const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

export function json(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: { ...securityHeaders, 'Cache-Control': 'no-store', ...headers } });
}

async function readJson(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body) {
    throw new DemoError(415, 'Formato de pedido inválido.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > 8192) throw new DemoError(413, 'O pedido excede o tamanho permitido.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Use the same validation message for malformed JSON.
  }
  throw new DemoError(400, 'Dados inválidos. Tente novamente.');
}

function sessionToken(request) {
  return /(?:^|;\s*)rifa_admin=([\w-]+)(?:;|$)/u.exec(request.headers.get('cookie') ?? '')?.[1];
}

function matches(password, record) {
  if (!record || typeof password !== 'string' || password.length > 160) return false;
  const { hash } = hashCredential(password, record.salt);
  return timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(record.hash, 'hex'));
}

export function makeApi({ accessStore, config, secure = false, provider = null, demo = false }) {
  const presents = makePresentsRoutes({ accessStore, provider, json, sessionToken });
  function sessionCookie(session) {
    return { 'Set-Cookie': `rifa_admin=${session?.token ?? ''}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${session?.maxAge ?? 0}${secure ? '; Secure' : ''}` };
  }

  return async function handle(request, { path = new URL(request.url).pathname, client = 'local' } = {}) {
    const url = new URL(request.url);
    const post = request.method === 'POST';
    const origin = request.headers.get('origin');
    try {
      const webhook = post && path === '/api/mercado-pago/webhook';
      if (post && !webhook && origin && origin !== url.origin) throw new DemoError(403, 'Origem inválida.');
      const input = post && !webhook ? await readJson(request) : null;
      const response = await presents(request, path, input);
      if (response) return response;
      return await accessStore(store => {
        const token = sessionToken(request);
        const admin = store.getSession(token);
        if (request.method === 'GET' && path === '/api/session') return json({ actor: admin?.admin_id ?? null });
        if (post && path === '/api/admin/login') {
          if (store.loginAttempts(client) >= 15) {
            return json({ message: 'Aguarde um minuto antes de tentar novamente.' }, 429);
          }
          const actor = ['jeremias', 'yasmin'].includes(input.user) ? input.user : null;
          if (!matches(input.password, config.admins[actor])) {
            store.recordLoginFailure(client);
            return json({ message: 'Confira sua senha e tente novamente.' }, 401);
          }
          store.clearLoginFailures(client);
          store.revokeSession(token);
          return json({ ok: true, actor }, 200, sessionCookie(store.createSession(actor)));
        }
        if (path.startsWith('/api/admin/')) {
          if (!admin) throw new DemoError(401, 'Entre para continuar.');
          const actor = admin.admin_id;
          if (post && path === '/api/admin/logout') {
            store.revokeSession(token);
            return json({ ok: true }, 200, sessionCookie(null));
          }
          if (!demo) throw new DemoError(404, 'Página não encontrada.');
          if (request.method === 'GET' && path === '/api/admin/dashboard') return json(store.dashboard(actor));
          if (post && path === '/api/admin/simulate') {
            const { ref, status } = input;
            return json(store.simulate(actor, typeof ref === 'string' ? ref : '', status));
          }
          if (post && path === '/api/admin/reviews') {
            const { id, note } = input;
            store.resolve(actor, typeof id === 'string' ? id : '', note);
            return json({ ok: true });
          }
          if (post && path === '/api/admin/draw') return json(store.drawWinner(actor));
          if (post && (path === '/api/admin/publish' || path === '/api/admin/prize')) {
            return json(store.updateDraw(actor, path.split('/').pop()));
          }
        }
        if (demo && request.method === 'GET' && path === '/api/campaign') return json(store.publicState());
        if (demo && post && path === '/api/orders') return json(store.createOrder(input));
        if (demo && request.method === 'GET' && /^\/api\/orders\/[A-Za-z0-9._-]+$/.test(path)) {
          return json(store.getOrder(path.split('/').pop()));
        }
        throw new DemoError(404, 'Página não encontrada.');
      });
    } catch (error) {
      if (error instanceof DemoError) return json({ message: error.message, ...error.details }, error.status);
      console.error('Falha ao processar uma solicitação da rifa.', error.code ?? error.name);
      return json({ message: 'Não foi possível concluir. Tente novamente.' }, 500);
    }
  };
}

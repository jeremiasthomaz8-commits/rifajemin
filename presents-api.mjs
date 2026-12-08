import { DemoError } from './demo-error.mjs';

export const webhookPath = /^\/api\/mercado-pago\/webhook(?:\/([a-f0-9]{64}))?$/u;

export function makePresentsRoutes({ accessStore, provider, json, sessionToken }) {
  const use = work => accessStore(store => work(store.presents));

  async function reconcile(payment) {
    const row = await use(store => store.reconcileGift(payment));
    if (row?.status !== 'refund_pending') return row;
    await provider.refund(row.provider_id, row.refund_key);
    const current = await provider.get(row.provider_id);
    return use(store => store.reconcileGift(current));
  }

  async function checkOrder(token, refresh) {
    let row = await use(store => store.readOrder(token));
    if (refresh && provider && row.provider_id && ['pending', 'review', 'refund_pending'].includes(row.status)) {
      try {
        row = await reconcile(await provider.get(row.provider_id)) ?? row;
      } catch {
        row = await use(store => store.readOrder(token));
      }
    }
    return row;
  }

  async function checkout(input) {
    if (!provider) throw new DemoError(503, 'Os pagamentos ainda estão sendo configurados.');
    const prepared = await use(store => store.prepareGift(input));
    if (!prepared.row.provider_id) await reconcile(await provider.create(prepared.row));
    const view = await use(store => store.giftView(store.readOrder(prepared.token)));
    return json({ token: prepared.token, order: view });
  }

  function qrResponse(row) {
    if (row.status !== 'pending' || !row.qr_base64) throw new DemoError(404, 'QR Code indisponível.');
    const buffer = Buffer.from(row.qr_base64, 'base64');
    let type;
    if (buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') type = 'image/png';
    if (buffer.subarray(0, 3).toString('hex') === 'ffd8ff') type = 'image/jpeg';
    if (!type) throw new DemoError(404, 'QR Code indisponível.');
    return new Response(buffer, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff' } });
  }

  return async function routes(request, path, input) {
    const post = request.method === 'POST';
    const get = request.method === 'GET';
    const hook = post && webhookPath.exec(path);
    if (hook) {
      if (!provider) throw new DemoError(503, 'Os pagamentos ainda estão sendo configurados.');
      const id = provider.hookId(request, hook[1]);
      // A private callback can request a lookup, but only the authenticated
      // provider response determines the order state.
      if (provider.knownOrdersOnly && !(await use(store => store.hasProviderOrder(id)))) return json({ ok: true });
      await reconcile(await provider.get(id));
      return json({ ok: true });
    }
    if (get && path === '/api/presentes') {
      return json({ ...(await use(store => store.giftState())), paymentReady: Boolean(provider) });
    }
    if (post && path === '/api/presentes/pedidos') return checkout(input);
    if (get && /^\/api\/presentes\/pedidos\/[a-z0-9._-]+(?:\/qr)?$/iu.test(path)) {
      const [, , , , token, asset] = path.split('/');
      const row = await checkOrder(token, !asset);
      return asset ? qrResponse(row) : json(await use(store => store.giftView(row)));
    }
    if (get && path === '/api/sorteio') return json(await use(store => store.drawPublic()));
    if (post && path === '/api/sorteio/inscricao') return json(await use(store => store.enter(input)));
    if (!path.startsWith('/api/admin/presentes') && !path.startsWith('/api/admin/sorteio')) return null;
    const session = await accessStore(store => store.getSession(sessionToken(request)));
    if (!session) throw new DemoError(401, 'Entre para continuar.');
    if (get && path === '/api/admin/presentes') return json(await use(store => store.giftAdmin()));
    if (post && path === '/api/admin/presentes/conciliar') {
      if (!provider) throw new DemoError(503, 'Os pagamentos ainda estão sendo configurados.');
      if (typeof input.providerId !== 'string') throw new DemoError(400, 'Pedido inválido.');
      await reconcile(await provider.get(input.providerId));
      return json({ ok: true });
    }
    if (get && path === '/api/admin/sorteio') return json(await use(store => store.drawAdmin()));
    if (post && path === '/api/admin/sorteio/liberar') return json(await use(store => store.releaseDraw(session.admin_id)));
    if (post && path === '/api/admin/sorteio/convites') {
      await use(store => store.invite(input.count));
      return json({ ok: true });
    }
    if (post && path === '/api/admin/sorteio/realizar') {
      return json(await use(store => store.drawInvited(session.admin_id)));
    }
    if (post && path === '/api/admin/sorteio/publicar') return json(await use(store => store.publishDraw()));
    return null;
  };
}

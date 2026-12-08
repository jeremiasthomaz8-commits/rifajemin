import { createHmac, timingSafeEqual } from 'node:crypto';
import { DemoError } from './demo-error.mjs';

const origin = 'https://api.mercadopago.com';
const orderId = /^ORD[A-Z0-9]{8,60}$/iu;
const responseError = () => new DemoError(502, 'O Mercado Pago não concluiu a consulta. Tente novamente em instantes.');

function cents(value) {
  const amount = String(value ?? '');
  if (!/^\d{1,9}(\.\d{1,2})?$/u.test(amount)) return null;
  const [whole, fraction = ''] = amount.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function pixDetails(method) {
  if (!method?.ticket_url || !method.qr_code || !method.qr_code_base64) return null;
  try {
    const url = new URL(method.ticket_url);
    if (url.protocol !== 'https:' || url.username || url.password ||
        !['mercadopago.com.br', 'www.mercadopago.com.br'].includes(url.hostname) || url.pathname.startsWith('/sandbox/')) return null;
    const qr = method.qr_code_base64;
    if (typeof qr !== 'string' || qr.length > 260_000 || !/^[a-z0-9+/]+={0,2}$/iu.test(qr) ||
        typeof method.qr_code !== 'string' || method.qr_code.length > 2000) return null;
    return { url: url.href, code: method.qr_code, qr };
  } catch {
    return null;
  }
}

function normalize(row) {
  if (!orderId.test(row?.id) || row.type !== 'online' || row.live_mode === false) throw responseError();
  const payments = row.transactions?.payments;
  const payment = payments?.length === 1 ? payments[0] : null;
  const method = payment?.payment_method;
  const amount = cents(row.total_amount);
  const paymentAmount = cents(payment?.amount);
  const paid = cents(row.total_paid_amount ?? payment?.paid_amount);
  const refunds = row.transactions?.refunds ?? [];
  const returned = refunds.filter(x => x.status === 'processed' || x.status === 'approved')
    .reduce((total, refund) => total + (cents(refund.amount) ?? 0), 0);
  const updatedAt = Date.parse(row.last_updated_date ?? row.date_last_updated ?? row.last_updated ?? row.updated_at ?? '') || 0;
  let status = 'pending';
  if (row.status === 'refunded' || (amount > 0 && returned >= amount)) status = 'refunded';
  else if (returned > 0 || ['charged_back', 'in_mediation', 'partially_refunded'].includes(row.status) ||
           ['partially_refunded', 'partially_charged_back'].includes(row.status_detail)) status = 'review';
  else if (row.status === 'processed' && row.status_detail === 'accredited' &&
           payment?.status === 'processed' && payment.status_detail === 'accredited') status = paid === amount ? 'paid' : 'review';
  else if (['canceled', 'cancelled', 'expired', 'failed'].includes(row.status)) status = 'closed';
  return { id: row.id, reference: row.external_reference, amount: paymentAmount === amount ? amount : null,
    currency: row.currency_id ?? payment?.currency_id ?? (method?.id === 'pix' ? 'BRL' : null),
    method: method?.type === 'bank_transfer' ? method.id : null,
    updatedAt, status, pix: status === 'pending' ? pixDetails(method) : null };
}

export function createMercadoPago({ token, webhookSecret, callbackToken, fetcher = fetch }) {
  const privateCallback = /^[a-f0-9]{64}$/u.test(callbackToken ?? '');
  if (!token || (!webhookSecret && !privateCallback)) return null;

  async function request(path, { key, body, method = 'GET' } = {}) {
    let response;
    try {
      response = await fetcher(origin + path, { method, signal: AbortSignal.timeout(8000), headers: {
        Authorization: 'Bearer ' + token, Accept: 'application/json',
        ...(key ? { 'X-Idempotency-Key': key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {})
      }, body: body && JSON.stringify(body) });
    } catch {
      throw responseError();
    }
    if (!response.ok) {
      if (response.status === 429) throw new DemoError(503, 'O Mercado Pago está recebendo muitos pedidos. Tente novamente em instantes.');
      throw responseError();
    }
    return response.json();
  }

  function hookId(req, pathToken = '') {
    const url = new URL(req.url);
    const id = url.searchParams.get('data.id');
    const denied = () => new DemoError(401, 'Notificação não autenticada.');
    if (!id || !orderId.test(id)) throw denied();
    if (privateCallback && (!/^[a-f0-9]{64}$/u.test(pathToken) ||
        !timingSafeEqual(Buffer.from(callbackToken, 'hex'), Buffer.from(pathToken, 'hex')))) throw denied();
    if (!webhookSecret) return id;
    const reqId = req.headers.get('x-request-id');
    const pairs = Object.fromEntries((req.headers.get('x-signature') ?? '').split(',').map(part => part.trim().split('=', 2)));
    if (!reqId || !/^\d{10,13}$/u.test(pairs.ts ?? '') || !/^[a-f0-9]{64}$/iu.test(pairs.v1 ?? '')) {
      throw denied();
    }
    const manifest = `id:${id.toLowerCase()};request-id:${reqId};ts:${pairs.ts};`;
    const expected = createHmac('sha256', webhookSecret).update(manifest).digest();
    if (!timingSafeEqual(expected, Buffer.from(pairs.v1, 'hex'))) throw denied();
    return id;
  }

  return {
    knownOrdersOnly: privateCallback && !webhookSecret,
    async create(row) {
      const amount = (row.amount / 100).toFixed(2);
      const data = await request('/v1/orders', { method: 'POST', key: row.id, body: {
        type: 'online', processing_mode: 'automatic', total_amount: amount, external_reference: 'PRESENTE-' + row.id,
        payer: { email: row.email }, transactions: { payments: [
          { amount, payment_method: { id: 'pix', type: 'bank_transfer' }, expiration_time: 'PT30M' }
        ] }
      } });
      const payment = normalize(data);
      if (payment.reference !== 'PRESENTE-' + row.id || payment.amount !== row.amount || payment.method !== 'pix' ||
          payment.currency !== 'BRL' || (payment.status === 'pending' && !payment.pix)) throw responseError();
      return payment;
    },
    async get(id) {
      if (!orderId.test(id)) throw responseError();
      return normalize(await request('/v1/orders/' + id));
    },
    async refund(id, key) {
      if (!orderId.test(id)) throw responseError();
      await request('/v1/orders/' + id + '/refund', { method: 'POST', key });
    },
    hookId
  };
}

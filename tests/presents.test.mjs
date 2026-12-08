import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { makeApi } from '../api-handler.mjs';
import { createMercadoPago } from '../mercado-pago.mjs';
import { hashCredential } from '../setup.mjs';
import { openStore } from '../store.mjs';

const secret = 'assinatura-webhook-ficticia';
const qr = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3D0AAAAASUVORK5CYII=';
const base = 'https://presentes.example.test';
const password = 'senha-ficticia';
const config = { admins: { yasmin: hashCredential(password) } };

function mockProvider(webhook = { webhookSecret: secret }) {
  const orders = new Map();
  const requests = new Map();
  const refunds = new Set();
  const fetcher = async (uri, init) => {
    const path = new URL(uri).pathname;
    const key = init.headers['X-Idempotency-Key'];
    if (path === '/v1/orders' && init.method === 'POST') {
      if (requests.has(key)) return Response.json(requests.get(key));
      const data = JSON.parse(init.body);
      assert.equal(data.type, 'online');
      assert.equal(data.payer.email, 'ana@example.test');
      const payment = data.transactions.payments[0];
      assert.equal(payment.payment_method.id, 'pix');
      const id = 'ORD' + String(orders.size + 1).padStart(20, '0');
      const row = { id, type: 'online', status: 'action_required', total_amount: data.total_amount,
        external_reference: data.external_reference, transactions: { payments: [{ ...payment,
          payment_method: { ...payment.payment_method, ticket_url: 'https://www.mercadopago.com.br/payments/1/ticket',
            qr_code: 'codigo-de-teste', qr_code_base64: qr }
        }] } };
      requests.set(key, row);
      orders.set(id, row);
      return Response.json(row);
    }
    const [, , , id, action] = path.split('/');
    const order = orders.get(id);
    if (!order) return Response.json({}, { status: 404 });
    if (action === 'refund') {
      assert.equal(init.body, undefined);
      refunds.add(key);
      order.status = 'refunded';
      order.transactions.refunds = [{ amount: order.total_amount, status: 'processed' }];
    }
    return Response.json(order);
  };
  const provider = createMercadoPago({ token: 'token-ficticio', ...webhook, fetcher });
  const pay = id => {
    const order = orders.get(id);
    order.status = 'processed';
    order.status_detail = 'accredited';
    order.total_paid_amount = order.total_amount;
    Object.assign(order.transactions.payments[0], { status: 'processed', status_detail: 'accredited' });
  };
  return { orders, refunds, pay, provider, requests };
}

function app(t, provider = null) {
  const store = openStore({ secret: 'segredo-interno-ficticio' });
  t.after(() => store.close());
  const handle = makeApi({ config, provider, secure: true, accessStore: work => work(store) });
  const call = (path, body, cookie, extra = {}) => handle(new Request(base + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...extra }
  }));
  return { call, store, login: async () => (await call('/admin/login', { user: 'yasmin', password }))
    .headers.get('set-cookie').split(';')[0] };
}

function webhook(id) {
  const requestId = randomUUID();
  const ts = String(Date.now());
  const signature = createHmac('sha256', secret)
    .update(`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
  return { path: '/mercado-pago/webhook?type=order&data.id=' + id,
    headers: { 'x-request-id': requestId, 'x-signature': `ts=${ts},v1=${signature}` } };
}

test('as cotas seguem livres até o Pix ser confirmado e o segundo pagamento recebe devolução integral', async t => {
  const mp = mockProvider();
  const { call } = app(t, mp.provider);
  const initial = await (await call('/presentes')).json();
  assert.equal(initial.confirmed, 0);
  assert.equal(initial.paymentReady, true);
  const input = { name: 'Ana Exemplo', key: randomUUID(), numbers: [3, 12, 44], email: 'ana@example.test' };
  const [first, second] = await Promise.all([
    call('/presentes/pedidos', input),
    call('/presentes/pedidos', { ...input, key: randomUUID(), numbers: [12, 20] })
  ].map(async req => (await req).json()));
  assert.equal(first.order.amount, 6000);
  assert.equal(second.order.amount, 4000);
  assert.equal(first.order.payment.qr, true);
  assert.equal((await call('/presentes/pedidos/' + first.token + '/qr')).headers.get('content-type'), 'image/png');
  assert.equal((await (await call('/presentes')).json()).numbers[11].state, 'available');
  const duplicate = await (await call('/presentes/pedidos', input)).json();
  assert.equal(duplicate.token, first.token);
  assert.equal(mp.orders.size, 2);
  const firstId = [...mp.orders.values()].find(row => row.external_reference === first.order.ref).id;
  const secondId = [...mp.orders.values()].find(row => row.external_reference === second.order.ref).id;
  mp.pay(firstId);
  const a = webhook(firstId);
  assert.equal((await call(a.path, {}, undefined, { ...a.headers, 'x-signature': 'invalida' })).status, 401);
  assert.equal((await call(a.path, {}, undefined, a.headers)).status, 200);
  mp.pay(secondId);
  const b = webhook(secondId);
  assert.equal((await call(b.path, {}, undefined, b.headers)).status, 200);
  assert.equal((await call(b.path, {}, undefined, b.headers)).status, 200);
  assert.equal(mp.refunds.size, 1);
  const won = await (await call('/presentes/pedidos/' + first.token)).json();
  const returned = await (await call('/presentes/pedidos/' + second.token)).json();
  assert.equal(won.status, 'confirmed');
  assert.equal(returned.status, 'refunded');
  const inventory = await (await call('/presentes')).json();
  assert.equal(inventory.confirmed, 3);
  assert.equal(inventory.numbers[19].state, 'available');
});

test('o endereço privado só concilia ordens conhecidas e valida o estado pela API', async t => {
  const callbackToken = 'a'.repeat(64);
  const mp = mockProvider({ callbackToken });
  const { call } = app(t, mp.provider);
  const fields = { name: 'Ana Exemplo', key: randomUUID(), numbers: [3], email: 'ana@example.test' };
  const created = await (await call('/presentes/pedidos', fields)).json();
  const id = [...mp.orders.keys()][0];
  const baseHook = '/mercado-pago/webhook';
  const notify = (segment, orderId = id) => call(baseHook + segment + '?data.id=' + orderId, { status: 'processed' });
  assert.equal((await notify('')).status, 401);
  assert.equal((await notify('/' + 'b'.repeat(64))).status, 401);
  assert.equal((await notify('/' + callbackToken, 'ORDUNKNOWN0123456')).status, 200);
  assert.equal((await notify('/' + callbackToken)).status, 200);
  assert.equal((await (await call('/presentes')).json()).confirmed, 0);
  mp.pay(id);
  assert.equal((await notify('/' + callbackToken)).status, 200);
  assert.equal((await (await call('/presentes/pedidos/' + created.token)).json()).status, 'confirmed');
});

test('o casal cadastra e sorteia a lista inteira, independentemente dos presentes', async t => {
  const mp = mockProvider();
  const { call, login } = app(t, mp.provider);
  const input = { name: 'Pessoa que presenteou', key: randomUUID(), numbers: [3], email: 'ana@example.test' };
  assert.equal((await call('/presentes/pedidos', input)).status, 200);
  const orderId = [...mp.orders.keys()][0];
  mp.pay(orderId);
  const notice = webhook(orderId);
  assert.equal((await call(notice.path, {}, undefined, notice.headers)).status, 200);
  assert.equal((await (await call('/presentes')).json()).confirmed, 1);

  assert.equal((await call('/admin/sorteio/convidados', { names: 'Pessoa Convidada' })).status, 401);
  assert.equal((await call('/sorteio/inscricao', { name: 'Pessoa Convidada' })).status, 404);
  const cookie = await login();
  assert.deepEqual((await (await call('/admin/sorteio', undefined, cookie)).json()).guests, []);
  assert.equal((await call('/admin/sorteio/realizar', {}, cookie)).status, 409);
  const roster = { names: 'Pessoa Convidada\r\nOutra Convidada\npessoa   convidada' };
  assert.deepEqual(await (await call('/admin/sorteio/convidados', roster, cookie)).json(), { added: 2 });
  assert.deepEqual(await (await call('/admin/sorteio/convidados', roster, cookie)).json(), { added: 0 });
  const guests = (await (await call('/admin/sorteio', undefined, cookie)).json()).guests;
  assert.deepEqual(guests, ['Pessoa Convidada', 'Outra Convidada']);
  assert.equal((await call('/sorteio')).status, 404);
  const made = await (await call('/admin/sorteio/realizar', {}, cookie)).json();
  assert.equal(made.winner.entries, 2);
  assert.ok(guests.includes(made.winner.name));
  assert.equal((await call('/admin/sorteio/convidados', { names: 'Outra Pessoa' }, cookie)).status, 409);
  assert.equal((await call('/sorteio')).status, 404);
  await call('/admin/sorteio/publicar', {}, cookie);
  const result = await (await call('/sorteio')).json();
  assert.equal(result.result.code, made.winner.code);
  assert.equal(result.result.name, undefined);
});

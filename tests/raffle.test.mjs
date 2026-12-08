import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { makeServer } from '../server.mjs';
import { hashCredential } from '../setup.mjs';
import { openStore } from '../store.mjs';

const credentials = {
  jeremias: 'senha-ficticia-jeremias',
  yasmin: 'senha-ficticia-yasmin'
};
const config = {
  admins: { jeremias: hashCredential(credentials.jeremias), yasmin: hashCredential(credentials.yasmin) }
};

function orderInput(numbers, key = randomUUID()) {
  return { name: 'Pessoa Exemplo', numbers, key, amount: 1 };
}

async function demo(t, { withSeed = false } = {}) {
  let time = Date.UTC(2026, 11, 8, 18);
  const store = openStore({ path: ':memory:', secret: 'segredo-de-teste', clock: () => time, holdMs: 60_000 });
  if (withSeed) store.seed();
  const server = makeServer({ store, config, reconcileMs: 15, demo: true });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (route, { body, cookie } = {}) => {
    const response = await fetch(base + '/api' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return {
      status: response.status, data: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0]
    };
  };
  const admin = async (user = 'jeremias') =>
    (await call('/admin/login', { body: { user, password: credentials[user] } })).cookie;
  return { base, store, call, admin, advance: ms => { time += ms; }, now: () => time };
}

test('fixture confirma 18 de 50; pedidos agrupam números e disputas são atômicas', async t => {
  const app = await demo(t, { withSeed: true });
  const campaign = await app.call('/campaign');
  assert.equal(campaign.status, 200);
  assert.equal(campaign.data.confirmed, 18);
  assert.deepEqual(campaign.data.numbers.map(item => item.number), Array.from({ length: 50 }, (_, index) => index + 1));
  const input = orderInput([3, 12, 44]);
  const other = orderInput([12, 20]);
  const results = await Promise.all([
    app.call('/orders', { body: input }),
    app.call('/orders', { body: other })
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const index = results.findIndex(result => result.status === 200);
  const accepted = [input, other][index];
  const lostExclusive = [20, 44][index];
  const acceptedResult = results[index].data;
  assert.deepEqual(results[1 - index].data.conflicts, [12]);
  assert.equal(acceptedResult.order.amount, accepted.numbers.length * 2000);
  assert.equal(app.store.publicState().numbers[lostExclusive - 1].state, 'available');
  const retry = await app.call('/orders', { body: accepted });
  assert.deepEqual(retry.data, acceptedResult);
  assert.match(acceptedResult.order.testCode, /^DEMO-RIFA-JEMIN\//);
});

test('checkout exige só o nome, registra o pedido de imediato e protege os detalhes', async t => {
  const app = await demo(t);
  assert.equal((await app.call('/admin/dashboard')).status, 401);
  assert.equal((await app.call('/admin/simulate', { body: {} })).status, 401);
  assert.equal((await app.call('/admin/login', { body: { user: 'convidado', password: credentials.jeremias } })).status, 401);
  const invalid = await app.call('/orders', { body: { ...orderInput([1, 2]), name: '  ' } });
  assert.equal(invalid.status, 400);
  const { status, data: created } = await app.call('/orders', { body: { ...orderInput([1, 2]), name: '  Ana  ' } });
  assert.equal(status, 200);
  assert.equal((await app.call('/orders/' + created.order.ref)).status, 404);
  assert.equal((await app.call('/orders/' + created.token + 'a')).status, 404);
  const reopened = await app.call('/orders/' + created.token);
  assert.equal(reopened.status, 200);
  assert.equal(reopened.data.contact, undefined);
  assert.equal(reopened.data.name, 'Ana');
  assert.deepEqual(reopened.data.numbers, [1, 2]);
  const campaign = await app.call('/campaign');
  assert.equal(campaign.data.numbers[0].state, 'reserved');
  assert.equal(campaign.data.numbers[0].name, undefined);
  const yasmin = await app.admin('yasmin');
  assert.equal((await app.call('/session', { cookie: yasmin })).data.actor, 'yasmin');
  const recorded = (await app.call('/admin/dashboard', { cookie: yasmin })).data.orders[0];
  assert.equal(recorded.name, 'Ana');
  assert.equal(recorded.contact, '');
  assert.equal(recorded.status, 'pending');
  await app.call('/admin/simulate', { cookie: yasmin, body: { ref: recorded.ref, status: 'approved' } });
  const receipt = await app.call('/orders/' + created.token);
  assert.equal(receipt.data.name, 'Ana');
  assert.equal(receipt.data.status, 'approved');
  await app.call('/admin/logout', { cookie: yasmin, body: {} });
  assert.equal((await app.call('/admin/dashboard', { cookie: yasmin })).status, 401);
});

test('a tarefa de expiração concilia evento pendente, libera reserva abandonada e preserva novo titular', async t => {
  const app = await demo(t);
  const admin = await app.admin();
  const abandoned = app.store.createOrder(orderInput([2]));
  const paid = app.store.createOrder(orderInput([4]));
  const paidEvent = {
    id: 'confirmação-exemplo', orderRef: paid.order.ref, paymentRef: paid.order.paymentRef,
    amount: 2000, currency: 'BRL', status: 'approved', occurredAt: app.now()
  };
  app.store.queueTestEvent(paidEvent);
  app.store.queueTestEvent({ ...paidEvent, status: 'cancelled' });
  app.advance(60_001);
  await setTimeout(100);
  assert.equal(app.store.getOrder(abandoned.token).status, 'expired');
  assert.equal(app.store.getOrder(paid.token).status, 'approved');
  const replacement = app.store.createOrder(orderInput([2]));
  const late = await app.call('/admin/simulate', { cookie: admin, body: { ref: abandoned.order.ref, status: 'approved' } });
  assert.equal(late.data.status, 'expired');
  const campaign = await app.call('/campaign');
  assert.equal(campaign.data.numbers[1].state, 'reserved');
  assert.equal(app.store.getOrder(replacement.token).status, 'pending');
  const { data: { reviews } } = await app.call('/admin/dashboard', { cookie: admin });
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].orderRef, abandoned.order.ref);
  assert.equal((await app.call('/admin/reviews', { cookie: admin, body: { id: reviews[0].id, note: 'Evento de teste conciliado.' } })).status, 200);
  const updated = await app.call('/admin/dashboard', { cookie: admin });
  assert.equal(updated.data.reviews.length, 0);
  assert.equal(updated.data.audit[0].actor, 'jeremias');
});

test('pagamentos divergentes entram em revisão e reembolso anterior ao sorteio reabre números', async t => {
  const app = await demo(t);
  const created = app.store.createOrder(orderInput([1, 2]));
  app.store.queueTestEvent({
    id: 'referencia-divergente', orderRef: created.order.ref, paymentRef: created.order.paymentRef,
    amount: 2000, currency: 'BRL', status: 'approved', occurredAt: app.now()
  });
  assert.equal(app.store.getOrder(created.token).status, 'pending');
  assert.equal(app.store.dashboard('yasmin').reviews.length, 1);
  app.store.simulate('yasmin', created.order.ref, 'approved');
  assert.equal(app.store.publicState().confirmed, 2);
  app.store.simulate('yasmin', created.order.ref, 'refunded');
  assert.equal(app.store.publicState().confirmed, 0);
  assert.equal(app.store.getOrder(created.token).status, 'refunded');
  assert.equal(app.store.createOrder(orderInput([1, 2])).order.amount, 4000);
});

test('49 bloqueia o sorteio; duas solicitações com 50 retornam o mesmo resultado, privado até publicar', async t => {
  const app = await demo(t);
  const [jeremias, yasmin] = await Promise.all([app.admin(), app.admin('yasmin')]);
  const first = app.store.createOrder(orderInput(Array.from({ length: 49 }, (_, index) => index + 1)));
  app.store.simulate('jeremias', first.order.ref, 'approved');
  assert.equal(app.store.publicState().confirmed, 49);
  assert.equal((await app.call('/admin/draw', { cookie: jeremias, body: {} })).status, 409);
  const last = app.store.createOrder(orderInput([50]));
  assert.equal((await app.call('/admin/draw', { cookie: yasmin, body: {} })).status, 409);
  app.store.simulate('yasmin', last.order.ref, 'approved');
  assert.equal(app.store.dashboard('yasmin').canDraw, true);
  assert.equal(app.store.dashboard('yasmin').projected, 70_000);
  assert.equal(app.store.dashboard('yasmin').gross, 100_000);
  assert.equal((await app.call('/orders', { body: orderInput([50]) })).status, 409);
  const [a, b] = await Promise.all([jeremias, yasmin].map(cookie => app.call('/admin/draw', { cookie, body: {} })));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual(a.data, b.data);
  assert.equal(new Set(a.data.eligible).size, 50);
  assert.equal(a.data.eligible.includes(a.data.winner), true);
  assert.equal((await app.call('/campaign')).data.result, null);
  await app.call('/admin/publish', { cookie: yasmin, body: {} });
  const results = await app.call('/campaign');
  assert.deepEqual(results.data.result, { winner: a.data.winner, drawnAt: a.data.drawnAt });
  app.store.simulate('yasmin', a.data.winningOrder.ref, 'refunded');
  const afterRefund = app.store.dashboard('yasmin');
  assert.equal(afterRefund.draw.winner, a.data.winner);
  assert.equal(afterRefund.reviews.length, 1);
  assert.ok(afterRefund.refunds > 0);
  assert.equal((await app.call('/admin/prize', { cookie: yasmin, body: {} })).data.prizeStatus, 'simulated');
});

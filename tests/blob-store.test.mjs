import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { BlobPreconditionFailedError } from '@vercel/blob';
import { makeApi } from '../api-handler.mjs';
import { makeBlobStore } from '../blob-store.mjs';
import { hashCredential } from '../setup.mjs';

test('a versão hospedada inicia vazia e retenta gravações concorrentes com o Blob privado', async () => {
  let snapshot;
  let etag;
  let collisions = 0;
  const blob = {
    async get(path, options) {
      assert.equal(options.access, 'private');
      assert.equal(options.useCache, false);
      return snapshot ? { blob: { etag }, stream: new Response(snapshot).body } : null;
    },
    async put(path, body, options) {
      assert.equal(options.access, 'private');
      if (snapshot && options.ifMatch !== etag) {
        collisions++;
        throw new BlobPreconditionFailedError();
      }
      assert.equal(options.allowOverwrite, Boolean(snapshot));
      snapshot = Buffer.from(body);
      etag = randomUUID();
    }
  };
  const makeHandler = () => makeApi({ secure: true, demo: true, config: { admins: { yasmin: hashCredential('senha-ficticia') } },
    accessStore: makeBlobStore({ blob, secret: 'segredo-teste-blob' }) });
  const api = makeHandler();
  const request = (path, body, cookie) => new Request('https://rifajemin.example' + path, body === undefined ?
    { headers: cookie ? { Cookie: cookie } : {} } :
    { method: 'POST', body: JSON.stringify(body), headers: {
      'Content-Type': 'application/json', Origin: 'https://rifajemin.example', ...(cookie ? { Cookie: cookie } : {})
    } });
  const initial = await api(request('/api/campaign'));
  const campaign = await initial.json();
  assert.equal(campaign.confirmed, 0);
  assert.equal(campaign.numbers.filter(item => item.state === 'available').length, 50);
  const order = { numbers: [3, 12, 44], name: 'Ana Exemplo', key: randomUUID() };
  const clash = { numbers: [12, 20], name: 'Bruno Exemplo', key: randomUUID() };
  const responses = await Promise.all([api(request('/api/orders', order)), api(request('/api/orders', clash))]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.ok(collisions >= 1);
  const { token } = await responses.find(response => response.ok).json();
  const independentInstance = makeHandler();
  assert.equal((await independentInstance(request('/api/orders/' + token))).status, 200);
  assert.equal((await independentInstance(request('/api/admin/dashboard'))).status, 401);
  const login = await independentInstance(request('/api/admin/login', { user: 'yasmin', password: 'senha-ficticia' }));
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /; Secure/u);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const dashboard = await (await api(request('/api/admin/dashboard', undefined, cookie))).json();
  assert.equal(dashboard.orders.length, 1);
  assert.equal(dashboard.reserved, dashboard.orders[0].numbers.length);
});

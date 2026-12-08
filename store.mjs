import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { makePresentsStore } from './presents-store.mjs';
import { DemoError } from './demo-error.mjs';
export { DemoError } from './demo-error.mjs';

const migrations = new URL('./migrations/', import.meta.url);
const fixture = new URL('./fixtures/campaign.json', import.meta.url);
const paymentStatuses = new Set(['pending', 'approved', 'expired', 'cancelled', 'refunded']);
const currency = 'BRL';
const digest = value => createHash('sha256').update(value).digest('hex');

export function openStore({ path = ':memory:', snapshot, secret, holdMs = 30 * 60_000, clock = Date.now }) {
  const db = new DatabaseSync(path);
  if (snapshot) db.deserialize(snapshot);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  const sql = new Map();
  function statement(query) {
    if (!sql.has(query)) sql.set(query, db.prepare(query));
    return sql.get(query);
  }
  const run = (query, ...params) => statement(query).run(...params);
  const get = (query, ...params) => statement(query).get(...params);
  const all = (query, ...params) => statement(query).all(...params);
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT;');
    for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      if (get('SELECT name FROM migrations WHERE name = ?', name)) continue;
      db.exec(readFileSync(new URL(name, migrations), 'utf8'));
      run('INSERT INTO migrations VALUES (?)', name);
    }
  });

  const rules = get('SELECT size, unit_cents AS unit, prize_cents AS prize FROM campaign');
  const changes = () => get('SELECT total_changes() AS count').count;
  const order = ref => get('SELECT * FROM orders WHERE ref = ?', ref);
  const payment = ref => get('SELECT * FROM payments WHERE order_ref = ?', ref);
  const drawRecord = () => get('SELECT * FROM draws');
  const audit = (actor, action, subject, detail = null) => run(
    'INSERT INTO audit(actor, action, subject, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    actor, action, subject, detail, clock()
  );
  const validAdmin = actor => {
    if (!get('SELECT id FROM admins WHERE id = ?', actor ?? '')) throw new DemoError(403, 'Acesso reservado ao casal.');
  };

  function numberStates() {
    return all(`
      SELECT n.number, CASE o.status WHEN 'pending' THEN 'reserved'
        WHEN 'approved' THEN 'confirmed' ELSE 'available' END AS state
      FROM numbers n LEFT JOIN orders o ON n.order_ref = o.ref ORDER BY number
    `);
  }

  function tokenFor(ref) {
    const signature = createHmac('sha256', secret).update('order:' + ref).digest('base64url');
    return ref + '.' + signature;
  }

  function orderView(row, includePrivate = false) {
    const pay = payment(row.ref);
    const numbers = all('SELECT number FROM order_numbers WHERE order_ref = ? ORDER BY number', row.ref);
    const view = {
      ref: row.ref, numbers: numbers.map(item => item.number),
      status: row.refunded_at === null ? row.status : 'refunded', amount: row.amount, currency: row.currency,
      createdAt: row.created_at, expiresAt: row.expires_at, confirmedAt: row.confirmed_at,
      paymentRef: pay.ref
    };
    view.name = row.name;
    if (includePrivate) return { ...view, contact: row.contact };
    if (row.status === 'pending') view.testCode = 'DEMO-RIFA-JEMIN/' + pay.ref + '/' + row.amount;
    return view;
  }

  function createOrder(input) {
    const submitted = input.numbers;
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const contact = typeof input.contact === 'string' ? input.contact.trim() : '';
    const key = input.key;
    if (!Array.isArray(submitted) || !submitted.length || submitted.length > rules.size ||
        submitted.some(value => !Number.isInteger(value) || value < 1 || value > rules.size) ||
        new Set(submitted).size !== submitted.length) {
      throw new DemoError(400, 'Escolha pelo menos um número válido.');
    }
    if (name.length < 2 || name.length > 100) throw new DemoError(400, 'Informe um nome de 2 a 100 caracteres.');
    if (contact && (contact.length > 100 || !/^[^\s@]+@example\.test$/iu.test(contact))) {
      throw new DemoError(400, 'Use um e-mail fictício terminado em @example.test.');
    }
    if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/iu.test(key)) {
      throw new DemoError(400, 'Atualize a página e tente novamente.');
    }
    const numbers = [...submitted].sort((a, b) => a - b);
    const requestDigest = digest(JSON.stringify({ name, contact, numbers }));
    return transaction(() => {
      reconcileWork();
      const existing = get('SELECT * FROM orders WHERE request_key = ?', key);
      if (existing) {
        if (existing.request_digest !== requestDigest) throw new DemoError(409, 'Revise o pedido e tente novamente.');
        return { order: orderView(existing), token: tokenFor(existing.ref) };
      }
      if (drawRecord() || get(`SELECT COUNT(*) AS total FROM numbers
          JOIN orders ON orders.ref = numbers.order_ref WHERE orders.status = 'approved'`).total === rules.size) {
        throw new DemoError(409, 'Todos os números foram confirmados. Aguarde o sorteio.');
      }
      const conflicts = numbers.filter(number => get('SELECT order_ref FROM numbers WHERE number = ?', number).order_ref);
      if (conflicts.length) {
        throw new DemoError(409, 'Alguns números mudaram de disponibilidade. Revise a seleção.', { conflicts });
      }
      const ref = 'JY-' + randomBytes(8).toString('hex').toUpperCase();
      const paymentRef = 'TESTE-' + randomUUID().toUpperCase();
      const now = clock();
      const expiresAt = now + holdMs;
      const amount = rules.unit * numbers.length;
      run(`INSERT INTO orders (ref, request_key, request_digest, name, contact, status, amount, currency, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`, ref, key, requestDigest, name, contact, amount, currency, now, expiresAt);
      run(`INSERT INTO payments VALUES (?, ?, ?, ?, ?, 'pending')`, paymentRef, ref, amount, currency, expiresAt);
      for (const number of numbers) {
        run('INSERT INTO order_numbers VALUES (?, ?)', ref, number);
        run('UPDATE numbers SET order_ref = ? WHERE number = ?', ref, number);
      }
      return { order: orderView(order(ref)), token: tokenFor(ref) };
    });
  }

  function getOrder(token) {
    const [ref, signature, extra] = token.split('.');
    if (!ref || !signature || extra !== undefined ||
        !timingSafeEqual(Buffer.from(digest(token)), Buffer.from(digest(tokenFor(ref))))) {
      throw new DemoError(404, 'Pedido não encontrado. Confira o link de acesso.');
    }
    reconcile();
    const row = order(ref);
    if (!row) throw new DemoError(404, 'Pedido não encontrado. Confira o link de acesso.');
    return orderView(row);
  }

  function release(row, status) {
    run('UPDATE numbers SET order_ref = NULL WHERE order_ref = ?', row.ref);
    run('UPDATE orders SET status = ? WHERE ref = ?', status, row.ref);
    run('UPDATE payments SET status = ? WHERE order_ref = ?', status, row.ref);
  }

  function flag(event, row, reason) {
    run(`INSERT INTO reviews (event_id, order_ref, reason, created_at) VALUES (?, ?, ?, ?)`,
      event.id, row?.ref ?? null, reason, clock());
  }

  function consume(event) {
    const row = order(event.order_ref);
    const pay = row && payment(row.ref);
    if (!pay || event.payment_ref !== pay.ref || event.amount !== pay.amount || event.amount !== row.amount ||
        event.currency !== pay.currency || event.currency !== row.currency) {
      flag(event, row, 'A referência, o valor ou a moeda da confirmação de teste diverge do pedido.');
      return;
    }
    if (event.status === 'approved') {
      if (row.status === 'approved' || row.status === 'refunded') return;
      const held = get('SELECT COUNT(*) AS total FROM numbers WHERE order_ref = ?', row.ref).total;
      if (row.status !== 'pending' || event.occurred_at >= pay.expires_at || held * rules.unit !== row.amount || drawRecord()) {
        flag(event, row, 'A confirmação chegou após o encerramento da reserva.');
        return;
      }
      run(`UPDATE orders SET status = 'approved', confirmed_at = ? WHERE ref = ?`, event.occurred_at, row.ref);
      run(`UPDATE payments SET status = 'approved' WHERE ref = ?`, pay.ref);
      return;
    }
    if (event.status === 'refunded') {
      if (row.refunded_at !== null) return;
      if (row.status !== 'approved') {
        flag(event, row, 'O reembolso recebido não tem um pagamento confirmado correspondente.');
        return;
      }
      run('UPDATE orders SET refunded_at = ? WHERE ref = ?', event.occurred_at, row.ref);
      run(`UPDATE payments SET status = 'refunded' WHERE ref = ?`, pay.ref);
      if (drawRecord()) {
        flag(event, row, 'Reembolso registrado após o sorteio. O resultado foi preservado.');
      } else {
        release(row, 'refunded');
      }
      return;
    }
    if (row.status === 'pending' && (event.status === 'expired' || event.status === 'cancelled')) {
      release(row, event.status);
    }
  }

  function applyEvents(now) {
    const pending = all('SELECT * FROM payment_events WHERE processed_at IS NULL ORDER BY occurred_at, rowid');
    for (const event of pending) {
      consume(event);
      run('UPDATE payment_events SET processed_at = ? WHERE id = ?', now, event.id);
    }
  }

  function reconcileWork() {
    const now = clock();
    applyEvents(now);
    for (const row of all(`SELECT * FROM orders WHERE status = 'pending' AND expires_at <= ?`, now)) {
      release(row, 'expired');
    }
    run('DELETE FROM sessions WHERE expires_at <= ?', now);
    run('DELETE FROM login_attempts WHERE expires_at <= ?', now);
  }

  function reconcile() {
    transaction(reconcileWork);
  }

  function queueTestEvent(event) {
    if (!paymentStatuses.has(event.status)) throw new DemoError(400, 'Evento de teste inválido.');
    run(`INSERT INTO payment_events (id, order_ref, payment_ref, amount, currency, status, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      event.id, event.orderRef, event.paymentRef, event.amount, event.currency, event.status, event.occurredAt);
  }

  function simulate(actor, ref, status) {
    validAdmin(actor);
    return transaction(() => {
      reconcileWork();
      const pay = payment(ref);
      if (!pay) throw new DemoError(404, 'Pedido não encontrado.');
      const now = clock();
      queueTestEvent({ id: randomUUID(), orderRef: ref, paymentRef: pay.ref, amount: pay.amount,
        currency: pay.currency, status, occurredAt: now });
      applyEvents(now);
      audit(actor, 'Simulou pagamento', ref, status);
      return orderView(order(ref), true);
    });
  }

  function publicState() {
    reconcile();
    const numbers = numberStates();
    const confirmed = numbers.filter(item => item.state === 'confirmed').length;
    const result = drawRecord();
    return { ...rules, numbers, confirmed, serverNow: clock(), closed: Boolean(result) || confirmed === rules.size,
      result: result?.published_at ? { winner: result.winner, drawnAt: result.drawn_at } : null };
  }

  function eligibility() {
    return all(`SELECT n.number, n.order_ref FROM numbers n
      JOIN orders o ON o.ref = n.order_ref AND o.status = 'approved' AND o.refunded_at IS NULL
      JOIN payments p ON p.order_ref = o.ref AND p.status = 'approved'
      AND p.amount = o.amount AND p.currency = o.currency ORDER BY n.number`);
  }

  function openReviews() {
    return all(`SELECT r.event_id AS id, r.order_ref AS orderRef, r.reason, r.created_at AS createdAt,
      e.payment_ref AS paymentRef, e.amount, e.currency, e.status AS eventStatus
      FROM reviews r JOIN payment_events e ON e.id = r.event_id
      WHERE r.resolved_at IS NULL ORDER BY r.created_at DESC`);
  }

  function drawView(record) {
    return { id: record.id, eligible: JSON.parse(record.eligible), winner: record.winner,
      actor: record.actor, drawnAt: record.drawn_at, publishedAt: record.published_at,
      prizeStatus: record.prize_status, winningOrder: orderView(order(record.winner_order), true) };
  }

  function dashboard(actor) {
    validAdmin(actor);
    const campaign = publicState();
    const reviews = openReviews();
    const draw = drawRecord();
    const eligible = draw ? JSON.parse(draw.eligible) : eligibility().map(item => item.number);
    const figures = get(`SELECT COALESCE(SUM(amount) FILTER (WHERE confirmed_at IS NOT NULL), 0) AS gross,
      COALESCE(SUM(amount) FILTER (WHERE refunded_at IS NOT NULL), 0) AS refunds FROM orders`);
    return { ...campaign, eligible, canDraw: !draw && eligible.length === rules.size && !reviews.length,
      reviews, draw: draw && drawView(draw), ...figures, fees: 0, projected: rules.size * rules.unit - rules.prize,
      reserved: campaign.numbers.filter(item => item.state === 'reserved').length,
      available: campaign.numbers.filter(item => item.state === 'available').length,
      orders: all('SELECT * FROM orders ORDER BY created_at DESC, ref').map(row => orderView(row, true)),
      audit: all('SELECT actor, action, subject, detail, created_at AS createdAt FROM audit ORDER BY id DESC LIMIT 25') };
  }

  function drawWinner(actor) {
    validAdmin(actor);
    return transaction(() => {
      reconcileWork();
      const previous = drawRecord();
      if (previous) return drawView(previous);
      const eligible = eligibility();
      if (eligible.length !== rules.size || openReviews().length) {
        throw new DemoError(409, 'Confirme os 50 números e encerre as revisões abertas antes do sorteio.');
      }
      const winner = eligible[randomInt(eligible.length)];
      const id = 'SORTEIO-' + randomUUID();
      run(`INSERT INTO draws (campaign_id, id, eligible, winner, winner_order, actor, drawn_at)
        VALUES (1, ?, ?, ?, ?, ?, ?)`, id, JSON.stringify(eligible.map(row => row.number)),
      winner.number, winner.order_ref, actor, clock());
      audit(actor, 'Realizou o sorteio', id);
      return drawView(drawRecord());
    });
  }

  function updateDraw(actor, action) {
    validAdmin(actor);
    return transaction(() => {
      const draw = drawRecord();
      if (!draw) throw new DemoError(409, 'Realize o sorteio antes de continuar.');
      if (action === 'publish' && draw.published_at === null) {
        run('UPDATE draws SET published_at = ? WHERE campaign_id = 1', clock());
        audit(actor, 'Publicou o resultado', draw.id);
      }
      if (action === 'prize' && draw.prize_status === 'pending') {
        run(`UPDATE draws SET prize_status = 'simulated' WHERE campaign_id = 1`);
        audit(actor, 'Registrou a entrega simulada', draw.id);
      }
      return drawView(drawRecord());
    });
  }

  function resolve(actor, id, note) {
    validAdmin(actor);
    if (typeof note !== 'string' || note.trim().length < 3 || note.length > 500) {
      throw new DemoError(400, 'Descreva a resolução em até 500 caracteres.');
    }
    transaction(() => {
      if (!get('SELECT event_id FROM reviews WHERE event_id = ?', id)) throw new DemoError(404, 'Revisão não encontrada.');
      const result = run(`UPDATE reviews SET resolved_at = ?, resolved_by = ?, resolution = ?
        WHERE event_id = ? AND resolved_at IS NULL`, clock(), actor, note.trim(), id);
      if (result.changes) audit(actor, 'Encerrou revisão de pagamento', id, note.trim());
    });
  }

  function createSession(actor) {
    validAdmin(actor);
    const token = randomBytes(32).toString('base64url');
    const maxAge = 8 * 60 * 60;
    run(`INSERT INTO sessions VALUES (?, 'admin', ?, ?)`, digest(token), actor, clock() + maxAge * 1000);
    return { token, maxAge };
  }

  function getSession(token) {
    if (!token) return null;
    return get(`SELECT admin_id FROM sessions WHERE digest = ? AND role = 'admin' AND expires_at > ?`,
      digest(token), clock()) ?? null;
  }

  function revokeSession(token) {
    if (token) run('DELETE FROM sessions WHERE digest = ?', digest(token));
  }

  function loginAttempts(client) {
    return get('SELECT attempts FROM login_attempts WHERE digest = ? AND expires_at > ?', digest(client), clock())?.attempts ?? 0;
  }

  function recordLoginFailure(client) {
    const now = clock();
    run(`INSERT INTO login_attempts(digest, attempts, expires_at) VALUES (?, 1, ?)
      ON CONFLICT(digest) DO UPDATE SET
        attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END,
        expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END`,
    digest(client), now + 60_000, now, now);
  }

  function clearLoginFailures(client) {
    run('DELETE FROM login_attempts WHERE digest = ?', digest(client));
  }

  function seed() {
    if (get('SELECT 1 FROM orders')) return;
    const rows = JSON.parse(readFileSync(fixture, 'utf8'));
    for (const [index, row] of rows.entries()) {
      const created = createOrder({ ...row, key: randomUUID() });
      const pay = payment(created.order.ref);
      queueTestEvent({ id: 'fixture-' + index, orderRef: created.order.ref, paymentRef: pay.ref,
        amount: pay.amount, currency: pay.currency, status: 'approved', occurredAt: clock() });
      reconcile();
    }
  }

  return { presents: makePresentsStore({ run, get, all, transaction, clock, secret }),
    createOrder, getOrder, publicState, dashboard, simulate, queueTestEvent, reconcile,
    resolve, drawWinner, updateDraw, createSession, getSession, revokeSession, seed,
    loginAttempts, recordLoginFailure, clearLoginFailures, changes, snapshot: () => db.serialize(), close: () => db.close() };
}

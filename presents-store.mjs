import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { DemoError } from './demo-error.mjs';

export const giftPrice = 2000;
const giftCount = 50;
const prize = 30_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const hash = value => createHash('sha256').update(value).digest('hex');

export function makePresentsStore({ run, get, all, transaction, clock, secret }) {
  const order = id => get('SELECT * FROM gift_orders WHERE id = ?', id);
  const hasProviderOrder = id => Boolean(get('SELECT 1 FROM gift_orders WHERE provider_id = ?', id));
  const orderNumbers = id => all('SELECT number FROM gift_order_numbers WHERE order_id = ? ORDER BY number', id).map(x => x.number);
  const draw = () => get('SELECT * FROM guest_draw');
  const drawRelease = () => get('SELECT released_at FROM guest_draw_release WHERE id = 1');

  function requireDrawRelease() {
    if (!drawRelease()) throw new DemoError(404, 'Página não encontrada.');
  }

  function sign(kind, id) {
    const signature = createHmac('sha256', secret).update(kind + ':' + id).digest('base64url');
    return id + '.' + signature;
  }

  function verify(kind, token) {
    if (typeof token !== 'string' || token.length !== 80) return null;
    const [id] = token.split('.');
    return uuid.test(id) && timingSafeEqual(Buffer.from(hash(token)), Buffer.from(hash(sign(kind, id)))) ? id : null;
  }

  function giftView(row) {
    const payable = row.status === 'pending' && row.ticket_url;
    return { ref: 'PRESENTE-' + row.id, name: row.name, numbers: orderNumbers(row.id), status: row.status,
      amount: row.amount, createdAt: row.created_at, confirmedAt: row.confirmed_at,
      payment: payable ? { url: row.ticket_url, code: row.pix_code, qr: Boolean(row.qr_base64) } : null };
  }

  function readOrder(token) {
    const row = order(verify('gift', token) ?? '');
    if (!row) throw new DemoError(404, 'Pedido não encontrado. Confira o link.');
    return row;
  }

  function giftState() {
    const numbers = all(`SELECT n.number, CASE WHEN a.number IS NULL THEN 'available' ELSE 'confirmed' END AS state
      FROM numbers n LEFT JOIN gift_assignments a ON a.number = n.number ORDER BY n.number`);
    return { size: giftCount, unit: giftPrice, confirmed: numbers.filter(n => n.state === 'confirmed').length, numbers };
  }

  function prepareGift(input) {
    const { numbers, key } = input;
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (!Array.isArray(numbers) || !numbers.length || numbers.length > giftCount ||
        numbers.some(value => !Number.isInteger(value) || value < 1 || value > giftCount) ||
        new Set(numbers).size !== numbers.length || typeof key !== 'string' || !uuid.test(key)) {
      throw new DemoError(400, 'Confira os números escolhidos e tente novamente.');
    }
    if (name.length < 2 || name.length > 100 || email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
      throw new DemoError(400, 'Informe seu nome e um e-mail válido para o pagamento.');
    }
    const selection = [...numbers].sort((a, b) => a - b);
    const digest = hash(JSON.stringify({ name, email, selection }));
    return transaction(() => {
      const existing = get('SELECT * FROM gift_orders WHERE request_key = ?', key);
      if (existing) {
        if (existing.request_digest !== digest) throw new DemoError(409, 'Revise a seleção e tente novamente.');
        return { row: existing, token: sign('gift', existing.id) };
      }
      const conflicts = selection.filter(number => get('SELECT number FROM gift_assignments WHERE number = ?', number));
      if (conflicts.length) throw new DemoError(409, 'Algumas cotas já foram confirmadas.', { conflicts });
      const id = randomUUID();
      run(`INSERT INTO gift_orders (id, request_key, request_digest, refund_key, name, email, amount, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'creating', ?)`, id, key, digest, randomUUID(), name, email,
      selection.length * giftPrice, clock());
      for (const number of selection) run('INSERT INTO gift_order_numbers VALUES (?, ?)', id, number);
      return { row: order(id), token: sign('gift', id) };
    });
  }

  function reconcileGift(payment) {
    const prefix = 'PRESENTE-';
    if (!payment.reference?.startsWith(prefix)) return null;
    const id = payment.reference.slice(prefix.length);
    if (!uuid.test(id)) return null;
    return transaction(() => {
      const row = order(id);
      if (!row || (row.provider_id && row.provider_id !== payment.id)) return null;
      if (row.status === 'refunded' || row.provider_updated_at > payment.updatedAt) return row;
      const valid = payment.currency === 'BRL' && payment.amount === row.amount && payment.method === 'pix';
      const status = row.status;
      let next = status;
      if (!valid) {
        if (status !== 'confirmed' && status !== 'refund_pending') next = 'review';
      } else if (payment.status === 'review') {
        if (status !== 'refund_pending') next = 'review';
      } else if (payment.status === 'refunded') {
        run('DELETE FROM gift_assignments WHERE order_id = ?', id);
        next = 'refunded';
      } else if (payment.status === 'paid' && !['confirmed', 'refund_pending'].includes(status)) {
        const collision = get(`SELECT a.number FROM gift_assignments a JOIN gift_order_numbers n ON n.number = a.number
          WHERE n.order_id = ? AND a.order_id != ? LIMIT 1`, id, id);
        next = collision ? 'refund_pending' : 'confirmed';
        if (!collision) {
          run(`INSERT INTO gift_assignments SELECT number, order_id FROM gift_order_numbers
            WHERE order_id = ? ON CONFLICT(number) DO NOTHING`, id);
        }
      } else if ((status === 'creating' || status === 'pending') &&
                 (payment.status === 'pending' || payment.status === 'closed')) {
        next = payment.status;
      }
      const pix = next === 'pending' ? payment.pix : null;
      if (row.provider_id === payment.id && next === status && row.provider_updated_at === payment.updatedAt &&
          (!pix || row.ticket_url === pix.url)) return row;
      run(`UPDATE gift_orders SET status = ?, provider_id = ?, provider_updated_at = MAX(provider_updated_at, ?), email = '',
        ticket_url = CASE WHEN ? = 'pending' THEN COALESCE(?, ticket_url) END,
        pix_code = CASE WHEN ? = 'pending' THEN COALESCE(?, pix_code) END,
        qr_base64 = CASE WHEN ? = 'pending' THEN COALESCE(?, qr_base64) END,
        confirmed_at = CASE WHEN ? = 'confirmed' THEN COALESCE(confirmed_at, ?) ELSE confirmed_at END WHERE id = ?`,
      next, payment.id, payment.updatedAt, next, pix?.url ?? null, next, pix?.code ?? null, next, pix?.qr ?? null,
      next, clock(), id);
      return order(id);
    });
  }

  function giftAdmin() {
    const orders = all('SELECT * FROM gift_orders ORDER BY created_at DESC LIMIT 250');
    const totals = get(`SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'confirmed'), 0) AS confirmed,
      COALESCE(SUM(amount) FILTER (WHERE status = 'refunded'), 0) AS refunded FROM gift_orders`);
    return { ...giftState(), totals, orders: orders.map(row => ({
      ...giftView(row), payment: undefined, providerId: row.provider_id
    })) };
  }

  function drawDetails() {
    const winner = draw();
    return { prize, closed: Boolean(winner), result: winner?.published_at == null ? null : {
      code: get('SELECT code FROM guest_invitations WHERE id = ?', winner.winner).code, date: winner.drawn_at
    } };
  }

  function drawPublic() {
    requireDrawRelease();
    return drawDetails();
  }

  function invite(count) {
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new DemoError(400, 'Gere de 1 a 100 convites por vez.');
    return transaction(() => {
      if (draw()) throw new DemoError(409, 'As inscrições foram encerradas.');
      for (let i = 0; i < count; i++) {
        const id = randomUUID();
        run('INSERT INTO guest_invitations(id, code) VALUES (?, ?)', id, 'C-' + id.replaceAll('-', '').slice(0, 12).toUpperCase());
      }
    });
  }

  function enter({ code, name }) {
    requireDrawRelease();
    const id = verify('invite', code);
    if (!id) throw new DemoError(404, 'Convite inválido. Confira o link enviado pelo casal.');
    const guest = typeof name === 'string' ? name.trim() : '';
    if (guest.length < 2 || guest.length > 100) throw new DemoError(400, 'Informe seu nome.');
    return transaction(() => {
      const row = get('SELECT * FROM guest_invitations WHERE id = ?', id);
      if (!row) throw new DemoError(404, 'Convite inválido. Confira o link enviado pelo casal.');
      if (row.name && row.name !== guest) throw new DemoError(409, 'Este convite já foi usado.');
      if (row.name) return { code: row.code };
      if (draw()) throw new DemoError(409, 'As inscrições foram encerradas.');
      run('UPDATE guest_invitations SET name = ?, entered_at = ? WHERE id = ?', guest, clock(), id);
      return { code: row.code };
    });
  }

  function drawAdmin() {
    const invitations = all('SELECT * FROM guest_invitations ORDER BY rowid');
    const winner = draw();
    return { ...drawDetails(), releasedAt: drawRelease()?.released_at ?? null, invitations: invitations.map(row => ({
      token: sign('invite', row.id), code: row.code, name: row.name, enteredAt: row.entered_at
    })), winner: winner && { ...get('SELECT code, name FROM guest_invitations WHERE id = ?', winner.winner),
      date: winner.drawn_at, actor: winner.actor, entries: JSON.parse(winner.entries).length, publishedAt: winner.published_at } };
  }

  function releaseDraw(actor) {
    return transaction(() => {
      run('INSERT INTO guest_draw_release VALUES (1, ?, ?) ON CONFLICT(id) DO NOTHING', clock(), actor);
      return drawAdmin();
    });
  }

  function drawInvited(actor) {
    return transaction(() => {
      requireDrawRelease();
      if (draw()) return drawAdmin();
      const ids = all('SELECT id FROM guest_invitations WHERE entered_at IS NOT NULL ORDER BY id').map(row => row.id);
      if (!ids.length) throw new DemoError(409, 'Aguarde pelo menos uma inscrição para realizar o sorteio.');
      run('INSERT INTO guest_draw(id, winner, entries, drawn_at, actor) VALUES (1, ?, ?, ?, ?)',
        ids[randomInt(ids.length)], JSON.stringify(ids), clock(), actor);
      return drawAdmin();
    });
  }

  function publishDraw() {
    return transaction(() => {
      requireDrawRelease();
      if (!draw()) throw new DemoError(409, 'Realize o sorteio antes de publicar.');
      run('UPDATE guest_draw SET published_at = ? WHERE id = 1 AND published_at IS NULL', clock());
      return drawAdmin();
    });
  }

  return { readOrder, giftView, giftState, prepareGift, reconcileGift, hasProviderOrder, giftAdmin, drawPublic, invite, enter,
    drawAdmin, releaseDraw, drawInvited, publishDraw };
}

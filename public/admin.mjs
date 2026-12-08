import { api, date, escape, list, main, message, money, perform, statuses } from './ui.mjs';

const actors = { jeremias: 'Jeremias', yasmin: 'Yasmin' };
const figure = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

export async function dashboardScreen(actor) {
  document.title = 'Painel do casal | Jeremias & Yasmin';
  const root = '/admin/';
  let gifts;
  let draw;
  let busy = false;
  const filter = { search: '', status: '' };

  function drawPanel() {
    if (draw.winner) {
      const { name, code, date: drawnAt, entries, publishedAt, actor: organizer } = draw.winner;
      return `<div class="draw-result"><div><h3>${escape(name)}</h3>
        <strong class="draw-code">${escape(code)}</strong><p>${entries} inscrições · ${actors[organizer]} · ${date(drawnAt)} (Brasília)</p></div></div>
        ${publishedAt ? '<p>Resultado publicado.</p>' : draw.releasedAt !== null ?
        '<button class="button" type="button" data-action="sorteio/publicar">Publicar resultado</button>' : ''}`;
    }
    const entered = draw.invitations.filter(invite => invite.name).length;
    return `<p>Distribua um link individual para cada convidado. ${entered} de ${draw.invitations.length} convites foram usados.</p>
      <form class="invite-form" id="invites">
        <label>Quantidade de convites<input type="number" name="count" min="1" max="100" value="1" required></label>
        <button class="button secondary" type="submit">Gerar links</button>
      </form>
      ${draw.invitations.length ? `<details><summary>Ver links dos convidados</summary>
        <ul class="invite-list">${draw.invitations.map(invite => `<li>
          <span>${escape(invite.name || invite.code)}</span>
          <button class="button secondary small" type="button" data-invite="${escape(invite.token)}">Copiar link</button>
        </li>`).join('')}</ul></details>` : ''}
      <button id="open-draw" class="button" type="button" ${entered && draw.releasedAt !== null ? '' : 'disabled'}>Encerrar inscrições e sortear</button>
      <dialog id="draw-dialog" aria-labelledby="confirm-draw-title">
        <button class="close" type="button" data-close aria-label="Fechar confirmação">×</button>
        <h2 id="confirm-draw-title">Confirmar sorteio</h2>
        <p>As inscrições serão encerradas. Cada uma das ${entered} pessoas inscritas terá uma chance de ganhar o prêmio de ${money(draw.prize)}.</p>
        <form class="form" id="confirm-draw">
          <button class="button" type="submit">Confirmar sorteio</button>
          <p role="alert" hidden></p>
        </form>
      </dialog>`;
  }

  function render(note) {
    const noticesOpen = main.querySelector('.draw-section details')?.open;
    main.innerHTML = `<section class="dashboard" aria-labelledby="admin-title">
      <div class="admin-heading">
        <div><p class="muted">Sessão de ${actors[actor]}</p><h1 id="admin-title">Painel do casal</h1></div>
        <div class="row"><button class="button secondary" type="button" id="reload">Atualizar</button>
          <button class="button secondary" type="button" id="logout">Sair</button></div>
      </div>
      <p id="admin-feedback" class="notice" role="status" hidden></p>
      <dl class="figures">
        ${figure('Cotas disponíveis', gifts.size - gifts.confirmed)}
        ${figure('Cotas confirmadas', gifts.confirmed)}
        ${figure('Presentes confirmados', money(gifts.totals.confirmed))}
        ${figure('Pagamentos devolvidos', money(gifts.totals.refunded))}
      </dl>
      <section class="surface admin-card" aria-labelledby="orders-title">
        <h2 id="orders-title">Pedidos de presente</h2>
        <form class="filters gift-filters" id="filters">
          <label>Nome, cota ou referência<input name="search" type="search" value="${escape(filter.search)}"></label>
          <label>Status<select name="status"><option value="">Todos</option>${Object.entries(statuses).map(([key, text]) =>
          `<option value="${key}" ${filter.status === key ? 'selected' : ''}>${text}</option>`).join('')}</select></label>
        </form>
        <div class="table-scroll" tabindex="0" role="region" aria-labelledby="orders-title">
          <table><thead><tr><th scope="col">Pedido e nome</th><th scope="col">Cotas</th><th scope="col">Valor</th>
            <th scope="col">Status</th><th scope="col">Mercado Pago</th></tr></thead><tbody id="order-rows"></tbody></table>
        </div>
        <p class="muted" id="order-count" aria-live="polite"></p>
      </section>
      <section class="surface admin-card draw-section" aria-labelledby="admin-draw-title">
        <h2 id="admin-draw-title">Sorteio gratuito dos convidados</h2>
        <p>Prêmio de ${money(draw.prize)}</p>
        ${draw.releasedAt === null ?
          `<p>A página de inscrição está oculta. Gere os convites agora e libere o acesso no dia do casamento.</p>
          <button class="button" id="release-draw" type="button">Liberar inscrições</button>` :
          `<p>Inscrições liberadas em ${date(draw.releasedAt)} (Brasília).</p>`}
        ${drawPanel()}
      </section>
    </section>`;
    if (noticesOpen && main.querySelector('.draw-section details')) main.querySelector('.draw-section details').open = true;
    message(main.querySelector('#admin-feedback'), note);
    renderOrders();
  }

  function renderOrders() {
    const search = filter.search.toLowerCase().trim();
    const orders = gifts.orders.filter(order => (!filter.status || order.status === filter.status) &&
      (!search || [order.name, order.ref, list(order.numbers)].some(text => text.toLowerCase().includes(search))));
    main.querySelector('#order-rows').innerHTML = orders.map(order => `<tr>
      <td><strong>${escape(order.name)}</strong><small class="payment-ref">${escape(order.ref)}</small><small>${date(order.createdAt)}</small></td>
      <td>${list(order.numbers)}</td><td class="nowrap">${money(order.amount)}</td>
      <td><span class="status-chip ${order.status}">${statuses[order.status]}</span>
        ${order.confirmedAt ? `<small>${date(order.confirmedAt)} (Brasília)</small>` : ''}</td>
      <td><small class="payment-ref">${order.providerId ? escape(order.providerId) : 'Aguardando emissão'}</small>
        ${order.providerId && ['pending', 'refund_pending', 'review'].includes(order.status)
          ? `<button class="button secondary small" type="button" data-reconcile="${escape(order.providerId)}">Consultar</button>` : ''}</td>
    </tr>`).join('');
    main.querySelector('#order-count').textContent = `${orders.length} ${orders.length === 1 ? 'pedido' : 'pedidos'}`;
  }

  async function refresh(note = '') {
    [gifts, draw] = await Promise.all([api(root + 'presentes'), api(root + 'sorteio')]);
    render(note);
  }

  async function action(path, body, note) {
    if (busy) return;
    busy = true;
    try {
      await api(root + path, body);
      await refresh(note);
    } finally {
      busy = false;
    }
  }

  await refresh();
  main.addEventListener('input', event => {
    if (!event.target.closest('#filters')) return;
    filter[event.target.name] = event.target.value;
    renderOrders();
  });
  main.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.id === 'invites') {
      perform(form, fields => action('sorteio/convites', { count: Number(fields.get('count')) }, 'Links gerados.'),
        main.querySelector('#admin-feedback'));
    }
    if (form.id === 'confirm-draw') {
      perform(form, () => action('sorteio/realizar', {}, 'Sorteio realizado.'));
    }
  });
  main.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    try {
      if (button.id === 'reload') await refresh('Painel atualizado.');
      if (button.id === 'logout') {
        await api(root + 'logout', {});
        location.reload();
      }
      if (button.id === 'open-draw') main.querySelector('#draw-dialog').showModal();
      if (button.id === 'release-draw' && window.confirm('Liberar agora o acesso à página de inscrição?')) {
        await action('sorteio/liberar', {}, 'A página de inscrição foi liberada.');
      }
      if (button.hasAttribute('data-close')) button.closest('dialog').close();
      if (button.dataset.action) await action(button.dataset.action, {}, 'Resultado publicado.');
      if (button.dataset.reconcile) {
        await action('presentes/conciliar', { providerId: button.dataset.reconcile }, 'Pagamento consultado.');
      }
      if (button.dataset.invite) {
        const link = new URL('/sorteio', location.origin);
        link.hash = 'convite=' + button.dataset.invite;
        try {
          await navigator.clipboard.writeText(link.href);
          message(main.querySelector('#admin-feedback'), 'Link do convite copiado.');
        } catch {
          window.prompt('Copie o link do convite', link.href);
        }
      }
    } catch (error) {
      if (error.status === 401) return location.reload();
      message(main.querySelector('#admin-feedback'), error.message, true);
    }
  });
}

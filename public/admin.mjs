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
        <strong class="draw-code">${escape(code)}</strong><p>${entries} ${entries === 1 ? 'convidado' : 'convidados'} · ${actors[organizer]} · ${date(drawnAt)} (Brasília)</p></div></div>
        ${publishedAt ? '<p>Resultado publicado.</p>' :
        '<button class="button" type="button" data-action="sorteio/publicar">Publicar resultado</button>'}`;
    }
    const count = draw.guests.length;
    return `<p>Cole a lista de convidados do casamento. Cada pessoa cadastrada tem uma chance, independentemente dos presentes.</p>
      <form class="form roster-form" id="guest-roster">
        <label>Convidados, um nome por linha<textarea name="names" rows="4" maxlength="5000" autocomplete="off" required></textarea></label>
        <button class="button secondary" type="submit">Adicionar convidados</button>
        <p role="alert" hidden></p>
      </form>
      ${count ? `<details><summary>${count} ${count === 1 ? 'convidado cadastrado' : 'convidados cadastrados'}</summary>
        <ul class="roster-list">${draw.guests.map(name => `<li>${escape(name)}</li>`).join('')}</ul></details>` :
        '<p class="muted">Nenhum convidado cadastrado.</p>'}
      <button id="open-draw" class="button" type="button" ${count ? '' : 'disabled'}>Sortear convidados</button>
      <dialog id="draw-dialog" aria-labelledby="confirm-draw-title">
        <button class="close" type="button" data-close aria-label="Fechar confirmação">×</button>
        <h2 id="confirm-draw-title">Confirmar sorteio</h2>
        <p>O sorteio vai incluir toda a lista de ${count} ${count === 1 ? 'convidado cadastrado' : 'convidados cadastrados'}. Cada pessoa tem uma chance de ganhar ${money(draw.prize)}.</p>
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
    if (form.id === 'guest-roster') {
      perform(form, fields => action('sorteio/convidados', { names: fields.get('names') }, 'Lista de convidados atualizada.'));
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
      if (button.hasAttribute('data-close')) button.closest('dialog').close();
      if (button.dataset.action && window.confirm('Publicar agora o resultado do sorteio?')) {
        await action(button.dataset.action, {}, 'Resultado publicado.');
      }
      if (button.dataset.reconcile) {
        await action('presentes/conciliar', { providerId: button.dataset.reconcile }, 'Pagamento consultado.');
      }
    } catch (error) {
      if (error.status === 401) return location.reload();
      message(main.querySelector('#admin-feedback'), error.message, true);
    }
  });
}

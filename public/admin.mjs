import { api, date, escape, legend, list, main, message, money, pad, perform, statuses, tile } from './ui.mjs';

const actors = { jeremias: 'Jeremias', yasmin: 'Yasmin' };
const events = {
  pending: 'Aguardar confirmação', approved: 'Confirmar pagamento de teste',
  expired: 'Expirar pedido', cancelled: 'Cancelar pedido', refunded: 'Reembolsar pagamento de teste'
};

const figure = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

export async function dashboardScreen(actor) {
  document.title = 'Painel do casal | Rifa de casamento';
  let data = await api('/admin/dashboard');
  let filter = { number: '', ref: '', status: '' };
  let busy = false;
  let notice = '';

  function drawSection() {
    if (data.draw) {
      const draw = data.draw;
      return `<div class="draw-result">
        <span class="winner-number">${pad(draw.winner)}</span>
        <div><h3>Número sorteado</h3><p>${escape(draw.winningOrder.name)}${draw.winningOrder.contact ? ' · ' + escape(draw.winningOrder.contact) : ''}</p>
        <p>${date(draw.drawnAt)} (Brasília) · ${actors[draw.actor]}</p>
        <small>Pedido ${escape(draw.winningOrder.ref)} · ${draw.publishedAt ? 'Resultado publicado' : 'Resultado privado'} ·
          ${draw.prizeStatus === 'simulated' ? 'Entrega simulada registrada' : 'Entrega simulada pendente'}</small></div>
      </div>
      <div class="row">
        <button class="button" type="button" data-draw-action="publish" ${draw.publishedAt ? 'disabled' : ''}>Publicar resultado</button>
        <button class="button secondary" type="button" data-draw-action="prize" ${draw.prizeStatus === 'simulated' ? 'disabled' : ''}>Registrar entrega simulada</button>
      </div>
      <details><summary>Registro do sorteio</summary><p>ID ${escape(draw.id)}</p><p>Elegíveis ${list(draw.eligible)}</p></details>`;
    }
    const reason = data.eligible.length < data.size ? 'O sorteio abre quando os 50 números estiverem pagos e conciliados.' :
      data.reviews.length ? 'Encerre as revisões pendentes para liberar o sorteio.' : 'Os 50 números estão elegíveis.';
    return `<p>${reason}</p>
      <button class="button" type="button" id="open-draw" ${data.canDraw ? '' : 'disabled'}>Realizar sorteio</button>`;
  }

  function reviewSection() {
    if (!data.reviews.length) return '<p>Nenhuma revisão pendente.</p>';
    return data.reviews.map(review => `<article class="review">
      <h3>${review.orderRef ? `Pedido ${escape(review.orderRef)}` : 'Evento sem pedido identificado'}</h3>
      <p>${escape(review.reason)}</p>
      <small>${date(review.createdAt)} · ${escape(review.paymentRef)} · ${money(review.amount)} (${escape(review.currency)})</small>
      <form class="form review-form" data-review="${escape(review.id)}">
        <label>Resolução da revisão<textarea name="note" required minlength="3" maxlength="500" rows="2"></textarea></label>
        <button class="button secondary" type="submit">Encerrar revisão</button>
        <p role="alert" hidden></p>
      </form>
    </article>`).join('');
  }

  function render() {
    main.innerHTML = `<section class="dashboard" aria-labelledby="admin-title">
      <div class="admin-heading">
        <div><p class="muted">Sessão de ${actors[actor]}</p><h1 id="admin-title">Painel do casal</h1></div>
        <div class="row"><button class="button secondary" type="button" id="reload">Atualizar</button>
          <button class="button secondary" type="button" id="logout">Sair</button></div>
      </div>
      <p id="admin-feedback" class="notice" role="status" hidden></p>
      <dl class="figures">
        ${figure('Disponíveis', data.available)}${figure('Reservados', data.reserved)}
        ${figure('Confirmados', `${data.confirmed} de ${data.size}`)}
        ${figure('Bruto confirmado', money(data.gross))}${figure('Taxas conhecidas', money(data.fees))}
        ${figure('Reembolsos', money(data.refunds))}
        ${figure('Confirmado após taxas e reembolsos', money(data.gross - data.fees - data.refunds))}
        ${figure('Projeção em 50 números após o prêmio', money(data.projected))}
      </dl>
      <div class="admin-columns">
        <section class="surface admin-card" aria-labelledby="admin-numbers">
          <h2 id="admin-numbers">Números</h2>${legend()}
          <div class="grid admin-grid">${data.numbers.map(item => tile(item, false, false)).join('')}</div>
        </section>
        <section class="surface admin-card" aria-labelledby="draw-title">
          <h2 id="draw-title">Sorteio</h2>
          <p>Prêmio simulado de ${money(data.prize)} via Pix</p>
          ${drawSection()}
        </section>
      </div>
      <section class="surface admin-card" aria-labelledby="orders-title">
        <h2 id="orders-title">Pedidos</h2>
        <form class="filters" id="filters">
          <label>Número<input name="number" type="number" min="1" max="50" inputmode="numeric" placeholder="Ex.: 12" value="${escape(filter.number)}"></label>
          <label>Referência do pedido<input name="ref" type="search" placeholder="Buscar pedido" value="${escape(filter.ref)}"></label>
          <label>Status<select name="status"><option value="">Todos</option>${Object.entries(statuses).map(([value, label]) =>
            `<option value="${value}" ${value === filter.status ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        </form>
        <div class="table-scroll" tabindex="0" role="region" aria-labelledby="orders-title">
          <table><thead><tr><th scope="col">Pedido</th><th scope="col">Números</th><th scope="col">Nome no pedido</th>
            <th scope="col">Total</th><th scope="col">Status</th><th scope="col">Datas (Brasília)</th>
            <th scope="col">Pagamento de teste</th></tr></thead><tbody id="order-rows"></tbody></table>
        </div>
        <p id="order-count" class="muted" aria-live="polite"></p>
      </section>
      <section class="surface admin-card" aria-labelledby="review-title">
        <h2 id="review-title">Revisão de pagamento</h2>${reviewSection()}
      </section>
      <section class="surface admin-card" aria-labelledby="audit-title">
        <h2 id="audit-title">Atividade recente</h2>
        ${data.audit.length ? `<ul class="audit-list">${data.audit.map(event => `<li><strong>${actors[event.actor]}</strong> ·
          ${escape(event.action)} · ${escape(event.subject)} · ${date(event.createdAt)}
          ${event.detail ? `<div>${escape(events[event.detail] ?? event.detail)}</div>` : ''}</li>`).join('')}</ul>` :
          '<p>Nenhuma ação do casal registrada.</p>'}
      </section>
      <dialog id="draw-dialog" aria-labelledby="confirm-draw-title">
        <button class="close" type="button" aria-label="Fechar confirmação" id="close-draw">×</button>
        <h2 id="confirm-draw-title">Confirmar sorteio</h2>
        <p>Confira os ${data.eligible.length} números elegíveis e o prêmio simulado de ${money(data.prize)}.
          O resultado fica registrado assim que você confirmar.</p>
        <p class="eligible">${list(data.eligible)}</p>
        <form id="confirm-draw" class="form"><button class="button" type="submit">Confirmar e sortear</button>
          <p role="alert" hidden></p></form>
      </dialog>
    </section>`;
    message(main.querySelector('#admin-feedback'), notice);
    renderOrders();
  }

  function renderOrders() {
    const orders = data.orders.filter(item => (!filter.number || item.numbers.includes(Number(filter.number))) &&
      (!filter.ref || item.ref.toLowerCase().includes(filter.ref.trim().toLowerCase())) &&
      (!filter.status || item.status === filter.status));
    main.querySelector('#order-rows').innerHTML = orders.map(order => `<tr>
      <td><strong>${escape(order.ref)}</strong></td><td>${list(order.numbers)}</td>
      <td>${escape(order.name)}${order.contact ? `<small>${escape(order.contact)}</small>` : ''}</td>
      <td class="nowrap">${money(order.amount)}</td><td><span class="status-chip ${order.status}">${statuses[order.status]}</span></td>
      <td class="nowrap">Criado ${date(order.createdAt)}<small>${order.confirmedAt ? 'Confirmado ' + date(order.confirmedAt) :
        'Fim da reserva ' + date(order.expiresAt)}</small></td>
      <td><small class="payment-ref">${escape(order.paymentRef)}</small>
        <form class="simulate" data-order="${escape(order.ref)}">
          <select name="status" aria-label="Evento de teste do pedido ${escape(order.ref)}" required>
            ${Object.entries(events).map(([key, label]) => `<option value="${key}" ${key === suggestion(order.status) ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <button class="button secondary small" type="submit">Simular</button>
        </form></td>
      </tr>`).join('');
    main.querySelector('#order-count').textContent = `${orders.length} ${orders.length === 1 ? 'pedido' : 'pedidos'}`;
  }

  function suggestion(status) {
    return status === 'approved' ? 'refunded' : 'approved';
  }

  async function refresh(text = '') {
    data = await api('/admin/dashboard');
    notice = text;
    render();
  }

  async function mutate(path, body, text, feedback = main.querySelector('#admin-feedback')) {
    if (busy) return;
    busy = true;
    try {
      await api('/admin/' + path, body);
      await refresh(text);
    } catch (error) {
      if (error.status === 401) return location.reload();
      message(feedback, error.message, true);
    } finally {
      busy = false;
    }
  }

  render();
  main.addEventListener('input', event => {
    const form = event.target.closest('#filters');
    if (form) {
      filter = Object.fromEntries(new FormData(form));
      renderOrders();
    }
  });
  main.addEventListener('submit', event => {
    const form = event.target;
    event.preventDefault();
    if (form.dataset.order) {
      perform(form, fields => mutate('simulate', { ref: form.dataset.order, status: fields.get('status') },
        'Evento de pagamento de teste registrado.'), main.querySelector('#admin-feedback'));
    } else if (form.dataset.review) {
      perform(form, fields => mutate('reviews', { id: form.dataset.review, note: fields.get('note') },
        'A revisão foi encerrada e registrada na atividade.'));
    } else if (form.id === 'confirm-draw') {
      perform(form, () => mutate('draw', {}, 'Sorteio realizado. O resultado está pronto para publicar.', form.querySelector('[role="alert"]')));
    }
  });
  main.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    try {
      if (button.id === 'reload') await refresh('Painel atualizado.');
      if (button.id === 'logout') {
        await api('/admin/logout', {});
        location.reload();
      }
      if (button.id === 'open-draw') main.querySelector('#draw-dialog').showModal();
      if (button.id === 'close-draw') main.querySelector('#draw-dialog').close();
      if (button.dataset.drawAction) {
        await mutate(button.dataset.drawAction, {}, button.dataset.drawAction === 'publish' ?
          'Resultado publicado na página da rifa.' : 'Entrega simulada registrada.');
      }
    } catch (error) {
      if (error.status === 401) return location.reload();
      message(main.querySelector('#admin-feedback'), error.message, true);
    }
  });
}

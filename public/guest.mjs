import { api, date, escape, legend, list, main, message, money, perform, showError, statuses, tile } from './ui.mjs';

export async function campaignScreen() {
  document.title = 'Presentes de casamento | Jeremias & Yasmin';
  let campaign = await api('/presentes');
  const selected = new Set();
  let requestKey = '';
  let requestValues = '';
  main.innerHTML = `<section class="hero" aria-labelledby="hero-title">
    <div class="hero-copy">
      <h1 id="hero-title">Presentes de <span class="title-break">casamento<span class="title-dot">.</span></span></h1>
      <p>Escolha uma ou mais cotas para presentear Jeremias e Yasmin pelo Pix.</p>
      <div class="row hero-actions">
        <a class="button" href="#numeros">Escolher minhas cotas <span aria-hidden="true">↓</span></a>
        <a class="hero-draw-link" href="/sorteio">Rifa gratuita no casamento</a>
      </div>
    </div>
    <div class="hero-art" aria-hidden="true">
      <div class="photo-arch"><img src="/brand/monograma-principal.svg" alt=""></div>
      <img class="hero-leaves" src="/brand/folhagem-oficial.webp" alt="">
    </div>
  </section>
  <section class="campaign-strip gift-strip" aria-label="Valor e disponibilidade dos presentes">
    <div><span>Por cota</span><strong>${money(campaign.unit)}</strong></div>
    <div class="progress-wrap">
      <span id="progress-text"></span><progress id="progress" aria-labelledby="progress-text" max="${campaign.size}"></progress>
    </div>
  </section>
  <section class="numbers-section" id="numeros" aria-labelledby="numbers-title">
    <div class="section-title"><h2 id="numbers-title">Escolha seus presentes</h2><p>Você pode incluir várias cotas no mesmo Pix.</p></div>
    <p class="notice" id="campaign-notice" role="status" hidden></p>
    <div class="number-layout">
      <div>
        ${legend()}
        <p class="notice" id="grid-feedback" role="status" hidden></p>
        <div id="grid" class="grid" aria-label="Números de 01 a 50"></div>
      </div>
      <aside class="selection surface" aria-label="Resumo da seleção">
        <div><h3>Sua seleção</h3><p id="selection-list" aria-live="polite"></p></div>
        <div class="selection-total"><span>Subtotal</span><strong id="subtotal"></strong></div>
        <button class="button" id="checkout-trigger" type="button">Continuar para o Pix</button>
      </aside>
    </div>
  </section>
  <section class="how" id="como-funciona" aria-labelledby="how-title">
    <h2 id="how-title">Como funciona</h2>
    <ol>
      <li><h3>Escolha suas cotas</h3><p>Selecione as disponíveis entre 01 e 50.</p></li>
      <li><h3>Pague pelo Pix</h3><p>Use o QR Code, o código Pix Copia e Cola ou abra o link do Mercado Pago.</p></li>
      <li><h3>Acompanhe o pedido</h3><p>A confirmação do Pix registra as cotas em seu nome. Se uma delas já tiver sido atribuída, o site solicita a devolução integral do seu pedido.</p></li>
    </ol>
    <div class="wedding-draw">
      <div>
        <h3>Rifa no dia do casamento</h3>
        <p>Todos os convidados podem participar gratuitamente, com uma chance por pessoa. Use o convite enviado pelo casal para se inscrever e acompanhe o resultado na página da rifa.</p>
      </div>
      <a class="button secondary" href="/sorteio">Acessar a rifa gratuita</a>
    </div>
  </section>
  <dialog id="checkout" aria-labelledby="checkout-title">
    <button class="close" type="button" aria-label="Fechar checkout" data-close>×</button>
    <h2 id="checkout-title">Dados do presente</h2>
    <div id="checkout-summary" class="checkout-summary"></div>
    <p class="notice">As cotas são atribuídas após a confirmação do Pix. Se uma delas já tiver sido atribuída, o site solicita a devolução integral pelo Mercado Pago.</p>
    <form id="checkout-form" class="form">
      <label>Nome no pedido<input name="name" type="text" required minlength="2" maxlength="100" autocomplete="name"></label>
      <label>E-mail do pagador<input name="email" type="email" required maxlength="150" autocomplete="email"
        aria-describedby="payment-email"></label>
      <small id="payment-email">O Mercado Pago usa esse e-mail para emitir a cobrança.</small>
      <p role="alert" hidden></p>
      <button type="submit" class="button">Gerar Pix</button>
      <a href="#como-funciona" data-close>Como funciona</a>
    </form>
  </dialog>`;

  const grid = main.querySelector('#grid');
  const checkout = main.querySelector('#checkout');
  const feedback = main.querySelector('#grid-feedback');
  const trigger = main.querySelector('#checkout-trigger');
  const numbers = () => [...selected].sort((a, b) => a - b);
  let rendered = '';
  let submitting = false;

  function render() {
    const gridMarkup = campaign.numbers.map(item => tile(item, selected.has(item.number))).join('');
    if (gridMarkup !== rendered) {
      const focused = document.activeElement?.dataset.number;
      grid.innerHTML = gridMarkup;
      if (focused) {
        const current = grid.querySelector(`[data-number="${focused}"]`);
        (current?.disabled ? grid.querySelector('button:not(:disabled)') : current)?.focus({ preventScroll: true });
      }
      rendered = gridMarkup;
    }
    main.querySelector('#progress-text').textContent = `${campaign.confirmed} de ${campaign.size} cotas confirmadas`;
    main.querySelector('#progress').value = campaign.confirmed;
    const count = selected.size;
    const labels = count ? `${count} ${count === 1 ? 'cota' : 'cotas'} · ${list(numbers())}` : 'Nenhuma cota selecionada';
    const selectionLabel = main.querySelector('#selection-list');
    if (selectionLabel.textContent !== labels) selectionLabel.textContent = labels;
    main.querySelector('.selection').classList.toggle('has-numbers', count > 0);
    main.querySelector('#subtotal').textContent = money(count * campaign.unit);
    trigger.disabled = !count || !campaign.paymentReady;
    message(main.querySelector('#campaign-notice'), !campaign.paymentReady ? 'Os pagamentos ainda estão sendo configurados.' :
      campaign.confirmed === campaign.size ? 'Todas as cotas foram confirmadas. Obrigado pelos presentes!' : '');
  }

  let latestRequest = 0;
  async function refresh() {
    const request = ++latestRequest;
    const current = await api('/presentes');
    if (request !== latestRequest) return;
    campaign = current;
    const changed = current.numbers.filter(item => item.state !== 'available' && selected.has(item.number));
    for (const item of changed) selected.delete(item.number);
    if (changed.length) {
      message(feedback, `Os números ${list(changed.map(item => item.number))} mudaram de disponibilidade. Revise a seleção.`, true);
      if (checkout.open && !submitting) checkout.close();
    }
    render();
  }

  render();
  grid.addEventListener('click', event => {
    const button = event.target.closest('button[data-number]');
    if (!button || button.disabled) return;
    const number = Number(button.dataset.number);
    if (selected.has(number)) selected.delete(number);
    else selected.add(number);
    message(feedback);
    render();
  });
  trigger.addEventListener('click', () => {
    main.querySelector('#checkout-summary').innerHTML = `<span>Números <strong>${list(numbers())}</strong></span>
      <span>Total <strong>${money(selected.size * campaign.unit)}</strong></span>`;
    message(checkout.querySelector('[role="alert"]'));
    checkout.showModal();
  });
  checkout.querySelectorAll('[data-close]').forEach(element => element.addEventListener('click', () => checkout.close()));
  checkout.addEventListener('cancel', event => {
    if (submitting) event.preventDefault();
  });
  checkout.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    perform(form, async fields => {
      const input = { ...Object.fromEntries(fields), numbers: numbers() };
      const values = JSON.stringify(input);
      if (values !== requestValues) {
        requestValues = values;
        requestKey = crypto.randomUUID();
      }
      submitting = true;
      try {
        const { token } = await api('/presentes/pedidos', { ...input, key: requestKey });
        location.assign('/pedido/' + token);
      } catch (error) {
        if (error.status !== 409) throw error;
        const conflicts = error.conflicts ?? [];
        for (const number of conflicts) selected.delete(number);
        checkout.close();
        render();
        message(feedback, conflicts.length ? `Os números ${list(conflicts)} ficaram indisponíveis. Revise a seleção.` : error.message, true);
        try { await refresh(); } catch { /* The next refresh will retry. */ }
      } finally {
        submitting = false;
      }
    });
  });
  setInterval(() => {
    if (!document.hidden && !submitting) refresh().catch(() => {});
  }, 5000);
}

export async function orderScreen(token) {
  document.title = 'Meu presente | Jeremias & Yasmin';
  const path = '/presentes/pedidos/' + encodeURIComponent(token);
  let previousView = '';
  let loading = false;
  async function refresh() {
    if (loading) return;
    loading = true;
    let order;
    try { order = await api(path); } finally { loading = false; }
    const view = JSON.stringify(order);
    if (view === previousView) return;
    previousView = view;
    const payment = order.payment;
    const approved = order.status === 'confirmed';
    main.innerHTML = `<section class="receipt surface" aria-labelledby="order-title">
      <img class="receipt-mark" src="/brand/concha-oficial.svg" alt="" width="40" height="39">
      <h1 id="order-title">${approved ? 'Presente confirmado' : payment ? 'Pague pelo Pix' : 'Seu presente'}</h1>
      <p role="status" class="status-chip ${order.status}">${statuses[order.status]}</p>
      <dl class="receipt-data">
        <div><dt>Referência do pedido</dt><dd class="order-code">${escape(order.ref)}</dd></div>
        <div><dt>Nome no pedido</dt><dd>${escape(order.name)}</dd></div>
        <div><dt>${approved ? 'Cotas confirmadas' : 'Cotas do pedido'}</dt><dd>${list(order.numbers)}</dd></div>
        <div><dt>Total</dt><dd>${money(order.amount)}</dd></div>
        ${approved ? `<div><dt>Confirmação (Brasília)</dt><dd>${date(order.confirmedAt)}</dd></div>` : ''}
      </dl>
      ${payment ? `<div class="pix-block">
        ${payment.qr ? `<img src="/api${path}/qr" width="144" height="144" alt="QR Code do Pix deste pedido">` : ''}
        <div>
          <a class="button" href="${escape(payment.url)}" target="_blank" rel="noopener noreferrer">Abrir no Mercado Pago</a>
          <label class="code-label">Pix Copia e Cola<input id="pix-code" readonly value="${escape(payment.code)}"></label>
          <button class="button secondary" id="copy" type="button">Copiar código Pix</button>
          <p id="copy-status" role="status" hidden></p>
        </div></div>` : ''}
      <p class="muted">Guarde este link privado para acompanhar o pedido.</p>
      <a class="button secondary" href="/">Voltar aos presentes</a>
    </section>`;
    if (payment) {
      main.querySelector('#copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(payment.code);
          message(main.querySelector('#copy-status'), 'Código Pix copiado.');
        } catch {
          main.querySelector('#pix-code').select();
          message(main.querySelector('#copy-status'), 'Selecione e copie o código Pix.');
        }
      });
    }
  }
  await refresh();
  const poll = setInterval(() => {
    if (!document.hidden) refresh().catch(error => {
      if (error.status === 404) {
        clearInterval(poll);
        showError(error);
      }
    });
  }, 9000);
}

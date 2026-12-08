import { api, date, escape, legend, list, main, message, money, pad, perform, showError, statuses, tile } from './ui.mjs';

const closedMessage = 'Todos os números foram confirmados. Aguarde o sorteio.';

export async function campaignScreen() {
  document.title = 'Rifa de casamento | Jeremias & Yasmin';
  let campaign = await api('/campaign');
  const selected = new Set();
  let requestKey = '';
  let requestValues = '';
  main.innerHTML = `<section class="hero" aria-labelledby="hero-title">
    <div class="hero-copy">
      <h1 id="hero-title">Rifa de <span class="title-break">casamento<span class="title-dot">.</span></span></h1>
      <p>Selecione os números disponíveis e continue para o Pix de teste.</p>
      <a class="button" id="hero-cta" href="#numeros">Escolher meus números <span aria-hidden="true">↓</span></a>
    </div>
    <div class="hero-art" aria-hidden="true">
      <div class="photo-arch"><img src="/brand/monograma-principal.svg" alt=""></div>
      <img class="hero-leaves" src="/brand/folhagem-oficial.webp" alt="">
    </div>
  </section>
  <section class="campaign-strip" aria-label="Valores e progresso da rifa">
    <div><span>Por número</span><strong>${money(campaign.unit)}</strong></div>
    <div><span>Prêmio simulado via Pix</span><strong>${money(campaign.prize)}</strong></div>
    <div class="progress-wrap">
      <span id="progress-text"></span><progress id="progress" aria-labelledby="progress-text" max="${campaign.size}"></progress>
    </div>
  </section>
  <section class="numbers-section" id="numeros" aria-labelledby="numbers-title">
    <div class="section-title"><h2 id="numbers-title">Escolha seus números</h2><p>Você pode reservar quantos quiser em um único pedido de teste.</p></div>
    <div id="public-result" hidden></div>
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
      <li><h3>Escolha seus números</h3><p>Selecione os favoritos entre 01 e 50. O pedido reúne todos em um só total.</p></li>
      <li><h3>Registre seu pedido</h3><p>Informe um nome fictício e gere o Pix de teste. O casal confirma o pagamento pelo painel durante a reserva.</p></li>
      <li><h3>Acompanhe o sorteio</h3><p>Com os 50 números confirmados, o casal realiza um único sorteio e publica o resultado aqui.</p></li>
    </ol>
  </section>
  <dialog id="checkout" aria-labelledby="checkout-title">
    <button class="close" type="button" aria-label="Fechar checkout" data-close>×</button>
    <h2 id="checkout-title">Informe seu nome</h2>
    <div id="checkout-summary" class="checkout-summary"></div>
    <p class="notice">O pedido fica registrado em seu nome ao gerar o Pix de teste.</p>
    <form id="checkout-form" class="form">
      <label>Nome no pedido<input name="name" type="text" required minlength="2" maxlength="100"
        autocomplete="off" placeholder="Ex.: Ana Exemplo" aria-describedby="name-hint"></label>
      <small id="name-hint">Use um nome fictício nesta demonstração.</small>
      <p role="alert" hidden></p>
      <button type="submit" class="button">Gerar Pix de teste</button>
      <a href="#como-funciona" data-close>Como funciona</a>
    </form>
  </dialog>`;

  const grid = main.querySelector('#grid');
  const checkout = main.querySelector('#checkout');
  const feedback = main.querySelector('#grid-feedback');
  const trigger = main.querySelector('#checkout-trigger');
  const numbers = () => [...selected].sort((a, b) => a - b);
  let rendered = '';
  let resultMarkup = '';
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
    main.querySelector('#progress-text').textContent = `${campaign.confirmed} de ${campaign.size} números confirmados`;
    main.querySelector('#progress').value = campaign.confirmed;
    const count = selected.size;
    const labels = count ? `${count} ${count === 1 ? 'número' : 'números'} · ${list(numbers())}` : 'Nenhum número selecionado';
    const selectionLabel = main.querySelector('#selection-list');
    if (selectionLabel.textContent !== labels) selectionLabel.textContent = labels;
    main.querySelector('.selection').classList.toggle('has-numbers', count > 0);
    main.querySelector('#subtotal').textContent = money(count * campaign.unit);
    trigger.disabled = !count || campaign.closed;
    const panel = main.querySelector('#public-result');
    panel.hidden = !campaign.closed;
    const markup = campaign.result ? `<div class="winner-public"><span class="winner-number">${pad(campaign.result.winner)}</span>
      <div><h3>Número sorteado</h3><p>Sorteio realizado em ${date(campaign.result.drawnAt)} (Brasília).</p></div></div>` :
      `<p class="notice">${closedMessage}</p>`;
    if (markup !== resultMarkup) {
      panel.innerHTML = markup;
      resultMarkup = markup;
    }
    main.querySelector('#hero-cta').innerHTML = (campaign.result ? 'Ver resultado' : campaign.closed ? 'Acompanhar sorteio' : 'Escolher meus números') +
      ' <span aria-hidden="true">↓</span>';
  }

  let latestRequest = 0;
  async function refresh() {
    const request = ++latestRequest;
    const current = await api('/campaign');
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
        const { token } = await api('/orders', { ...input, key: requestKey });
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

function drawTestPattern(canvas, key) {
  const context = canvas.getContext('2d');
  if (!context) return;
  let seed = [...key].reduce((value, char) => Math.imul(value, 31) + char.charCodeAt(0), 5);
  context.fillStyle = '#f8f8f3';
  context.fillRect(0, 0, 144, 144);
  context.fillStyle = '#354b3f';
  for (let y = 0; y < 22; y++) {
    for (let x = 0; x < 22; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      if (seed > 2080000000) context.fillRect(6 + x * 6, 6 + y * 6, 6, 6);
    }
  }
  context.fillStyle = '#f8f8f3';
  context.fillRect(0, 60, 144, 24);
  context.fillStyle = '#354b3f';
  context.font = 'bold 13px sans-serif';
  context.textAlign = 'center';
  context.fillText('PIX DE TESTE', 72, 77);
}

export async function orderScreen(token) {
  document.title = 'Meu pedido | Rifa de casamento';
  let previousStatus;
  let delta = 0;
  let expiresAt = 0;
  function countdown() {
    const timer = main.querySelector('#timer');
    if (!timer) return;
    const seconds = Math.max(0, Math.ceil((expiresAt - (Date.now() + delta)) / 1000));
    timer.textContent = `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
  }
  async function refresh() {
    const [order, campaign] = await Promise.all([api('/orders/' + token), api('/campaign')]);
    delta = campaign.serverNow - Date.now();
    expiresAt = order.expiresAt;
    if (previousStatus === order.status) return countdown();
    previousStatus = order.status;
    const pending = order.status === 'pending';
    const approved = order.status === 'approved';
    main.innerHTML = `<section class="receipt surface" aria-labelledby="order-title">
      <img class="receipt-mark" src="/brand/concha-oficial.svg" alt="" width="40" height="39">
      <h1 id="order-title">${approved ? 'Comprovante de teste' : pending ? 'Pix de teste' : 'Seu pedido'}</h1>
      <p role="status" class="status-chip ${order.status}">${statuses[order.status]}</p>
      <dl class="receipt-data">
        <div><dt>Referência do pedido</dt><dd class="order-code">${escape(order.ref)}</dd></div>
        <div><dt>Nome no pedido</dt><dd>${escape(order.name)}</dd></div>
        <div><dt>${approved ? 'Números confirmados' : 'Números do pedido'}</dt><dd>${list(order.numbers)}</dd></div>
        <div><dt>Total</dt><dd>${money(order.amount)}</dd></div>
        ${approved ? `<div><dt>Confirmação (Brasília)</dt><dd>${date(order.confirmedAt)}</dd></div>` : ''}
        ${pending ? '<div><dt>Tempo restante</dt><dd id="timer" aria-label="Minutos e segundos restantes"></dd></div>' : ''}
      </dl>
      ${pending ? `<div class="pix-block">
        <canvas id="test-qr" width="144" height="144" aria-label="Ilustração de QR simulado, inválido em aplicativos bancários" role="img"></canvas>
        <div><p>QR simulado. Este código é inválido em aplicativos bancários.</p>
          <label class="code-label">Código Pix de teste<input id="test-code" readonly value="${escape(order.testCode)}"></label>
          <button class="button" id="copy" type="button">Copiar código Pix de teste</button>
          <p id="copy-status" role="status" hidden></p>
        </div></div>` : ''}
      <p class="muted">Guarde este link privado para acompanhar o pedido.</p>
      <a class="button secondary" href="/">Voltar à rifa</a>
    </section>`;
    if (pending) {
      drawTestPattern(main.querySelector('canvas'), order.paymentRef);
      main.querySelector('#copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(order.testCode);
          message(main.querySelector('#copy-status'), 'Código de teste copiado.');
        } catch {
          main.querySelector('#test-code').select();
          message(main.querySelector('#copy-status'), 'Selecione e copie o código de teste.');
        }
      });
    }
    countdown();
  }
  await refresh();
  setInterval(countdown, 1000);
  const poll = setInterval(() => refresh().catch(error => {
    if (error.status === 401 || error.status === 404) {
      clearInterval(poll);
      showError(error);
    }
  }), 4000);
}

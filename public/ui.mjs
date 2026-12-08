export const main = document.querySelector('main');
export const money = cents => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
export const date = stamp => stamp === null || stamp === undefined ? '—' : new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo'
}).format(stamp);
export const pad = number => String(number).padStart(2, '0');
export const list = numbers => numbers.map(pad).join(', ');
export const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const states = {
  available: ['Disponível', '○'], selected: ['Selecionado', '✓'],
  confirmed: ['Confirmado', '●']
};
export const statuses = {
  creating: 'Preparando Pix', pending: 'Aguardando pagamento', confirmed: 'Pix confirmado',
  closed: 'Pagamento encerrado', review: 'Pagamento em análise',
  refund_pending: 'Cota indisponível · devolução em andamento', refunded: 'Pagamento devolvido'
};

export async function api(path, body) {
  const response = await fetch('/api' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const value = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.message), { status: response.status, conflicts: value.conflicts });
  return value;
}

export function message(target, text = '', failure = false) {
  if (!target) return;
  target.textContent = text;
  target.classList.toggle('error', failure);
  target.hidden = !text;
}

export async function perform(form, action, feedback = form.querySelector('[role="alert"]')) {
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  message(feedback);
  try {
    await action(new FormData(form));
  } catch (error) {
    message(feedback, error.message, true);
  } finally {
    button.disabled = false;
  }
}

export function tile(item, selected = false, interactive = true) {
  const state = selected ? 'selected' : item.state;
  const [label, icon] = states[state];
  const content = `<span>${pad(item.number)}</span><small aria-hidden="true">${icon}</small>`;
  const props = `class="tile ${state}" aria-label="Número ${pad(item.number)}, ${label.toLowerCase()}"`;
  if (!interactive) return `<span ${props}>${content}</span>`;
  return `<button type="button" ${props} data-number="${item.number}" aria-pressed="${selected}"
    ${item.state === 'available' ? '' : 'disabled'}>${content}</button>`;
}

export function legend() {
  return `<ul class="legend" aria-label="Legenda dos números">${Object.entries(states).map(([key, [label, icon]]) =>
    `<li><span class="key ${key}" aria-hidden="true">${icon}</span>${label}</li>`).join('')}</ul>`;
}

export function adminLogin() {
  document.title = 'Painel do casal | Jeremias & Yasmin';
  main.innerHTML = `<section class="login-layout" aria-labelledby="login-title">
    <div class="login-copy">
      <img src="/brand/concha-oficial.svg" alt="" width="40" height="36">
      <h1 id="login-title">Painel do casal</h1>
      <p>Entre com seu acesso individual para acompanhar os presentes e gerenciar os convites do sorteio.</p>
    </div>
    <form class="surface form" id="login">
      <label>Quem está entrando?
        <select name="user" required autocomplete="username"><option value="">Escolher conta</option>
        <option value="jeremias">Jeremias</option><option value="yasmin">Yasmin</option></select></label>
      <label>Senha individual
        <input name="password" type="password" required maxlength="160" autocomplete="current-password"></label>
      <button type="submit" class="button">Entrar no painel</button>
      <p role="alert" hidden></p>
    </form>
  </section>`;
  main.querySelector('#login').addEventListener('submit', event => {
    event.preventDefault();
    perform(event.currentTarget, async fields => {
      await api('/admin/login', Object.fromEntries(fields));
      location.reload();
    });
  });
}

export function showError(error) {
  main.innerHTML = `<section class="surface receipt"><h1>Algo deu errado</h1>
    <p role="alert">${escape(error.message)}</p><a class="button" href="/">Voltar aos presentes</a></section>`;
}

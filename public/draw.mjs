import { api, date, escape, main, money, perform } from './ui.mjs';

export async function drawScreen() {
  document.title = 'Rifa gratuita do casamento | Jeremias & Yasmin';
  const data = await api('/sorteio');
  const code = new URLSearchParams(location.hash.slice(1)).get('convite') ?? '';
  main.innerHTML = `<section class="receipt surface" aria-labelledby="draw-title">
    <img class="receipt-mark" src="/brand/concha-oficial.svg" alt="" width="40" height="39">
    <h1 id="draw-title">Rifa gratuita do casamento</h1>
    <p class="muted">O sorteio acontece no dia do casamento. Cada convidado pode participar uma vez com o convite enviado pelo casal.</p>
    <p class="notice">Prêmio de ${money(data.prize)}. Os presentes do casamento são independentes desta dinâmica.</p>
    ${data.result ? `<div class="winner-public"><div><h3>Código sorteado</h3>
      <strong class="draw-code">${escape(data.result.code)}</strong><p>${date(data.result.date)} (Brasília)</p></div></div>`
      : data.closed ? '<p class="notice">As inscrições foram encerradas. Aguarde a publicação do resultado.</p>' :
      `<form class="form" id="draw-entry">
        ${code ? `<input name="code" type="hidden" value="${escape(code)}">` :
          '<label>Código do convite<input name="code" type="text" required maxlength="100" autocomplete="off"></label>'}
        <label>Seu nome<input name="name" type="text" required minlength="2" maxlength="100" autocomplete="name"></label>
        <button type="submit" class="button">Confirmar inscrição gratuita</button>
        <p role="alert" hidden></p>
      </form>`}
    <p class="notice" id="entry-success" role="status" hidden></p>
  </section>`;
  main.querySelector('#draw-entry')?.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    perform(form, async fields => {
      const entry = await api('/sorteio/inscricao', Object.fromEntries(fields));
      const success = main.querySelector('#entry-success');
      success.innerHTML = `Inscrição confirmada. Guarde este código para conferir o resultado.
        <strong class="draw-code">${escape(entry.code)}</strong>`;
      success.hidden = false;
      form.hidden = true;
    });
  });
}

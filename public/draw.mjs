import { date, escape, main, money } from './ui.mjs';

export function drawScreen(data) {
  document.title = 'Rifa gratuita do casamento | Jeremias & Yasmin';
  main.innerHTML = `<section class="receipt surface" aria-labelledby="draw-title">
    <img class="receipt-mark" src="/brand/concha-oficial.svg" alt="" width="40" height="39">
    <h1 id="draw-title">Rifa gratuita do casamento</h1>
    <p class="muted">O casal realiza o sorteio no dia do casamento entre os convidados cadastrados.</p>
    <p class="notice">Prêmio de ${money(data.prize)}. Os presentes do casamento são independentes desta dinâmica.</p>
    ${data.result ? `<div class="winner-public"><div><h3>Código sorteado</h3>
      <strong class="draw-code">${escape(data.result.code)}</strong><p>${date(data.result.date)} (Brasília)</p></div></div>`
      : '<p>Aguarde a publicação do resultado pelo casal.</p>'}
  </section>`;
}

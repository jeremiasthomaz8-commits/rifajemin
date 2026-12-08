import { adminLogin, api, showError } from './ui.mjs';
import { campaignScreen, orderScreen } from './guest.mjs';

try {
  if (location.pathname === '/painel') {
    const session = await api('/session');
    if (session.actor) {
      const { dashboardScreen } = await import('./admin.mjs');
      await dashboardScreen(session.actor);
    } else adminLogin();
  } else if (location.pathname.startsWith('/pedido/')) {
    await orderScreen(location.pathname.split('/').pop());
  } else if (location.pathname === '/sorteio') {
    const data = await api('/sorteio');
    const { drawScreen } = await import('./draw.mjs');
    drawScreen(data);
  } else {
    await campaignScreen();
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
} catch (error) {
  showError(error);
}

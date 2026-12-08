import { adminLogin, api, showError } from './ui.mjs';
import { campaignScreen, orderScreen } from './guest.mjs';
import { dashboardScreen } from './admin.mjs';
import { drawScreen } from './draw.mjs';

try {
  if (location.pathname === '/painel') {
    const session = await api('/session');
    if (session.actor) await dashboardScreen(session.actor);
    else adminLogin();
  } else if (location.pathname.startsWith('/pedido/')) {
    await orderScreen(location.pathname.split('/').pop());
  } else if (location.pathname === '/sorteio') {
    await drawScreen();
  } else {
    await campaignScreen();
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
} catch (error) {
  showError(error);
}

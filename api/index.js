import { makeApi, json } from '../api-handler.mjs';
import { makeBlobStore } from '../blob-store.mjs';
import { hashCredential } from '../setup.mjs';

let handle;

export default {
  fetch(request) {
    if (!handle) {
      const { BLOB_READ_WRITE_TOKEN: token, RIFA_SECRET: secret, RIFA_ADMIN_PASSWORD: password } = process.env;
      const hold = Number(process.env.RIFA_HOLD_MINUTES ?? '30');
      if (!token || !secret || secret.length < 32 || !password || password.length < 8 || password.length > 160 ||
          !Number.isInteger(hold) || hold < 1 || hold > 120) {
        return json({ message: 'Demonstração em configuração.' }, 503);
      }
      const credential = hashCredential(password);
      handle = makeApi({ secure: true, config: { admins: { jeremias: credential, yasmin: credential } },
        accessStore: makeBlobStore({ token, secret, holdMs: hold * 60_000 }) });
    }
    const url = new URL(request.url);
    const route = url.searchParams.get('route');
    const path = ['/api/index', '/api'].includes(url.pathname) && route ? '/api/' + route : url.pathname;
    const client = request.headers.get('x-vercel-forwarded-for') ?? 'vercel';
    return handle(request, { path, client });
  }
};

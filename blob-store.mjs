import { BlobPreconditionFailedError, get, head, put } from '@vercel/blob';
import { DemoError, openStore } from './store.mjs';

const path = 'rifajemin/campaign.sqlite';

export function makeBlobStore({ token, secret, holdMs, blob = { get, head, put } }) {
  const options = { access: 'private', token };
  return async function accessStore(work) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const previous = await blob.get(path, { ...options, useCache: false });
      const snapshot = previous && Buffer.from(await new Response(previous.stream).arrayBuffer());
      const store = openStore({ snapshot, secret, holdMs });
      let result;
      let next;
      try {
        result = work(store);
        if (store.changes()) next = store.snapshot();
      } finally {
        store.close();
      }
      if (!next) return result;
      const etag = previous?.blob.etag;
      if (previous && !etag) throw new Error('Versão do banco de dados indisponível.');
      try {
        await blob.put(path, next, { ...options, allowOverwrite: Boolean(etag), ifMatch: etag,
          addRandomSuffix: false, contentType: 'application/vnd.sqlite3' });
        return result;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) continue;
        if (!previous && await blob.head(path, { token }).catch(() => null)) continue;
        throw error;
      }
    }
    throw new DemoError(503, 'A rifa recebeu pedidos simultâneos. Tente novamente.');
  };
}

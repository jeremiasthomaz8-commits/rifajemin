import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';

const folder = new URL('./.demo/', import.meta.url);
const configPath = new URL('config.json', folder);
const accessPath = new URL('acessos.txt', folder);
const dbPath = new URL('rifa.sqlite', folder);

export function hashCredential(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, 32).toString('hex') };
}

export function loadConfig() {
  return JSON.parse(readFileSync(configPath, 'utf8'));
}

export function databasePath() {
  return fileURLToPath(dbPath);
}

function setup() {
  if (existsSync(configPath)) {
    console.log('A demonstração já está configurada. Consulte .demo/acessos.txt.');
    return;
  }
  mkdirSync(folder, { recursive: true });
  const makeCode = () => randomBytes(12).toString('base64url');
  const codes = { jeremias: makeCode(), yasmin: makeCode() };
  const config = {
    secret: randomBytes(32).toString('hex'),
    admins: { jeremias: hashCredential(codes.jeremias), yasmin: hashCredential(codes.yasmin) },
    recipientContext: { name: 'Jeremias Thomaz', institution: 'Mercado Pago' }
  };
  const store = openStore({ path: databasePath(), secret: config.secret });
  try {
    if (process.argv.includes('--exemplo')) store.seed();
  } finally {
    store.close();
  }
  writeFileSync(accessPath, `Demonstração local em http://127.0.0.1:4173/

Painel em http://127.0.0.1:4173/painel
Jeremias (jeremias): ${codes.jeremias}
Yasmin (yasmin): ${codes.yasmin}
`, { mode: 0o600, flag: 'wx' });
  writeFileSync(configPath, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
  console.log('Demonstração configurada. Os acessos individuais estão em .demo/acessos.txt.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) setup();

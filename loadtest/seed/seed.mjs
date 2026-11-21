#!/usr/bin/env node
// Seed de datos para las pruebas de carga.
//
// Corre contra el backend de QA. En el host de QA el puerto queda publicado
// solo en loopback: 127.0.0.1:9091
//
//   node seed.mjs                       # registra 200 FREE + 30 PREMIUM
//   node seed.mjs --topics              # genera 1 tópico por usuario
//   node seed.mjs --topics --topics-per-user 2
//
// Los usuarios se llaman qa-load-0001..N y qa-prem-0001..N, con la misma
// contraseña (por defecto QaLoad123!). Los scripts de k6 los derivan por número
// de VU, así que no hace falta ningún archivo de datos.

const args = process.argv.slice(2);

function argValue(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const BASE = (argValue('base', process.env.BASE_URL || 'http://127.0.0.1:9091')).replace(/\/+$/, '');
const FREE_USERS = parseInt(argValue('free', process.env.USERS || '200'), 10);
const PREMIUM_USERS = parseInt(argValue('premium', process.env.PREMIUM_USERS || '30'), 10);
const PASSWORD = process.env.USER_PASSWORD || argValue('password', 'QaLoad123!');
const CONCURRENCY = parseInt(argValue('concurrency', '8'), 10);
const TOPICS = args.includes('--topics');
const TOPICS_PER_USER = parseInt(argValue('topics-per-user', '1'), 10);

const FREE_PREFIX = process.env.USER_PREFIX || 'qa-load';
const PREMIUM_PREFIX = process.env.PREMIUM_PREFIX || 'qa-prem';

function pad(n) {
  return String(n).padStart(4, '0');
}

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

async function register(username) {
  const res = await request('/users', {
    method: 'POST',
    body: { username, email: `${username}@qa.example.com`, password: PASSWORD },
  });
  if (res.status === 201) return 'created';
  if (res.status === 409) return 'exists';
  throw new Error(`registro ${username}: ${res.status} ${res.text}`);
}

async function login(username) {
  const res = await request('/users/login', {
    method: 'POST',
    body: { username, password: PASSWORD },
  });
  if (res.status !== 200 || !res.json || !res.json.token) {
    throw new Error(`login ${username}: ${res.status} ${res.text}`);
  }
  return res.json.token;
}

async function generateTopic(token, username, index) {
  const res = await request('/preguntas/generate', {
    method: 'POST',
    token,
    body: { topic: `qa topic ${username} ${index}`, promptType: 'topicPrompter' },
  });
  // 409 = el tópico ya existe (seed reejecutado): no es un fallo.
  if (res.status !== 200 && res.status !== 409) {
    throw new Error(`generate ${username}: ${res.status} ${res.text}`);
  }
}

async function pool(items, limit, worker) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await worker(item);
    }
  });
  await Promise.all(workers);
}

async function registerUsers() {
  const names = [];
  for (let i = 1; i <= FREE_USERS; i += 1) names.push(`${FREE_PREFIX}-${pad(i)}`);
  for (let i = 1; i <= PREMIUM_USERS; i += 1) names.push(`${PREMIUM_PREFIX}-${pad(i)}`);

  let created = 0;
  let existing = 0;

  await pool(names, CONCURRENCY, async (name) => {
    const result = await register(name);
    if (result === 'created') created += 1;
    else existing += 1;
  });

  console.log(`usuarios: ${created} creados, ${existing} ya existían (${names.length} total)`);
}

async function seedTopics() {
  const names = [];
  for (let i = 1; i <= FREE_USERS; i += 1) names.push(`${FREE_PREFIX}-${pad(i)}`);
  for (let i = 1; i <= PREMIUM_USERS; i += 1) names.push(`${PREMIUM_PREFIX}-${pad(i)}`);

  let done = 0;
  let failed = 0;

  await pool(names, CONCURRENCY, async (name) => {
    try {
      const token = await login(name);
      for (let index = 1; index <= TOPICS_PER_USER; index += 1) {
        await generateTopic(token, name, index);
      }
      done += 1;
      if (done % 25 === 0) console.log(`tópicos: ${done}/${names.length}`);
    } catch (error) {
      failed += 1;
      console.error(`ERROR ${name}: ${error.message}`);
    }
  });

  console.log(`tópicos: ${done} usuarios OK, ${failed} con error`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

async function main() {
  console.log(`seed contra ${BASE}`);

  if (!TOPICS) {
    await registerUsers();
    console.log('siguiente paso: bash seed/promote-premium.sh');
  }

  if (TOPICS) {
    await seedTopics();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

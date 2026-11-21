// Generación de tópicos con el stub de IA (perfil qa): mide el endpoint
// POST /preguntas/generate sin depender de OpenAI.
//
//   ./k6-sse.exe run -e VUS_TARGET=10 k6/generate.js
//
// Con el stub cada request inserta 10 preguntas y un tópico. El tópico debe ser
// único por usuario (TopicPrompter rechaza duplicados con 409).
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { HOST_OVERRIDES, login, postJson } from './lib/api.js';
import { userForVu } from './lib/users.js';

const VUS = parseInt(__ENV.VUS_TARGET || '10', 10);

export const options = {
  hosts: HOST_OVERRIDES,
  scenarios: {
    generate: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    'http_req_duration{name:POST /preguntas/generate}': ['p(95)<1500'],
  },
};

export function setup() {
  const sessions = [];
  for (let i = 1; i <= VUS; i += 1) {
    sessions.push({ token: login(userForVu(i)) });
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(exec.vu.idInTest - 1) % data.sessions.length];
  const topic = `qa gen ${Date.now()} ${exec.vu.idInTest}`;

  const res = postJson('/preguntas/generate', {
    topic,
    promptType: 'topicPrompter',
  }, session.token, { name: 'POST /preguntas/generate' });

  check(res, { 'generación 200': (r) => r.status === 200 });
  sleep(1);
}

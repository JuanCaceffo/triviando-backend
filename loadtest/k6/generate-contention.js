// Demuestra la contención de Hikari que produce la generación con IA.
//
// `LLMApiClientService.generate()` es @Transactional y llama al LLM dos veces
// dentro de la transacción. Con el stub en 0 ms eso no se nota; con una latencia
// realista (QA_LLM_DELAY_MS=15000) cada generación retiene una conexión ~30 s.
// Con pool 5, seis generaciones concurrentes dejan al resto de la API sin
// conexiones disponibles.
//
//   # en el host de QA: QA_LLM_DELAY_MS=15000 y recrear el backend
//   ./k6-sse.exe run -e GEN_VUS=6 k6/generate-contention.js
//
// El threshold de la sonda falla a propósito: es la evidencia del bloqueo.
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { HOST_OVERRIDES, get, login, postJson } from './lib/api.js';
import { userForVu } from './lib/users.js';

const GEN_VUS = parseInt(__ENV.GEN_VUS || '6', 10);

export const options = {
  hosts: HOST_OVERRIDES,
  scenarios: {
    generate: {
      executor: 'per-vu-iterations',
      exec: 'generate',
      vus: GEN_VUS,
      iterations: 1,
      startTime: '0s',
    },
    probe: {
      executor: 'constant-vus',
      exec: 'probe',
      vus: 1,
      duration: '40s',
      startTime: '5s',
    },
  },
  thresholds: {
    'http_req_duration{kind:probe}': ['p(95)<300'],
  },
};

export function setup() {
  const generations = [];
  for (let i = 1; i <= GEN_VUS; i += 1) {
    generations.push({ token: login(userForVu(i)) });
  }
  const probeToken = login(userForVu(GEN_VUS + 1));
  return { generations, probeToken };
}

export function generate(data) {
  const session = data.generations[(exec.vu.idInTest - 1) % data.generations.length];
  const topic = `qa contention ${Date.now()} ${exec.vu.idInTest}`;

  const res = postJson('/preguntas/generate', {
    topic,
    promptType: 'topicPrompter',
  }, session.token, { name: 'POST /preguntas/generate', kind: 'generate' });

  check(res, { 'generación 200': (r) => r.status === 200 });
}

export function probe(data) {
  get('/users/ranking', data.probeToken, { name: 'GET /users/ranking', kind: 'probe' });
  sleep(1);
}

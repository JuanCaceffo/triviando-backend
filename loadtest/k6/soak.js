// Soak: 1 hora al 50% de la carga objetivo para detectar fugas de memoria,
// degradación de GC y acumulación de conexiones.
//
//   k6 run -e VUS_TARGET=25 -e DURATION=1h -e QA_HOST_IP=192.168.0.50 k6/soak.js
import { sleep } from 'k6';
import exec from 'k6/execution';
import { HOST_OVERRIDES, login } from './lib/api.js';
import { userForVu } from './lib/users.js';
import { userIdFromToken } from './lib/jwt.js';
import { runReadMix } from './lib/flow.js';

const VUS = parseInt(__ENV.VUS_TARGET || '25', 10);
const DURATION = __ENV.DURATION || '1h';

export const options = {
  hosts: HOST_OVERRIDES,
  scenarios: {
    soak: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
      gracefulStop: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<300'],
  },
};

export function setup() {
  const sessions = [];
  for (let i = 1; i <= VUS; i++) {
    const token = login(userForVu(i));
    sessions.push({ token, userId: userIdFromToken(token) });
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(exec.vu.idInTest - 1) % data.sessions.length];
  runReadMix(session);
  sleep(2 + Math.random() * 3);
}

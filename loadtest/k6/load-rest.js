// Carga base: N VUs con la mezcla de lecturas del uso real.
//
//   k6 run -e VUS_TARGET=50 -e QA_HOST_IP=192.168.0.50 k6/load-rest.js
import { sleep } from 'k6';
import exec from 'k6/execution';
import { HOST_OVERRIDES, login } from './lib/api.js';
import { userForVu } from './lib/users.js';
import { userIdFromToken } from './lib/jwt.js';
import { runReadMix } from './lib/flow.js';

const TARGET_VUS = parseInt(__ENV.VUS_TARGET || '50', 10);
const RAMP = __ENV.RAMP || '2m';
const HOLD = __ENV.HOLD || '10m';

export const options = {
  hosts: HOST_OVERRIDES,
  scenarios: {
    rest: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: RAMP, target: TARGET_VUS },
        { duration: HOLD, target: TARGET_VUS },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<300', 'p(99)<800'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    'http_req_duration{name:POST /users/login}': ['p(95)<500'],
  },
};

// Login fuera de la medición: BCrypt en cada iteración mide la CPU del hash,
// no el comportamiento de la app bajo carga de lecturas.
export function setup() {
  const sessions = [];
  for (let i = 1; i <= TARGET_VUS; i++) {
    const token = login(userForVu(i));
    sessions.push({ token, userId: userIdFromToken(token) });
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(exec.vu.idInTest - 1) % data.sessions.length];
  const pause = runReadMix(session);
  sleep(pause);
}

// Estrés: rampa creciente hasta encontrar el punto de quiebre.
// No falla por SLOs: mide y reporta dónde se degrada.
//
//   k6 run -e MAX_VUS=200 -e QA_HOST_IP=192.168.0.50 k6/stress.js
import { sleep } from 'k6';
import exec from 'k6/execution';
import { HOST_OVERRIDES, login } from './lib/api.js';
import { userForVu } from './lib/users.js';
import { userIdFromToken } from './lib/jwt.js';
import { runReadMix } from './lib/flow.js';

const MAX_VUS = parseInt(__ENV.MAX_VUS || '200', 10);

export const options = {
  hosts: HOST_OVERRIDES,
  scenarios: {
    stress: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '2m', target: Math.round(MAX_VUS * 0.25) },
        { duration: '5m', target: Math.round(MAX_VUS * 0.25) },
        { duration: '2m', target: Math.round(MAX_VUS * 0.5) },
        { duration: '5m', target: Math.round(MAX_VUS * 0.5) },
        { duration: '2m', target: MAX_VUS },
        { duration: '5m', target: MAX_VUS },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    // Solo para dejar registro; el objetivo es encontrar el breakpoint
    http_req_failed: ['rate<0.05'],
  },
};

export function setup() {
  const sessions = [];
  for (let i = 1; i <= MAX_VUS; i++) {
    const token = login(userForVu(i));
    sessions.push({ token, userId: userIdFromToken(token) });
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(exec.vu.idInTest - 1) % data.sessions.length];
  sleep(runReadMix(session));
}

// Smoke: valida autenticación, lecturas principales y el contrato básico.
// 1 VU, 1 iteración. Debe pasar antes de cualquier corrida de carga.
import { sleep } from 'k6';
import exec from 'k6/execution';
import { HOST_OVERRIDES, get, login } from './lib/api.js';
import { userForVu } from './lib/users.js';
import { userIdFromToken } from './lib/jwt.js';

export const options = {
  hosts: HOST_OVERRIDES,
  vus: 1,
  iterations: 1,
  thresholds: {
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
  },
};

export default function () {
  const token = login(userForVu(exec.vu.idInTest));
  const userId = userIdFromToken(token);

  const me = get(`/users/${userId}`, token, { name: 'GET /users/{id}' });
  if (me.status !== 200) {
    throw new Error(`smoke: GET /users/${userId} devolvió ${me.status}`);
  }

  const topicos = get(`/preguntas/topicos/${userId}`, token, { name: 'GET /preguntas/topicos' });
  const preguntas = get(`/preguntas?userId=${userId}`, token, { name: 'GET /preguntas' });
  const ranking = get('/users/ranking', token, { name: 'GET /users/ranking' });
  const racha = get(`/users/racha/${userId}`, token, { name: 'GET /users/racha' });
  const stats = get(`/users/statistics/${userId}`, token, { name: 'GET /users/statistics' });
  const active = get('/rooms/active', token, { name: 'GET /rooms/active' });

  [topicos, preguntas, ranking, racha, stats].forEach((res) => {
    if (res.status >= 400) {
      throw new Error(`smoke: respuesta inesperada ${res.status} en ${res.url}`);
    }
  });

  // 204 = el usuario no tiene sala activa, es un resultado válido
  if (active.status !== 200 && active.status !== 204) {
    throw new Error(`smoke: /rooms/active devolvió ${active.status}`);
  }

  sleep(1);
}

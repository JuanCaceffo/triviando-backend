import http from 'k6/http';
import { check, fail } from 'k6';
import { Rate } from 'k6/metrics';

export const BASE_URL = (__ENV.BASE_URL || 'https://qa.triviando.com.ar').replace(/\/+$/, '');
export const API = `${BASE_URL}/api/v1`;

// Permite saltear DNS/Cloudflare y pegarle directo a la IP del host de QA:
//   k6 run -e QA_HOST_IP=192.168.0.50 ...
const hostname = BASE_URL.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
export const HOST_OVERRIDES = __ENV.QA_HOST_IP
  ? { [hostname]: __ENV.QA_HOST_IP }
  : {};

export const loginFailures = new Rate('login_failures');

export function jsonHeaders(token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function login(user, tags) {
  const res = http.post(`${API}/users/login`, JSON.stringify({
    username: user.username,
    password: user.password,
  }), {
    headers: jsonHeaders(),
    tags: Object.assign({ name: 'POST /users/login', kind: 'auth' }, tags || {}),
  });

  const ok = check(res, {
    'login 200': (r) => r.status === 200,
    'login devuelve token': (r) => !!r.json('token'),
  });
  loginFailures.add(!ok);

  if (!ok) {
    fail(`login falló para ${user.username}: ${res.status} ${res.body}`);
  }
  return res.json('token');
}

export function get(path, token, tags) {
  return http.get(`${API}${path}`, {
    headers: jsonHeaders(token),
    tags: Object.assign({ kind: 'read' }, tags || {}),
  });
}

export function postJson(path, body, token, tags) {
  return http.post(`${API}${path}`, JSON.stringify(body), {
    headers: jsonHeaders(token),
    tags: Object.assign({ kind: 'write' }, tags || {}),
  });
}

export function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function pick(array) {
  return array[randomInt(0, array.length - 1)];
}

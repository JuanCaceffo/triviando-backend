// Salas en vivo: 1 VU = 1 jugador. Cada VU se une a su sala, abre el stream SSE
// y responde desde el callback de eventos, como haría el cliente real.
//
// Requiere la extensión xk6-sse (el binario estándar de k6 no soporta SSE):
//   xk6 build --with github.com/phymbert/xk6-sse -o k6-sse
//
//   ./k6-sse run -e ROOMS=2 -e PLAYERS=10 -e QA_HOST_IP=192.168.0.50 k6/rooms-sse.js
//
// Límite del dominio: api.rooms.max-players = 40 → PLAYERS <= 40.
import http from 'k6/http';
import sse from 'k6/x/sse';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';
import { API, HOST_OVERRIDES, jsonHeaders, login } from './lib/api.js';
import { freeUser, FREE_USERS, PREMIUM_USERS } from './lib/users.js';
import {
  createRooms,
  joinWithRetry,
  leaveRoom,
  startRoom,
  waitForPlayers,
  waitForStatus,
} from './lib/rooms.js';

const ROOMS = parseInt(__ENV.ROOMS || '1', 10);
const PLAYERS = parseInt(__ENV.PLAYERS || '10', 10);
// Cuántos jugadores esperar antes de que el anfitrión inicie. Por defecto,
// todos: si arranca antes, los que llegan tarde no pueden entrar (la sala ya
// está IN_PROGRESS) y la prueba mide una carrera, no la app.
const START_PLAYERS = parseInt(__ENV.START_PLAYERS || String(PLAYERS), 10);
const MAX_MATCH_MS = parseInt(__ENV.MAX_MATCH_MS || '900000', 10);

const sseEvents = new Counter('room_sse_events');
const sseConnected = new Rate('room_sse_connected');
const answers = new Counter('room_answers');
const answerErrors = new Rate('room_answer_errors');
const matchDuration = new Trend('room_match_duration', true);

if (START_PLAYERS > PLAYERS) {
  throw new Error('START_PLAYERS no puede ser mayor que PLAYERS');
}
if (ROOMS * PLAYERS > FREE_USERS) {
  throw new Error(
    `ROOMS * PLAYERS (${ROOMS * PLAYERS}) supera los usuarios FREE del seed (${FREE_USERS}). `
    + 'Sembrá más usuarios (node seed/seed.mjs --free N) o bajá ROOMS/PLAYERS.',
  );
}
if (ROOMS > PREMIUM_USERS) {
  throw new Error('ROOMS no puede superar PREMIUM_USERS (cada sala necesita un anfitrión PREMIUM)');
}

export const options = {
  hosts: HOST_OVERRIDES,
  scenarios: {
    players: {
      executor: 'per-vu-iterations',
      vus: ROOMS * PLAYERS,
      iterations: 1,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    room_answer_errors: ['rate<0.02'],
    room_sse_connected: ['rate>0.98'],
  },
};

export function setup() {
  return { rooms: createRooms(ROOMS) };
}

export default function (data) {
  const roomIndex = (exec.vu.idInTest - 1) % ROOMS;
  const playerIndex = Math.floor((exec.vu.idInTest - 1) / ROOMS);
  const room = data.rooms[roomIndex];
  const isHost = playerIndex === 0;

  let token;

  if (isHost) {
    token = room.hostToken;
    joinWithRetry(room.code, token, 60000);
    waitForPlayers(room.code, token, START_PLAYERS, 120000);
    startRoom(room.code, token);
  } else {
    const globalPlayer = roomIndex * PLAYERS + playerIndex;
    const user = freeUser((globalPlayer % FREE_USERS) + 1);
    token = login(user);
    joinWithRetry(room.code, token, 90000);
  }

  waitForStatus(room.code, token, 'IN_PROGRESS', 120000);

  try {
    openStream(room.code, token);
  } finally {
    leaveRoom(room.code, token);
  }
}

function openStream(code, token) {
  const startedAt = Date.now();
  let answeredRound = null;

  const response = sse.open(`${API}/rooms/${code}/events`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { name: 'GET /rooms/{code}/events' },
  }, (client) => {
    // El módulo expone los métodos como On/Close; algunas versiones los mapean
    // a minúsculas. Soportamos ambas formas.
    const on = typeof client.On === 'function' ? client.On.bind(client) : client.on.bind(client);
    const close = typeof client.Close === 'function' ? client.Close.bind(client) : client.close.bind(client);

    on('open', () => {
      // El resultado se registra una sola vez al final, con el status del handshake
    });

    on('error', (error) => {
      console.error(`SSE error en ${code}: ${error.error()}`);
    });

    on('event', (event) => {
      sseEvents.add(1);

      if (event.name === 'closed') {
        close();
        return;
      }

      if (event.name !== 'snapshot') {
        return;
      }

      let snapshot;
      try {
        snapshot = JSON.parse(event.data);
      } catch (error) {
        return;
      }

      const status = snapshot.status;

      // Revelado: no se responde. Solo fase activa y sin respuesta previa.
      if (
        status === 'IN_PROGRESS'
        && snapshot.currentQuestion
        && !snapshot.revealUntilEpochMs
        && snapshot.me
        && !snapshot.me.answeredCurrent
      ) {
        const question = snapshot.currentQuestion;
        const roundKey = question.id;

        if (answeredRound !== roundKey) {
          answeredRound = roundKey;
          const options_ = question.options || [];
          const letter = options_[Math.floor(Math.random() * options_.length)].letter;

          const res = http.post(
            `${API}/rooms/${code}/answers`,
            JSON.stringify({ questionId: question.id, option: letter }),
            {
              headers: jsonHeaders(token),
              tags: { name: 'POST /rooms/{code}/answers', kind: 'write' },
            },
          );

          answers.add(1);
          answerErrors.add(res.status !== 200);
        }
      }

      if (status === 'FINISHED' || status === 'CLOSED' || status === 'FAILED') {
        matchDuration.add(Date.now() - startedAt);
        close();
        return;
      }

      // Red de seguridad: ningún partido debería durar más que esto
      if (Date.now() - startedAt > MAX_MATCH_MS) {
        close();
      }
    });
  });

  const ok = check(response, { 'sse conectado (200)': (r) => r && r.status === 200 });
  // Una muestra por stream: si el handshake falla (401/500) también cuenta como falla.
  sseConnected.add(ok);
}

import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { API, get, jsonHeaders, login, postJson } from './api.js';
import { premiumUser } from './users.js';

// Crea las salas en setup() y las deja en LOBBY.
export function createRooms(roomCount) {
  const rooms = [];

  for (let index = 1; index <= roomCount; index += 1) {
    const host = premiumUser(index);
    const hostToken = login(host);

    // Si el usuario quedó con una sala de una corrida anterior, la cerramos:
    // un jugador no puede tener dos salas activas a la vez.
    const active = get('/rooms/active', hostToken, { name: 'GET /rooms/active' });
    if (active.status === 200) {
      const staleCode = active.json('code');
      http.del(`${API}/rooms/${staleCode}`, null, {
        headers: jsonHeaders(hostToken),
        tags: { name: 'DELETE /rooms/{code}' },
      });
    }

    const created = postJson('/rooms', {
      topic: `qa room ${Date.now()} ${index}`,
    }, hostToken, { name: 'POST /rooms' });

    if (!check(created, { 'sala creada (201)': (r) => r.status === 201 })) {
      fail(`no se pudo crear la sala ${index}: ${created.status} ${created.body}`);
    }

    const code = created.json('code');
    waitForStatus(code, hostToken, 'LOBBY', 120000);

    rooms.push({ code, hostToken });
  }

  return rooms;
}

export function waitForStatus(code, token, expected, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = '';

  while (Date.now() < deadline) {
    const res = get(`/rooms/${code}`, token, { name: 'GET /rooms/{code}', kind: 'poll' });
    if (res.status === 200) {
      lastStatus = res.json('status');
      if (lastStatus === expected) {
        return res.json();
      }
      if (lastStatus === 'FAILED' || lastStatus === 'CLOSED') {
        fail(`sala ${code} quedó en ${lastStatus}`);
      }
    }
    sleep(0.5);
  }

  fail(`timeout esperando ${expected} en la sala ${code} (último estado: ${lastStatus})`);
}

// Un jugador puede recibir 400/409 mientras la sala está en PREPARING o si el
// anfitrión ya la inició: reintentamos hasta que el join sea aceptado.
// Esos 4xx son esperados y no deben contar como fallas de la prueba.
export function joinWithRetry(code, token, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastResponse = null;

  while (Date.now() < deadline) {
    lastResponse = http.post(`${API}/rooms/${code}/join`, null, {
      headers: jsonHeaders(token),
      tags: { name: 'POST /rooms/{code}/join', kind: 'write' },
      responseCallback: http.expectedStatuses(200, 201, 400, 409),
    });
    if (lastResponse.status === 200 || lastResponse.status === 201) {
      return lastResponse;
    }
    sleep(0.5);
  }

  fail(`no se pudo unir a ${code}: ${lastResponse && lastResponse.status}`);
}

export function waitForPlayers(code, token, minimum, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const res = get(`/rooms/${code}`, token, { name: 'GET /rooms/{code}', kind: 'poll' });
    if (res.status === 200) {
      const players = res.json('players') || [];
      const present = players.filter((player) => !player.left);
      if (present.length >= minimum) {
        return present.length;
      }
    }
    sleep(0.5);
  }

  fail(`la sala ${code} no llegó a ${minimum} jugadores a tiempo`);
}

export function startRoom(code, token) {
  const res = http.post(`${API}/rooms/${code}/start`, null, {
    headers: jsonHeaders(token),
    tags: { name: 'POST /rooms/{code}/start' },
  });
  check(res, { 'sala iniciada': (r) => r.status === 200 });
  return res;
}

// Cierra/abandona la sala al terminar la iteración. Si la deja el anfitrión,
// la sala se cierra para todos y no queda bloqueando corridas futuras.
export function leaveRoom(code, token) {
  return http.post(`${API}/rooms/${code}/leave`, null, {
    headers: jsonHeaders(token),
    tags: { name: 'POST /rooms/{code}/leave' },
    responseCallback: http.expectedStatuses(200, 204, 400, 404, 409),
  });
}

export function postEmpty(path, token, tags) {
  return http.post(`${API}${path}`, null, {
    headers: jsonHeaders(token),
    tags: Object.assign({ kind: 'write' }, tags || {}),
  });
}

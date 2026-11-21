// Usuarios de carga generados por loadtest/seed/seed.mjs.
// Se derivan del número de VU, sin archivos: el seed crea exactamente estos nombres.

const FREE_PREFIX = __ENV.USER_PREFIX || 'qa-load';
const PREMIUM_PREFIX = __ENV.PREMIUM_PREFIX || 'qa-prem';
const PASSWORD = __ENV.USER_PASSWORD || 'QaLoad123!';

export const FREE_USERS = parseInt(__ENV.USERS || '200', 10);
export const PREMIUM_USERS = parseInt(__ENV.PREMIUM_USERS || '30', 10);

function pad(n) {
  return String(n).padStart(4, '0');
}

export function freeUser(index) {
  return { username: `${FREE_PREFIX}-${pad(index)}`, password: PASSWORD };
}

export function premiumUser(index) {
  return { username: `${PREMIUM_PREFIX}-${pad(index)}`, password: PASSWORD };
}

export function userForVu(vuId) {
  return freeUser(((vuId - 1) % FREE_USERS) + 1);
}

export function premiumForVu(vuId) {
  return premiumUser(((vuId - 1) % PREMIUM_USERS) + 1);
}

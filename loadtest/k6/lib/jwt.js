import encoding from 'k6/encoding';

// El JWT de Triviando trae el id numérico en "id" y el username en "sub".
export function userIdFromToken(token) {
  const payload = token.split('.')[1];
  const decoded = encoding.b64decode(payload, 'rawurl', 's');
  return JSON.parse(decoded).id;
}

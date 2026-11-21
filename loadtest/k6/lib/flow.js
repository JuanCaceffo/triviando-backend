import { get, postJson, pick, randomInt } from './api.js';

// Mezcla de lecturas representativa del uso real (perfil, topics, ranking,
// estadísticas) más una escritura barata y repetible (feedback).
// No usamos POST /answers acá: consume preguntas y agota los datos del seed.
export function runReadMix(session) {
  const { token, userId } = session;

  get(`/users/${userId}`, token, { name: 'GET /users/{id}' });
  get(`/users/statistics/${userId}`, token, { name: 'GET /users/statistics' });
  get(`/preguntas/topicos/${userId}`, token, { name: 'GET /preguntas/topicos' });
  get(`/users/score/${userId}`, token, { name: 'GET /users/score' });
  get(`/users/racha/${userId}`, token, { name: 'GET /users/racha' });
  get('/users/ranking', token, { name: 'GET /users/ranking' });

  const preguntas = get(`/preguntas?userId=${userId}`, token, { name: 'GET /preguntas' });
  if (preguntas.status === 200 && Math.random() < 0.25) {
    const list = preguntas.json();
    if (Array.isArray(list) && list.length > 0) {
      const question = pick(list);
      postJson('/preguntas/send-feedback', {
        userId,
        questionId: question.id,
        feedbackType: pick(['POSITIVE', 'NEGATIVE']),
        description: 'qa-load',
      }, token, { name: 'POST /preguntas/send-feedback' });
    }
  }

  get('/rooms/active', token, { name: 'GET /rooms/active' });

  return randomInt(1, 3);
}

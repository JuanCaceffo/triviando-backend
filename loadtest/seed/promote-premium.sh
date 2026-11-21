#!/usr/bin/env bash
# Marca como PREMIUM a los usuarios qa-prem-* (necesario para crear salas).
# Debe correrse en el host de QA, desde la raíz del proyecto (donde está
# docker-compose.qa.yml y .env.qa).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env.qa ]]; then
  echo "Falta .env.qa en $ROOT_DIR" >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a
source .env.qa
set +a

COMPOSE=(docker compose -f docker-compose.qa.yml --env-file .env.qa)

"${COMPOSE[@]}" exec -T -e MYSQL_PWD="${MYSQL_PASSWORD}" mysql \
  mysql -u"${MYSQL_USER}" "${MYSQL_DATABASE}" \
  -e "UPDATE users SET account = 1 WHERE username LIKE 'qa-prem-%'; SELECT account, COUNT(*) FROM users WHERE username LIKE 'qa-%' GROUP BY account;"

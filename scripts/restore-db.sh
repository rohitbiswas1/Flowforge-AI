#!/usr/bin/env bash
set -euo pipefail

# FlowForge AI — PostgreSQL Restore Script
# Usage: CONFIRM_RESTORE=yes ./scripts/restore-db.sh ./backups/flowforge-YYYYMMDDTHHMMSSZ.sql.gz

BACKUP_FILE="${1:-}"
if [[ -z "${BACKUP_FILE}" || ! -f "${BACKUP_FILE}" ]]; then
  echo "[restore] ERROR: Provide an existing .sql.gz backup file path." >&2
  exit 1
fi

if [[ "${CONFIRM_RESTORE:-}" != "yes" ]]; then
  echo "[restore] Aborted. Set CONFIRM_RESTORE=yes to confirm restoring ${BACKUP_FILE}." >&2
  exit 1
fi

gzip -t "${BACKUP_FILE}"

if [[ -n "${DATABASE_URL:-}" ]]; then
  PG_URL="$(printf '%s' "${DATABASE_URL}" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')"
  echo "[restore] Restoring ${BACKUP_FILE} via DATABASE_URL..."
  gunzip -c "${BACKUP_FILE}" | psql "${PG_URL}" -v ON_ERROR_STOP=1
elif docker compose -f docker-compose.prod.yml ps -q postgres >/dev/null 2>&1; then
  echo "[restore] Restoring ${BACKUP_FILE} into docker-compose.prod.yml postgres..."
  gunzip -c "${BACKUP_FILE}" | docker compose -f docker-compose.prod.yml exec -T postgres \
    psql -U "${POSTGRES_USER:-flowforge}" -d "${POSTGRES_DB:-flowforge}" -v ON_ERROR_STOP=1
else
  echo "[restore] ERROR: Set DATABASE_URL or run with an active postgres container." >&2
  exit 1
fi

echo "[restore] Database restoration completed successfully."

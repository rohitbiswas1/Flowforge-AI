#!/usr/bin/env bash
set -euo pipefail

# FlowForge AI — Automated PostgreSQL Backup Script
# Usage: ./scripts/backup-db.sh [backup_dir] [retention_days]

BACKUP_DIR="${1:-./backups}"
RETENTION_DAYS="${2:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/flowforge-${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

if [[ -n "${DATABASE_URL:-}" ]]; then
  PG_URL="$(printf '%s' "${DATABASE_URL}" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')"
  echo "[backup] Dumping PostgreSQL via DATABASE_URL to ${OUT_FILE}..."
  pg_dump "${PG_URL}" --no-owner --no-privileges | gzip -9 > "${OUT_FILE}"
elif docker compose -f docker-compose.prod.yml ps -q postgres >/dev/null 2>&1; then
  echo "[backup] Dumping PostgreSQL from docker-compose.prod.yml container to ${OUT_FILE}..."
  docker compose -f docker-compose.prod.yml exec -T postgres \
    pg_dump -U "${POSTGRES_USER:-flowforge}" -d "${POSTGRES_DB:-flowforge}" --no-owner --no-privileges \
    | gzip -9 > "${OUT_FILE}"
else
  echo "[backup] ERROR: Set DATABASE_URL or run with an active postgres container." >&2
  exit 1
fi

echo "[backup] Verifying gzip integrity..."
gzip -t "${OUT_FILE}"

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -name "flowforge-*.sql.gz" -type f -mtime +"${RETENTION_DAYS}" -delete

echo "[backup] Complete: ${OUT_FILE} ($(du -h "${OUT_FILE}" | cut -f1))"

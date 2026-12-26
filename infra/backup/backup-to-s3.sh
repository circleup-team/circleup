#!/usr/bin/env bash
# Nightly backup: run backup.mjs, upload the newest folder to S3, prune old local folders.
# Uses the server's IAM role for S3 (no keys here). Install via /etc/cron.d (see README).
set -euo pipefail

# cron's PATH is minimal: node is in /usr/local/bin and the aws snap in /snap/bin
export PATH="/usr/local/bin:/usr/bin:/bin:/snap/bin:${PATH:-}"

cd "$(dirname "$0")/../.."
export COMPOSE_FILE=docker-compose.yml:deploy/docker-compose.prod.yml

: "${BACKUP_BUCKET:?set BACKUP_BUCKET to the S3 bucket name, e.g. circleup-demo-backups-611065451014}"
AWS_REGION="${AWS_REGION:-ap-southeast-2}"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

log "backup: starting (services stay up)"
node infra/backup/backup.mjs

newest=$(find backups -mindepth 1 -maxdepth 1 -type d | sort | tail -1)
[ -n "$newest" ] || { log "no backup folder under backups/"; exit 1; }
name=$(basename "$newest")

log "upload: $newest -> s3://$BACKUP_BUCKET/backups/$name/ ($AWS_REGION)"
aws s3 cp --recursive "$newest" "s3://$BACKUP_BUCKET/backups/$name/" --region "$AWS_REGION"

log "prune: deleting local backup folders older than 7 days"
find backups -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} +

log "done"

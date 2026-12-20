#!/usr/bin/env bash
set -euo pipefail

CERTS_DIR="${CIRCLEUP_CERTS_DIR:-/etc/circleup/certs}"
CA_CERT="${CERTS_DIR}/ca/ca.crt"
APISIX_CERT="${CERTS_DIR}/apisix/apisix.crt"
APISIX_KEY="${CERTS_DIR}/apisix/apisix.key"

for required_file in "${CA_CERT}" "${APISIX_CERT}" "${APISIX_KEY}"; do
  if [[ ! -r "${required_file}" ]]; then
    echo "ERROR: Required TLS artifact missing or unreadable: ${required_file}" >&2
    exit 1
  fi
done

# Encode newlines as literal \n so double-quoted "${{APISIX_TLS_*}}" stays valid single-line YAML
# while leaving read-only /usr/local/apisix/conf/config.yaml untouched (APISIX_STAND_ALONE must stay unset).
APISIX_TLS_CERT="$(awk '{printf "%s\\n", $0}' "${APISIX_CERT}")"
APISIX_TLS_KEY="$(awk '{printf "%s\\n", $0}' "${APISIX_KEY}")"
export APISIX_TLS_CERT APISIX_TLS_KEY

exec /docker-entrypoint.sh docker-start


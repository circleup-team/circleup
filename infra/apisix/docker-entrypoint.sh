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

# Export only space-free env values so Nginx's `env` directive accepts them cleanly in APISIX 3.9.1
# while config_yaml.lua reconstructs valid multi-line PEM blocks in standalone apisix.yaml.
CIRCLEUP_PEM_CERT_LABEL="CERTIFICATE"
CIRCLEUP_PEM_KEY_LABEL="PRIVATE"
CIRCLEUP_GATEWAY_CERT_BODY="$(tr -d '\r' < "${APISIX_CERT}" | awk '!/^-----/ && NF {if (out != "") out = out "\\n"; out = out $0} END {printf "%s", out}')"
CIRCLEUP_GATEWAY_KEY_BODY="$(tr -d '\r' < "${APISIX_KEY}" | awk '!/^-----/ && NF {if (out != "") out = out "\\n"; out = out $0} END {printf "%s", out}')"
export CIRCLEUP_PEM_CERT_LABEL CIRCLEUP_PEM_KEY_LABEL CIRCLEUP_GATEWAY_CERT_BODY CIRCLEUP_GATEWAY_KEY_BODY

exec /docker-entrypoint.sh docker-start


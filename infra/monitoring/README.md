# CircleUp HTTP monitoring

From the repository root, prepare the normal CircleUp certificates and environment.
Set GRAFANA_ADMIN_PASSWORD in the local untracked .env before first startup.
Run `docker compose -f docker-compose.yml -f monitoring.compose.yml up -d`.
If APISIX was already running, restart it once with `docker compose restart apisix` to load the exporter.

Open http://localhost:3000 as admin with that password. Under Dashboards, open
**CircleUp / Seven services** for comparisons or **CircleUp / Service routes**
to choose a single service. Prometheus targets are at http://localhost:9090/targets.

APISIX exports HTTP request counts and duration buckets every scrape (15 seconds).
The service label comes from the route ID prefix in infra/apisix/routes.
Graphs need traffic and at least two samples. Latency includes gateway time.
4xx and 5xx panels show responses per second. Internal gRPC calls and WebSocket
messages after the handshake are outside this measurement.

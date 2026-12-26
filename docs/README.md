# docs

Architecture notes, ADRs, API specifications, and developer documentation for CircleUp.

- [CP1 checklist (T-03)](cp1-checklist.md): how to start the backend locally and run the register > login > create group > invite > accept check through APISIX.
- [CP2 checklist (T-04)](cp2-checklist.md): all services on real mTLS gRPC and one admin rule per service, checked through APISIX with `infra/scripts/cp2-smoke.mjs`.
- [Backups and restore drill (B-21)](../infra/backup/README.md): back up every database and the MinIO photo store, restore them, and the [restore drill log](ops/restore-drill-log.md).

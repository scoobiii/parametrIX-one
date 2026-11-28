# Dual Persistence & Architecture Specification

- **SQLite Local (Source of Truth):** Managed via `node:sqlite` in `data/parametrix.db`, ensuring fast transactional ACID operations and offline-first availability.
- **Cloud Firestore (Secondary Sync):** Synchronized asynchronously with background health checks and automatic failure alerts routed via WebSocket to `#ecosystem-feed`.
- **Formal Verification (VUC):** Cryptographic signatures via Ed25519 (`tweetnacl`) ensuring tamper-proof design proofs in `proof/vuc-latest.json`.

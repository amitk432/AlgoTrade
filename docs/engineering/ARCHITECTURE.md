# Architecture additions

The system design is in [SYSTEM_ARCHITECTURE.md](../architecture/SYSTEM_ARCHITECTURE.md) and the two-server split in [SPLIT_APPS.md](../architecture/SPLIT_APPS.md). This page covers what the production-readiness work added.

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| C[Caddy]
  C --> N[nginx: assets, headers, limits, gzip]
  N --> A[API, one worker]
  A --> P[(Postgres)]
  W1[protection, 200 ms] --> P
  W2[algo loop, 500 ms] --> P
  W3[portfolio scheduler, 60 s] --> P
  A --> D[Delta Exchange]
  W1 --> D
  W2 --> D
  A -->|circuit breaker| AI[AI provider]
```

## Order idempotency

```mermaid
sequenceDiagram
  participant UI
  participant API
  participant DB
  participant Delta
  UI->>API: POST order + Idempotency-Key
  API->>DB: insert key (committed)
  API->>Delta: place order
  alt accepted
    API->>DB: save result
    API-->>UI: result
  else refused (4xx)
    API->>DB: delete key
    API-->>UI: error, safe to retry
  else unknown (5xx or timeout)
    API-->>UI: 502, key kept
  end
  UI->>API: same key again
  API-->>UI: saved result, or 409 if unknown
```

- Keys belong to one account and expire after 24 hours. Reusing a key with a different payload returns 409.
- If the key store is down, opening orders fail and closes still go out.
- Requests without a key behave as before.

## Decisions

| Decision | Reason |
| --- | --- |
| No Redis on the trading host | One API process already caches in memory with single-flight. Redis would take memory from the trading loops |
| No breaker or limiter on exchange closes | Either could stop a protective exit |
| Metrics kept in the API process | No collector exists. Counters reset when the API restarts |
| Rules of closed trades cached per process | They never change after a trade closes |

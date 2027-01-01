# NotifyHub High-Level Design

## Scope

This design covers account authentication and application API keys. Express exposes registration, login, logout, refresh, and current-user APIs. PostgreSQL via Prisma is the source of truth for users and refresh sessions. Redis rate limiting is planned. The React client keeps the access token and authenticated profile in Redux memory.

## Component flow

```text
React client -- JSON + Bearer access JWT --> Express auth/protected routes
React client -- HttpOnly refresh cookie --> Express refresh/logout routes
Express auth service -- bcrypt / JWT --> credentials and access tokens
Express auth service -- Prisma --> PostgreSQL users + refresh-token hashes
Express rate limiter -- Redis --> login attempt counters
```

## Main decisions

- Short-lived (15 minute) signed access JWTs allow stateless authorization for ordinary API calls, with active-account checks at protected route boundaries.
- Opaque refresh tokens are rotated and revocable through database records; only SHA-256 hashes are persisted. Reuse of a revoked token revokes the user's active refresh sessions.
- Refresh token travels only in an HttpOnly cookie. Access token is returned once over TLS and kept in frontend memory. This reduces exposure to script-readable persistent browser storage.
- Registration assigns a server-controlled default role and returns a safe profile; it does not silently establish a session.
- Redis rate limits reduce password-guessing pressure, while generic credential errors reduce account enumeration.
- Registration, login, refresh, and logout are scoped to versioned `/api/v1/auth` contracts. Email verification, recovery, OAuth, MFA, and organizations are future work.

## Trust boundaries

Treat all browser input, role claims from clients, and cookies as untrusted. Validate all payloads at the API boundary. Restrict CORS to configured origins. Refresh and logout require cookie-aware CSRF and origin checks. Keep secrets, cookies, authorization headers, and credentials out of logs.

## Application API keys

Account users present a bearer JWT to create, list, inspect, or revoke keys they own through an application. Application clients will present the full key in the `X-API-Key` header on routes that use the API key middleware. Application identity comes from the stored key's application relationship. The two credential types serve separate trust boundaries.

PostgreSQL is authoritative for key status and usage. The middleware hashes the presented key, checks key eligibility and the current application and owner, and records a successful use in the same database operation. Only key creation returns the full credential. Management responses select safe metadata and display a masked identifier. Request logs must exclude the `X-API-Key` header and creation response body.

Revocation preserves history and blocks new authentication attempts after it commits. Deactivation of the application or its owner suspends key use. Changing an application's environment retires its existing keys in the same transaction to prevent old keys from becoming valid again after a switch. The external notification routes use this middleware and scope operations to the application identified by the key.

## Notification API and storage

Express accepts email, SMS, push and in-app requests, serves application-scoped history and detail, and cancels eligible work. PostgreSQL stores the notification, per-channel deliveries and dispatch outbox rows in the same transaction. The API returns `202 Accepted` after commit. Each outbox row references its delivery and carries a due time. Scheduling postpones eligibility by setting that due time. Cancellation updates the notification, all deliveries and affected outbox rows together.

The application-scoped unique idempotency key and normalized request fingerprint let clients retry after a lost response. History and detail return only safe state, timestamps and attempt summaries. The independent outbox worker dispatches committed events to RabbitMQ. Delivery workers, providers, quotas and real-time updates belong to later phases.

## Proposed notification service architecture

Build the first delivery release around the Express API, an outbox relay, an email worker and a Socket.IO process. Run them as separate roles of the same Node.js project. Introduce other worker roles as channels are enabled for delivery. PostgreSQL is the durable record of accepted work. RabbitMQ transports dispatch work and status events in the planned architecture.

```mermaid
flowchart LR
    Client[External application] -->|HTTPS and application key| Edge[Nginx]
    Dashboard[Dashboard] -->|HTTPS and JWT| Edge
    Edge --> Api[Express notification API]
    Edge --> Socket[Socket.IO status gateway]
    Api -->|Rate limits| Redis[Redis]
    Socket -->|Check application ownership| DB[(PostgreSQL)]
    Api -->|Prisma transaction| DB
    Relay[Outbox relay] -->|Lease due events| DB
    Relay -->|Confirmed AMQP publish| Broker[(RabbitMQ)]
    Broker -->|Per-channel dispatch queues| Worker[Independent channel workers]
    Broker -->|Status event queue| Socket
    Worker -->|Read payload and save results| DB
    Worker -->|Send through adapter| Provider[Email, SMS, or push provider]
    Provider -->|Verified delivery receipt| Edge
    Socket -->|Status invalidation| Dashboard
    Prometheus[Prometheus] -.->|Scrape role metrics| Api
    Prometheus -.-> Worker
    Prometheus -.-> Relay
    Grafana[Grafana] --> Prometheus
```

| Component | Responsibility |
| --- | --- |
| Nginx | Terminate TLS, bound request size and connection rates, load balance HTTP requests across API replicas, and forward Socket.IO upgrades. |
| Node.js and Express | Validate notifications, reuse the application API key middleware, check application quotas, persist acceptance, and serve status/history/cancellation. Accept signed provider receipts through a separate authenticated ingress when supported. Keep provider calls out of request processing. |
| PostgreSQL and Prisma | Own notification payloads, delivery state, attempts, idempotency records, retry times, and the transactional outbox. Use row locks and constraints at state transitions. |
| Redis | Enforce atomic application quotas across API replicas. Use short-lived caches for advisory settings if needed. Read authorization and delivery state from PostgreSQL. |
| Outbox relay and RabbitMQ | Relay due events from PostgreSQL to durable broker queues. Route one dispatch event to its targeted delivery queue and status changes to the dashboard event queue. |
| Channel workers | Consume only their own channel. Re-read state, claim delivery work, invoke the provider adapter or write a durable in-app inbox item, and persist outcomes. Run and scale each worker role independently of the API. |
| Socket.IO | Validate dashboard JWTs and application ownership on room joins. Broadcast IDs and status versions to application rooms and expire authorization with the session. A reconnect or event gap triggers a status refetch. |
| Docker Compose | Define repeatable development and integration environments for each role and dependencies. Start with one Socket.IO process. Production availability requires a topology that survives a host failure. |
| Prometheus and Grafana | Collect service health and delivery metrics and surface latency, oldest unpublished event, queue age, retry churn, and dead letters. Use bounded labels such as role, channel, and error class. Keep credentials, payloads and per-tenant identifiers out of metrics. |

The API can accept work while RabbitMQ is temporarily unavailable because it commits the outbox before responding. Cap the backlog and pause new submissions with `503` if it cannot be drained safely. PostgreSQL and the submission rate limiter are required on the acceptance path. Dashboard events are a live view of persisted state. If the Socket.IO gateway later scales out, use the Redis adapter for room broadcasts and configure affinity when HTTP long polling is enabled. [Socket.IO adapter documentation](https://socket.io/docs/v4/adapter)

### RabbitMQ topology

| Exchange and routing | Durable destination |
| --- | --- |
| Direct exchange `notify.dispatch`, key `delivery.<channel>.<priority>` | Queue `notify.<channel>.<priority>`. Channels are `email`, `sms`, `push`, and `in_app`. Priorities are `high`, `normal`, and `low`. All 12 lanes are declared. |
| Topic exchange `notify.events`, key `notification.changed` | `notify.dashboard` for the Socket.IO gateway. |
| Direct exchange `notify.dead`, key `dead.<channel>` | `notify.<channel>.dead` for operator triage. Keep dead-letter notices free of recipient data. |

The intake transaction fans out by creating one delivery and one dispatch event per requested channel. The exchange routes each event to exactly one channel and priority lane. The relay leases the oldest eligible events across channels and priorities, so new high-priority events do not jump ahead of older work. This phase has no reserved relay capacity per lane. Future delivery workers can reserve capacity for normal and low priority work and allocate more capacity to high-priority queues. Concurrent relay batches and retries can reorder events.

The backend asserts all three durable exchanges, 12 dispatch queues, four dead-letter destinations and one dashboard queue on connect. All queues are durable quorum queues. Local Compose runs a single broker with persistent storage. Production replication requires a multi-node cluster. The publisher uses persistent messages, confirms and mandatory routing. The dead-letter exchange accepts explicit dead-letter events. Automatic dead-letter policies, manual consumer acknowledgements, prefetch and retry processing are part of the future worker phase. Scheduled dispatch and application retries use outbox due times. [RabbitMQ reliability guide](https://www.rabbitmq.com/docs/reliability) · [RabbitMQ quorum queue documentation](https://www.rabbitmq.com/docs/quorum-queues)

### Outbox worker

Run `npm run worker:outbox` from `backend` as an independent process. Multiple instances lease disjoint sets of PostgreSQL rows and publish over their own RabbitMQ connection. The API depends on PostgreSQL for durable acceptance and can accept during a broker outage. The worker pauses leasing while its broker connection is unavailable and resumes after reconnection.

Confirmed dispatches advance eligible deliveries to `QUEUED`. Each channel can publish or retry independently. A worker crash or failed database update after confirmation can cause a duplicate with the same event ID. Publication uses at-least-once semantics within the retry budget. Outbox events that need intervention remain stored in `FAILED`. Provider delivery and receipt handling have separate lifecycles.

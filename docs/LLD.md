# NotifyHub Low-Level Design

## Request processing

1. Express applies JSON size limits, security headers, exact-origin CORS, and request validation before route handlers.
2. Registration/login routes apply Redis limits. Normalize email with trim and lowercase. Reject unknown fields and malformed values with `400` field-level details.
3. Registration checks accepted terms and password confirmation, bcrypt-hashes the password (initial target cost 12, configurable), then inserts a `USER`. A unique email conflict maps to `409`.
4. Login compares bcrypt hashes and responds with the same `401` for absent users, invalid passwords, and inactive accounts. On success issue the access JWT, insert a refresh-token hash, and set the raw refresh value as the cookie.
5. Protected routes verify JWT signature and claims (`iss`, `aud`, `sub`, `exp`, allowed algorithm), load or otherwise validate current account activity, then expose only the safe user profile/claims to the handler.

## Token operations

- Access JWT claims: `sub` user UUID, `role`, `iss`, `aud`, `iat`, `exp` (15 minutes), and `jti`. Sign with a managed secret; do not accept algorithm selection from token headers.
- Generate refresh values from a cryptographically secure random source with at least 256 bits of entropy. Store lowercase hex SHA-256 digest with user id, absolute expiry, and timestamps. Compare digests without logging their inputs.
- Refresh transaction: find token hash, require non-revoked and unexpired state and active user; set the prior row's `revokedAt`; insert replacement row; commit; then set replacement cookie and return a new access JWT. If replay is observed, revoke all active rows for the user in a transaction, clear cookie, and return `401`.
- Logout idempotently revokes a matching active row and clears cookie. No access-token denylist is required for the initial 15-minute lifetime; account activity is checked on protected endpoints.
- Cookie-authenticated operations validate `Origin` against the configured allowlist and a CSRF token/header. Use `SameSite=Strict`, `HttpOnly`, `Secure` in production, narrow path, and matching cookie clearing options.

## Validation and responses

Registration payload uses `fullName`, `email`, `password`, `confirmPassword`, and `acceptedTerms`; login uses `email`, `password`, and optional `rememberMe`. Keep names aligned with the current React forms. Password policy: minimum eight characters and maximum 72 UTF-8 bytes for bcrypt compatibility; strength indicators in UI are advisory, not a backend requirement. Do not trim or silently rewrite passwords. Use response DTOs that explicitly select `id`, `fullName`, `email`, `role`, `isActive`, and `createdAt`; never serialize Prisma user rows directly.

## Failure handling and operations

- Invalid/expired access tokens return `401`; authorization failure for a valid user lacking permission returns `403` where applicable.
- Missing, expired, revoked, or invalid refresh tokens return `401` and clear the cookie. CSRF/origin failures return `403`; rate limits return `429` with retry guidance.
- Redis limiter keys should use a one-way digest of normalized email plus a separate IP key; set TTLs and bounded counters. Avoid retaining raw email in Redis key names.
- Audit events may record user id, event type, time, and request correlation id, never credentials or token material.
- Refresh-token cleanup removes expired rows only after the replay detection retention window. The database unique email constraint handles concurrent registration races.

## Current implementation status

PostgreSQL/Prisma models, registration, login, JWT issuance, refresh rotation, reusable access-token middleware, `GET /api/v1/auth/me`, and `POST /api/v1/auth/logout` are implemented and integrated with the frontend. The processing requirements above include planned Redis limiting and backend confirmation and terms validation.

Access-token verification fixes the algorithm to HS256, checks issuer/audience and required claim types, and loads the active user from PostgreSQL. Only a safe profile is attached to `request.user`; `/me` explicitly returns id, fullName, email, role, and createdAt. Invalid credentials produce `401`; database failures propagate to generic `500` handling.

Logout hashes the presented cookie, locates the matching token, and takes the same user row lock as refresh before setting `revokedAt` on that token only. It is idempotent and clears the cookie with matching options. It does not depend on a usable access JWT. Origin and CSRF header checks run first. Already issued access tokens remain valid until expiry, subject to active-account checks. The existing refresh replay rule still revokes all remaining user refresh sessions if a revoked token is used to refresh. Clients must serialize logout and refresh: logout of an old cookie does not revoke a successor that was already issued by rotation.

## Application API key flow

1. `apiKeyMiddleware` reads `X-API-Key`, validates the format and identifies the environment prefix, then hashes the full credential with SHA-256.
2. The API key service uses one conditional PostgreSQL update against the digest. It joins the application and owner, checks active flags, requires a matching environment, and matches only unrevoked and unexpired keys. The update sets `last_used_at` and returns the application and key IDs when successful.
3. The middleware attaches `request.application` with `id`, `userId`, and `environment`, plus `request.apiKey` with the key ID. All credential rejections use the same `401` error. Database errors use generic server error handling.

JWT-protected management routes scope the list, detail and revoke operations to the authenticated owner and application. Listing uses a single snapshot for the bounded page and matching count, and computes status from timestamps. Detail and revoke queries also scope by key ID. Revocation sets `revokedAt` only if null and returns the retained row. Selection for management omits the stored digest, and projection exposes the display prefix only as a masked identifier.

Key issuance and environment edits take an application row lock to serialize changes. When the environment changes, the same transaction sets `revokedAt` on the application's unrevoked keys. Ordinary edits within the same environment and status toggles preserve key history and revocation timestamps. API key authentication reads PostgreSQL on each request and records successful use without a cache. Revocation does not cancel a handler already authorized before the revocation committed.

## Notification API workflow

1. Authenticate `X-API-Key` using the existing middleware, then validate the body, idempotency header, path or query. The application ID and environment come from the authenticated key. Every notification lookup uses the application ID.
2. Normalize the schedule to UTC, apply the default priority, and sort object keys and channel entries before computing the SHA-256 fingerprint. PostgreSQL arbitrates competing inserts on `(application_id, idempotency_key)`. An insert that encounters an existing key waits for the winner if necessary, then compares fingerprints under read committed isolation. Return the current notification on a match or `409 IDEMPOTENCY_KEY_REUSED` on a mismatch. Check the allowed scheduling window only for a new notification.
3. In the acceptance transaction, insert the deliveries and one pending dispatch row per delivery at generation 1, with availability set to the schedule or intake time. Commit before responding. Any failure rolls back the notification and all its deliveries and events. List history through a keyset cursor bound to the application, filters and sort order. Detail selects safe fields, with attempt summaries limited to status and timing.
4. Cancellation takes a notification row lock scoped to the application. Check all delivery states, leases and attempt records while holding that lock. Set the parent and deliveries to `CANCELLED`, increment their status version and dispatch generations respectively, cancel unpublished dispatch events, and insert one status event. Repeated cancellation returns the same state. Future claims must take the same row lock and honor generation and state before dispatch.

## RabbitMQ connection and publishing

The backend owns one AMQP connection and a reusable confirm channel per process. It connects in the background so HTTP can continue persisting notifications during a broker outage. An unexpected connection or publisher-channel closure triggers reconnection with jittered exponential delays, starting around 500 ms and capped at 30 seconds. Each connection reasserts the exchanges, queues and bindings before accepting publishes. A RabbitMQ resource alarm pauses new publishes until the broker unblocks the connection. Shutdown stops reconnect attempts and new publishes, allows up to five seconds for outstanding confirms, then closes the connection.

The outbox worker calls `publishNotificationEvent` with a validated event envelope. Every message includes `eventId`, `eventType`, `applicationId` and `notificationId`. Dispatch and dead-letter messages also include `deliveryId`, `channel` and `dispatchGeneration`. Dispatch includes `priority`. Status events carry `version` and `status`. The publisher validates this field allowlist and sets the AMQP `messageId` to the stable outbox event UUID. Each publish attempt has a separate correlation ID for mandatory returns. Recipients, content and credentials are absent from the message.

The publisher requests persistence and mandatory routing and resolves only after a positive broker confirmation without a return. An unroutable message returns `UNROUTABLE`. A closed channel, negative acknowledgement or timeout rejects the publish. There are at most 64 outstanding confirmations. A full client write buffer pauses new publishes until `drain`. The relay should defer work when it receives `BROKER_BACKPRESSURE`. A 15-second confirmation timeout recycles the connection. Confirm loss can leave the broker outcome unknown, so the relay must keep the outbox row and retry with the same event ID. A confirmation covers broker acceptance and routing, and a consumer must still deduplicate and verify database state before delivery. [RabbitMQ publisher confirms](https://www.rabbitmq.com/docs/confirms) · [amqplib Channel API](https://amqp-node.github.io/amqplib/channel_api.html)

### Outbox event processing

1. Claim up to `OUTBOX_BATCH_SIZE` due `PENDING` events or expired `PROCESSING` events through one PostgreSQL statement using `FOR UPDATE SKIP LOCKED`. Each claim assigns a new token and expiry from the database clock. Once committed, other workers can pick up unrelated rows. [PostgreSQL locking clause](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE)
2. In a short transaction, take the parent lock also used by cancellation, verify the claim and check dispatch state, generation and due time. Cancel superseded dispatches. Record the publish attempt and refresh its lease before sending. The worker releases all database locks before calling RabbitMQ.
3. Finalize only with the current unexpired lease token. After a dispatch confirm, record `PUBLISHED`, advance the same generation to `QUEUED` when eligible, and append a versioned status event in one transaction. Preserve later delivery states. If cancellation took effect after preparation, a broker copy may still exist. Future consumers must check notification status and generation under the same parent lock before claiming a send.
4. On a temporary publish failure, record a safe error code and set the next eligible time using exponential backoff with jitter between half and all of the capped interval. Invalid envelopes and exhausted attempts become `FAILED`. Store the last attempt timestamp and error for inspection. A broker outage pauses claims, and a database operation failure backs off the worker. Empty polls back off from 500 ms to 5 seconds by default.
5. If a database write fails after the broker confirms, the row becomes eligible after its lease expires. A replay may arrive twice with the original event ID. Consumers should use delivery ID, dispatch generation and persisted state to avoid repeating work. Status consumers should ignore versions already observed and refetch when needed. Failed or exhausted events require operator inspection before recovery, since a missing confirmation can leave an unknown broker outcome.

The worker runs independently with `npm run worker:outbox`. SIGINT or SIGTERM stops new batches and allows the current batch to finish, then closes RabbitMQ and PostgreSQL. A 30-second shutdown deadline exits the process and leaves unfinished leases available for recovery after expiry.

## Proposed delivery workflow

```mermaid
sequenceDiagram
    participant C as External application
    participant A as Express API
    participant D as PostgreSQL
    participant R as Outbox relay
    participant Q as RabbitMQ
    participant W as Channel worker
    participant P as Provider
    participant S as Socket.IO gateway
    C->>A: Submit notification with API key and idempotency key
    A->>D: Authenticate application key
    A->>A: Validate request and reserve quota in Redis
    A->>D: Commit notification with idempotency key, deliveries and outbox
    D-->>A: Commit acknowledged
    A-->>C: 202 Accepted and status URL
    R->>D: Lease due dispatch events
    R->>Q: Publish persistent messages to channel queues
    Q-->>R: Confirm routed publishes
    R->>D: Record publication
    Q->>W: Deliver dispatch message
    W->>D: Claim generation and record send intent
    W->>P: Submit with per-provider delivery identifier
    P-->>W: Acceptance, rejection or ambiguous outcome
    W->>D: Commit outcome, status change and any retry outbox event
    W->>Q: Acknowledge message
    R->>Q: Publish committed status change
    Q->>S: Deliver status event
    S-->>S: Emit to authorized application room
```

1. The planned intake quota debits the Redis bucket by requested channel count before idempotency processing. Once delivery adapters are enabled per channel, check current availability before accepting new work. A matching replay still succeeds after its original scheduled time.
2. A single transaction creates the notification, its channel deliveries, and one dispatch outbox event per delivery. Immediate work is due at acceptance. Scheduled work uses `availableAt = scheduledAt`. The API returns after commit, even if no worker has started. A polling relay claims due rows using row locks and `SKIP LOCKED`, records a lease, and commits before doing network I/O. Only a positive broker confirm with no mandatory return marks the event published. An unconfirmed event is eligible again after lease expiry.
3. A worker treats the broker envelope as a pointer. Verify its application, channel, and dispatch generation against PostgreSQL and claim the delivery with a finite lease. The same notification row lock coordinates cancellation and changes to delivery state. Acquire it before locking its deliveries when both are needed. Duplicate, stale, cancelled, or already claimed generations can be acknowledged once the database verifies their disposition. A recovery sweep owns the responsibility for expired claims. Before recording a provider submit intent, recheck the current application and owner status, verify the application's environment matches its acceptance snapshot, and enforce recipient suppressions. Fail that delivery with a safe reason if one of these checks blocks it. Revocation of the intake credential blocks new requests and does not withdraw accepted work. Never hold a database lock across a network provider call.
4. Save attempts and the delivery result before acknowledging the broker. A retry transaction records the next due time, increments the generation, and inserts its dispatch event. Record status-change events in the same transaction as state changes. Authenticated provider receipts are deduplicated by provider account and event ID. Associate them with the correct provider attempt and preserve unmatched authenticated receipts for bounded reconciliation when they arrive before acceptance is saved.
5. The dashboard gateway consumes status events after commit and emits application ID, notification ID, status, and version to an authorized room. Clients deduplicate by version and fetch the latest status after reconnect. PostgreSQL remains authoritative even if an event arrives out of order or the socket gateway is unavailable.

### Delivery states and notification rollup

| Delivery state | Meaning and valid next states |
| --- | --- |
| `ACCEPTED` | Immediate delivery committed. Advance to `QUEUED`, `PROCESSING`, or `CANCELLED`. May fail once the send deadline is reached. |
| `SCHEDULED` | Waiting for its due time. After it is due, advance to `QUEUED` or `PROCESSING`. May be cancelled before claim or failed once the send deadline is reached. |
| `QUEUED` | Relay recorded a routed broker confirm. Advance to `PROCESSING` or `CANCELLED`, or fail once the send deadline is reached. A worker may claim a due delivery before the relay records `QUEUED`. The relay never overwrites a newer state or generation. |
| `PROCESSING` | Current generation has a worker claim or an attempt being reconciled. Advance to `SENT`, `DELIVERED` for a durable in-app write, `RETRYING`, or `FAILED`. |
| `RETRYING` | Retry is recorded with a due time. Advance to `QUEUED` or `PROCESSING` once due, or `FAILED` when the send deadline is reached. Cancellation requires that no provider submission has begun for any channel. |
| `SENT` | An external provider accepted the message. An authenticated receipt can advance it to `DELIVERED` or report a definitive failure as `FAILED`. Never retry solely because a delivery receipt is missing. |
| `DELIVERED` | A provider confirmed delivery, or the in-app item was durably written to its recipient inbox. This does not indicate that a person read the message. |
| `FAILED` | Terminal failure, suppression, expired send deadline, or unresolved provider outcome. Record a safe reason. |
| `CANCELLED` | Terminal state set by a successful pre-dispatch cancellation. Any broker copy is ignored. |

Provider receipt state is separate from dispatch state. Report `PENDING` after acceptance if receipts are supported, `UNSUPPORTED` otherwise, and `UNCONFIRMED` if the receipt window expires. Retain `SENT` when delivery cannot be confirmed. Verified receipts may advance a retained `SENT` record after the receipt window. Ignore duplicates and stale attempts. Preserve terminal state if receipt events conflict and flag them for reconciliation.

Compute overall status from all deliveries. If dispatch work remains, take the first state present in the following order. Use `PROCESSING`, `RETRYING`, `QUEUED`, `ACCEPTED`, then `SCHEDULED`. Once dispatch work ends, use `CANCELLED` when all were cancelled and `DELIVERED` when all were confirmed. Use `SENT` when all were accepted or delivered and at least one remains `SENT`. Use `PARTIALLY_DELIVERED` when some channels were accepted or delivered and others failed or were cancelled. Otherwise use `FAILED`. For partial outcomes, return each delivery so callers can see which channels are confirmed. A later receipt may change the rollup.

Cancellation locks the notification and its deliveries together. It succeeds only if all deliveries are in a cancellable state and none has been claimed by a worker at that moment or recorded a provider submit intent. Preserve an existing cancellation and return it on repetition. The transaction cancels pending dispatch rows and records a status change. Broker messages already published or in flight are harmless because claims check the persisted status.

### Failure handling and recovery

| Scenario | Planned response |
| --- | --- |
| Duplicate submission, redelivery, or relay crash after broker confirm | Return the existing notification for a matching idempotency key. Republish unconfirmed outbox events with the same event ID. Use delivery state and generation to avoid duplicate processing. Publisher confirms and consumer acknowledgements are independent. [RabbitMQ acknowledgement and confirm reference](https://www.rabbitmq.com/docs/confirms) |
| Worker crash before provider submission | Recover expired leases using the recorded attempt state. If there was no persisted send intent, schedule a new generation through the outbox. Use a lease token to reject stale completions. |
| Worker crash or timeout with a send intent | Treat the outcome as unknown. Reconcile with provider lookup, a verified receipt, or the same provider idempotency key while its guarantee remains valid. With no safe way to retry, keep it under bounded reconciliation and finish with `FAILED` and `DELIVERY_OUTCOME_UNKNOWN`. A recipient may already have received it. Do not fail over on ambiguity or claim exactly-once delivery. |
| Broker disconnected or publish unroutable | Keep the outbox row pending, reconnect with backoff, and retry. Alert on oldest due event and returned publishes. When the backlog exceeds a configured admission limit, throttle new submissions with `503`. |
| PostgreSQL unavailable | Return `503` for operations requiring persistence. If commit status is unknown, the caller retries with the same idempotency key. Pause relay and consumers, reconnect with backoff, and leave broker messages unacknowledged until a durable disposition exists. |
| Provider 429 or confirmed transient non-acceptance | Schedule another attempt using exponential backoff with full jitter. Start at 5 s with a 15-minute cap and respect a trusted provider `Retry-After` as a minimum. Allow at most five send attempts within 24 hours after eligibility. If the next safe attempt exceeds that deadline, finish with a failure reason. |
| Repeated provider errors | Open a circuit per provider and channel and probe after a cooldown. Defer work while open without charging a send attempt. Support secondary providers in a later release only when the prior provider is known to have rejected the submission and consent, sender configuration, and quotas permit the switch. |
| Permanent provider rejection or exhausted retries | Persist `FAILED` and a reason. Publish a sanitized dead-letter notice for exhausted or ambiguous sends through the outbox. Broker poison messages go to a quarantine queue. Operators inspect the stored attempt history and initiate controlled recovery only when safe, with no automatic DLQ replay. |

The send deadline is 24 hours after the original dispatch due time. A sweep finalizes overdue, unclaimed work as `FAILED` and suppresses its unpublished dispatch events. A worker rechecks the deadline before starting a send. Recover an expired in-flight claim according to its send intent, since reaching the deadline does not establish what the provider did.

The outbox closes the database-to-broker gap by preserving the intent to publish with the state change. It makes recovery repeatable when publishing fails, but retransmitting an event is expected. It cannot make PostgreSQL and a provider's send API one atomic operation.

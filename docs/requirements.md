# NotifyHub Requirements

## Scope and current frontend contract

The requirements below describe the original account authentication design. Authentication, Application Management, and API Key Management are implemented. The [API contracts](api-documentation.md) document the shipped behavior. The registration form collects `fullName`, `email`, `password`, `confirmPassword`, and acceptance of terms. Confirmation and terms acceptance are frontend checks. Login uses `email`, `password`, and an optional `rememberMe` choice that selects the session lifetime.

## Functional requirements

- Registration accepts a trimmed full name, normalized email, password, matching confirmation, and accepted terms. The server validates all fields and creates an active user with the default `USER` role. Duplicate email addresses are rejected.
- Login validates email and password, rejects inactive accounts, and returns a generic credential error for unknown email or incorrect password. Successful login creates a refresh session and returns a short-lived access token and safe user profile.
- Access tokens are signed JWTs with subject user UUID, role, issuer, audience, issued-at, expiry, and unique token identifier. The initial access lifetime is 15 minutes.
- Refresh tokens are cryptographically random opaque values. Only a SHA-256 hash is stored in PostgreSQL. The token is rotated on every successful refresh; the prior record is revoked before a replacement is issued.
- Default refresh-session lifetime is 7 days. `rememberMe: true` selects 30 days. Both values are absolute expiry limits; refresh does not extend an already expired session.
- Logout revokes the presented refresh token when present and clears its cookie. An access JWT already issued remains valid until its short expiry; protected operations also check account activity.
- `GET /api/v1/auth/me` returns the current safe user profile when presented with a valid access token.
- Protected API routes require a valid bearer access token and authorize using server-trusted claims and current account status. The frontend keeps access tokens in memory, not browser persistent storage.
- Missing, malformed, expired, revoked, or invalid tokens are rejected consistently. Refresh failure clears the refresh cookie and requires sign-in again.

## Workflows

### Registration

1. Client validates fields and submits `fullName`, `email`, `password`, `confirmPassword`, and `acceptedTerms`.
2. API normalizes email, validates lengths and password policy, confirms equality and terms acceptance, then hashes the password with bcrypt.
3. API creates the user with default role and active status. A unique database constraint is the final duplicate-registration guard.
4. API returns `201` and the safe user profile. This design does not automatically authenticate registration; the user signs in separately.

### Login and session creation

1. Client sends normalized email, password, and optional `rememberMe`.
2. API rate-limits the attempt, loads the account, and compares the password with bcrypt. Unknown-account and wrong-password responses are indistinguishable.
3. API creates a refresh-token record, sets the raw refresh token in an HttpOnly cookie, and returns a 15-minute access JWT with the safe user profile.
4. Client retains the access token in memory and uses `Authorization: Bearer <token>` for protected API requests.

### Refresh, rotation, and logout

1. Client calls refresh with the refresh cookie and the required CSRF protection.
2. API hashes the cookie value and locates a non-revoked, unexpired record. It revokes that record and creates a replacement refresh token in the same session lifetime policy.
3. API returns a new access JWT and replaces the cookie. Reuse of a revoked token is treated as token theft: revoke all active refresh sessions for that user and require fresh login.
4. Logout revokes the presented refresh record and clears the cookie. Repeated logout is safe and returns success.

## Non-functional and security requirements

- Use TLS in deployed environments; production refresh cookies are `HttpOnly`, `Secure`, and `SameSite=Strict` where deployment topology permits. Set a narrow cookie path covering auth refresh/logout endpoints.
- Never store or return raw passwords, password hashes, or raw refresh tokens. Do not put access tokens in localStorage, sessionStorage, URLs, or logs.
- Use bcrypt with a deployment-reviewed work factor (initial target cost 12, configurable and benchmarked). Reject passwords shorter than 8 characters; do not impose character-class requirements that the current form does not enforce.
- Normalize email consistently (trim and lowercase) before lookup and persistence. Enforce uniqueness in PostgreSQL and handle concurrent registration conflicts as `409`.
- Apply Redis-backed login rate limits by IP and normalized account identifier, with a bounded attempt window and `429` response. Avoid account enumeration through differing login messages.
- Validate request shape and size on the server. Never trust client role or account status. Avoid logging credentials, cookies, authorization headers, or token values.
- CORS uses an explicit frontend-origin allowlist with credentials only where cookies are needed. Refresh and logout require same-origin/allowed-origin checks and a CSRF protection mechanism in addition to SameSite cookies.
- Password recovery, email verification, OAuth, MFA, and organization/team membership are future enhancements and are outside this initial design.

## Notification service requirements

The notification endpoints, data model, broker, workers, provider integrations, and dashboard updates described here are proposed.

### Functional scope

| Phase | Capabilities |
| --- | --- |
| Initial release | Transactional email through the unified API. Accept a single recipient per selected channel, starting with email. Support immediate and scheduled dispatch, high/normal/low priority, idempotent submission, delivery history, status, cancellation before dispatch starts, and bounded retries. Record provider acceptance and authenticated delivery receipts when available. Stream status updates to authorized dashboard sessions. |
| Additional channels and resilience | Add SMS, push, and in-app workers behind the same API contract. Enable multiple channels per request as their adapters become available. Provide an application-scoped durable inbox for in-app messages and define its recipient access before rollout. Add provider failover only for failures that establish no acceptance. |
| Content and audience tools | Add versioned templates, user preferences, bulk submission and campaigns. Define recipient consent, unsubscribe and suppression operations for any new notification category before enabling it. Reuse the single-notification workflow for each recipient in a bulk job. |

An application can request only its own resources. Each enabled channel is validated before acceptance. If one requested channel is unavailable, reject the entire request so callers know exactly what was accepted. Manual cancellation applies to the whole notification before any worker owns a delivery or any provider submission has started.

### Non-functional requirements and launch goals

| Concern | Initial design requirement or target |
| --- | --- |
| API latency | Aim for p95 ≤ 250 ms and p99 ≤ 750 ms for valid, non-throttled submissions in the same region. Measure request receipt to durable acceptance response, including authentication and rate limiting. |
| Throughput | Aim for 50 submissions/s across multiple applications and 100 channel dispatches/s in a separate test with a preloaded backlog and stub provider. Start with two API processes and two email workers on a 4 vCPU, 8 GB test host. Measure sustained operation for 15 minutes. Real delivery throughput depends on provider quotas and response times. |
| Dispatch latency | Aim for p95 ≤ 5 s from immediate acceptance to the first dispatch attempt under healthy, unsaturated conditions, and p95 ≤ 10 s from a scheduled time to the first attempt. Provider delivery time is outside these targets. |
| Scalability | Scale stateless HTTP processes and each channel's workers separately. Bound database pools, consumer prefetch, and provider concurrency. Reserve capacity for normal and low priority work. |
| Availability and fault tolerance | Use 99.5% monthly availability of the notification HTTP API as an initial deployment goal. Track provider and dispatch availability separately. Keep requests already accepted recoverable during transient broker or provider outages. A single-host Compose deployment does not provide high availability. |
| Reliability and consistency | Commit the notification, channel deliveries, and dispatch events together before replying. Use at-least-once messaging and idempotent workers. Keep status and retry decisions in PostgreSQL. Never promise exactly-once provider delivery. |
| Security and tenant isolation | Authenticate programs with application API keys and dashboard users with JWTs. Scope records, idempotency, throttles, suppressions, and socket rooms to an authorized application. Restrict roles and provider credentials by component. |
| Maintainability and observability | Use the existing Node.js project, provider adapters, versioned event envelopes, and reproducible integration tests. Monitor API latency, errors, backlog age, delivery failures, retries and dead letters. Document recovery steps before production rollout. |

These numbers are launch goals. Record the actual load-test setup, capacity and failure behavior before publishing any performance claims.

### Privacy and abuse prevention

- Start with transactional messages and verified senders controlled by the platform. The calling application supplies recipients only for traffic it is authorized to send. Apply an application-scoped suppression check at dispatch, including any provider opt-outs or hard bounces the integration can report. Stop sends when a recipient is suppressed. Enable marketing only after opt-in, unsubscribe, and suppression enforcement are available for the relevant channel. Future preferences are evaluated at dispatch so scheduled sends respect later changes.
- Use TLS on public connections and encrypted storage and backups for recipient and content data. Limit access to sending roles, redact credential headers and request bodies from logs, and keep addresses, message content, and API keys out of broker messages, dashboards' status events, and metrics labels.
- Inject provider credentials and webhook verification secrets at runtime through deployment secrets. Separate development and production credentials, scope access to each adapter and sender, and rotate credentials without changing notification records. Verify callback signatures before accepting receipts and deduplicate trusted provider event IDs.
- Rate-limit per application across API keys. Cap recipients, payload size, priority usage, and scheduling horizon. Use provider quotas and bounded queues to limit backlogs. Use Redis as a limiter and cache, while PostgreSQL remains authoritative for ownership and notification records.
- Start with a 7-day payload retention goal after dispatch ends and a 90-day redacted metadata history. Retain scheduled payloads until dispatch or cancellation and keep any data still needed for retries or receipt correlation. Define backup expiry, suppression retention, deletion, and exceptions before production use.

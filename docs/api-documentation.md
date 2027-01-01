# NotifyHub API Contracts

## Implemented authentication behavior

Login and refresh are implemented. Login accepts `email`, `password`, and optional boolean `rememberMe`. Refresh accepts the `notifyhub_refresh` HttpOnly cookie, an `Origin` exactly matching a configured `CORS_ORIGINS` entry, and the custom header `X-NotifyHub-CSRF: 1`. The header is a browser preflight requirement, not a secret token; exact-origin CORS enforcement and server-side origin checks are required with it. Send browser requests with credentials enabled. Development cookies omit Secure for local HTTP; production cookies require HTTPS and use Secure. Cookie path is `/api/v1/auth`, with SameSite=Strict in both environments. Frontend and API must be deployed on the same site for this cookie policy.

Both endpoints return `200` with `accessToken`, `tokenType`, `expiresIn` (seconds), and safe `user` fields, and set the refresh cookie. They never return the raw refresh token in JSON. Invalid login credentials and inactive accounts share the same `401` response. Invalid refresh sessions return `401` and clear the cookie. Missing or disallowed origin/custom header on refresh returns `403` without changing sessions. Validation failures return `400`.

Refresh preserves the original absolute expiry (default 7 days; 30 with remember me). Concurrent use of a refresh token allows at most one rotation. A second use is replay and revokes all of that user's active refresh tokens, including the newly rotated session; clients must serialize refresh requests and sign in again after replay. Already issued access JWTs remain valid until expiry. Registration is implemented with `fullName`, `email`, and `password` as specified in its implementation phase; confirmation/terms fields in the original design below remain frontend concerns for now. Logout and the protected current-user route are implemented. Redis rate limiting and frontend integration remain pending; any references below to rate limiting describe planned behavior.

Backend configuration: `JWT_ACCESS_SECRET` (random secret of at least 32 bytes), `JWT_ISSUER`, `JWT_AUDIENCE`, `ACCESS_TOKEN_TTL_SECONDS` (default 900), `REFRESH_TOKEN_TTL_DAYS` (7), `REMEMBERED_REFRESH_TOKEN_TTL_DAYS` (30), `CORS_ORIGINS` (comma-separated exact origins), and `NODE_ENV`. Existing `DATABASE_URL` is also required. Keep secrets in the ignored backend `.env`; `.env.example` provides placeholders. Run PostgreSQL-backed regression tests from `backend` with `npm test`; tests create uniquely named temporary users and delete them and their sessions afterward.

Base path: `/api/v1/auth`. JSON requests and responses use UTF-8. Responses never include password hashes or raw refresh tokens. Auth errors use a consistent object: `{"error":{"code":"...","message":"..."}}`. Validation errors may include `details` with field names and safe messages.

## `POST /api/v1/auth/register`

Public, rate-limited. Request:

```json
{
  "fullName": "Alex Morgan",
  "email": "alex@example.com",
  "password": "a-long-password",
  "confirmPassword": "a-long-password",
  "acceptedTerms": true
}
```

Validation: `fullName` required, trimmed, 1–120 characters; email required, trimmed and normalized lowercase, valid format and at most 320 characters; password required, 8–72 UTF-8 bytes (bcrypt input ceiling), `confirmPassword` must match; `acceptedTerms` must be `true`. Ignore/reject client-supplied `role`, `isActive`, and unknown fields. Success `201 Created`:

```json
{"user":{"id":"uuid","fullName":"Alex Morgan","email":"alex@example.com","role":"USER","isActive":true,"createdAt":"2026-01-01T12:00:00.000Z"}}
```

Statuses: `400` validation failure; `409` email already registered; `413` oversized body; `429` rate limit; `500` unexpected failure. Registration does not issue tokens in this design.

## `POST /api/v1/auth/login`

Public, Redis-rate-limited. Request:

```json
{"email":"alex@example.com","password":"a-long-password","rememberMe":true}
```

`rememberMe` is optional and defaults to `false`. Validate email and non-empty password; normalize email. Success `200 OK` returns:

```json
{"accessToken":"<short-lived-jwt>","tokenType":"Bearer","expiresIn":900,"user":{"id":"uuid","fullName":"Alex Morgan","email":"alex@example.com","role":"USER","isActive":true,"createdAt":"2026-01-01T12:00:00.000Z"}}
```

Also set the opaque refresh token in an HttpOnly cookie; never include its value in JSON. Cookie expiry is 7 days by default or 30 days with remember me. Statuses: `400` malformed request; `401` generic invalid credentials or inactive account; `413` oversized body; `429` rate limit; `500` unexpected failure.

## `POST /api/v1/auth/refresh`

Requires refresh cookie and CSRF/origin validation. No token in JSON. On success rotate the refresh token and return the same access-token/user shape as login with a new `expiresIn`; replace the cookie with the new token. Preserve the original session's absolute expiry. Statuses: `200` success; `401` missing, expired, revoked, malformed, or replayed refresh token (clear cookie); `403` CSRF/origin check failed; `429` rate limit; `500` unexpected failure.

## `POST /api/v1/auth/logout`

Requires an allowed `Origin` and `X-NotifyHub-CSRF: 1`, matching refresh protection. Include the `notifyhub_refresh` cookie when available; no JSON fields or access token are required. Revoke the matching refresh record, clear the cookie using the same path, HttpOnly, Secure, and SameSite attributes, and return `204 No Content` with an empty body. Repeated logout and missing, unknown, malformed, or already revoked refresh cookies also return `204`. Other sessions are not revoked by logout. Logout still works when an Authorization header contains an expired access JWT because this endpoint does not use access-token middleware. Statuses: `403` CSRF/origin check failed (no revocation or cookie clearing); `500` unexpected failure.

Previously issued access JWTs remain valid until their configured expiry (15 minutes by default) unless an explicit access-token revocation mechanism is introduced. Protected requests still reject deleted/inactive accounts immediately. Refreshing a logged-out token returns `401`; the existing replay policy also revokes the user's remaining refresh sessions when a revoked token is submitted to refresh. Clients should discard their in-memory access token after logout. For the same browser session, serialize refresh and logout operations; with the current two-table design, logout revokes only the presented token, not a successor already issued by a completed rotation.

## `GET /api/v1/auth/me`

Requires `Authorization: Bearer <access-token>`. The reusable `authMiddleware` verifies HS256 signature, issuer, audience, expiry, UUID subject and token id, role claim shape, and issued-at time. It queries PostgreSQL for the current active user and attaches a safe profile to `request.user`; no permission policy is applied. Missing, malformed, invalid, or expired JWTs and absent/inactive users return `401` with `WWW-Authenticate: Bearer` and `{"error":{"code":"INVALID_ACCESS_TOKEN","message":"A valid access token is required."}}`. Database failures return a generic `500`.

Success `200 OK` returns current database values with `Cache-Control: no-store`:

```json
{"user":{"id":"uuid","fullName":"Alex Morgan","email":"alex@example.com","role":"USER","createdAt":"2026-01-01T12:00:00.000Z"}}
```

No password, password hash, refresh token, refresh hash, or session metadata is returned.

## Token and cookie contract

Access JWT lifetime defaults to 15 minutes; verification uses a fixed HS256 algorithm allowlist and validates `iss`, `aud`, `sub`, `iat`, `exp`, `jti`, and role shape. Refresh tokens are high-entropy opaque random values with server-side SHA-256 hashes. Production cookie: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age` matching session expiry. Development omits `Secure` for local HTTP. Refresh/logout require exact-origin CORS allowlisting and the custom CSRF header. Registration, login, refresh, logout, and current-user endpoints are implemented; Redis protection is pending.

## Application Management API

All endpoints below require `Authorization: Bearer <access-token>` for an active account. Write requests use JSON. The account identified by the token owns every application created through the API. Unknown body fields, including `userId`, are rejected. The response for a single application is `{ "application": { ... } }` and application IDs in URLs must be valid UUIDs.

| Method | Path | Request | Success |
| --- | --- | --- | --- |
| POST | `/api/v1/applications` | Required `name` and `environment`. Optional `description`. | `201` with the created application. |
| GET | `/api/v1/applications` | Optional query parameters below. | `200` with the owner's applications and pagination. |
| GET | `/api/v1/applications/:id` | Application UUID in the path. | `200` with the application. |
| PATCH | `/api/v1/applications/:id` | At least one of `name`, `description`, or `environment`. Omitted fields stay unchanged. | `200` with the updated application. |
| PATCH | `/api/v1/applications/:id/status` | `{"isActive":false}` to deactivate or `{"isActive":true}` to activate. | `200` with the application. Repeating the same status leaves `updatedAt` unchanged. |

Names are trimmed and must contain 1 to 120 characters after trimming. The environment must be `DEVELOPMENT` or `PRODUCTION`. The optional description accepts up to 2,000 characters or `null`. Use `null` to clear it. New applications start active. Names are case sensitive and unique within each owner and environment, including for inactive applications.

Example registration body:

```json
{"name":"Billing","description":"Transactional invoice messages","environment":"PRODUCTION"}
```

An application object contains:

```json
{
  "id": "d5039cc1-8f75-4dea-98c8-41cf3bd14c1a",
  "userId": "5f578716-3616-4d77-99e8-8227d56c45f1",
  "name": "Billing",
  "description": "Transactional invoice messages",
  "environment": "PRODUCTION",
  "isActive": true,
  "createdAt": "2026-01-01T12:00:00.000Z",
  "updatedAt": "2026-01-01T12:00:00.000Z"
}
```

### List query parameters

| Parameter | Accepted values | Default |
| --- | --- | --- |
| `page` | Integer from 1 to 1,000,000 | `1` |
| `limit` | Integer from 1 to 100 | `20` |
| `search` | Case-insensitive literal substring of the name, up to 120 characters | Any name |
| `environment` | `DEVELOPMENT` or `PRODUCTION` | Both |
| `isActive` | `true` or `false` | Both |
| `sortBy` | `name` or `createdAt` | `createdAt` |
| `sortOrder` | `asc` or `desc` | `desc` |

List responses use `{ "applications": [...], "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 } }`. The total counts records matching the filters before pagination. A page beyond the last one returns an empty list. When no records match, `totalPages` is zero. Sorting uses the application ID to break ties.

### Application errors

Errors use `{ "error": { "code": "...", "message": "..." } }`. Zod errors also include `details` with field names and messages.

| Status | Code | When it occurs |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` or `INVALID_JSON` | Invalid UUID, body, query, or JSON. |
| `401` | `INVALID_ACCESS_TOKEN` | Missing or invalid token, or the account is inactive. |
| `404` | `APPLICATION_NOT_FOUND` | The UUID is valid but the application does not exist for the current owner. |
| `409` | `APPLICATION_NAME_CONFLICT` | The name already exists in the owner's target environment. The database also enforces this during concurrent requests. |
| `413` | `PAYLOAD_TOO_LARGE` | The JSON body exceeds 16 KB. |
| `500` | `INTERNAL_SERVER_ERROR` | An unexpected failure. |

## API Key Creation

`POST /api/v1/applications/:id/api-keys` requires `Authorization: Bearer <access-token>` for the application's authenticated owner. The application ID is a UUID. Only active applications can issue keys.

The JSON body requires a `name` of 1 to 120 characters after trimming. An optional `expiresAt` must be a future ISO 8601 date and time with a timezone. Omit it to create a key without an expiration. The server derives the key environment from the stored application.

```json
{
  "name": "Invoice service",
  "expiresAt": "2030-01-01T00:00:00Z"
}
```

A successful response is `201 Created` with `Cache-Control: no-store`. Save the value of `key` when you receive it. The API returns the complete key only in this response.

```json
{
  "apiKey": {
    "id": "f91fcaf2-d1d9-4c7b-a447-b0ae4e949ca0",
    "applicationId": "d5039cc1-8f75-4dea-98c8-41cf3bd14c1a",
    "name": "Invoice service",
    "keyPrefix": "nh_live_aB3dE6_F",
    "expiresAt": "2030-01-01T00:00:00.000Z",
    "lastUsedAt": null,
    "revokedAt": null,
    "createdAt": "2027-01-01T12:00:00.000Z"
  },
  "key": "nh_live_aB3dE6_F<redacted>"
}
```

Development keys begin with `nh_test_` and production keys with `nh_live_`. The API stores a SHA-256 digest and a public display prefix. Keep the full value out of logs and URLs. The digest remains server-private.

| Status | Code | When it occurs |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` or `INVALID_JSON` | Invalid body, UUID, or JSON. |
| `400` | `API_KEY_EXPIRATION_IN_PAST` | The expiration has already been reached. |
| `401` | `INVALID_ACCESS_TOKEN` | Missing or invalid JWT, or an inactive account. |
| `404` | `APPLICATION_NOT_FOUND` | The application does not exist for the current owner. |
| `409` | `APPLICATION_INACTIVE` | The owner must activate the application before issuing keys. |
| `413` | `PAYLOAD_TOO_LARGE` | The JSON body exceeds 16 KB. |
| `500` | `INTERNAL_SERVER_ERROR` | An unexpected failure. |

## API Key Management

Send `Authorization: Bearer <access-token>` for the application's owner. The application ID and key ID are UUIDs. An owner can review and revoke keys for inactive applications. Responses include `Cache-Control: no-store`.

| Method | Path | Success |
| --- | --- | --- |
| GET | `/api/v1/applications/:id/api-keys` | `200` with `{ "apiKeys": [...], "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 } }`. |
| GET | `/api/v1/applications/:id/api-keys/:keyId` | `200` with `{ "apiKey": { ... } }`. |
| PATCH | `/api/v1/applications/:id/api-keys/:keyId/revoke` | `200` with `{ "apiKey": { ... } }`. No body is required. Repeated requests preserve the original revocation timestamp. |

Management metadata contains `id`, `applicationId`, `name`, `maskedKey`, `expiresAt`, `lastUsedAt`, `revokedAt`, `createdAt`, and `status`. The masked identifier contains the public display prefix followed by an ellipsis. Status is `REVOKED` when the key has been revoked, `EXPIRED` when an unrevoked key has reached its expiration, and `ACTIVE` otherwise. An inactive application or owner suspends use without changing this key lifecycle status. Raw keys and hashes are absent from management responses.

| List parameter | Accepted values | Default |
| --- | --- | --- |
| `page` | Integer from 1 to 1,000,000 | `1` |
| `limit` | Integer from 1 to 100 | `20` |
| `search` | Case-insensitive literal substring of the key name, up to 120 characters | Any name |
| `status` | `ACTIVE`, `EXPIRED`, or `REVOKED` | All statuses |
| `sortOrder` | `asc` or `desc` on creation date, with ties broken by ID | `desc` |

Pagination counts keys matching the filters before applying the page limit. Invalid arguments return `400 VALIDATION_ERROR`. Missing or invalid JWTs return `401 INVALID_ACCESS_TOKEN`. Listing a missing or foreign application returns `404 APPLICATION_NOT_FOUND`. A missing, foreign, or differently scoped key returns `404 API_KEY_NOT_FOUND`. Unexpected errors return `500 INTERNAL_SERVER_ERROR`.

## Application API Key Authentication

Routes that opt into the reusable middleware accept the complete key in the `X-API-Key` request header. For example, send `X-API-Key: nh_test_<key-suffix>` over HTTPS. The middleware reads only this header and authenticates the application associated with the stored digest. It checks the key's expiration and revocation, the application's active status and environment, and the owner's active status. A successful check records `lastUsedAt`. Missing, invalid, expired, revoked, or ineligible keys all return `401` with `{"error":{"code":"INVALID_API_KEY","message":"A valid API key is required."}}`.

An application environment change revokes its existing unrevoked keys. Create replacement keys afterwards and keep retired keys in the audit history. Application deactivation suspends use until reactivation and leaves revocation timestamps unchanged. The notification routes use application API keys. The key management routes continue to use JWTs.

## Notification API

Send the application's full credential in `X-API-Key` over HTTPS. The API takes the application ID from the authenticated key. A client cannot select an owner or application ID in the request. All endpoints and cursor scopes below are confined to that application. The dashboard uses separate JWT-authorized views. Responses are JSON and omit addresses, device tokens, message bodies and provider credentials.

This phase accepts and stores all four channels. The outbox relay, delivery workers, providers, application quotas and dashboard notification views are planned. A successful submission confirms durable storage.

| Method | Path | Success |
| --- | --- | --- |
| POST | `/api/v1/notifications` | `202 Accepted` with the stored notification and a `Location` for its status. A matching idempotent replay returns `200 OK` with the same notification ID and current status. |
| GET | `/api/v1/notifications/:id` | `200 OK` with overall status, channel states, safe failure codes and timestamps. |
| GET | `/api/v1/notifications` | `200 OK` with application history and an optional next cursor. |
| POST | `/api/v1/notifications/:id/cancel` | `200 OK` with the cancelled notification, including on repeat. No body is needed. |

Notification IDs are UUIDs. Metadata and history use `Cache-Control: no-store`.

### Submit a notification

Require JSON and an `Idempotency-Key` header of 1 to 128 ASCII letters, digits, dots, underscores, or hyphens. Use a new key for each logical notification and reuse it for retries. The server compares a fingerprint of the validated request, including priority, schedule, metadata, recipients and content. Default priority, equivalent timezone offsets, object key order and channel order do not affect equivalence. A matching replay sets `Idempotency-Replayed: true` and returns the original location and current status, even when the scheduled time has passed. The key is reserved for the lifetime of the notification.

```json
{
  "priority": "NORMAL",
  "metadata": { "referenceId": "invoice-123", "category": "billing" },
  "deliveries": [
    {
      "channel": "EMAIL",
      "recipient": { "email": "alex@example.com" },
      "content": { "subject": "Invoice available", "text": "Your invoice is ready." }
    },
    {
      "channel": "IN_APP",
      "recipient": { "userId": "customer-123" },
      "content": { "title": "Invoice available", "body": "Your invoice is ready." }
    }
  ]
}
```

Each request accepts 1 to 4 unique channels and one recipient for each entry. `priority` is `LOW`, `NORMAL` (default), or `HIGH`. Omit `scheduledAt` for immediate eligibility. When present, it must be a future ISO 8601 timestamp with timezone and no more than 30 days ahead. The JSON body limit is 16 KiB. Optional `metadata` accepts `referenceId` (up to 128 characters) and `category` (up to 64), both nonempty strings without whitespace or control characters. Use non-sensitive identifiers. Unknown fields and duplicate channels are rejected.

| Channel | Required recipient and inline content |
| --- | --- |
| `EMAIL` | `recipient.email` is one valid mailbox. `content.subject` is 1 to 200 characters without line breaks or control characters. `content.text` is 1 to 8,000 characters. An optional sanitized `html` part may be added when HTML support is enabled. |
| `SMS` | `recipient.phoneNumber` uses E.164 format. `content.text` is 1 to 480 characters as an initial input limit. Provider segment and country restrictions still apply. |
| `PUSH` | `recipient.deviceToken` is an opaque token of 1 to 2,048 characters without whitespace or control characters. `content.title` is 1 to 120 characters and `content.body` is 1 to 1,000 characters, subject to provider payload limits. |
| `IN_APP` | `recipient.userId` identifies a recipient inside the submitting application. `content.title` is 1 to 120 characters and `content.body` is 1 to 2,000 characters. |

The future template form will use a versioned template reference and variables per channel instead of inline content. Bulk or campaign requests will have their own endpoints and will create notifications under the same delivery contract.

### Acceptance and status responses

The API returns after PostgreSQL commits the notification, deliveries and one dispatch outbox event per delivery. The first response uses `ACCEPTED` for immediate work or `SCHEDULED` for future work. `GET` and cancellation return the same shape with the current state. This example shows a separate, single-channel submission immediately after acceptance.

```json
{
  "notification": {
    "id": "4bcd53e5-76e9-460a-96ce-5ceb4d18aa65",
    "status": "ACCEPTED",
    "priority": "NORMAL",
    "scheduledAt": null,
    "createdAt": "2027-01-15T10:00:00.000Z",
    "updatedAt": "2027-01-15T10:00:00.000Z",
    "version": 1,
    "deliveries": [
      {
        "id": "5c9fd4a8-d9f9-4fe1-a751-70fe6d4ee23b",
        "channel": "EMAIL",
        "status": "ACCEPTED",
        "confirmationStatus": null,
        "attemptCount": 0,
        "attempts": [],
        "nextAttemptAt": null,
        "acceptedAt": null,
        "deliveredAt": null,
        "failureCode": null
      }
    ]
  }
}
```

`acceptedAt` on a delivery is the provider acceptance time. `deliveredAt` records verified delivery or the durable in-app inbox write. Receipt statuses are `PENDING`, `UNSUPPORTED`, `UNCONFIRMED`, `CONFIRMED`, and `FAILED`, or `null` before receipt tracking applies. Failure codes are safe, for example `RECIPIENT_SUPPRESSED`, `RETRY_LIMIT_REACHED`, or `DELIVERY_OUTCOME_UNKNOWN`. The code for an unknown outcome means the recipient may already have received the message.

Each entry in `attempts` exposes the attempt number, status, start time, completion time and duration in milliseconds. Provider identifiers, response bodies and internal error messages are omitted.

### List and cancel

History supports `limit` (default 20, maximum 100), `cursor`, `status`, `priority`, `channel`, `from`, `to` and `sortOrder` (`asc` or `desc`, default `desc`). The channel filter matches any requested channel. Date bounds are inclusive ISO 8601 timestamps with a timezone and apply to creation time. Creation time and ID are ordered in the same direction. Response keys are `notifications` and `pagination.nextCursor`, with a null cursor at the end. A cursor is opaque and must be used with the original filters, sort direction and application. List items omit the delivery array. Detail exposes the per-channel states.

Cancellation accepts no fields. It can stop an accepted, scheduled, queued or safely deferred notification if all its deliveries are cancellable and none has a recorded worker lease or provider attempt. It invalidates old dispatch generations, cancels unpublished dispatch events and records a status event in the same transaction. Future workers must check the persisted state under the same notification row lock, including for already-published messages. Once dispatch cannot safely be cancelled, return `409 NOTIFICATION_NOT_CANCELLABLE`.

### Errors and rate limits

Use `{"error":{"code":"VALIDATION_ERROR","message":"Request validation failed.","details":[{"field":"deliveries.0.recipient.email","message":"Enter a valid email address."}]}}`. Omit `details` when there are no field errors. Responses must not echo a credential or recipient value.

| HTTP status | Error code and behavior |
| --- | --- |
| `400` | `VALIDATION_ERROR` or `INVALID_JSON` for invalid or missing headers, body, UUID, query, cursor, or schedule. |
| `401` | `INVALID_API_KEY` for missing, invalid, revoked or expired credentials, inactive accounts or applications, or environment mismatches. |
| `404` | `NOTIFICATION_NOT_FOUND` for absent records and records owned by another application. |
| `409` | `IDEMPOTENCY_KEY_REUSED` for a different payload under the same key, or `NOTIFICATION_NOT_CANCELLABLE` when dispatch has already progressed. |
| `413` | `PAYLOAD_TOO_LARGE` for requests over the configured body limit. |
| `503` | `SERVICE_UNAVAILABLE` for recognized temporary database connection failures. Back off and retry with the same idempotency key when the result of submission is uncertain. |
| `500` | `INTERNAL_SERVER_ERROR` for unexpected errors. |

Planned controls include `422 CHANNEL_NOT_ENABLED` for disabled channels and `429 RATE_LIMITED` with `Retry-After` for application quotas.

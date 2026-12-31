# Authentication API Contracts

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

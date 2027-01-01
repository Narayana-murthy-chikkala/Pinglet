# Authentication Low-Level Design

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

PostgreSQL/Prisma models, registration, login, JWT issuance, refresh rotation, reusable access-token middleware, `GET /api/v1/auth/me`, and `POST /api/v1/auth/logout` are implemented. The original processing requirements above describe the target design: Redis limiting, frontend integration, and backend confirmation/terms validation remain pending. Password recovery, email verification, OAuth, and MFA are excluded from this slice.

Access-token verification fixes the algorithm to HS256, checks issuer/audience and required claim types, and loads the active user from PostgreSQL. Only a safe profile is attached to `request.user`; `/me` explicitly returns id, fullName, email, role, and createdAt. Invalid credentials produce `401`; database failures propagate to generic `500` handling.

Logout hashes the presented cookie, locates the matching token, and takes the same user row lock as refresh before setting `revokedAt` on that token only. It is idempotent and clears the cookie with matching options. It does not depend on a usable access JWT. Origin and CSRF header checks run first. Already issued access tokens remain valid until expiry, subject to active-account checks. The existing refresh replay rule still revokes all remaining user refresh sessions if a revoked token is used to refresh. Clients must serialize logout and refresh: logout of an old cookie does not revoke a successor that was already issued by rotation.

## Application API key flow

1. `apiKeyMiddleware` reads `X-API-Key`, validates the format and identifies the environment prefix, then hashes the full credential with SHA-256.
2. The API key service uses one conditional PostgreSQL update against the digest. It joins the application and owner, checks active flags, requires a matching environment, and matches only unrevoked and unexpired keys. The update sets `last_used_at` and returns the application and key IDs when successful.
3. The middleware attaches `request.application` with `id`, `userId`, and `environment`, plus `request.apiKey` with the key ID. All credential rejections use the same `401` error. Database errors use generic server error handling.

JWT-protected management routes scope the list, detail and revoke operations to the authenticated owner and application. Listing uses a single snapshot for the bounded page and matching count, and computes status from timestamps. Detail and revoke queries also scope by key ID. Revocation sets `revokedAt` only if null and returns the retained row. Selection for management omits the stored digest, and projection exposes the display prefix only as a masked identifier.

Key issuance and environment edits take an application row lock to serialize changes. When the environment changes, the same transaction sets `revokedAt` on the application's unrevoked keys. Ordinary edits within the same environment and status toggles preserve key history and revocation timestamps. API key authentication reads PostgreSQL on each request and records successful use without a cache. Revocation does not cancel a handler already authorized before the revocation committed.

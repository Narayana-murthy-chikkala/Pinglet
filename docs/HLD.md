# Authentication High-Level Design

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

Revocation preserves history and blocks new authentication attempts after it commits. Deactivation of the application or its owner suspends key use. Changing an application's environment retires its existing keys in the same transaction to prevent old keys from becoming valid again after a switch. The middleware is ready for future routes and currently has no public application-authenticated endpoint.

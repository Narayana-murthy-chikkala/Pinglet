# Authentication High-Level Design

## Scope

This is a design for the first authentication slice only. Express routes/controllers/services will later expose registration, login, logout, refresh, and current-user APIs. PostgreSQL via Prisma is the source of truth for users and refresh sessions. Redis will support brute-force rate limiting. The React client will use Redux Toolkit or equivalent in-memory application state for the access token and authenticated profile; no credential or token persistence in localStorage is allowed.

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

Treat all browser input, role claims from clients, and cookies as untrusted. Validate all payloads at the API boundary. Restrict CORS to configured origins. Refresh/logout require cookie-aware CSRF and origin checks. Secrets, cookies, authorization headers, and credentials must not enter logs. This section describes intended architecture only; no backend components are configured yet.

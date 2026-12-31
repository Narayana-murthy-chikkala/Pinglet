# Authentication Requirements

## Scope and current frontend contract

This section defines the initial account authentication behavior for NotifyHub. Authentication is not implemented yet. The current registration form collects `fullName`, `email`, `password`, `confirmPassword`, and acceptance of terms. The current login form collects `email`, `password`, and a `rememberMe` choice. `confirmPassword`, terms acceptance, and `rememberMe` are client workflow fields; password confirmation and terms acceptance are validated by the API registration request, while `rememberMe` selects the refresh-session lifetime. The client must not send a role.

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

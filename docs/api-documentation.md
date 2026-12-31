# Authentication API Contracts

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

Requires refresh cookie when available and CSRF/origin validation. Revoke the matching session, clear the refresh cookie using the same path and attributes, and return `204 No Content`. Repeated logout or absent cookie is also `204`. Statuses: `403` CSRF/origin check failed; `500` unexpected failure. Existing access JWTs expire naturally within 15 minutes; protected requests reject inactive accounts.

## `GET /api/v1/auth/me`

Requires `Authorization: Bearer <access-token>`. Success `200 OK` returns the safe user object shown above. Statuses: `401` missing, malformed, expired, or invalid access token, or inactive account; `500` unexpected failure.

## Token and cookie contract

Access JWT lifetime is 15 minutes; validate signature, fixed algorithm allowlist, `iss`, `aud`, `sub`, and `exp`. Refresh tokens are high-entropy opaque random values with server-side SHA-256 hashes. Production cookie: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age` matching session expiry. Development may omit `Secure` only on local HTTP. Use exact-origin CORS allowlisting and CSRF checks for cookie-authenticated refresh/logout requests. API examples are design contracts, not implemented endpoints.

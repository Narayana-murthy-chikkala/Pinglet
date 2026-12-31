# NotifyHub frontend

## Authentication development

Start PostgreSQL from the project root with `docker compose up -d postgres`, then run `npm run dev` in `backend` and `frontend` in separate terminals. The backend needs its existing database and JWT settings in `backend/.env`.

Copy `.env.example` to `.env` when configuring a different API URL. `VITE_API_BASE_URL` defaults to `http://localhost:3000/api/v1`. Open the frontend at `http://localhost:5173`; use the same hostname for both frontend and backend so SameSite=Strict refresh cookies work. Configure the backend's exact `CORS_ORIGINS` allowlist if using another origin. Production requires HTTPS and frontend/API hosts on the same site.

Registration submits only fullName, email and password. Confirmation and terms acceptance are validated by the existing form. Successful registration redirects to login with a success notice. Remember Me is sent to the backend, which supports 7-day or 30-day sessions by default.

Redux holds the profile and access token in memory. No credentials or tokens are persisted in browser storage. Startup makes one shared refresh request, then loads `/auth/me` before deciding protected/guest redirects. The Axios client retries an unauthorized protected request once, shares refresh across concurrent requests, and serializes login, refresh and logout. Logout immediately clears memory and invalidates pending refresh results, then revokes the latest cookie session after any rotation finishes. Redux DevTools are disabled to avoid retaining authentication action payloads there.

If logout cannot contact the backend, the UI clears local authentication and warns that the cookie may still be active; reloading can restore that session until the server revokes it or it expires. Refresh/logout synchronization is within one tab. Cross-tab coordination is not implemented. Access JWTs already issued remain valid until expiry, subject to backend active-user checks.

## Verification

Run `npm run lint` and `npm run build`. `npm run test:e2e` runs Chrome browser tests against PostgreSQL with a dedicated backend process on port 3001 using three-second access tokens and a separate Vite server on port 5174. Ports 3001 and 5174 must be available; Chrome and the backend dependencies must be installed. Test configuration overrides apply only to the test process. Temporary users and sessions are removed after the suite. Browser checks cover registration, duplicates, login errors, protected routes, restoration, concurrent expiry, logout during rotation, unavailable backend responses, and failed refresh. Dashboard checks cover all 14 routes, active links, collapse, mobile/tablet drawers, profile menus, nested reloads, and logout. Intentional HTTP/network errors are expected in negative tests; unexpected console errors and unhandled exceptions fail the tests.

## Vite template notes

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

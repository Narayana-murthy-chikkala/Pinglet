import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 45000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:5174', channel: 'chrome', headless: true },
  webServer: [
    { command: 'node tests/auth-server.cjs', url: 'http://localhost:3001/api/v1/auth/me', timeout: 30000 },
    { command: 'npm run dev -- --host localhost --port 5174 --strictPort --bypass-lock', url: 'http://localhost:5174', timeout: 30000, env: { VITE_API_BASE_URL: 'http://localhost:3001/api/v1' } },
  ],
})

import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const webkit = process.env.PLAYWRIGHT_BROWSER === 'webkit'

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 10000 },
  use: {
    baseURL: 'http://127.0.0.1:8769',
    browserName: webkit ? 'webkit' : 'chromium',
    channel: !webkit && existsSync('/Applications/Microsoft Edge.app') ? 'msedge' : undefined,
    viewport: { width: 1280, height: 720 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'cd .. && .venv/bin/python -m tests.ui_server',
    url: 'http://127.0.0.1:8769/api/projects',
    timeout: 60000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 },
  },
})

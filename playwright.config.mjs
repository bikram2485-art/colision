export default {
  testDir: './tests/e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'on-first-retry'
  },
  webServer: {
    command: 'npm run preview -- --port 3000 --host 127.0.0.1',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: true,
    timeout: 20_000
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } }
    },
    {
      name: 'mobile-320',
      use: { browserName: 'chromium', viewport: { width: 320, height: 568 } }
    },
    {
      name: 'reduced-motion',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }
    }
  ]
};

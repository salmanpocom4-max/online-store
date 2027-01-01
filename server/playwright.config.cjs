const path = require('path');
const Module = require('module');

// Make dependencies installed under server/node_modules visible to tests in prototype/.
process.env.NODE_PATH = [process.env.NODE_PATH, path.join(__dirname, 'node_modules')]
  .filter(Boolean).join(path.delimiter);
Module._initPaths();

const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: '../prototype/tests',
  testMatch: '**/*.spec.cjs',
  timeout: 30000,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1365, height: 900 }
  },
  webServer: {
    command: 'python3 -m http.server 4173 --bind 127.0.0.1 --directory ../prototype',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 15000
  }
});

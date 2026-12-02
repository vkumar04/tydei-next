import { defineConfig } from "@playwright/test"

const remoteBaseURL = process.env.E2E_BASE_URL
const baseURL = remoteBaseURL ?? `http://localhost:${process.env.PORT ?? "3000"}`
const realAi = process.env.E2E_REAL_AI === "1"

export default defineConfig({
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: remoteBaseURL
    ? undefined
    : {
        command: "bun run dev",
        url: baseURL,
        reuseExistingServer: true,
        timeout: 30_000,
        env: realAi ? {} : { ANTHROPIC_BASE_URL: "http://127.0.0.1:9/v1" },
      },
  projects: [
    {
      name: "visual-setup",
      timeout: 180_000,
      testMatch: /visual\/auth\.setup\.ts/,
    },
    {
      name: "visual",
      testDir: "./tests/visual",
      testIgnore: /auth\.setup\.ts/,
      dependencies: ["visual-setup"],
    },
    {
      name: "e2e-setup",
      timeout: 180_000,
      testMatch: /e2e\/auth\.setup\.ts/,
    },
    {
      name: "e2e",
      testDir: "./tests/e2e",
      testIgnore: /auth\.setup\.ts/,
      grepInvert: realAi ? undefined : /@real-ai/,
      dependencies: ["e2e-setup"],
    },
  ],
})

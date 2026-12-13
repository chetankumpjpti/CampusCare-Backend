// Jest runs the backend's native ES modules directly (no bundling/transform).
// `npm test` invokes jest with `--experimental-vm-modules`, which ESM mode and
// `jest.unstable_mockModule` require.
export default {
  testEnvironment: "node",
  transform: {},
  testMatch: ["<rootDir>/tests/**/*.test.js"],
  // Each test file boots its own in-memory MongoDB; running them one at a time
  // keeps memory usage predictable and avoids port churn on Windows.
  maxWorkers: 1,
  testTimeout: 180000,
  verbose: true,
};

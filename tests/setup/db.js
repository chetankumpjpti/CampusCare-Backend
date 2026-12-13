// Database lifecycle for the backend test suite.
//
// Isolation guarantees:
//   - a throwaway mongod is started by mongodb-memory-server, bound to
//     127.0.0.1 on a random free port, with its own temporary data directory
//   - the database name is always "campuscare_test"
//   - the URI is asserted to be loopback before mongoose connects, so a
//     misconfigured environment can never point the suite at Atlas
//   - src/config/db.js is never imported here, and no .env file is loaded

import path from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

const backendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);

export const TEST_DB_NAME = "campuscare_test";
export const TEST_MONGO_VERSION = process.env.MONGOMS_VERSION || "7.0.14";

// Keep the downloaded mongod binary inside the repository (git-ignored) so the
// suite works without any shell-level configuration.
process.env.MONGOMS_DOWNLOAD_DIR ||= path.join(
  backendRoot,
  ".cache",
  "mongodb-binaries"
);

const LOOPBACK_TEST_URI =
  /^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/campuscare_test(\?.*)?$/;

const assertIsolatedTestUri = (uri) => {
  if (/mongodb\.net|mongodb\+srv/.test(uri) || !LOOPBACK_TEST_URI.test(uri)) {
    throw new Error(
      `Refusing to run tests against a non-isolated database: ${uri}`
    );
  }
};

export const startTestDb = async () => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to start the test database with NODE_ENV=production.");
  }

  const mongod = await MongoMemoryServer.create({
    binary: { version: TEST_MONGO_VERSION },
    instance: { dbName: TEST_DB_NAME },
  });

  const uri = mongod.getUri(TEST_DB_NAME);
  assertIsolatedTestUri(uri);

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });

  return { mongod, uri, dbName: TEST_DB_NAME };
};

// Removes documents but keeps collections and indexes intact, so unique
// indexes created by mongoose autoIndex stay in force for the whole run.
export const resetTestDb = async () => {
  const { db } = mongoose.connection;

  if (!db) {
    throw new Error("Test database is not connected.");
  }

  const collections = await db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
};

export const stopTestDb = async (context) => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  if (context?.mongod) {
    await context.mongod.stop();
  }
};

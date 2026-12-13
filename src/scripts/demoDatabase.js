/**
 * CampusCare AI — Demo database setup / verification (READ-ONLY by default)
 *
 * Two modes:
 *   node src/scripts/demoDatabase.js --init   create/refresh backend/.env.demo
 *   node src/scripts/demoDatabase.js          verify the demo target (no writes)
 *
 * Safety:
 *   • Reads MONGO_URI only to derive a separate connection string. The
 *     production database is never connected to.
 *   • The derived database name must be exactly "campuscare_ai_demo" and must
 *     differ from the database name in MONGO_URI.
 *   • Never prints a connection string, username, password or token.
 *   • Writes nothing to MongoDB: no insert/update/delete/drop calls exist here.
 *   • backend/.env.demo contains only SEED_MONGO_URI, so loading it can never
 *     point the application at another database (the app needs MONGO_URI).
 *
 * backend/.env.demo is covered by .gitignore (".env.*").
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

const EXPECTED_DEMO_DB = "campuscare_ai_demo";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, "..", "..");
const envPath = path.join(backendRoot, ".env");
const demoEnvPath = path.join(backendRoot, ".env.demo");
const GENERATED_MARKER = "# generated-by: src/scripts/demoDatabase.js";

/** Reads the database name out of a MongoDB URI without exposing the URI. */
const dbNameFromUri = (uri = "") => {
  const at = uri.lastIndexOf("@");
  const rest = at === -1 ? uri : uri.slice(at + 1);
  const queryIndex = rest.indexOf("?");
  const pathPart = queryIndex === -1 ? rest : rest.slice(0, queryIndex);
  const slash = pathPart.indexOf("/");
  if (slash === -1) return "";
  return decodeURIComponent(pathPart.slice(slash + 1).trim());
};

/** Replaces only the database segment, preserving credentials, hosts and query. */
const withDatabaseName = (uri, databaseName) => {
  const at = uri.lastIndexOf("@");
  const auth = at === -1 ? "" : uri.slice(0, at + 1);
  const rest = at === -1 ? uri : uri.slice(at + 1);
  const queryIndex = rest.indexOf("?");
  const pathPart = queryIndex === -1 ? rest : rest.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : rest.slice(queryIndex);
  const slash = pathPart.indexOf("/");
  const hosts = slash === -1 ? pathPart : pathPart.slice(0, slash);
  return `${auth}${hosts}/${databaseName}${query}`;
};

const fail = (message) => {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
};

const runInit = () => {
  dotenv.config({ path: envPath, override: false });

  const primaryUri = (process.env.MONGO_URI || "").trim();
  if (!primaryUri) fail("MONGO_URI is not set in backend/.env — cannot derive a demo URI.");

  const primaryDb = dbNameFromUri(primaryUri);
  if (!primaryDb) fail("MONGO_URI has no database name — cannot derive a demo URI.");

  const demoUri = withDatabaseName(primaryUri, EXPECTED_DEMO_DB);
  const demoDb = dbNameFromUri(demoUri);

  if (demoDb !== EXPECTED_DEMO_DB) fail(`Derived database name is "${demoDb}", expected "${EXPECTED_DEMO_DB}".`);
  if (demoDb === primaryDb) fail("Derived database matches the production database name.");
  if (demoUri === primaryUri) fail("Derived URI is identical to MONGO_URI.");

  if (fs.existsSync(demoEnvPath)) {
    const existing = fs.readFileSync(demoEnvPath, "utf8");
    if (!existing.includes(GENERATED_MARKER)) {
      fail(".env.demo exists but was not created by this script — not overwriting it.");
    }
  }

  const content = [
    "# CampusCare AI — DEMO database environment",
    GENERATED_MARKER,
    "#",
    "# Purpose: isolated demo dataset. Never used by the running application,",
    "# which reads MONGO_URI from .env only.",
    "#",
    "# This file is gitignored ('.env.*'). It intentionally contains no MONGO_URI,",
    "# so loading it can never redirect the application to another database.",
    "",
    `SEED_MONGO_URI=${demoUri}`,
    "",
  ].join("\n");

  fs.writeFileSync(demoEnvPath, content, { encoding: "utf8", mode: 0o600 });

  console.log("=== Demo environment written ===");
  console.log(`file           : ${path.relative(backendRoot, demoEnvPath)}`);
  console.log(`database       : ${demoDb}`);
  console.log(`production db  : ${primaryDb}`);
  console.log(`same database? : ${demoDb === primaryDb ? "YES (refused)" : "no"}`);
  console.log(`contains MONGO_URI? : ${content.includes("\nMONGO_URI=") ? "YES (unexpected)" : "no"}`);
  console.log("connection string / credentials: not printed");
  console.log("");
  console.log("Next: node src/scripts/demoDatabase.js");
};

const runVerify = async () => {
  if (!fs.existsSync(demoEnvPath)) {
    fail("backend/.env.demo is missing — run with --init first.");
  }

  dotenv.config({ path: envPath, override: false });
  dotenv.config({ path: demoEnvPath, override: true });

  const primaryDb = dbNameFromUri((process.env.MONGO_URI || "").trim());
  const demoUri = (process.env.SEED_MONGO_URI || "").trim();

  if (!demoUri) fail("SEED_MONGO_URI is missing in backend/.env.demo.");
  const declaredDb = dbNameFromUri(demoUri);
  if (declaredDb !== EXPECTED_DEMO_DB) {
    fail(`SEED_MONGO_URI targets "${declaredDb}", expected "${EXPECTED_DEMO_DB}".`);
  }
  if (primaryDb && declaredDb === primaryDb) {
    fail(`SEED_MONGO_URI targets the production database "${primaryDb}".`);
  }

  console.log("=== Demo database verification (read-only) ===");
  console.log(`declared database : ${declaredDb}`);
  console.log(`production database: ${primaryDb || "<unknown>"}`);

  try {
    await mongoose.connect(demoUri, {
      serverSelectionTimeoutMS: 15000,
      connectTimeoutMS: 15000,
    });
  } catch (error) {
    console.error(`CONNECT FAILED: ${error.message}`);
    process.exit(1);
  }

  const liveDb = mongoose.connection.db.databaseName;
  console.log("");
  console.log(`connected database : ${liveDb}`);
  console.log(`matches declaration: ${liveDb === EXPECTED_DEMO_DB}`);
  console.log(`is production db   : ${primaryDb && liveDb === primaryDb ? "YES" : "no"}`);

  if (liveDb !== EXPECTED_DEMO_DB) {
    await mongoose.disconnect();
    fail(`Connected to "${liveDb}" instead of "${EXPECTED_DEMO_DB}".`);
  }
  if (primaryDb && liveDb === primaryDb) {
    await mongoose.disconnect();
    fail("Connected to the production database. Aborting.");
  }

  try {
    const collections = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray();
    console.log(`read access        : OK`);
    console.log(`collections        : ${collections.length}${collections.length ? ` (${collections.map((c) => c.name).join(", ")})` : " (none — database is created on first write)"}`);

    let roles = [];
    try {
      const status = await mongoose.connection.db.command({ connectionStatus: 1 });
      // Include the database scope: a role name alone hides whether it is
      // restricted to one database or cluster-wide.
      roles = (status?.authInfo?.authenticatedUserRoles || []).map((role) =>
        role.db ? `${role.role} @ ${role.db}` : role.role,
      );
    } catch {
      roles = [];
    }
    console.log(`authenticated roles: ${roles.length ? roles.join(", ") : "<not reported>"}`);
  } catch (error) {
    console.log(`read access        : FAILED (${error.message})`);
    console.log("  → the Atlas user may lack a role on this database; grant readWrite there.");
    await mongoose.disconnect();
    process.exit(1);
  }

  await mongoose.disconnect();
  console.log("");
  console.log("Verification complete. No documents were read, written or deleted.");
};

if (process.argv.includes("--init")) {
  runInit();
} else {
  await runVerify();
}

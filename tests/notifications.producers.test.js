// Platform notification producers (Phase 2).
//
// Each test exercises a real business operation through HTTP and inspects the
// resulting platform notifications. Everything runs against the throwaway
// in-memory database; no production record is touched.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

import Notification from "../src/modules/notifications/notification.model.js";
import {
  notifyPlatformSuperAdminsOfCollegeCreated,
} from "../src/modules/notifications/platformNotification.producers.js";
import User from "../src/modules/users/user.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import { bootApp } from "./setup/harness.js";
import {
  createCollege,
  createUser,
  login,
  loginWithCsrf,
  TEST_PASSWORD,
} from "./setup/factories.js";

let app;
let dbContext;

const platformRows = () =>
  Notification.find({ scope: "platform" }).sort({ createdAt: 1 });

const rowsFor = (recipientId) =>
  Notification.find({ scope: "platform", recipientId }).sort({ createdAt: 1 });

const deactivate = (user) =>
  User.updateOne({ _id: user._id }, { $set: { status: "inactive" } });

const softDelete = (user) =>
  User.updateOne({ _id: user._id }, { $set: { isDeleted: true } });

const createCollegeViaApi = (agent, csrfToken, overrides = {}) =>
  agent
    .post("/api/colleges")
    .set("x-csrf-token", csrfToken)
    .send({
      name: "Sunrise Institute",
      code: "SUN",
      email: "registrar@sunrise.example",
      phone: "+1-555-0100",
      address: "1 Campus Road",
      ...overrides,
    });

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();

  // The dedupe guarantee relies on the unique sparse index; make sure it is in
  // place before the first assertion rather than racing autoIndex.
  await Notification.init();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

beforeEach(async () => {
  await resetTestDb();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("College created", () => {
  test("notifies every active, non-deleted platform super admin", async () => {
    const firstAdmin = await createUser({ role: "platform_super_admin" });
    const secondAdmin = await createUser({ role: "platform_super_admin" });
    const inactiveAdmin = await createUser({ role: "platform_super_admin" });
    const deletedAdmin = await createUser({ role: "platform_super_admin" });

    await deactivate(inactiveAdmin);
    await softDelete(deletedAdmin);

    const { agent, csrfToken } = await loginWithCsrf(app, firstAdmin.email);
    const response = await createCollegeViaApi(agent, csrfToken);

    expect(response.status).toBe(201);

    const all = await platformRows();
    expect(all).toHaveLength(2);

    for (const admin of [firstAdmin, secondAdmin]) {
      const rows = await rowsFor(admin._id);

      expect(rows).toHaveLength(1);
      expect(rows[0].title).toBe("New college registered");
      expect(rows[0].scope).toBe("platform");
      expect(rows[0].collegeId).toBeNull();
      expect(rows[0].type).toBe("system");
      expect(rows[0].isRead).toBe(false);
      expect(rows[0].message).toContain("Sunrise Institute");
      expect(rows[0].message).toContain("SUN");
    }

    expect(await rowsFor(inactiveAdmin._id)).toHaveLength(0);
    expect(await rowsFor(deletedAdmin._id)).toHaveLength(0);

    // No sensitive data: the college contact email is not part of the message.
    expect(all.map((row) => row.message).join(" ")).not.toContain(
      "registrar@sunrise.example"
    );

    // Distinct dedupe keys, one per recipient.
    const keys = all.map((row) => row.dedupeKey);
    expect(new Set(keys).size).toBe(2);
    expect(keys.some((key) => key.endsWith(String(firstAdmin._id)))).toBe(true);
    expect(keys.some((key) => key.endsWith(String(secondAdmin._id)))).toBe(true);
  });

  test("is delivered to the super admin bell", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);
    await createCollegeViaApi(agent, csrfToken);

    const inbox = await agent.get("/api/notifications");

    expect(inbox.status).toBe(200);
    expect(inbox.body.count).toBe(1);
    expect(inbox.body.notifications[0].title).toBe("New college registered");
    expect(inbox.body.notifications[0].scope).toBe("platform");
  });

  test("creates no notification when the college is not created", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const first = await createCollegeViaApi(agent, csrfToken);
    expect(first.status).toBe(201);
    expect(await platformRows()).toHaveLength(1);

    // Same code again: refused before any notification code runs.
    const second = await createCollegeViaApi(agent, csrfToken);
    expect(second.status).toBe(409);
    expect(await platformRows()).toHaveLength(1);
  });

  test("a retried producer never duplicates a notification", async () => {
    const firstAdmin = await createUser({ role: "platform_super_admin" });
    const secondAdmin = await createUser({ role: "platform_super_admin" });

    const college = await createCollege({ name: "Repeat College", code: "REP" });

    await notifyPlatformSuperAdminsOfCollegeCreated(college);
    await notifyPlatformSuperAdminsOfCollegeCreated(college);
    await notifyPlatformSuperAdminsOfCollegeCreated(college);

    expect(await platformRows()).toHaveLength(2);
    expect(await rowsFor(firstAdmin._id)).toHaveLength(1);
    expect(await rowsFor(secondAdmin._id)).toHaveLength(1);
  });

  test("does nothing when no platform super admin is active", async () => {
    const college = await createCollege({ name: "Nobody Watching", code: "NW" });

    await expect(
      notifyPlatformSuperAdminsOfCollegeCreated(college)
    ).resolves.toBeUndefined();

    expect(await platformRows()).toHaveLength(0);
  });
});

describe("College admin created", () => {
  test("notifies every active platform super admin without leaking credentials", async () => {
    const firstAdmin = await createUser({ role: "platform_super_admin" });
    const secondAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "North Campus", code: "NORTH" });

    const { agent, csrfToken } = await loginWithCsrf(app, firstAdmin.email);

    const response = await agent
      .post("/api/admins")
      .set("x-csrf-token", csrfToken)
      .send({
        name: "Priya Nair",
        email: "priya.nair@test.local",
        password: TEST_PASSWORD,
        collegeId: String(college._id),
      });

    expect(response.status).toBe(201);

    const all = await platformRows();
    expect(all).toHaveLength(2);

    for (const admin of [firstAdmin, secondAdmin]) {
      const rows = await rowsFor(admin._id);

      expect(rows).toHaveLength(1);
      expect(rows[0].title).toBe("New college admin created");
      expect(rows[0].message).toContain("Priya Nair");
      expect(rows[0].message).toContain("North Campus");
      expect(rows[0].message).toContain("NORTH");
    }

    const messages = all.map((row) => row.message).join(" ");

    expect(messages).not.toContain("priya.nair@test.local");
    expect(messages).not.toContain(TEST_PASSWORD);

    expect(new Set(all.map((row) => row.dedupeKey)).size).toBe(2);
  });

  test("creates no notification when the admin is not created", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "North Campus", code: "NORTH" });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const payload = {
      name: "Priya Nair",
      email: "priya.nair@test.local",
      password: TEST_PASSWORD,
      collegeId: String(college._id),
    };

    const first = await agent
      .post("/api/admins")
      .set("x-csrf-token", csrfToken)
      .send(payload);
    expect(first.status).toBe(201);
    expect(await platformRows()).toHaveLength(1);

    const second = await agent
      .post("/api/admins")
      .set("x-csrf-token", csrfToken)
      .send({ ...payload, name: "Someone Else" });

    expect(second.status).toBe(409);
    expect(await platformRows()).toHaveLength(1);
  });
});

describe("College status changed", () => {
  test("notifies on deactivation and reactivation, once per transition", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "East Campus", code: "EAST" });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const deactivateResponse = await agent
      .patch(`/api/colleges/${college._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "inactive" });

    expect(deactivateResponse.status).toBe(200);

    let rows = await rowsFor(superAdmin._id);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("College deactivated");
    expect(rows[0].message).toContain("is now inactive");

    // Re-sending the current status is not a transition: nothing new.
    const repeat = await agent
      .patch(`/api/colleges/${college._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "inactive" });

    expect(repeat.status).toBe(200);
    expect(await rowsFor(superAdmin._id)).toHaveLength(1);

    const reactivate = await agent
      .patch(`/api/colleges/${college._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "active" });

    expect(reactivate.status).toBe(200);

    rows = await rowsFor(superAdmin._id);
    expect(rows).toHaveLength(2);
    expect(rows[1].title).toBe("College activated");
    expect(rows[1].message).toContain("is now active");
  });

  test("notifies on suspension and requires a real transition", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "West Campus", code: "WEST" });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const suspended = await agent
      .patch(`/api/colleges/${college._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "suspended" });

    expect(suspended.status).toBe(200);

    const rows = await rowsFor(superAdmin._id);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("College suspended");
    expect(rows[0].message).toContain("is now suspended");
  });

  test("notifies every active super admin, not just the actor", async () => {
    const actor = await createUser({ role: "platform_super_admin" });
    const other = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "Split Campus", code: "SPLIT" });

    const { agent, csrfToken } = await loginWithCsrf(app, actor.email);

    await agent
      .patch(`/api/colleges/${college._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "inactive" });

    expect(await rowsFor(actor._id)).toHaveLength(1);
    expect(await rowsFor(other._id)).toHaveLength(1);
  });
});

describe("Notification failures never affect the business operation", () => {
  test("college creation still succeeds and is reported as succeeded", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const originalCreate = Notification.create;
    Notification.create = async () => {
      throw new Error("notification store unavailable");
    };

    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    let response;
    try {
      response = await createCollegeViaApi(agent, csrfToken);
    } finally {
      Notification.create = originalCreate;
    }

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.college.code).toBe("SUN");

    const stored = await Notification.find({});
    expect(stored).toHaveLength(0);

    const logged = errorSpy.mock.calls.flat().join(" ");
    expect(logged).toContain("Platform notification failed");
  });

  test("admin creation still succeeds", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "North Campus", code: "NORTH" });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const originalCreate = Notification.create;
    Notification.create = async () => {
      throw new Error("notification store unavailable");
    };

    jest.spyOn(console, "error").mockImplementation(() => {});

    let response;
    try {
      response = await agent
        .post("/api/admins")
        .set("x-csrf-token", csrfToken)
        .send({
          name: "Priya Nair",
          email: "priya.nair@test.local",
          password: TEST_PASSWORD,
          collegeId: String(college._id),
        });
    } finally {
      Notification.create = originalCreate;
    }

    expect(response.status).toBe(201);
    expect(await User.countDocuments({ role: "college_admin" })).toBe(1);
    expect(await Notification.countDocuments({})).toBe(0);
  });
});

describe("Access control is unchanged", () => {
  test("a college admin cannot create a college and receives no platform rows", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege({ name: "North Campus", code: "NORTH" });
    const collegeAdmin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    // Baseline: one platform row exists for the super admin.
    await notifyPlatformSuperAdminsOfCollegeCreated(college);
    expect(await rowsFor(superAdmin._id)).toHaveLength(1);

    const { agent, csrfToken } = await loginWithCsrf(app, collegeAdmin.email);

    const forbidden = await createCollegeViaApi(agent, csrfToken, {
      name: "Shadow College",
      code: "SHDW",
    });

    expect(forbidden.status).toBe(403);
    expect(await platformRows()).toHaveLength(1);

    const inbox = await agent.get("/api/notifications");
    expect(inbox.status).toBe(200);
    expect(inbox.body.count).toBe(0);
  });
});

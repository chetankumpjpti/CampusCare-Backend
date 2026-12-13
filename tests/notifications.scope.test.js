// Notification scope: platform super admin access plus unchanged college tenant
// isolation for every other role.
//
// The notification model requires a collegeId, so platform-level notifications
// cannot exist yet. A platform super admin must therefore receive an empty
// platform-scoped list - never a college's notifications - and college roles
// must keep seeing only their own college's rows.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";
import request from "supertest";

import Notification from "../src/modules/notifications/notification.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import { bootApp } from "./setup/harness.js";
import {
  createCollege,
  createUser,
  login,
  loginWithCsrf,
} from "./setup/factories.js";

let app;
let dbContext;

const createNotification = (collegeId, recipientId, title) =>
  Notification.create({
    recipientId,
    collegeId,
    title,
    message: `${title} message body`,
    type: "notice",
  });

const titlesOf = (notifications) =>
  notifications.map((notification) => notification.title).sort();

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

beforeEach(async () => {
  await resetTestDb();
});

describe("Platform super admin notifications", () => {
  test("gets an empty platform-scoped list instead of a 403", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    await createNotification(college._id, admin._id, "College notice");

    const { agent, res: loginRes } = await login(app, superAdmin.email);
    expect(loginRes.status).toBe(200);

    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      count: 0,
      notifications: [],
    });
  });

  test("never sees a college notification even when it is addressed to them", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege();

    // A row that answers to the super admin's recipientId but belongs to a
    // college tenant must still be invisible.
    await createNotification(college._id, superAdmin._id, "College row for SA");

    const { agent } = await login(app, superAdmin.email);
    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(0);
    expect(JSON.stringify(response.body)).not.toContain("College row for SA");
  });

  test("mark-all-read changes nothing that belongs to a college", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    const collegeRow = await createNotification(
      college._id,
      admin._id,
      "Untouched college notice"
    );

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const response = await agent
      .patch("/api/notifications/mark-all-read")
      .set("x-csrf-token", csrfToken);

    expect(response.status).toBe(200);
    expect(response.body.modifiedCount).toBe(0);

    const stored = await Notification.findById(collegeRow._id);
    expect(stored.isRead).toBe(false);
  });

  test("cannot mark a college notification as read", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    const collegeRow = await createNotification(
      college._id,
      admin._id,
      "College notice"
    );
    const rowAddressedToSa = await createNotification(
      college._id,
      superAdmin._id,
      "College notice addressed to SA"
    );

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    for (const row of [collegeRow, rowAddressedToSa]) {
      const response = await agent
        .patch(`/api/notifications/${row._id}/read`)
        .set("x-csrf-token", csrfToken);

      expect(response.status).toBe(404);
      expect(response.body.message).toBe("Notification not found.");
    }

    const stored = await Notification.findById(collegeRow._id);
    expect(stored.isRead).toBe(false);
  });
});

describe("College tenant isolation", () => {
  test("a college admin only sees its own college's notifications addressed to it", async () => {
    const collegeA = await createCollege({ name: "College A" });
    const collegeB = await createCollege({ name: "College B" });

    const adminA = await createUser({
      role: "college_admin",
      collegeId: collegeA._id,
    });
    const otherAdminA = await createUser({
      role: "college_admin",
      collegeId: collegeA._id,
    });

    await createNotification(collegeA._id, adminA._id, "A for admin");
    await createNotification(collegeA._id, adminA._id, "A second for admin");
    await createNotification(collegeA._id, otherAdminA._id, "A for other admin");
    await createNotification(collegeB._id, adminA._id, "B for admin");

    const { agent } = await login(app, adminA.email);
    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(2);
    expect(titlesOf(response.body.notifications)).toEqual([
      "A for admin",
      "A second for admin",
    ]);
  });

  test("HOD, faculty and student each see only their own college's rows", async () => {
    const collegeA = await createCollege({ name: "College A" });
    const collegeB = await createCollege({ name: "College B" });

    for (const role of ["hod", "faculty", "student"]) {
      await resetTestDb();

      const user = await createUser({
        role,
        collegeId: collegeA._id,
        isEmailVerified: true,
      });

      await createNotification(collegeA._id, user._id, `${role} own college`);
      await createNotification(collegeB._id, user._id, `${role} other college`);

      const { agent } = await login(app, user.email);
      const response = await agent.get("/api/notifications");

      expect(response.status).toBe(200);
      expect(titlesOf(response.body.notifications)).toEqual([
        `${role} own college`,
      ]);
    }
  });

  test("marking a notification from another college as read is refused", async () => {
    const collegeA = await createCollege({ name: "College A" });
    const collegeB = await createCollege({ name: "College B" });

    const adminA = await createUser({
      role: "college_admin",
      collegeId: collegeA._id,
    });

    // Addressed to the same user id, but owned by another college.
    const foreignRow = await createNotification(
      collegeB._id,
      adminA._id,
      "Foreign college row"
    );

    const { agent, csrfToken } = await loginWithCsrf(app, adminA.email);

    const response = await agent
      .patch(`/api/notifications/${foreignRow._id}/read`)
      .set("x-csrf-token", csrfToken);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe("Notification not found.");

    const stored = await Notification.findById(foreignRow._id);
    expect(stored.isRead).toBe(false);
  });

  test("mark-all-read only touches the caller's college", async () => {
    const collegeA = await createCollege({ name: "College A" });
    const collegeB = await createCollege({ name: "College B" });

    const adminA = await createUser({
      role: "college_admin",
      collegeId: collegeA._id,
    });

    const ownRow = await createNotification(
      collegeA._id,
      adminA._id,
      "Own college row"
    );
    const foreignRow = await createNotification(
      collegeB._id,
      adminA._id,
      "Foreign college row"
    );

    const { agent, csrfToken } = await loginWithCsrf(app, adminA.email);

    const response = await agent
      .patch("/api/notifications/mark-all-read")
      .set("x-csrf-token", csrfToken);

    expect(response.status).toBe(200);
    expect(response.body.modifiedCount).toBe(1);

    expect((await Notification.findById(ownRow._id)).isRead).toBe(true);
    expect((await Notification.findById(foreignRow._id)).isRead).toBe(false);
  });

  test("an unauthenticated request is rejected before any scope is applied", async () => {
    const response = await request(app).get("/api/notifications");

    expect(response.status).toBe(401);
  });
});

// Notification mark-read recipient isolation - regression suite.
//
// Contract derived from src/modules/notifications/notification.controller.js
// (markNotificationAsRead / markAllNotificationsAsRead) and
// notification.routes.js:
//   PATCH /api/notifications/:id/read   (CSRF protected)
//   PATCH /api/notifications/mark-all-read
// Both paths filter on the caller's college AND the caller's own recipientId.
// A notification addressed to somebody else is indistinguishable from a missing
// one: the controller answers 404 "Notification not found." and the original
// row keeps isRead=false.
//
// College-wide tenant isolation is covered separately by
// notifications.scope.test.js; this suite pins the recipient dimension.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";

import Notification from "../src/modules/notifications/notification.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import { bootApp } from "./setup/harness.js";
import {
  createCollege,
  createUser,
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

const seedWorld = async () => {
  const college = await createCollege({ name: "Notification College" });
  const foreignCollege = await createCollege({ name: "Foreign College" });

  const recipientA = await createUser({
    role: "college_admin",
    collegeId: college._id,
    name: "Recipient A",
  });
  const recipientB = await createUser({
    role: "college_admin",
    collegeId: college._id,
    name: "Recipient B",
  });
  const foreignRecipient = await createUser({
    role: "college_admin",
    collegeId: foreignCollege._id,
    name: "Foreign Recipient",
  });

  return { college, foreignCollege, recipientA, recipientB, foreignRecipient };
};

const markReadAs = (session, notificationId) =>
  session.agent
    .patch(`/api/notifications/${notificationId}/read`)
    .set("x-csrf-token", session.csrfToken);

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
  await Notification.init();
});

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

describe("PATCH /api/notifications/:id/read recipient isolation", () => {
  test("a recipient marks their own notification as read", async () => {
    const world = await seedWorld();
    const row = await createNotification(
      world.college._id,
      world.recipientA._id,
      "Your own notice"
    );

    const session = await loginWithCsrf(app, world.recipientA.email);
    const response = await markReadAs(session, row._id);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("Notification marked as read.");
    expect(response.body.notification._id).toBe(String(row._id));
    expect(response.body.notification.isRead).toBe(true);
    expect(response.body.notification.readAt).not.toBeNull();

    const stored = await Notification.findById(row._id);
    expect(stored.isRead).toBe(true);
    expect(stored.readAt).not.toBeNull();
  });

  test("another recipient of the same college cannot mark the notification as read", async () => {
    const world = await seedWorld();
    const row = await createNotification(
      world.college._id,
      world.recipientA._id,
      "Addressed to A"
    );

    const session = await loginWithCsrf(app, world.recipientB.email);
    const response = await markReadAs(session, row._id);

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Notification not found.");
    expect(response.body).not.toHaveProperty("notification");

    const stored = await Notification.findById(row._id);
    expect(stored.isRead).toBe(false);
    expect(stored.readAt).toBeNull();
    expect(
      await Notification.countDocuments({ recipientId: world.recipientB._id })
    ).toBe(0);
  });

  test("a foreign-college recipient cannot mark the notification as read", async () => {
    const world = await seedWorld();
    const row = await createNotification(
      world.college._id,
      world.recipientA._id,
      "Owned by the first college"
    );

    const session = await loginWithCsrf(app, world.foreignRecipient.email);
    const response = await markReadAs(session, row._id);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe("Notification not found.");

    const stored = await Notification.findById(row._id);
    expect(stored.isRead).toBe(false);
    expect(stored.readAt).toBeNull();
  });

  test("mark-all-read only marks the caller's own notifications", async () => {
    const world = await seedWorld();

    const rowA = await createNotification(
      world.college._id,
      world.recipientA._id,
      "For A"
    );
    const rowB = await createNotification(
      world.college._id,
      world.recipientB._id,
      "For B"
    );

    const session = await loginWithCsrf(app, world.recipientA.email);
    const response = await session.agent
      .patch("/api/notifications/mark-all-read")
      .set("x-csrf-token", session.csrfToken);

    expect(response.status).toBe(200);
    expect(response.body.modifiedCount).toBe(1);

    expect((await Notification.findById(rowA._id)).isRead).toBe(true);
    expect((await Notification.findById(rowB._id)).isRead).toBe(false);
  });
});

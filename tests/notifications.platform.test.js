// Platform-level notification schema (scope discriminator) and delivery.
//
// Covers the schema invariants, backward compatibility for rows written before
// the scope field existed, the createPlatformNotification helper, and
// cross-scope isolation between the college and platform namespaces.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";
import mongoose from "mongoose";

import Notification from "../src/modules/notifications/notification.model.js";
import { createPlatformNotification } from "../src/modules/notifications/notification.service.js";
import User from "../src/modules/users/user.model.js";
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

const collegeNotification = (collegeId, recipientId, title = "College notice") =>
  Notification.create({
    recipientId,
    collegeId,
    title,
    message: `${title} body`,
    type: "notice",
  });

// Writes a document exactly as the pre-scope version of the application did:
// no scope field at all, straight through the driver so no schema default runs.
const insertLegacyNotification = async (collegeId, recipientId, title) => {
  const now = new Date();
  const { insertedId } = await Notification.collection.insertOne({
    recipientId,
    collegeId,
    noticeId: null,
    title,
    message: `${title} body`,
    type: "notice",
    isRead: false,
    readAt: null,
    createdAt: now,
    updatedAt: now,
  });

  return insertedId;
};

const rawNotification = (id) => Notification.collection.findOne({ _id: id });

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

describe("Notification scope schema", () => {
  test("defaults to college scope and keeps the collegeId", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    const notification = await collegeNotification(college._id, admin._id);

    expect(notification.scope).toBe("college");
    expect(String(notification.collegeId)).toBe(String(college._id));
  });

  test("rejects a college notification without a collegeId", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    await expect(
      Notification.create({
        recipientId: admin._id,
        scope: "college",
        title: "No college",
        message: "Missing tenant",
      })
    ).rejects.toThrow(/collegeId/);
  });

  test("rejects a platform notification that names a college", async () => {
    const college = await createCollege();
    const superAdmin = await createUser({ role: "platform_super_admin" });

    await expect(
      Notification.create({
        recipientId: superAdmin._id,
        scope: "platform",
        collegeId: college._id,
        title: "Platform with college",
        message: "Should be refused",
      })
    ).rejects.toThrow(/must be null for platform notifications/);
  });

  test("rejects a platform notification addressed to a college user, even through the model", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    await expect(
      Notification.create({
        recipientId: admin._id,
        scope: "platform",
        collegeId: null,
        title: "Platform for a college user",
        message: "Should be refused",
      })
    ).rejects.toThrow(/only be addressed to a platform super admin/);

    expect(await Notification.countDocuments({})).toBe(0);
  });

  test("rejects an unknown scope value", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    await expect(
      Notification.create({
        recipientId: admin._id,
        collegeId: college._id,
        scope: "global",
        title: "Unknown scope",
        message: "Should be refused",
      })
    ).rejects.toThrow(/scope/);
  });
});

describe("Backward compatibility with pre-existing notifications", () => {
  test("a row without a scope field is still returned to its college recipient", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    const legacyId = await insertLegacyNotification(
      college._id,
      admin._id,
      "Legacy notice"
    );

    const { agent } = await login(app, admin.email);
    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(1);
    expect(response.body.notifications[0].title).toBe("Legacy notice");

    // The stored document is untouched: no scope was backfilled.
    const stored = await rawNotification(legacyId);
    expect(stored.scope).toBeUndefined();
  });

  test("a row without a scope field is never returned to a platform super admin", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });
    const superAdmin = await createUser({ role: "platform_super_admin" });

    // Even addressed to the super admin's own id, the row belongs to a college.
    await insertLegacyNotification(college._id, superAdmin._id, "Legacy for SA");
    await insertLegacyNotification(college._id, admin._id, "Legacy for admin");

    const { agent } = await login(app, superAdmin.email);
    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(0);
    expect(JSON.stringify(response.body)).not.toContain("Legacy for SA");
  });

  test("a row without a scope field can still be marked as read by its college recipient", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });

    const legacyId = await insertLegacyNotification(
      college._id,
      admin._id,
      "Legacy unread"
    );

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);

    const response = await agent
      .patch(`/api/notifications/${legacyId}/read`)
      .set("x-csrf-token", csrfToken);

    expect(response.status).toBe(200);

    const stored = await rawNotification(legacyId);
    expect(stored.isRead).toBe(true);
    expect(stored.readAt).toBeTruthy();
    expect(stored.scope).toBeUndefined();
  });

  test("the notice producer still writes college-scoped notifications", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });
    const student = await createUser({
      role: "student",
      collegeId: college._id,
      isEmailVerified: true,
    });

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);

    const created = await agent
      .post("/api/notices")
      .set("x-csrf-token", csrfToken)
      .send({
        title: "Library hours",
        content: "The library is open until midnight during exams.",
        targetAudience: ["student"],
      });

    expect(created.status).toBe(201);

    const published = await agent
      .patch(`/api/notices/${created.body.notice._id}/publish`)
      .set("x-csrf-token", csrfToken);

    expect(published.status).toBe(200);

    const rows = await Notification.find({ recipientId: student._id });

    expect(rows).toHaveLength(1);
    expect(rows[0].scope).toBe("college");
    expect(String(rows[0].collegeId)).toBe(String(college._id));

    const { agent: studentAgent } = await login(app, student.email);
    const inbox = await studentAgent.get("/api/notifications");

    expect(inbox.status).toBe(200);
    expect(inbox.body.notifications.map((row) => row.title)).toEqual([
      "Library hours",
    ]);
  });
});

describe("createPlatformNotification", () => {
  test("stores a platform-scoped row with no college", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });

    const notification = await createPlatformNotification({
      recipientId: superAdmin._id,
      title: "  Platform update  ",
      message: "  A new college was registered.  ",
    });

    expect(notification.scope).toBe("platform");
    expect(notification.collegeId).toBeNull();
    expect(notification.noticeId).toBeNull();
    expect(notification.type).toBe("system");
    expect(notification.title).toBe("Platform update");
    expect(notification.message).toBe("A new college was registered.");
    expect(String(notification.recipientId)).toBe(String(superAdmin._id));

    const stored = await rawNotification(notification._id);
    expect(stored.scope).toBe("platform");
    expect(stored.collegeId).toBeNull();
  });

  test("refuses every college role", async () => {
    const college = await createCollege();

    for (const role of ["college_admin", "hod", "faculty", "student"]) {
      const recipient = await createUser({ role, collegeId: college._id });

      await expect(
        createPlatformNotification({
          recipientId: recipient._id,
          title: "Platform update",
          message: "Should be refused",
        })
      ).rejects.toThrow(/only be addressed to a platform super admin/);
    }

    expect(await Notification.countDocuments({})).toBe(0);
  });

  test("refuses an unknown, invalid, inactive or soft-deleted recipient", async () => {
    const unknownId = new mongoose.Types.ObjectId();

    await expect(
      createPlatformNotification({
        recipientId: unknownId,
        title: "Platform update",
        message: "Should be refused",
      })
    ).rejects.toThrow(/recipient not found or inactive/);

    await expect(
      createPlatformNotification({
        recipientId: "not-an-object-id",
        title: "Platform update",
        message: "Should be refused",
      })
    ).rejects.toThrow(/valid platform super admin recipientId/);

    const inactive = await createUser({
      role: "platform_super_admin",
      status: "inactive",
    });

    await expect(
      createPlatformNotification({
        recipientId: inactive._id,
        title: "Platform update",
        message: "Should be refused",
      })
    ).rejects.toThrow(/recipient not found or inactive/);

    const deleted = await createUser({ role: "platform_super_admin" });
    await User.updateOne({ _id: deleted._id }, { $set: { isDeleted: true } });

    await expect(
      createPlatformNotification({
        recipientId: deleted._id,
        title: "Platform update",
        message: "Should be refused",
      })
    ).rejects.toThrow(/recipient not found or inactive/);

    expect(await Notification.countDocuments({})).toBe(0);
  });

  test("requires a title and a message", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });

    for (const payload of [
      { title: "   ", message: "Body" },
      { title: "Title", message: "   " },
      { title: undefined, message: "Body" },
    ]) {
      await expect(
        createPlatformNotification({ recipientId: superAdmin._id, ...payload })
      ).rejects.toThrow(/require a title and a message/);
    }
  });
});

describe("Platform notification delivery", () => {
  test("a super admin reads and marks its own platform notifications", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const otherSuperAdmin = await createUser({ role: "platform_super_admin" });

    const first = await createPlatformNotification({
      recipientId: superAdmin._id,
      title: "College registered",
      message: "A new college was registered on the platform.",
    });
    await createPlatformNotification({
      recipientId: superAdmin._id,
      title: "Admin created",
      message: "A new college admin account was created.",
    });
    await createPlatformNotification({
      recipientId: otherSuperAdmin._id,
      title: "Someone else's notice",
      message: "This belongs to another platform admin.",
    });

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    const inbox = await agent.get("/api/notifications");

    expect(inbox.status).toBe(200);
    expect(inbox.body.count).toBe(2);
    expect(inbox.body.notifications.map((row) => row.title).sort()).toEqual([
      "Admin created",
      "College registered",
    ]);

    const marked = await agent
      .patch(`/api/notifications/${first._id}/read`)
      .set("x-csrf-token", csrfToken);

    expect(marked.status).toBe(200);
    expect(marked.body.notification.isRead).toBe(true);

    const allRead = await agent
      .patch("/api/notifications/mark-all-read")
      .set("x-csrf-token", csrfToken);

    expect(allRead.status).toBe(200);
    expect(allRead.body.modifiedCount).toBe(1);

    const after = await agent.get("/api/notifications");
    expect(after.body.notifications.every((row) => row.isRead)).toBe(true);
  });

  test("an existing platform row can be saved again", async () => {
    const superAdmin = await createUser({ role: "platform_super_admin" });

    const notification = await createPlatformNotification({
      recipientId: superAdmin._id,
      title: "Platform update",
      message: "A new college was registered.",
    });

    notification.isRead = true;
    notification.readAt = new Date();
    await notification.save();

    const stored = await rawNotification(notification._id);
    expect(stored.isRead).toBe(true);
    expect(stored.scope).toBe("platform");
  });
});

describe("Cross-scope isolation", () => {
  test("a super admin never receives college-scoped rows", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });
    const superAdmin = await createUser({ role: "platform_super_admin" });

    await collegeNotification(college._id, admin._id, "College only");
    await collegeNotification(college._id, superAdmin._id, "College for SA");
    await createPlatformNotification({
      recipientId: superAdmin._id,
      title: "Platform only",
      message: "Platform scope message",
    });

    const { agent } = await login(app, superAdmin.email);
    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(1);
    expect(response.body.notifications[0].title).toBe("Platform only");
  });

  test("college roles never receive platform-scoped rows and cannot mark them read", async () => {
    const college = await createCollege();
    const superAdmin = await createUser({ role: "platform_super_admin" });
    const platformRow = await createPlatformNotification({
      recipientId: superAdmin._id,
      title: "Platform only",
      message: "Platform scope message",
    });

    for (const role of ["college_admin", "hod", "faculty", "student"]) {
      const user = await createUser({
        role,
        collegeId: college._id,
        isEmailVerified: true,
      });

      const { agent, csrfToken } = await loginWithCsrf(app, user.email);

      const inbox = await agent.get("/api/notifications");
      expect(inbox.status).toBe(200);
      expect(inbox.body.count).toBe(0);

      const marked = await agent
        .patch(`/api/notifications/${platformRow._id}/read`)
        .set("x-csrf-token", csrfToken);

      expect(marked.status).toBe(404);
      expect(marked.body.message).toBe("Notification not found.");

      const allRead = await agent
        .patch("/api/notifications/mark-all-read")
        .set("x-csrf-token", csrfToken);

      expect(allRead.status).toBe(200);
      expect(allRead.body.modifiedCount).toBe(0);
    }

    const stored = await rawNotification(platformRow._id);
    expect(stored.isRead).toBe(false);
  });

  test("a super admin cannot mark a college or legacy row as read", async () => {
    const college = await createCollege();
    const admin = await createUser({
      role: "college_admin",
      collegeId: college._id,
    });
    const superAdmin = await createUser({ role: "platform_super_admin" });

    const collegeRow = await collegeNotification(
      college._id,
      admin._id,
      "College row"
    );
    const legacyId = await insertLegacyNotification(
      college._id,
      superAdmin._id,
      "Legacy row"
    );

    const { agent, csrfToken } = await loginWithCsrf(app, superAdmin.email);

    for (const id of [collegeRow._id, legacyId]) {
      const response = await agent
        .patch(`/api/notifications/${id}/read`)
        .set("x-csrf-token", csrfToken);

      expect(response.status).toBe(404);
    }

    const allRead = await agent
      .patch("/api/notifications/mark-all-read")
      .set("x-csrf-token", csrfToken);

    expect(allRead.status).toBe(200);
    expect(allRead.body.modifiedCount).toBe(0);

    expect((await rawNotification(collegeRow._id)).isRead).toBe(false);
    expect((await rawNotification(legacyId)).isRead).toBe(false);
  });
});

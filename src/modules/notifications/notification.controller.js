
import mongoose from "mongoose";
import Notification from "./notification.model.js";

// Notification scope for the signed-in user.
//
// College roles stay tenant-scoped: req.tenantId is set by the route guard from
// the authenticated user, so a query can only ever match rows of their own
// college. The explicit "not platform" filter is defence in depth - every
// platform row also has collegeId null, and rows written before the scope field
// existed simply have no scope value, so they keep matching their college.
//
// A platform super admin has no college: it only matches platform-scoped rows
// addressed to that admin, which can never be a college notification.
const notificationScope = (req) => {
  if (req.user.role === "platform_super_admin") {
    return {
      scope: "platform",
      collegeId: null,
      recipientId: req.user.userId,
    };
  }

  return {
    collegeId: req.tenantId,
    scope: { $ne: "platform" },
    recipientId: req.user.userId,
  };
};

// Get logged-in user's notifications
export const getNotifications = async (req, res) => {
  try {
    const notifications = await Notification.find(
      notificationScope(req)
    ).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: notifications.length,
      notifications,
    });
  } catch (error) {
    console.error("Get Notifications Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch notifications.",
    });
  }
};

// Mark notification as read
export const markNotificationAsRead = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID.",
      });
    }

    const filter = {
      _id: id,
      ...notificationScope(req),
    };

    // Atomically mark notification as read
    let notification = await Notification.findOneAndUpdate(
      {
        ...filter,
        isRead: false,
      },
      {
        $set: {
          isRead: true,
          readAt: new Date(),
        },
      },
      {
        new: true,
        runValidators: true,
      }
    );

    // If already read, return the existing notification
    if (!notification) {
      notification = await Notification.findOne(filter);
    }

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Notification marked as read.",
      notification,
    });
  } catch (error) {
    console.error("Mark Notification Read Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update notification.",
    });
  }
};

// Mark all notifications as read
export const markAllNotificationsAsRead = async (req, res) => {
  try {
    const result = await Notification.updateMany(
      {
        ...notificationScope(req),
        isRead: false,
      },
      {
        $set: {
          isRead: true,
          readAt: new Date(),
        },
      }
    );

    return res.status(200).json({
      success: true,
      message: "All notifications marked as read.",
      modifiedCount: result.modifiedCount,
    });
  } catch (error) {
    console.error("Mark All Notifications Read Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update notifications.",
    });
  }
};


import mongoose from "mongoose";
import AIChat from "./ai.model.js";

const MAX_MESSAGES_PER_CHAT = 200;

// Validate MongoDB ObjectId
const validateIds = (userId, collegeId) => {
  if (
    !mongoose.isValidObjectId(userId) ||
    !mongoose.isValidObjectId(collegeId)
  ) {
    throw new Error("Invalid user or college ID.");
  }
};

// Create new chat
export const createChat = async (userId, collegeId, prompt) => {
  validateIds(userId, collegeId);

  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("Valid prompt is required.");
  }

  const cleanPrompt = prompt.trim();

  const title =
    cleanPrompt.length > 50
      ? `${cleanPrompt.substring(0, 50)}...`
      : cleanPrompt;

  return await AIChat.create({
    userId,
    collegeId,
    title: title || "New Chat",
    messages: [],
  });
};

// Get all chats of a user within their college
export const getUserChats = async (userId, collegeId) => {
  validateIds(userId, collegeId);

  return await AIChat.find({
    userId,
    collegeId,
  })
    .select("title createdAt updatedAt")
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();
};

// Get one chat with ownership and tenant verification
export const getChatById = async (chatId, userId, collegeId) => {
  if (!mongoose.isValidObjectId(chatId)) {
    throw new Error("Invalid chat ID.");
  }

  validateIds(userId, collegeId);

  return await AIChat.findOne({
    _id: chatId,
    userId,
    collegeId,
  });
};

// Save new messages
export const saveChatMessages = async (
  chatId,
  userId,
  collegeId,
  userMessage,
  assistantMessage
) => {
  if (!mongoose.isValidObjectId(chatId)) {
    throw new Error("Invalid chat ID.");
  }

  validateIds(userId, collegeId);

  if (
    typeof userMessage !== "string" ||
    !userMessage.trim() ||
    typeof assistantMessage !== "string" ||
    !assistantMessage.trim()
  ) {
    throw new Error("Valid chat messages are required.");
  }

  const chat = await AIChat.findOne({
    _id: chatId,
    userId,
    collegeId,
  }).select("messages");

  if (!chat) return null;

  const remainingSlots = Math.max(
    0,
    MAX_MESSAGES_PER_CHAT - 2
  );

  const existingMessages = chat.messages.slice(-remainingSlots);

  const newMessages = [
    ...existingMessages,
    {
      role: "user",
      content: userMessage.trim(),
    },
    {
      role: "assistant",
      content: assistantMessage.trim(),
    },
  ];

  return await AIChat.findOneAndUpdate(
    {
      _id: chatId,
      userId,
      collegeId,
    },
    {
      $set: { messages: newMessages },
    },
    {
      new: true,
      runValidators: true,
    }
  );
};

// Edit a user message and remove all messages after it
export const editChatMessage = async (
  chatId,
  userId,
  collegeId,
  messageIndex,
  newContent
) => {
  if (!mongoose.isValidObjectId(chatId)) {
    throw new Error("Invalid chat ID.");
  }

  validateIds(userId, collegeId);

  if (
    !Number.isInteger(messageIndex) ||
    messageIndex < 0 ||
    typeof newContent !== "string" ||
    !newContent.trim() ||
    newContent.trim().length > 2000
  ) {
    throw new Error("Invalid message edit details.");
  }

  const chat = await AIChat.findOne({
    _id: chatId,
    userId,
    collegeId,
  });

  if (!chat) return null;

  if (messageIndex >= chat.messages.length) {
    throw new Error("Message not found.");
  }

  const targetMessage = chat.messages[messageIndex];

  if (targetMessage.role !== "user") {
    throw new Error("Only user messages can be edited.");
  }

  // Preserve messages before the edited message.
  // Remove the edited message's old response and all later messages.
  const updatedMessages = chat.messages.slice(0, messageIndex);

  updatedMessages.push({
    role: "user",
    content: newContent.trim(),
  });

  chat.messages = updatedMessages;

  return await chat.save();
};

// Save regenerated assistant response after editing
export const saveEditedAssistantMessage = async (
  chatId,
  userId,
  collegeId,
  assistantMessage
) => {
  if (!mongoose.isValidObjectId(chatId)) {
    throw new Error("Invalid chat ID.");
  }

  validateIds(userId, collegeId);

  if (
    typeof assistantMessage !== "string" ||
    !assistantMessage.trim()
  ) {
    throw new Error("Valid assistant response is required.");
  }

  const chat = await AIChat.findOne({
    _id: chatId,
    userId,
    collegeId,
  });

  if (!chat) return null;

  const lastMessage = chat.messages[chat.messages.length - 1];

  if (!lastMessage || lastMessage.role !== "user") {
    throw new Error("Edited user message not found.");
  }

  if (chat.messages.length >= MAX_MESSAGES_PER_CHAT) {
    throw new Error("Chat message limit reached.");
  }

  chat.messages.push({
    role: "assistant",
    content: assistantMessage.trim(),
  });

  return await chat.save();
};

// Delete only the logged-in user's own chat
export const deleteChat = async (
  chatId,
  userId,
  collegeId
) => {
  if (!mongoose.isValidObjectId(chatId)) {
    throw new Error("Invalid chat ID.");
  }

  validateIds(userId, collegeId);

  return await AIChat.findOneAndDelete({
    _id: chatId,
    userId,
    collegeId,
  });
};


import mongoose from "mongoose";

import { generateAIResponse } from "./ai.service.js";
import { retrieveRelevantKnowledge } from "./ai.retrieval.service.js";
import { detectAIIntent } from "./ai.intent.service.js";
import { searchResearchSources } from "./ai.research.service.js";

import {
  createChat,
  getUserChats,
  getChatById,
  saveChatMessages,
  deleteChat,
} from "./ai.chat.service.js";

const MAX_HISTORY_MESSAGES = 6;

// Chat with General AI + College Knowledge AI + Research AI
export const chatWithAI = async (req, res) => {
  try {
    const { prompt, chatId } = req.body;

    if (typeof prompt !== "string" || !prompt.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid prompt.",
      });
    }

    const cleanPrompt = prompt.trim();

    if (cleanPrompt.length > 2000) {
      return res.status(400).json({
        success: false,
        message: "Prompt cannot exceed 2000 characters.",
      });
    }

    const userId = req.user.userId;
    const collegeId = req.tenantId;

    if (
      chatId !== undefined &&
      chatId !== null &&
      (typeof chatId !== "string" || !mongoose.isValidObjectId(chatId))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid chat ID format.",
      });
    }

    let existingChat = null;

    if (chatId) {
      existingChat = await getChatById(chatId, userId, collegeId);

      if (!existingChat) {
        return res.status(404).json({
          success: false,
          message: "Chat not found.",
        });
      }
    }

    const conversationHistory = existingChat
      ? existingChat.messages
          .slice(-MAX_HISTORY_MESSAGES)
          .map((message) => ({
            role: message.role,
            content: message.content,
          }))
      : [];

    // Detect AI mode
    const intent = detectAIIntent(cleanPrompt);

    // General questions should not inherit previous chat context
    const safeConversationHistory =
  intent === "research" || intent === "general"
    ? []
    : conversationHistory;

    // College Knowledge AI
    let relevantKnowledge = [];

    if (intent === "college") {
      relevantKnowledge = await retrieveRelevantKnowledge(
        cleanPrompt,
        collegeId
      );
    }

    // Research AI
    let researchSources = [];

    if (intent === "research") {
      researchSources = await searchResearchSources(cleanPrompt);
    }

    // Generate response using the selected AI mode
    const result = await generateAIResponse(
      cleanPrompt,
      safeConversationHistory,
      relevantKnowledge,
      researchSources
    );

    console.log("========== RESEARCH DEBUG ==========");
console.log("Detected Intent:", intent);
console.log("Research Sources Count:", researchSources.length);
console.log(
  "Research Sources:",
  researchSources.map((source) => ({
    title: source.title,
    url: source.url,
  }))
);
console.log("====================================");


    if (
      !result ||
      typeof result.response !== "string" ||
      !result.response.trim()
    ) {
      throw new Error("AI response generation failed.");
    }

    // Save conversation
    let chat;

    if (chatId) {
      chat = await saveChatMessages(
        chatId,
        userId,
        collegeId,
        cleanPrompt,
        result.response
      );
    } else {
      chat = await createChat(userId, collegeId, cleanPrompt);

      if (chat) {
        chat = await saveChatMessages(
          chat._id,
          userId,
          collegeId,
          cleanPrompt,
          result.response
        );
      }
    }

    if (!chat) {
      return res.status(500).json({
        success: false,
        message: "Unable to save chat messages.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "AI response generated and chat saved successfully.",
      data: {
        chatId: chat._id,
        title: chat.title,
        response: result.response,
        model: result.model,
        intent,
        sources: researchSources.map((source) => ({
  title: source.title,
  url: source.url,
  source: source.source || source.url,
})),
        messages: chat.messages,
      },
    });
  } catch (error) {
    console.error("========== CAMPUSCARE AI ERROR ==========");
    console.error("Error Name:", error.name);
    console.error("Error Message:", error.message);
    console.error("Full Error:", error);
    console.error("Stack Trace:", error.stack);
    console.error("==========================================");

    return res.status(500).json({
      success: false,
      message: "Unable to process your AI request. Please try again later.",
    });
  }
};

// Get all chats of logged-in user
export const getMyChats = async (req, res) => {
  try {
    const chats = await getUserChats(req.user.userId, req.tenantId);

    return res.status(200).json({
      success: true,
      message: "Chat history fetched successfully.",
      data: chats,
    });
  } catch (error) {
    console.error("Get Chats Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch chats.",
    });
  }
};

// Get single chat by ID
export const getMyChatById = async (req, res) => {
  try {
    const { chatId } = req.params;

    if (!mongoose.isValidObjectId(chatId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid chat ID format.",
      });
    }

    const chat = await getChatById(
      chatId,
      req.user.userId,
      req.tenantId
    );

    if (!chat) {
      return res.status(404).json({
        success: false,
        message: "Chat not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Chat fetched successfully.",
      data: chat,
    });
  } catch (error) {
    console.error("Get Chat Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch chat.",
    });
  }
};

// Delete user's own chat
export const deleteMyChat = async (req, res) => {
  try {
    const { chatId } = req.params;

    if (!mongoose.isValidObjectId(chatId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid chat ID format.",
      });
    }

    const chat = await deleteChat(
      chatId,
      req.user.userId,
      req.tenantId
    );

    if (!chat) {
      return res.status(404).json({
        success: false,
        message: "Chat not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Chat deleted successfully.",
    });
  } catch (error) {
    console.error("Delete Chat Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to delete chat.",
    });
  }
};

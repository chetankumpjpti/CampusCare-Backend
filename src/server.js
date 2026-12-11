
import "dotenv/config";

import app from "./App.js";
import connectDB from "./config/db.js";
import mongoose from "mongoose";

const PORT = process.env.PORT || 5000;

let server;

const startServer = async () => {
  try {
    console.log("Starting CampusCare AI Server...");

    // Connect to database before starting server
    await connectDB();

    server = app.listen(PORT, () => {
      console.log(`CampusCare AI Server running on port ${PORT}`);
    });

    server.on("error", (error) => {
      console.error("HTTP Server Error:", error.message);
      process.exit(1);
    });

  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
};

// Graceful shutdown
const shutdownServer = async (signal) => {
  console.log(`${signal} received. Shutting down gracefully...`);

  if (server) {
    server.close(async () => {
      try {
        await mongoose.connection.close();
        console.log("MongoDB connection closed.");
        process.exit(0);
      } catch (error) {
        console.error("Shutdown error:", error.message);
        process.exit(1);
      }
    });
  } else {
    process.exit(0);
  }
};

process.on("SIGTERM", () => shutdownServer("SIGTERM"));
process.on("SIGINT", () => shutdownServer("SIGINT"));

startServer();

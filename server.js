/**
 * WebDeck.js — Server
 * Transforms any mobile device into a physical control panel via WebSockets.
 */

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { exec } = require("child_process");
const path = require("path");
const fs = require("fs");

// ─── Config ───────────────────────────────────────────────────────────────────
const CONFIG_PATH = path.join(__dirname, "config.json");

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("❌  Error reading config.json:", err.message);
    process.exit(1);
  }
}

// ─── Platform Detection ───────────────────────────────────────────────────────
function getPlatform() {
  switch (process.platform) {
    case "win32":  return "windows";
    case "darwin": return "mac";
    default:       return "linux";
  }
}

// ─── Command Resolver ─────────────────────────────────────────────────────────
function resolveCommand(action) {
  const platform = getPlatform();

  if (action.type === "custom") {
    return action.command;
  }

  // launch / hotkey: pick the platform-specific command
  return action[platform] || null;
}

// ─── Command Executor ─────────────────────────────────────────────────────────
function executeCommand(command, socket) {
  if (!command) {
    socket.emit("action:result", { success: false, error: "No command defined for this platform." });
    return;
  }

  console.log(`▶  Executing: ${command}`);

  exec(command, (error, stdout, stderr) => {
    if (error) {
      console.error(`✗  Error: ${error.message}`);
      socket.emit("action:result", { success: false, error: error.message });
      return;
    }
    console.log(`✓  Done`);
    socket.emit("action:result", { success: true, output: stdout });
  });
}

// ─── Express + Socket.io ──────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);
const io     = new Server(server, {
  cors: { origin: "*" } // Allow connections from any device on the local network
});

app.use(express.static(path.join(__dirname, "public")));

// Config endpoint — lets the frontend fetch the button layout
app.get("/api/config", (req, res) => {
  res.json(loadConfig());
});

// ─── WebSocket Logic ──────────────────────────────────────────────────────────
let connectedClients = 0;

io.on("connection", (socket) => {
  connectedClients++;
  const clientIP = socket.handshake.address;

  console.log(`\n📱  Device connected: ${clientIP}  (total: ${connectedClients})`);
  socket.emit("welcome", {
    message: "WebDeck connected ✓",
    platform: getPlatform(),
    serverTime: new Date().toISOString()
  });

  // Notify all dashboard-type clients about the new connection count
  io.emit("clients:update", { count: connectedClients });

  // ── Button press handler ──────────────────────────────────────────────────
  socket.on("button:press", (data) => {
    const config = loadConfig(); // Re-read on every press to support hot-reloading
    const button = config.buttons.find((b) => b.id === data.buttonId);

    if (!button) {
      console.warn(`⚠  Unknown button ID: ${data.buttonId}`);
      socket.emit("action:result", { success: false, error: `Button "${data.buttonId}" not found in config.json` });
      return;
    }

    console.log(`\n🎯  Button pressed: "${button.label}" (${button.id})`);
    const command = resolveCommand(button.action);
    executeCommand(command, socket);
  });

  // ── Config reload request ─────────────────────────────────────────────────
  socket.on("config:reload", () => {
    const config = loadConfig();
    socket.emit("config:updated", config);
    console.log("🔄  Config reloaded by client request");
  });

  // ── Disconnect ────────────────────────────────────────────────────────────
  socket.on("disconnect", () => {
    connectedClients--;
    console.log(`\n📴  Device disconnected: ${clientIP}  (total: ${connectedClients})`);
    io.emit("clients:update", { count: connectedClients });
  });
});

// ─── Start Server ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  const { networkInterfaces } = require("os");
  const nets = networkInterfaces();
  let localIP = "localhost";

  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === "IPv4" && !net.internal) {
        localIP = net.address;
        break;
      }
    }
  }

  console.log(`
╔══════════════════════════════════════════╗
║           WebDeck.js  v1.0.0             ║
╠══════════════════════════════════════════╣
║  Platform : ${getPlatform().padEnd(28)}║
║  Local    : http://localhost:${String(PORT).padEnd(13)}║
║  Network  : http://${localIP}:${PORT}${" ".repeat(Math.max(0, 19 - localIP.length))}║
╠══════════════════════════════════════════╣
║  Open the Network URL on your phone 📱  ║
╚══════════════════════════════════════════╝
  `);
});

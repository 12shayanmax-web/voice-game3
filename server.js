const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e6,
  pingInterval: 25000,
  pingTimeout: 20000,
  cors: { origin: true, credentials: false }
});

const PORT = Number(process.env.PORT) || 3000;
const MAX_ROOM_MEMBERS = 5;
const MAX_CHAT_LENGTH = 500;
const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "4kb" }));
app.use(express.static(path.join(__dirname, "public"), {
  etag: true,
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0
}));
app.use("/uploads", express.static(uploadDir, {
  etag: true,
  maxAge: "1h",
  immutable: false
}));

const fallbackIceServers = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
];

app.get("/api/ice-servers", (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const configured = process.env.ICE_SERVERS_JSON
      ? JSON.parse(process.env.ICE_SERVERS_JSON)
      : fallbackIceServers;

    if (!Array.isArray(configured) || configured.length === 0) {
      return res.status(500).json({ error: "تنظیمات ICE نامعتبر است." });
    }
    res.json({ iceServers: configured });
  } catch {
    res.status(500).json({ error: "فرمت ICE_SERVERS_JSON معتبر نیست." });
  }
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(path.basename(file.originalname)).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext || ".mp3"}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(path.basename(file.originalname)).toLowerCase();
    const allowed = ext === ".mp3" &&
      ["audio/mpeg", "audio/mp3", "audio/mpeg3", "audio/x-mpeg-3", "application/octet-stream"].includes(file.mimetype);
    cb(allowed ? null : new Error("فقط فایل MP3 قابل قبول است."), allowed);
  }
});

const rooms = new Map();
const suggestionRateLimits = new Map();

function makeCode() {
  // Avoid confusing characters such as 0/O and 1/I.
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.randomBytes(5);
  return [...bytes].map(byte => alphabet[byte % alphabet.length]).join("");
}

function publicMembers(room) {
  return [...room.members.values()].map(member => ({
    id: member.id,
    name: member.name,
    isLeader: member.id === room.leaderId
  }));
}

function sendRoomState(code) {
  const room = rooms.get(code);
  if (!room) return;
  io.to(code).emit("room-state", {
    members: publicMembers(room),
    leaderId: room.leaderId,
    music: room.music
  });
}

function deleteRoomMusic(room) {
  if (!room?.music?.url) return;
  const filename = path.basename(room.music.url);
  fs.unlink(path.join(uploadDir, filename), () => {});
}

function leaveCurrent(socket) {
  const code = socket.data.roomCode;
  if (!code) return;

  const room = rooms.get(code);
  socket.leave(code);
  socket.data.roomCode = null;

  if (!room || !room.members.has(socket.id)) return;

  room.members.delete(socket.id);
  socket.to(code).emit("peer-left", { id: socket.id });

  if (room.leaderId === socket.id) {
    room.leaderId = room.members.keys().next().value || null;
    if (room.leaderId) io.to(room.leaderId).emit("leader-changed");
  }

  if (room.members.size === 0) {
    deleteRoomMusic(room);
    rooms.delete(code);
  } else {
    sendRoomState(code);
  }
}

function joinRoom(socket, code, name, reply) {
  const room = rooms.get(code);
  if (!room) {
    reply?.({ ok: false, error: "این کد روم وجود ندارد." });
    return;
  }

  if (socket.data.roomCode === code && room.members.has(socket.id)) {
    reply?.({ ok: true, code });
    return;
  }

  if (room.members.size >= MAX_ROOM_MEMBERS && !room.members.has(socket.id)) {
    reply?.({ ok: false, error: `ظرفیت روم تکمیل است؛ حداکثر ${MAX_ROOM_MEMBERS} نفر.` });
    return;
  }

  leaveCurrent(socket);

  const cleanName = String(name || "Player")
    .replace(/[\\u0000-\\u001f\\u007f]/g, "")
    .trim()
    .slice(0, 24) || "Player";

  socket.join(code);
  socket.data.roomCode = code;
  socket.data.displayName = cleanName;
  socket.data.uploadToken = crypto.randomBytes(32).toString("hex");

  room.members.set(socket.id, { id: socket.id, name: cleanName });
  socket.emit("room-joined", {
    code,
    selfId: socket.id,
    uploadToken: socket.data.uploadToken
  });

  // One authoritative member list lets clients create exactly one peer
  // connection per other participant using a deterministic initiator rule.
  sendRoomState(code);
  reply?.({ ok: true, code });
}

function allowEvent(socket, key, limit, windowMs) {
  const now = Date.now();
  const bucket = socket.data.rateLimits?.[key] || [];
  const recent = bucket.filter(timestamp => now - timestamp < windowMs);
  if (recent.length >= limit) {
    socket.data.rateLimits ||= {};
    socket.data.rateLimits[key] = recent;
    return false;
  }
  recent.push(now);
  socket.data.rateLimits ||= {};
  socket.data.rateLimits[key] = recent;
  return true;
}

io.on("connection", socket => {
  socket.data.rateLimits = {};

  socket.on("create-room", (payload = {}, reply) => {
    if (!allowEvent(socket, "room", 4, 60000)) {
      return reply?.({ ok: false, error: "کمی صبر کن و دوباره تلاش کن." });
    }

    let code;
    do { code = makeCode(); } while (rooms.has(code));

    rooms.set(code, {
      members: new Map(),
      leaderId: socket.id,
      music: null
    });

    joinRoom(socket, code, payload.name, reply);
  });

  socket.on("join-room", (payload = {}, reply) => {
    if (!allowEvent(socket, "room", 8, 60000)) {
      return reply?.({ ok: false, error: "تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن." });
    }

    const code = String(payload.code || "").trim().toUpperCase();
    if (!/^[2-9A-HJ-NP-Z]{5}$/.test(code) || !rooms.has(code)) {
      return reply?.({ ok: false, error: "کد روم معتبر نیست یا روم وجود ندارد." });
    }
    joinRoom(socket, code, payload.name, reply);
  });

  socket.on("leave-room", () => leaveCurrent(socket));

  socket.on("signal", payload => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const to = String(payload?.to || "");
    const data = payload?.data;

    if (!room || !room.members.has(socket.id) || !room.members.has(to) || to === socket.id) return;
    if (!data || typeof data !== "object") return;
    if (!allowEvent(socket, "signal", 160, 10000)) return;

    const serializedLength = (() => {
      try { return JSON.stringify(data).length; } catch { return Infinity; }
    })();
    if (serializedLength > 30000) return;

    io.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("chat-message", payload => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || !room.members.has(socket.id)) return;
    if (!allowEvent(socket, "chat", 5, 4000)) {
      socket.emit("chat-warning", { message: "برای جلوگیری از ارسال پشت‌سرهم، کمی آهسته‌تر پیام بده." });
      return;
    }

    const clean = String(payload?.text || "").trim().slice(0, MAX_CHAT_LENGTH);
    if (!clean) return;

    io.to(code).emit("chat-message", {
      id: socket.id,
      name: room.members.get(socket.id)?.name || "کاربر",
      text: clean,
      time: new Date().toISOString()
    });
  });

  socket.on("music-control", state => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id || !room.music) return;

    const action = state?.action;
    if (!["play", "pause", "seek", "volume"].includes(action)) return;
    if (!allowEvent(socket, "music", 12, 5000)) return;

    const rawPosition = Number(state.position);
    const position = Number.isFinite(rawPosition) ? Math.max(0, rawPosition) : 0;
    const rawVolume = Number(state.volume);
    const volume = Number.isFinite(rawVolume)
      ? Math.max(0, Math.min(1, rawVolume))
      : (room.music.volume ?? 0.7);

    room.music = {
      ...room.music,
      playing: action === "play" ? true :
        action === "pause" ? false : !!room.music.playing,
      position,
      volume: action === "volume" ? volume : (room.music.volume ?? 0.7),
      updatedAt: Date.now()
    };

    io.to(code).emit("music-state", { ...room.music, action });
  });

  socket.on("disconnect", () => leaveCurrent(socket));
});

app.post("/api/music/:code", (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  const room = rooms.get(code);
  const socketId = String(req.headers["x-socket-id"] || "");
  const uploadToken = String(req.headers["x-upload-token"] || "");
  const uploader = io.sockets.sockets.get(socketId);

  // The token is generated by the server and bound to the active leader socket.
  if (!room || !uploader || uploader.data.roomCode !== code ||
      room.leaderId !== socketId || !uploadToken ||
      uploader.data.uploadToken !== uploadToken) {
    return res.status(403).json({ error: "فقط لیدر فعلی روم می‌تواند آهنگ آپلود کند." });
  }

  upload.single("music")(req, res, err => {
    if (err) {
      return res.status(400).json({
        error: err.code === "LIMIT_FILE_SIZE"
          ? "حجم فایل باید حداکثر ۲۰ مگابایت باشد."
          : (err.message || "آپلود انجام نشد.")
      });
    }

    const currentRoom = rooms.get(code);
    const currentUploader = io.sockets.sockets.get(socketId);
    if (!currentRoom || currentRoom.leaderId !== socketId ||
        currentUploader?.data.uploadToken !== uploadToken || !req.file) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: "اجازه آپلود منقضی شده است." });
    }

    const extension = path.extname(req.file.originalname).toLowerCase();
    const trackName = path.basename(req.file.originalname, extension).slice(0, 80) || "آهنگ اتاق";

    if (currentRoom.music?.url) {
      fs.unlink(path.join(uploadDir, path.basename(currentRoom.music.url)), () => {});
    }

    currentRoom.music = {
      name: trackName,
      url: `/uploads/${req.file.filename}`,
      playing: false,
      position: 0,
      volume: currentRoom.music?.volume ?? 0.7,
      updatedAt: Date.now()
    };

    io.to(code).emit("music-loaded", currentRoom.music);
    sendRoomState(code);
    res.json({ ok: true, music: currentRoom.music });
  });
});


// Suggestions are stored in Supabase so they survive Render restarts/redeploys.
const suggestionStoreUrl = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
const suggestionStoreKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function suggestionStoreReady() {
  return Boolean(suggestionStoreUrl && suggestionStoreKey);
}

function suggestionStoreHeaders(extra = {}) {
  return {
    apikey: suggestionStoreKey,
    Authorization: `Bearer ${suggestionStoreKey}`,
    "Content-Type": "application/json",
    ...extra
  };
}

function checkSuggestionAdmin(req, res) {
  const expected = process.env.SUGGESTION_ADMIN_CODE || "";
  const supplied = String(req.get("x-admin-code") || "");
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: "کد مدیریت اشتباه است." });
    return false;
  }
  if (!suggestionStoreReady()) {
    res.status(503).json({ error: "ذخیره‌سازی پیشنهادها هنوز تنظیم نشده است." });
    return false;
  }
  return true;
}

app.post("/api/suggestions", async (req, res) => {
  const now = Date.now();
  const key = req.ip || "unknown";
  const recent = (suggestionRateLimits.get(key) || []).filter(time => now - time < 60 * 60 * 1000);

  // Hidden honeypot field: normal visitors never see or fill it.
  if (String(req.body?.website || "").trim()) return res.json({ ok: true });

  if (recent.length >= 4) {
    suggestionRateLimits.set(key, recent);
    return res.status(429).json({ error: "در هر ساعت حداکثر ۴ پیشنهاد می‌توانی بفرستی." });
  }
  if (recent.length && now - recent[recent.length - 1] < 60 * 1000) {
    return res.status(429).json({ error: "برای ارسال پیشنهاد بعدی، یک دقیقه صبر کن." });
  }

  const message = String(req.body?.message || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (message.length < 5) {
    return res.status(400).json({ error: "پیشنهادت کمی کوتاه است؛ حداقل ۵ نویسه بنویس." });
  }
  if (message.length > 600) {
    return res.status(400).json({ error: "متن پیشنهاد حداکثر ۶۰۰ نویسه باشد." });
  }

  try {
    if (!suggestionStoreReady()) {
      return res.status(503).json({ error: "بخش پیشنهادها موقتاً آماده نیست؛ تنظیمات ذخیره‌سازی کامل نشده است." });
    }
    const duplicateCheck = await fetch(
      `${suggestionStoreUrl}/rest/v1/suggestions?select=id&message=eq.${encodeURIComponent(message)}&created_at=gte.${new Date(now - 24 * 60 * 60 * 1000).toISOString()}&limit=1`,
      { headers: suggestionStoreHeaders() }
    );
    if (!duplicateCheck.ok) throw new Error("Suggestion duplicate check failed");
    const duplicates = await duplicateCheck.json();
    if (duplicates.length) {
      return res.status(409).json({ error: "این پیشنهاد قبلاً ثبت شده؛ لطفاً پیشنهاد متفاوتی بنویس." });
    }

    const saved = await fetch(`${suggestionStoreUrl}/rest/v1/suggestions`, {
      method: "POST",
      headers: suggestionStoreHeaders({ Prefer: "return=minimal" }),
      body: JSON.stringify({ message })
    });
    if (!saved.ok) throw new Error("Suggestion save failed");

    recent.push(now);
    suggestionRateLimits.set(key, recent);
    res.json({ ok: true });
  } catch (error) {
    console.error("Suggestion storage error:", error);
    res.status(503).json({ error: "ذخیره پیشنهاد انجام نشد؛ کمی بعد دوباره تلاش کن." });
  }
});

app.get("/api/admin/suggestions", async (req, res) => {
  if (!checkSuggestionAdmin(req, res)) return;
  try {
    const response = await fetch(
      `${suggestionStoreUrl}/rest/v1/suggestions?select=id,message,created_at,reviewed&order=created_at.desc&limit=100`,
      { headers: suggestionStoreHeaders() }
    );
    if (!response.ok) throw new Error("Suggestion list failed");
    res.set("Cache-Control", "no-store");
    res.json({ suggestions: await response.json() });
  } catch (error) {
    console.error("Suggestion list error:", error);
    res.status(503).json({ error: "دریافت پیشنهادها انجام نشد." });
  }
});

app.delete("/api/admin/suggestions/:id", async (req, res) => {
  if (!checkSuggestionAdmin(req, res)) return;
  const id = String(req.params.id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(400).json({ error: "شناسه پیشنهاد معتبر نیست." });
  }
  try {
    const response = await fetch(
      `${suggestionStoreUrl}/rest/v1/suggestions?id=eq.${encodeURIComponent(id)}`,
      { method: "DELETE", headers: suggestionStoreHeaders({ Prefer: "return=minimal" }) }
    );
    if (!response.ok) throw new Error("Suggestion delete failed");
    res.json({ ok: true });
  } catch (error) {
    console.error("Suggestion delete error:", error);
    res.status(503).json({ error: "حذف پیشنهاد انجام نشد." });
  }
});

app.get("/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    ok: true,
    rooms: rooms.size,
    maxRoomMembers: MAX_ROOM_MEMBERS
  });
});

app.use((err, _req, res, _next) => {
  console.error("HTTP error:", err);
  if (res.headersSent) return;
  res.status(500).json({ error: "خطای داخلی سرور" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Voice Game running on port ${PORT}`);
});

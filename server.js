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

function sanitizeDisplayName(value) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 24);
}

function publicMembers(room) {
  return [...room.members.values()].map(member => ({
    id: member.id,
    name: member.name,
    isLeader: member.id === room.leaderId,
    role: member.id === room.leaderId ? "leader" : (room.roles?.get(member.id) || "member"),
    micLocked: !!room.micLocks?.get(member.id)
  }));
}

function broadcastPublicRooms() {
  const list = [...rooms.entries()]
    .filter(([, room]) => room.isPublic && room.members.size > 0 && room.members.size < MAX_ROOM_MEMBERS)
    .map(([code, room]) => ({
      code,
      name: room.name || "اتاق عمومی",
      memberCount: room.members.size,
      capacity: MAX_ROOM_MEMBERS
    }));
  io.emit("public-rooms", list);
}

function sendRoomState(code) {
  const room = rooms.get(code);
  if (!room) return;
  io.to(code).emit("room-state", {
    name: room.name || "اتاق گفت‌وگو",
    isPublic: !!room.isPublic,
    members: publicMembers(room),
    leaderId: room.leaderId,
    music: room.music
  });
  broadcastPublicRooms();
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

  const leavingName = room.members.get(socket.id)?.name || "یک کاربر";
  room.members.delete(socket.id);
  room.roles?.delete(socket.id);
  room.micLocks?.delete(socket.id);
  socket.to(code).emit("peer-left", { id: socket.id });
  io.to(code).emit("room-notice", { text: `${leavingName} از اتاق خارج شد.` });

  if (room.leaderId === socket.id) {
    room.leaderId = room.members.keys().next().value || null;
    if (room.leaderId) {
      room.roles ||= new Map();
      room.roles.set(room.leaderId, "leader");
      io.to(room.leaderId).emit("leader-changed");
      io.to(code).emit("room-notice", { text: "مدیریت اتاق به عضو دیگری منتقل شد." });
      for (const request of room.requests?.values() || []) {
        io.to(room.leaderId).emit("room-join-request", { code, requester: { id: request.id, name: request.name } });
      }
    }
  }

  if (room.members.size === 0) {
    deleteRoomMusic(room);
    rooms.delete(code);
    broadcastPublicRooms();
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

  const cleanName = sanitizeDisplayName(name);
  if (!cleanName) {
    reply?.({ ok: false, error: "وارد کردن نام نمایشی الزامی است." });
    return;
  }

  leaveCurrent(socket);

  socket.join(code);
  socket.data.roomCode = code;
  socket.data.displayName = cleanName;
  socket.data.uploadToken = crypto.randomBytes(32).toString("hex");

  room.members.set(socket.id, { id: socket.id, name: cleanName });
  room.roles ||= new Map();
  if (!room.roles.has(socket.id)) room.roles.set(socket.id, room.leaderId === socket.id ? "leader" : "member");
  socket.emit("room-joined", {
    code,
    selfId: socket.id,
    uploadToken: socket.data.uploadToken
  });

  // One authoritative member list lets clients create exactly one peer
  // connection per other participant using a deterministic initiator rule.
  sendRoomState(code);
  io.to(code).emit("room-notice", { text: `${cleanName} وارد اتاق شد.` });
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

function isValidAdminCode(suppliedValue) {
  const expected = process.env.SUGGESTION_ADMIN_CODE || "";
  const supplied = String(suppliedValue || "");
  if (!expected || !supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

io.on("connection", socket => {
  socket.data.rateLimits = {};

  socket.on("verify-room-admin", (payload = {}, reply) => {
    if (!allowEvent(socket, "room-admin-verify", 5, 10 * 60 * 1000)) {
      return reply?.({ ok: false, error: "تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن." });
    }
    reply?.({ ok: isValidAdminCode(payload.code), error: "کد مدیریت اشتباه است." });
  });

  socket.on("create-room", (payload = {}, reply) => {
    if (!allowEvent(socket, "room", 4, 60000)) {
      return reply?.({ ok: false, error: "کمی صبر کن و دوباره تلاش کن." });
    }

    const wantsPublicRoom = payload.isPublic !== false;
    if (!wantsPublicRoom && !isValidAdminCode(payload.adminCode)) {
      return reply?.({ ok: false, error: "برای ساخت اتاق مخفی، تأیید کد مدیریت الزامی است." });
    }

    let code;
    const requestedName = sanitizeDisplayName(payload.name);
    if (!requestedName) return reply?.({ ok: false, error: "وارد کردن نام نمایشی الزامی است." });
    do { code = makeCode(); } while (rooms.has(code));

    rooms.set(code, {
      name: sanitizeDisplayName(payload.roomName) || "اتاق گفت‌وگو",
      isPublic: wantsPublicRoom,
      members: new Map(),
      roles: new Map([[socket.id, "leader"]]),
      requests: new Map(),
      micLocks: new Map(),
      leaderId: socket.id,
      music: null
    });

    joinRoom(socket, code, requestedName, reply);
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


  socket.on("get-public-rooms", reply => {
    const list = [...rooms.entries()]
      .filter(([, room]) => room.isPublic && room.members.size > 0 && room.members.size < MAX_ROOM_MEMBERS)
      .map(([code, room]) => ({ code, name: room.name || "اتاق عمومی", memberCount: room.members.size, capacity: MAX_ROOM_MEMBERS }));
    reply?.({ ok: true, rooms: list });
  });

  socket.on("request-room-join", (payload = {}, reply) => {
    if (!allowEvent(socket, "room-request", 3, 60000)) {
      return reply?.({ ok: false, error: "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره امتحان کن." });
    }
    const code = String(payload.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    const requesterName = sanitizeDisplayName(payload.name);
    if (!room || !room.isPublic) return reply?.({ ok: false, error: "این اتاق عمومی در دسترس نیست." });
    if (!requesterName) return reply?.({ ok: false, error: "نام نمایشی الزامی است." });
    if (room.members.size >= MAX_ROOM_MEMBERS) return reply?.({ ok: false, error: "ظرفیت این اتاق تکمیل شده است." });
    if (room.members.has(socket.id)) return reply?.({ ok: false, error: "همین حالا عضو این اتاق هستی." });
    if (room.requests?.has(socket.id)) return reply?.({ ok: false, error: "درخواستت قبلاً برای لیدر ارسال شده است." });
    room.requests ||= new Map();
    room.requests.set(socket.id, { id: socket.id, name: requesterName, createdAt: Date.now() });
    io.to(room.leaderId).emit("room-join-request", { code, requester: { id: socket.id, name: requesterName } });
    reply?.({ ok: true, message: "درخواست ورود برای لیدر ارسال شد." });
  });

  socket.on("respond-room-join", (payload = {}, reply) => {
    const code = String(payload.code || "").trim().toUpperCase();
    const targetId = String(payload.targetId || "");
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id) return reply?.({ ok: false, error: "فقط لیدر می‌تواند درخواست‌ها را بررسی کند." });
    const request = room.requests?.get(targetId);
    if (!request) return reply?.({ ok: false, error: "این درخواست دیگر معتبر نیست." });
    room.requests.delete(targetId);
    const target = io.sockets.sockets.get(targetId);
    if (payload.approve === true) {
      if (!target || target.data.roomCode === code || room.members.size >= MAX_ROOM_MEMBERS) {
        return reply?.({ ok: false, error: "کاربر دیگر در دسترس نیست یا ظرفیت اتاق تکمیل شده است." });
      }
      joinRoom(target, code, request.name);
      target.emit("room-request-approved", { code });
      reply?.({ ok: true, approved: true });
    } else {
      target?.emit("room-request-rejected", { code });
      reply?.({ ok: true, approved: false });
    }
  });

  socket.on("leave-room", () => leaveCurrent(socket));

  socket.on("kick-member", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const targetId = String(payload.targetId || "");
    if (!room || room.leaderId !== socket.id || !room.members.has(targetId) || targetId === socket.id) {
      return reply?.({ ok: false, error: "این عملیات فقط برای لیدر مجاز است." });
    }
    const target = io.sockets.sockets.get(targetId);
    if (!target || target.data.roomCode !== code) return reply?.({ ok: false, error: "عضو موردنظر دیگر در اتاق نیست." });
    target.emit("room-kicked", { message: "لیدر شما را از اتاق خارج کرد." });
    leaveCurrent(target);
    reply?.({ ok: true });
  });

  socket.on("leader-set-mic-lock", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const targetId = String(payload.targetId || "");
    if (!room || room.leaderId !== socket.id || !room.members.has(targetId) || targetId === socket.id || typeof payload.locked !== "boolean") {
      return reply?.({ ok: false, error: "فقط لیدر می‌تواند میکروفون اعضای دیگر را مدیریت کند." });
    }
    room.micLocks ||= new Map();
    if (payload.locked) room.micLocks.set(targetId, true);
    else room.micLocks.delete(targetId);
    io.to(targetId).emit("member-mic-lock", { locked: payload.locked });
    sendRoomState(code);
    reply?.({ ok: true, locked: payload.locked });
  });

  socket.on("set-member-role", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const targetId = String(payload.targetId || "");
    const role = String(payload.role || "");
    if (!room || room.leaderId !== socket.id || !room.members.has(targetId) || targetId === socket.id || !["coadmin", "member"].includes(role)) {
      return reply?.({ ok: false, error: "تغییر نقش فقط توسط لیدر و برای اعضای دیگر مجاز است." });
    }
    room.roles ||= new Map();
    room.roles.set(targetId, role);
    sendRoomState(code);
    reply?.({ ok: true });
  });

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

  socket.on("disconnect", () => {
    for (const room of rooms.values()) room.requests?.delete(socket.id);
    leaveCurrent(socket);
  });
});

app.post("/api/music/:code", (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  const room = rooms.get(code);
  const socketId = String(req.headers["x-socket-id"] || "");
  const uploadToken = String(req.headers["x-upload-token"] || "");
  const uploader = io.sockets.sockets.get(socketId);

  // The token is generated by the server and bound to the active room member socket.
  if (!room || !uploader || uploader.data.roomCode !== code ||
      !room.members.has(socketId) || !uploadToken ||
      uploader.data.uploadToken !== uploadToken) {
    return res.status(403).json({ error: "فقط اعضای حاضر در اتاق می‌توانند آهنگ آپلود کنند." });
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
    if (!currentRoom || !currentRoom.members.has(socketId) ||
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


// Global community chat is memory-only and resets when this process restarts.
const publicSuggestions = [];
let suggestionsEnabled = true;

function checkSuggestionAdmin(req, res) {
  const expected = process.env.SUGGESTION_ADMIN_CODE || "";
  const supplied = String(req.get("x-admin-code") || "");
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a,b)) {
    res.status(401).json({error:"کد مدیریت اشتباه است."}); return false;
  }
  return true;
}
app.get("/api/suggestions", (_req,res) => {
  res.set("Cache-Control","no-store");
  res.json({suggestions:publicSuggestions.slice(-100),enabled:suggestionsEnabled});
});
app.post("/api/suggestions", (req,res) => {
  if (!suggestionsEnabled) return res.status(403).json({error:"بخش پیام‌ها فعلاً بسته است."});
  if (String(req.body?.website || "").trim()) return res.json({ok:true});
  const now=Date.now(), key=req.ip || "unknown";
  const recent=(suggestionRateLimits.get(key)||[]).filter(t=>now-t<3600000);
  if(recent.length>=4){suggestionRateLimits.set(key,recent);return res.status(429).json({error:"در هر ساعت حداکثر ۴ پیام می‌توانی بفرستی."});}
  if(recent.length && now-recent[recent.length-1]<10000) return res.status(429).json({error:"برای ارسال پیام بعدی کمی صبر کن."});
  const message=String(req.body?.message||"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,"").trim().slice(0,500);
  const name=String(req.body?.name||"کاربر").replace(/[\u0000-\u001F\u007F]/g,"").trim().slice(0,24)||"کاربر";
  if(message.length<2) return res.status(400).json({error:"پیامت خیلی کوتاه است."});
  if(publicSuggestions.some(x=>x.message===message && now-x.createdAt<60000)) return res.status(409).json({error:"این پیام همین تازگی ارسال شده است."});
  const item={id:crypto.randomUUID(),name,message,createdAt:now};
  publicSuggestions.push(item); if(publicSuggestions.length>200) publicSuggestions.shift();
  recent.push(now); suggestionRateLimits.set(key,recent); res.json({ok:true,suggestion:item});
});
app.get("/api/admin/suggestions",(req,res)=>{
  if(!checkSuggestionAdmin(req,res)) return;
  res.set("Cache-Control","no-store");
  res.json({suggestions:[...publicSuggestions].reverse(),enabled:suggestionsEnabled});
});
app.patch("/api/admin/suggestions/settings",(req,res)=>{
  if(!checkSuggestionAdmin(req,res)) return;
  if(typeof req.body?.enabled!=="boolean") return res.status(400).json({error:"وضعیت ارسالی معتبر نیست."});
  suggestionsEnabled=req.body.enabled; res.json({ok:true,enabled:suggestionsEnabled});
});
app.delete("/api/admin/suggestions/:id",(req,res)=>{
  if(!checkSuggestionAdmin(req,res)) return;
  const i=publicSuggestions.findIndex(x=>x.id===String(req.params.id||""));
  if(i<0) return res.status(404).json({error:"این پیام پیدا نشد."});
  publicSuggestions.splice(i,1); res.json({ok:true});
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

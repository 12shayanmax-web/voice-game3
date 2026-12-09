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
const MAX_ROOM_MEMBERS = 10;
// Temporary rollout: allow guests to join existing rooms without creating an account.
// Set to false to restore account-required room entry.
const TEMP_ALLOW_GUEST_ROOM_JOIN = true;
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


// Optional account system. Voice rooms and Socket.IO intentionally do not depend on Fikaro.
const FIKARO_BASE = "https://api.fikaro.ir/voice-game/v1";
const authSessions = new Map(); // Server-side only; tokens are never sent to browser JS.
const authAttempts = new Map();

function authRateAllowed(req, action, limit, windowMs) {
  const key = (req.ip || "unknown") + ":" + action;
  const now = Date.now();
  const recent = (authAttempts.get(key) || []).filter(t => now - t < windowMs);
  if (recent.length >= limit) {
    authAttempts.set(key, recent);
    return false;
  }
  recent.push(now);
  authAttempts.set(key, recent);
  return true;
}

function safeAuthError(res, error) {
  const status = Number(error?.status) || 0;
  const code = String(error?.code || "");
  if (error?.kind === "network" || status === 402 || status >= 500 ||
      ["insufficient_credit", "project_suspended", "database_unavailable"].includes(code)) {
    return res.status(503).json({
      error: "شایان گشنه پول دیتابیس رو نداده، قطعش کردن!",
      heading: "خطا در اتصال به دیتابیس! 😂",
      unavailable: true
    });
  }
  if (error?.kind === "config" || (status === 401 && /api.?key|project.?key/i.test(code)) || status === 403) {
    return res.status(503).json({ error: "دسترسی سرور به سرویس حساب کاربری تنظیم نیست. تنظیمات کلید را در محیط میزبانی بررسی کن." });
  }
  if (status === 429) return res.status(429).json({ error: "سرویس ورود موقتاً درخواست‌های زیادی دریافت کرده است. چند دقیقه بعد دوباره تلاش کن." });
  if (status === 409 && /display_name|username/i.test(String(error?.detail || ""))) {
    return res.status(409).json({ error: "این نام کاربری قبلاً انتخاب شده است." });
  }
  if (status === 409 || ["duplicate_email", "email_already_exists"].includes(code)) {
    return res.status(409).json({ error: "این ایمیل قبلاً ثبت شده است." });
  }
  if (status === 401) return res.status(401).json({ error: "ایمیل یا رمز عبور درست نیست." });
  if (status === 400 || status === 422) {
    return res.status(status).json({ error: "اطلاعات واردشده معتبر نیست؛ موارد را بررسی کن." });
  }
  console.error("Fikaro auth request failed:", { status, code });
  return res.status(502).json({ error: "ارتباط با سرویس حساب کاربری کامل نشد. دوباره تلاش کن." });
}

async function fikaroRequest(endpoint, options = {}) {
  const apiKey = process.env.FIKARO_API_KEY;
  if (!apiKey) throw Object.assign(new Error("Missing FIKARO_API_KEY"), { kind: "config" });
  let response;
  try {
    response = await fetch(FIKARO_BASE + endpoint, {
      method: options.method || "GET",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(12000)
    });
  } catch (error) {
    throw Object.assign(new Error("Fikaro network unavailable"), { kind: "network" });
  }
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    if (response.status === 429) console.warn("Fikaro rate limit reached:", { endpoint, code: String(data?.code || data?.error?.code || data?.type || "") });
    const problem = data?.code || data?.error?.code || data?.type || "";
    throw Object.assign(new Error("Fikaro request failed"), {
      status: response.status,
      code: String(problem),
      detail: data?.detail || data?.message || ""
    });
  }
  return data;
}

function readAuthCookie(req) {
  const cookie = String(req.headers.cookie || "");
  const match = cookie.match(/(?:^|;\s*)vg_session=([^;]+)/);
  return match ? match[1] : "";
}

function sessionEncryptionKey() {
  const secret = process.env.SESSION_SECRET || process.env.FIKARO_API_KEY || "";
  if (!secret) throw Object.assign(new Error("Missing session encryption secret"), {kind:"config"});
  return crypto.createHash("sha256").update("voice-game-session-v1:" + secret).digest();
}
function encodeAuthSession(session) {
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv("aes-256-gcm",sessionEncryptionKey(),iv);
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(session),"utf8"),cipher.final()]);
  return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),encrypted.toString("base64url")].join(".");
}
function decodeAuthSession(value) {
  try {
    const [v,iv,tag,data]=String(value||"").split(".");
    if(v!=="v1"||!iv||!tag||!data)return null;
    const decipher=crypto.createDecipheriv("aes-256-gcm",sessionEncryptionKey(),Buffer.from(iv,"base64url"));
    decipher.setAuthTag(Buffer.from(tag,"base64url"));
    const plain=Buffer.concat([decipher.update(Buffer.from(data,"base64url")),decipher.final()]);
    const session=JSON.parse(plain.toString("utf8"));
    return session?.accessToken&&session?.refreshToken&&session?.user?session:null;
  } catch{return null;}
}
function setAuthCookie(req,res,session) {
  const secure=req.secure||req.headers["x-forwarded-proto"]==="https"?"; Secure":"";
  res.setHeader("Set-Cookie","vg_session="+encodeAuthSession(session)+"; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000"+secure);
}

function clearAuthCookie(req, res) {
  const secure = req.secure ? "; Secure" : "";
  res.setHeader("Set-Cookie", "vg_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" + secure);
}

function expiryMillis(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : Date.now() + 55 * 60 * 1000;
}

async function refreshAuthSession(session) {
  if (!session?.refreshToken) throw Object.assign(new Error("Session expired"), { status: 401 });
  const data = await fikaroRequest("/auth/refresh", {
    method: "POST",
    body: { refresh_token: session.refreshToken }
  });
  const accessToken = data.access_token || data.accessToken;
  const refreshToken = data.refresh_token || data.refreshToken;
  if (!accessToken || !refreshToken) throw Object.assign(new Error("Invalid refresh response"), { status: 502 });
  session.accessToken = accessToken;
  session.refreshToken = refreshToken;
  session.expiresAt = expiryMillis(data.expires_at || data.expiresAt);
  session.user = data.user || session.user;
  return session;
}

async function getAuthSession(req,res) {
  const session=decodeAuthSession(readAuthCookie(req));
  if(!session)return null;
  if(session.expiresAt<Date.now()+60000) {
    try { await refreshAuthSession(session); if(res)setAuthCookie(req,res,session); }
    catch(error) { if(Number(error?.status)===401)return null; throw error; }
  }
  return session;
}

function normalizeFikaroSession(data) {
  const accessToken = data?.access_token || data?.accessToken;
  const refreshToken = data?.refresh_token || data?.refreshToken;
  const user = data?.user || data?.data?.user || null;
  if (!accessToken || !refreshToken || !user) {
    throw Object.assign(new Error("Invalid Fikaro login response"), { status: 502 });
  }
  return { accessToken, refreshToken, expiresAt: expiryMillis(data.expires_at || data.expiresAt), user };
}

async function findProfileBy(field, value) {
  const query = new URLSearchParams({ ["filter[" + field + "]"]: String(value), limit: "1" });
  const result = await fikaroRequest("/profile?" + query.toString());
  return Array.isArray(result?.data) ? result.data[0] || null : null;
}

function normalizedEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function isAccountAdmin(session) {
  // Durable owner allowlist lives in the hosting environment, not the
  // in-memory session or an unsupported custom field in Fikaro's profile.
  const configuredOwnerEmail = normalizedEmail(process.env.OWNER_ADMIN_EMAIL);
  const accountEmail = normalizedEmail(session?.user?.email);
  return !!configuredOwnerEmail && !!accountEmail && accountEmail === configuredOwnerEmail;
}

function unwrapProfile(result) {
  const profile = result?.data && !Array.isArray(result.data)
    ? result.data
    : (result?.profile || result);
  return profile && typeof profile === "object" && !Array.isArray(profile) ? profile : null;
}

function publicAccount(session) {
  return {
    authenticated: true,
    isAdmin: isAccountAdmin(session),
    user: {
      id: String(session.user?.id || session.user?.user_id || ""),
      email: String(session.user?.email || "")
    },
    profile: {
      username: String(session.profile?.display_name || ""),
      avatar: ["avatar_01", "avatar_02", "avatar_03", "avatar_04"].includes(session.profile?.avatar) ? session.profile.avatar : "avatar_01",
      bio: String(session.profile?.bio || "")
    }
  };
}

function isValidOwnerActivationCode(suppliedValue) {
  const expected = process.env.OWNER_REGISTRATION_CODE || "";
  const supplied = String(suppliedValue || "");
  if (!expected || !supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sameOriginOnly(req, res, next) {
  const origin = req.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== req.get("host")) return res.status(403).json({ error: "درخواست نامعتبر است." });
    } catch {
      return res.status(403).json({ error: "درخواست نامعتبر است." });
    }
  }
  next();
}

app.post("/api/auth/register", sameOriginOnly, async (req, res) => {
  if (!authRateAllowed(req, "register", 3, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "تعداد تلاش‌های ثبت‌نام زیاد است؛ کمی بعد دوباره امتحان کن." });
  }
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const username = String(req.body?.username || "").normalize("NFC").trim().toLocaleLowerCase("en-US");
  const avatar = String(req.body?.avatar || "avatar_01");
  const ownerCode = String(req.body?.ownerActivationCode || "");
  const wantsAdmin = ownerCode.length > 0;
  if (wantsAdmin && !process.env.OWNER_REGISTRATION_CODE) {
    return res.status(503).json({ error: "رمز فعال‌سازی مدیریت در تنظیمات سرور راه‌اندازی نشده است." });
  }
  if (wantsAdmin && !isValidOwnerActivationCode(ownerCode)) {
    return res.status(403).json({ error: "رمز فعال‌سازی مدیریت اشتباه است." });
  }
  if (wantsAdmin && normalizedEmail(process.env.OWNER_ADMIN_EMAIL) !== email) {
    return res.status(403).json({ error: "ایمیل این حساب با ایمیل مالک تعریف‌شده در تنظیمات سرور یکسان نیست." });
  }
  if (!["avatar_01", "avatar_02", "avatar_03", "avatar_04"].includes(avatar)) {
    return res.status(400).json({ error: "آواتار انتخاب‌شده معتبر نیست." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "ایمیل معتبر وارد کن." });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: "رمز عبور باید حداقل ۸ و حداکثر ۱۲۸ نویسه باشد." });
  }
  if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(username)) {
    return res.status(400).json({ error: "نام کاربری باید ۳ تا ۲۴ نویسه و بدون فاصله باشد." });
  }

  try {
    // If an earlier attempt created the auth user but failed while creating
    // the profile, allow the same owner to finish setup by signing in here.
    try {
      await fikaroRequest("/auth/signup", { method: "POST", body: { email, password } });
    } catch (signupError) {
      const duplicateText = (String(signupError?.code || "") + " " + String(signupError?.detail || "")).toLowerCase();
      const duplicateAccount = Number(signupError?.status) === 409 ||
        /already.?exists|already.?registered|duplicate|email_already_exists/.test(duplicateText);
      if (!duplicateAccount) throw signupError;
    }

    const loginData = await fikaroRequest("/auth/login", { method: "POST", body: { email, password } });
    const session = normalizeFikaroSession(loginData);
    const userId = String(session.user.id || session.user.user_id || session.user.uid || "");
    if (!userId) throw Object.assign(new Error("Missing user id"), { status: 502 });

    // Fikaro profile schema has no admin field. Keep profile data limited
    // to supported fields; ownership is checked against OWNER_ADMIN_EMAIL.
    session.profile = await findProfileBy("user_id", userId);
    if (!session.profile) {
      const existingName = await findProfileBy("display_name", username);
      if (existingName) return res.status(409).json({ error: "این نام کاربری قبلاً انتخاب شده است." });
      const profilePayload = { user_id: userId, display_name: username, avatar, bio: "" };
      await fikaroRequest("/profile", { method: "POST", body: profilePayload });
      // Confirm the profile was actually persisted before creating a session.
      session.profile = await findProfileBy("user_id", userId);
    }
    if (!session.profile) {
      throw Object.assign(new Error("Profile could not be reloaded after creation"), { status: 502 });
    }
    if (wantsAdmin && !isAccountAdmin(session)) {
      return res.status(403).json({ error: "حساب ساخته شد، اما مالکیت آن با تنظیمات سرور مطابقت ندارد؛ دسترسی مدیریت فعال نشد." });
    }
    setAuthCookie(req, res, session);
    res.status(201).json({ ok: true, account: publicAccount(session) });
  } catch (error) {
    safeAuthError(res, error);
  }
});

app.post("/api/auth/login", sameOriginOnly, async (req, res) => {
  if (!authRateAllowed(req, "login", 40, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "تعداد درخواست‌های ورود از این شبکه در ۱۰ دقیقه زیاد شده است. لطفاً کمی صبر کن و دوباره تلاش کن." });
  }
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!email || !password || email.length > 254 || password.length > 128) {
    return res.status(400).json({ error: "ایمیل و رمز عبور را کامل وارد کن." });
  }
  try {
    const data = await fikaroRequest("/auth/login", { method: "POST", body: { email, password } });
    const session = normalizeFikaroSession(data);
    const userId = String(session.user.id || session.user.user_id || session.user.uid || "");
    if (!userId) throw Object.assign(new Error("Missing user id"), { status: 502 });
    session.profile = await findProfileBy("user_id", userId);
    if (!session.profile) return res.status(403).json({ error: "برای این حساب پروفایل Voice Game پیدا نشد. اگر ثبت‌نام ناقص مانده، با پشتیبانی پروژه پیگیری کن." });
    setAuthCookie(req, res, session);
    res.json({ ok: true, account: publicAccount(session) });
  } catch (error) {
    safeAuthError(res, error);
  }
});

app.get("/api/auth/me", async (req, res) => {
  try {
    const session = await getAuthSession(req, res);
    if (!session) return res.json({ authenticated: false });
    // Sliding persistent login: keep the encrypted HttpOnly cookie alive for
    // 30 days from the latest successful visit. Refresh tokens remain server-only.
    setAuthCookie(req, res, session);
    res.set("Cache-Control", "no-store");
    res.json(publicAccount(session));
  } catch (error) {
    safeAuthError(res, error);
  }
});

app.get("/api/admin/users", async (req, res) => {
  try {
    const session = await getAuthSession(req, res);
    if (!session || !isAccountAdmin(session)) {
      return res.status(403).json({ error: "فقط حساب دارای نشان مدیریت به این بخش دسترسی دارد." });
    }
    const result = await fikaroRequest("/profile?limit=100");
    if (!Array.isArray(result?.data)) {
      throw Object.assign(new Error("Invalid profile list response"), { status: 502 });
    }
    const users = result.data.slice(0, 100).map(profile => ({
      username: String(profile?.display_name || "بدون نام"),
      avatar: ["avatar_01", "avatar_02", "avatar_03", "avatar_04"].includes(profile?.avatar) ? profile.avatar : "avatar_01",
      isAdmin: String(profile?.user_id || "") === String(session.user?.id || session.user?.user_id || "")
    }));
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, users, limited: result.data.length >= 100 });
  } catch (error) {
    if (error?.status === 403 && !error?.code) return res.status(403).json({ error: "دسترسی مدیریت تأیید نشد." });
    safeAuthError(res, error);
  }
});

app.post("/api/auth/logout", sameOriginOnly, (req, res) => {
  clearAuthCookie(req, res);
  res.json({ ok: true });
});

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
const imageUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(path.basename(file.originalname)).toLowerCase();
    const allowed = [".jpg", ".jpeg", ".png", ".webp"].includes(ext) &&
      ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype);
    cb(allowed ? null : new Error("فقط تصویر JPG، PNG یا WEBP قابل قبول است."), allowed);
  }
});


const DEFAULT_GAME_CATEGORIES = ["اسم", "فامیل", "شهر", "کشور", "حیوان", "غذا", "میوه", "شغل", "رنگ", "گل و گیاه", "اشیا", "ورزش"];
const GAME_LETTERS = ["ا", "ب", "پ", "ت", "ج", "چ", "د", "ر", "ز", "س", "ش", "ف", "ک", "گ", "ل", "م", "ن", "و"];
const GAME_WORDS = {
  "اسم": ["آرمان","امیر","آوا","باران","بهنام","پارسا","پریسا","پویا","ترانه","تینا","جواد","جیران","حمید","حسین","داوود","رها","رضا","رویا","زهرا","سارا","سامان","شایان","فاطمه","فرهاد","کیان","کیانا","گلی","مریم","محمد","نیما","نرگس","وحید"],
  "فامیل": ["احمدی","اکبری","امیری","بابایی","باقری","بهشتی","پارسا","پورمحمدی","جعفری","حسینی","خسروی","رحیمی","رضایی","زارعی","سلیمانی","شریفی","صادقی","طاهری","عباسی","فراهانی","قاسمی","کریمی","محمدی","موسوی","نوری","هاشمی"],
  "شهر": ["اراک","اردبیل","ارومیه","اصفهان","اهواز","بابل","بندرعباس","بوشهر","تبریز","تهران","خرم‌آباد","رشت","زاهدان","ساری","سنندج","شیراز","قزوین","کرج","کرمان","کرمانشاه","گرگان","مشهد","همدان","یزد"],
  "کشور": ["آلمان","آرژانتین","افغانستان","امارات","ایران","ایتالیا","برزیل","پاکستان","ترکیه","چین","روسیه","ژاپن","عراق","فرانسه","فنلاند","کانادا","کره","گرجستان","مصر","نروژ","هند"],
  "حیوان": ["اسب","ببر","پلنگ","پنگوئن","تارانتولا","خرگوش","خرس","دلفین","روباه","زرافه","شتر","شیر","فیل","قورباغه","گربه","گوزن","مار","میمون","نهنگ"],
  "غذا": ["آش","آبگوشت","املت","باقالی‌پلو","برگر","پیتزا","ته‌چین","جوجه‌کباب","خورشت","دلمه","زرشک‌پلو","سالاد","سوپ","فلافل","قرمه‌سبزی","کباب","ماکارونی","میرزاقاسمی"],
  "میوه": ["آناناس","آلبالو","انار","انبه","انجیر","به","پرتقال","توت","خرمالو","خربزه","خیار","زردآلو","سیب","شلیل","طالبی","گیلاس","لیمو","موز","هلو"],
  "شغل": ["آهنگر","آشپز","آرایشگر","بازیگر","برنامه‌نویس","پزشک","پرستار","راننده","رفتگر","سازنده","شاعر","طراح","عکاس","فروشنده","قاضی","کارمند","کشاورز","معلم","مهندس","نقاش"],
  "رنگ": ["آبی","ارغوانی","بنفش","بژ","پوست‌پیازی","توسی","خاکستری","خردلی","زرشکی","زرد","سبز","سرمه‌ای","سفید","سیاه","طلایی","فیروزه‌ای","قرمز","کرم","نارنجی"],
  "گل و گیاه": ["آفتابگردان","اقاقیا","بنفشه","بابونه","بید","پامچال","پونه","توت","چنار","رز","زنبق","سنبل","شقایق","لاله","نرگس","یاس","یاسمن"],
  "اشیا": ["آینه","ابزار","اتوبوس","بشقاب","بطری","پنجره","پتو","تلفن","چتر","چراغ","دفتر","دستگاه","رادیو","ساعت","صندلی","قاشق","کتاب","لیوان","میز"],
  "ورزش": ["بسکتبال","بدمینتون","بوکس","تنیس","دوچرخه‌سواری","دوومیدانی","ژیمناستیک","شنا","فوتبال","فوتسال","کشتی","کوهنوردی","والیبال"]
};
const GAME_SYNONYMS = {
  "اسم": { "محمدامین":"محمد امین" },
  "شهر": { "تهرون":"تهران" },
  "حیوان": { "پلنگ ایرانی":"پلنگ" },
  "غذا": { "قرمه سبزی":"قرمه‌سبزی", "قورمه سبزی":"قرمه‌سبزی" }
};

function normalizeGameText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/[ًٌٍَُِّْـ]/g, "")
    .replace(/[\u200c\u200f\u200e\s]+/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
}

function gameEditDistance(a, b) {
  const row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

function judgeGameAnswer(category, value, letter) {
  const raw = String(value || "").trim().slice(0, 60);
  const normalized = normalizeGameText(raw);
  if (!normalized) return {status:"invalid", reason:"پاسخی ثبت نشده است.", canonical:""};
  if (!normalized.startsWith(normalizeGameText(letter))) {
    return {status:"invalid", reason:"پاسخ با حرف این دور شروع نمی‌شود.", canonical:normalized};
  }
  const words = GAME_WORDS[category];
  if (!words) return {status:"review", reason:"این دسته در فهرست داور داخلی نیست و باید بررسی شود.", canonical:normalized};
  const synonyms = GAME_SYNONYMS[category] || {};
  const synonymKey = Object.keys(synonyms).find(key => normalizeGameText(key) === normalized);
  const canonical = synonymKey ? normalizeGameText(synonyms[synonymKey]) : normalized;
  const known = words.map(normalizeGameText);
  if (known.includes(canonical)) return {status:"accepted", reason:"در فهرست واژه‌های معتبر پیدا شد.", canonical};
  const near = known.find(word => word.length >= 4 && gameEditDistance(canonical, word) === 1);
  if (near) return {status:"accepted", reason:"با یک اصلاح املایی کوچک قابل تشخیص است.", canonical:near};
  return {status:"review", reason:"پاسخ ممکن است درست و نادر باشد؛ نیاز به بررسی لیدر دارد.", canonical};
}

function recalculateGameScores(game) {
  const scores = {};
  const entries = game.results?.entries || [];
  for (const entry of entries) scores[entry.playerId] = 0;
  const categoryGroups = new Map();
  for (const entry of entries) {
    for (const answer of entry.answers) {
      if (answer.status !== "accepted" && answer.status !== "duplicate") continue;
      const key = answer.category + "|" + answer.canonical;
      if (!categoryGroups.has(key)) categoryGroups.set(key, []);
      categoryGroups.get(key).push({entry, answer});
    }
  }
  for (const group of categoryGroups.values()) {
    const duplicate = group.length > 1;
    for (const item of group) {
      item.answer.status = duplicate ? "duplicate" : "accepted";
      scores[item.entry.playerId] = (scores[item.entry.playerId] || 0) + (duplicate ? 5 : 10);
    }
  }
  for (const entry of entries) {
    for (const answer of entry.answers) {
      if (answer.status === "review") continue;
      if (answer.status === "invalid") continue;
    }
  }
  const totals = {...(game.baseScores || {})};
  for (const [playerId, roundScore] of Object.entries(scores)) {
    totals[playerId] = (totals[playerId] || 0) + roundScore;
  }
  game.roundScores = scores;
  game.scores = totals;
  game.status = entries.some(entry => entry.answers.some(answer => answer.status === "review")) ? "review" : "finished";
}

function makeGameState() {
  return {
    categories: [...DEFAULT_GAME_CATEGORIES],
    status: "idle",
    round: 0,
    letter: "",
    submissions: {},
    scores: {},
    baseScores: {},
    roundScores: {},
    results: null
  };
}

function sendGameState(code) {
  const room = rooms.get(code);
  if (!room) return;
  room.game ||= makeGameState();
  io.to(code).emit("room-game-state", room.game);
}

function beginGameRound(room, code) {
  room.game ||= makeGameState();
  room.game.baseScores = {...(room.game.scores || {})};
  const previousLetter = room.game.letter;
  const choices = GAME_LETTERS.filter(letter => letter !== previousLetter);
  const letter = choices[crypto.randomInt(choices.length)];
  room.game.status = "playing";
  room.game.round = (room.game.round || 0) + 1;
  room.game.letter = letter;
  room.game.submissions = {};
  room.game.results = null;
  sendGameState(code);
}

function finishGameRound(room) {
  const entries = [];
  for (const member of room.members.values()) {
    const submission = room.game.submissions[member.id];
    const answers = room.game.categories.map((category, index) => {
      const value = submission?.answers?.[index] || "";
      return {category, value, ...judgeGameAnswer(category, value, room.game.letter)};
    });
    entries.push({playerId:member.id, playerName:member.name, answers});
  }
  room.game.results = {entries};
  recalculateGameScores(room.game);
}


const rooms = new Map();
const suggestionRateLimits = new Map();

const classroomRooms = new Map();
function makeClassCode(){const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";let code;do{code=[...crypto.randomBytes(5)].map(b=>alphabet[b%alphabet.length]).join("");}while(classroomRooms.has(code));return code;}
function classroomSnapshot(room,socketId){return {code:room.code,title:room.title,locked:room.locked,isTeacher:room.teacherId===socketId,selfId:socketId,members:[...room.members.values()].map(m=>({id:m.id,name:m.name,role:m.role})),strokes:room.strokes,messages:room.messages};}
function emitClassroomState(room){for(const id of room.members.keys()){const target=io.sockets.sockets.get(id);if(target)target.emit("classroom-state",classroomSnapshot(room,id));}}
function leaveClassroom(socket){const code=socket.data.classroomCode;if(!code)return;const room=classroomRooms.get(code);socket.data.classroomCode=null;if(!room)return;room.members.delete(socket.id);socket.leave("classroom:"+code);if(room.teacherId===socket.id){for(const id of room.members.keys())io.to(id).emit("classroom-removed");classroomRooms.delete(code);return;}if(!room.members.size)classroomRooms.delete(code);else emitClassroomState(room);}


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
    isAdmin: !!member.isAdmin,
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
    music: room.music,
    media: room.media || { images: [], tracks: [] },
    videoCallsEnabled: room.videoCallsEnabled !== false,
    game: room.game || makeGameState()
  });
  broadcastPublicRooms();
}

function deleteRoomMusic(room) {
  const urls = new Set([
    room?.music?.url,
    ...(room?.media?.tracks || []).map(item => item.url),
    ...(room?.media?.images || []).map(item => item.url)
  ].filter(Boolean));
  for (const url of urls) {
    const filename = path.basename(url);
    if (filename) fs.unlink(path.join(uploadDir, filename), () => {});
  }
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
  if (room.game) {
    delete room.game.submissions?.[socket.id];
    delete room.game.scores?.[socket.id];
    delete room.game.baseScores?.[socket.id];
    delete room.game.roundScores?.[socket.id];
    if (room.game.results?.entries) {
      room.game.results.entries = room.game.results.entries.filter(entry => entry.playerId !== socket.id);
      recalculateGameScores(room.game);
    }
  }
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
  if (!socket.data.accountProfile && !TEMP_ALLOW_GUEST_ROOM_JOIN) {
    reply?.({ ok: false, error: "برای ورود به روم، ابتدا ثبت‌نام کن یا وارد حساب کاربری‌ات شو." });
    return;
  }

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

  const accountName = socket.data.accountProfile?.display_name;
  const cleanName = sanitizeDisplayName(accountName || name);
  if (!cleanName) {
    reply?.({ ok: false, error: "وارد کردن نام نمایشی الزامی است." });
    return;
  }

  leaveCurrent(socket);

  socket.join(code);
  socket.data.roomCode = code;
  socket.data.displayName = cleanName;
  socket.data.uploadToken = crypto.randomBytes(32).toString("hex");

  room.members.set(socket.id, { id: socket.id, name: cleanName, isAdmin: !!socket.data.accountIsAdmin });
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

io.on("connection", socket => {
  const accountSession = decodeAuthSession(readAuthCookie({headers:socket.handshake.headers}));
  socket.data.accountProfile = accountSession?.profile || null;
  socket.data.accountIsAdmin = isAccountAdmin(accountSession);
  socket.data.rateLimits = {};


  socket.on("classroom-create",(payload={},reply)=>{
    if(!allowEvent(socket,"classroom-create",3,60000))return reply?.({ok:false,error:"کمی صبر کن و دوباره تلاش کن."});
    leaveClassroom(socket);
    const code=makeClassCode(),title=String(payload.title||"کلاس بدون نام").replace(/[\\u0000-\\u001f\\u007f]/g,"").trim().slice(0,60)||"کلاس بدون نام";
    const room={code,title,teacherId:socket.id,locked:false,members:new Map([[socket.id,{id:socket.id,name:"معلم",role:"teacher"}]]),strokes:[],messages:[]};
    classroomRooms.set(code,room);socket.data.classroomCode=code;socket.join("classroom:"+code);
    reply?.({ok:true,code,state:classroomSnapshot(room,socket.id)});
  });
  socket.on("classroom-join",(payload={},reply)=>{
    if(!allowEvent(socket,"classroom-join",8,60000))return reply?.({ok:false,error:"تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن."});
    const code=String(payload.code||"").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,5),name=sanitizeDisplayName(payload.name);
    const room=classroomRooms.get(code);
    if(!room)return reply?.({ok:false,error:"کلاس با این کد پیدا نشد."});
    if(room.locked)return reply?.({ok:false,error:"ورود به این کلاس فعلاً توسط معلم بسته شده است."});
    if(!name)return reply?.({ok:false,error:"نام دانش‌آموز را وارد کن."});
    if(room.members.size>=45)return reply?.({ok:false,error:"ظرفیت این کلاس تکمیل شده است."});
    leaveClassroom(socket);
    room.members.set(socket.id,{id:socket.id,name,role:"student"});socket.data.classroomCode=code;socket.join("classroom:"+code);reply?.({ok:true,state:classroomSnapshot(room,socket.id)});emitClassroomState(room);
  });
  socket.on("classroom-chat",(payload={},reply)=>{
    const room=classroomRooms.get(String(payload.code||""));if(!room||socket.data.classroomCode!==room.code||!room.members.has(socket.id))return reply?.({ok:false,error:"ابتدا وارد کلاس شو."});
    if(!allowEvent(socket,"classroom-chat",8,10000))return reply?.({ok:false,error:"برای ارسال پیام کمی صبر کن."});
    const text=String(payload.text||"").replace(/[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]/g,"").trim().slice(0,500);if(!text)return reply?.({ok:false,error:"پیام خالی است."});
    const message={name:room.members.get(socket.id).name,text,at:Date.now()};room.messages.push(message);if(room.messages.length>100)room.messages.shift();
    io.to("classroom:"+room.code).emit("classroom-chat",message);reply?.({ok:true});
  });
  socket.on("classroom-board",(payload={},reply)=>{
    const room=classroomRooms.get(String(payload.code||""));if(!room||socket.data.classroomCode!==room.code||room.teacherId!==socket.id)return reply?.({ok:false,error:"فقط معلم می‌تواند تخته را تغییر دهد."});
    if(!Array.isArray(payload.strokes)||payload.strokes.length>300)return reply?.({ok:false,error:"اطلاعات تخته معتبر نیست."});
    const strokes=payload.strokes.slice(-300).map(s=>({erase:!!s.erase,points:Array.isArray(s.points)?s.points.slice(0,2500).map(p=>({x:Math.max(0,Math.min(1,Number(p.x)||0)),y:Math.max(0,Math.min(1,Number(p.y)||0))})):[]})).filter(s=>s.points.length);
    room.strokes=strokes;io.to("classroom:"+room.code).emit("classroom-board",{code:room.code,strokes});reply?.({ok:true});
  });
  socket.on("classroom-lock",(payload={},reply)=>{
    const room=classroomRooms.get(String(payload.code||""));if(!room||room.teacherId!==socket.id)return reply?.({ok:false,error:"این کنترل فقط برای معلم است."});
    room.locked=!room.locked;emitClassroomState(room);reply?.({ok:true});
  });
  socket.on("classroom-remove",(payload={},reply)=>{
    const room=classroomRooms.get(String(payload.code||"")),target=String(payload.targetId||"");
    if(!room||room.teacherId!==socket.id||target===socket.id||!room.members.has(target))return reply?.({ok:false,error:"امکان اخراج این عضو وجود ندارد."});
    const targetSocket=io.sockets.sockets.get(target);if(targetSocket){targetSocket.emit("classroom-removed");targetSocket.data.classroomCode=null;targetSocket.leave("classroom:"+room.code);}
    room.members.delete(target);emitClassroomState(room);reply?.({ok:true});
  });
  socket.on("classroom-leave",()=>leaveClassroom(socket));

  socket.on("create-room", (payload = {}, reply) => {
    if (!allowEvent(socket, "room", 4, 60000)) {
      return reply?.({ ok: false, error: "کمی صبر کن و دوباره تلاش کن." });
    }
    if (!socket.data.accountProfile) {
      return reply?.({ ok: false, error: "برای ساخت روم، ابتدا ثبت‌نام کن یا وارد حساب کاربری‌ات شو." });
    }

    const wantsPublicRoom = payload.isPublic !== false;
    if (!wantsPublicRoom && !socket.data.accountIsAdmin) {
      return reply?.({ ok: false, error: "ساخت اتاق مخفی فقط برای حساب دارای نشان مدیریت مجاز است." });
    }

    let code;
    const requestedName = sanitizeDisplayName(socket.data.accountProfile?.display_name || payload.name);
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
      music: null,
      media: { images: [], tracks: [] },
      videoCallsEnabled: true,
      game: makeGameState()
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
    if (!socket.data.accountProfile && !TEMP_ALLOW_GUEST_ROOM_JOIN) {
      return reply?.({ ok: false, error: "برای درخواست ورود به روم، ابتدا وارد حساب کاربری‌ات شو." });
    }
    const code = String(payload.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    const requesterName = sanitizeDisplayName(socket.data.accountProfile?.display_name || payload.name);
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


  socket.on("game-set-categories", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id) return reply?.({ok:false,error:"فقط لیدر می‌تواند دسته‌های بازی را تغییر دهد."});
    if (room.game?.status === "playing" || room.game?.status === "review") return reply?.({ok:false,error:"در میانهٔ دور نمی‌توان دسته‌ها را تغییر داد."});
    const input = Array.isArray(payload.categories) ? payload.categories : [];
    const categories = [...new Set(input.map(value => String(value || "").replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,24)).filter(Boolean))];
    if (categories.length < 3 || categories.length > 12) return reply?.({ok:false,error:"باید بین ۳ تا ۱۲ دسته انتخاب کنی."});
    if (categories.some(category => [...category].length < 2)) return reply?.({ok:false,error:"نام هر دسته باید حداقل ۲ نویسه باشد."});
    room.game ||= makeGameState();
    room.game.categories = categories;
    sendGameState(code);
    reply?.({ok:true});
  });

  socket.on("game-start-round", (_payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id) return reply?.({ok:false,error:"شروع بازی فقط دست لیدر است."});
    room.game ||= makeGameState();
    if (room.game.status === "playing" || room.game.status === "review") return reply?.({ok:false,error:"این دور هنوز تمام نشده است."});
    if (room.game.categories.length < 3) return reply?.({ok:false,error:"حداقل ۳ دسته برای بازی لازم است."});
    beginGameRound(room, code);
    reply?.({ok:true,letter:room.game.letter});
  });

  socket.on("game-submit-answers", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || !room.members.has(socket.id) || room.game?.status !== "playing") return reply?.({ok:false,error:"در حال حاضر دور فعالی برای پاسخ‌دادن وجود ندارد."});
    if (room.game.submissions?.[socket.id]) return reply?.({ok:false,error:"پاسخ‌هایت قبلاً ثبت شده‌اند."});
    const input = Array.isArray(payload.answers) ? payload.answers : [];
    const answers = room.game.categories.map((_, index) => String(input[index] || "").replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,60));
    room.game.submissions[socket.id] = {answers, submittedAt:Date.now()};
    sendGameState(code);
    reply?.({ok:true});
  });

  socket.on("game-finish-round", (_payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id || room.game?.status !== "playing") return reply?.({ok:false,error:"فقط لیدر می‌تواند این دور را تمام کند."});
    finishGameRound(room);
    sendGameState(code);
    reply?.({ok:true,status:room.game.status});
  });

  socket.on("game-review-answer", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id || room.game?.status !== "review") return reply?.({ok:false,error:"بررسی پاسخ‌ها فقط در اختیار لیدر است."});
    const entry = room.game.results?.entries?.[Number(payload.entryIndex)];
    const answer = entry?.answers?.[Number(payload.answerIndex)];
    if (!answer || answer.status !== "review" || !["accept","reject"].includes(payload.decision)) return reply?.({ok:false,error:"این پاسخ برای بررسی در دسترس نیست."});
    answer.status = payload.decision === "accept" ? "accepted" : "invalid";
    answer.reason = payload.decision === "accept" ? "توسط لیدر تأیید شد." : "توسط لیدر رد شد.";
    if (payload.decision === "accept") answer.canonical ||= normalizeGameText(answer.value);
    recalculateGameScores(room.game);
    sendGameState(code);
    reply?.({ok:true,status:room.game.status});
  });

  socket.on("game-next-round", (_payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id || room.game?.status !== "finished") return reply?.({ok:false,error:"برای شروع دور بعد، دور فعلی باید تمام شده باشد."});
    beginGameRound(room, code);
    reply?.({ok:true,letter:room.game.letter});
  });

  socket.on("game-reset", (_payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id) return reply?.({ok:false,error:"فقط لیدر می‌تواند بازی را از نو شروع کند."});
    const categories = room.game?.categories || [...DEFAULT_GAME_CATEGORIES];
    room.game = {...makeGameState(), categories:[...categories]};
    sendGameState(code);
    reply?.({ok:true});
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

  socket.on("leader-set-video-enabled", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id || typeof payload.enabled !== "boolean") {
      return reply?.({ ok: false, error: "فقط لیدر همین روم می‌تواند تماس تصویری را مدیریت کند." });
    }
    room.videoCallsEnabled = payload.enabled;
    sendRoomState(code);
    if (!room.videoCallsEnabled) {
      io.to(code).emit("room-video-disabled");
    }
    reply?.({ ok: true, enabled: room.videoCallsEnabled });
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

  socket.on("media-annotation-update", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const role = room?.roles?.get(socket.id);
    if (!room || !room.members.has(socket.id) || !(room.leaderId === socket.id || role === "coadmin")) {
      return reply?.({ ok: false, error: "نوشتن روی عکس فقط برای لیدر و کمک‌مدیرهای روم مجاز است." });
    }
    const imageId = String(payload.imageId || "");
    const annotations = payload.annotations;
    const image = room.media?.images?.find(item => item.id === imageId);
    if (!image || !Array.isArray(annotations) || annotations.length > 500) {
      return reply?.({ ok: false, error: "اطلاعات نوشته‌های تصویر معتبر نیست." });
    }
    let encoded = "";
    try { encoded = JSON.stringify(annotations); } catch {}
    if (!encoded || encoded.length > 220000) {
      return reply?.({ ok: false, error: "حجم نوشته‌های روی تصویر بیش از حد مجاز است." });
    }
    image.annotations = annotations;
    io.to(code).emit("media-annotations", { imageId, annotations });
    reply?.({ ok: true });
  });

  socket.on("music-select-track", (payload = {}, reply) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.leaderId !== socket.id) return reply?.({ ok: false, error: "انتخاب آهنگ برای پخش فقط دست لیدر است." });
    const track = room.media?.tracks?.find(item => item.id === String(payload.trackId || ""));
    if (!track) return reply?.({ ok: false, error: "این آهنگ در فهرست روم پیدا نشد." });
    room.music = { ...track, playing: false, position: 0, volume: room.music?.volume ?? 0.7, updatedAt: Date.now() };
    io.to(code).emit("music-loaded", room.music);
    sendRoomState(code);
    reply?.({ ok: true });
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
    leaveClassroom(socket);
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

    currentRoom.media ||= { images: [], tracks: [] };
    const track = {
      id: crypto.randomBytes(10).toString("hex"),
      name: trackName,
      url: `/uploads/${req.file.filename}`,
      uploadedBy: currentRoom.members.get(socketId)?.name || "عضو روم",
      uploadedAt: Date.now()
    };
    currentRoom.media.tracks.push(track);
    currentRoom.music = {
      ...track,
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


app.post("/api/images/:code", (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  const room = rooms.get(code);
  const socketId = String(req.headers["x-socket-id"] || "");
  const uploadToken = String(req.headers["x-upload-token"] || "");
  const uploader = io.sockets.sockets.get(socketId);
  if (!room || !uploader || uploader.data.roomCode !== code ||
      !room.members.has(socketId) || !uploadToken || uploader.data.uploadToken !== uploadToken) {
    return res.status(403).json({ error: "فقط اعضای حاضر در روم می‌توانند عکس آپلود کنند." });
  }
  imageUpload.single("image")(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "حجم عکس باید حداکثر ۱۰ مگابایت باشد." : (err.message || "آپلود عکس انجام نشد.") });
    const activeRoom = rooms.get(code);
    const activeUploader = io.sockets.sockets.get(socketId);
    if (!activeRoom || !activeRoom.members.has(socketId) || activeUploader?.data.uploadToken !== uploadToken || !req.file) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: "اجازه آپلود منقضی شده است." });
    }
    activeRoom.media ||= { images: [], tracks: [] };
    const image = {
      id: crypto.randomBytes(10).toString("hex"),
      name: path.basename(req.file.originalname, path.extname(req.file.originalname)).slice(0, 80) || "تصویر روم",
      url: `/uploads/${req.file.filename}`,
      uploadedBy: activeRoom.members.get(socketId)?.name || "عضو روم",
      uploadedAt: Date.now(),
      annotations: []
    };
    activeRoom.media.images.push(image);
    io.to(code).emit("room-media-updated", activeRoom.media);
    sendRoomState(code);
    res.json({ ok: true, image });
  });
});

// Community suggestions use Fikaro as the durable store, with an in-memory
// fallback so the community page remains usable during a temporary DB outage.
const fallbackPublicSuggestions = [];
let suggestionsEnabled = true;

async function checkSuggestionAdmin(req, res) {
  try {
    const session = await getAuthSession(req, res);
    if (!session || !isAccountAdmin(session)) {
      res.status(403).json({ error: "برای این بخش باید با حساب دارای نشان مدیریت وارد شوی." });
      return false;
    }
    return true;
  } catch (error) {
    safeAuthError(res, error);
    return false;
  }
}

function normalizeSuggestion(record) {
  return {
    id: String(record?.id || ""),
    name: String(record?.name || "کاربر"),
    message: String(record?.body || ""),
    createdAt: Number(record?.datetime) || Date.parse(record?.createdAt || "") || Date.now()
  };
}

async function listStoredSuggestions(limit = 100) {
  const query = new URLSearchParams({ limit: String(limit), sort: "-datetime" });
  const result = await fikaroRequest("/suggestion?" + query.toString());
  if (!Array.isArray(result?.data)) {
    throw Object.assign(new Error("Invalid suggestion list response"), { status: 502 });
  }
  return result.data.map(normalizeSuggestion);
}

let suggestionSettingsRecordId = "";

async function getSuggestionSettings() {
  const result = await fikaroRequest("/suggestion_settings?limit=1");
  if (!Array.isArray(result?.data)) {
    throw Object.assign(new Error("Invalid suggestion settings response"), {status:502});
  }
  let record = result.data[0];
  if (!record) {
    record = await fikaroRequest("/suggestion_settings", {
      method:"POST",
      body:{enabled:true}
    });
  }
  if (!record?.id || typeof record.enabled !== "boolean") {
    throw Object.assign(new Error("Invalid suggestion settings record"), {status:502});
  }
  suggestionSettingsRecordId = String(record.id);
  suggestionsEnabled = record.enabled;
  return record;
}

async function saveSuggestionEnabled(enabled) {
  if (!suggestionSettingsRecordId) await getSuggestionSettings();
  const record = await fikaroRequest("/suggestion_settings/" + encodeURIComponent(suggestionSettingsRecordId), {
    method:"PATCH",
    body:{enabled}
  });
  if (typeof record?.enabled !== "boolean") {
    throw Object.assign(new Error("Invalid updated suggestion settings"), {status:502});
  }
  suggestionsEnabled = record.enabled;
  return record.enabled;
}

function suggestionDbError(res, error) {
  console.error("Fikaro suggestions request failed:", {
    status: Number(error?.status) || 0,
    code: String(error?.code || "")
  });
  const status = Number(error?.status) || 0;
  if (error?.kind === "network" || status >= 500 || status === 402) {
    return res.status(503).json({error:"فعلاً اتصال به فضای ذخیره‌سازی پیشنهادها برقرار نیست. کمی بعد دوباره تلاش کن."});
  }
  if (status === 401 || status === 403) {
    return res.status(503).json({error:"دسترسی سرور به جدول پیشنهادها تنظیم نیست؛ کلید API و دسترسی جدول را بررسی کن."});
  }
  if (status === 429) return res.status(429).json({error:"تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کن."});
  return res.status(502).json({error:"ذخیره یا دریافت پیشنهادها انجام نشد."});
}

app.get("/api/suggestions", async (_req,res) => {
  res.set("Cache-Control","no-store");
  try {
    await getSuggestionSettings();
    const suggestions = await listStoredSuggestions(100);
    res.json({suggestions: suggestions.reverse(), enabled:suggestionsEnabled});
  } catch (error) {
    console.warn("Fikaro suggestions unavailable; serving in-memory fallback.");
    res.json({
      suggestions: fallbackPublicSuggestions.slice(-100),
      enabled: suggestionsEnabled,
      storage: "memory"
    });
  }
});

app.post("/api/suggestions", async (req,res) => {
  let accountSession;
  try {
    accountSession = await getAuthSession(req, res);
  } catch (error) {
    console.warn("Suggestion auth session validation failed:", Number(error?.status) || 0);
    return res.status(503).json({error:"بررسی ورود انجام نشد. لطفاً دوباره تلاش کن."});
  }
  if (!accountSession) {
    return res.status(401).json({error:"برای ثبت پیشنهاد، ابتدا وارد حساب کاربری‌ات شو یا ثبت‌نام کن."});
  }
  const userId = String(accountSession.user?.id || accountSession.user?.user_id || "");
  if (!userId) {
    return res.status(401).json({error:"حساب کاربری معتبر نیست؛ دوباره وارد شو."});
  }
  try { await getSuggestionSettings(); }
  catch { /* Continue with the in-memory fallback when Fikaro is unavailable. */ }
  if (!suggestionsEnabled) return res.status(403).json({error:"بخش پیام‌ها فعلاً بسته است."});
  if (String(req.body?.website || "").trim()) return res.json({ok:true});
  const now=Date.now(), key=req.ip || "unknown";
  const recent=(suggestionRateLimits.get(key)||[]).filter(t=>now-t<3600000);
  if(recent.length>=4){suggestionRateLimits.set(key,recent);return res.status(429).json({error:"در هر ساعت حداکثر ۴ پیام می‌توانی بفرستی."});}
  if(recent.length && now-recent[recent.length-1]<10000) return res.status(429).json({error:"برای ارسال پیام بعدی کمی صبر کن."});
  const message=String(req.body?.message||"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,"").trim().slice(0,500);
  const verifiedName=accountSession?.profile?.display_name;
  const name=verifiedName?sanitizeDisplayName(verifiedName):(String(req.body?.name||"کاربر").replace(/[\u0000-\u001F\u007F]/g,"").trim().slice(0,24)||"کاربر");
  if(message.length<2) return res.status(400).json({error:"پیامت خیلی کوتاه است."});

  try {
    const duplicateQuery = new URLSearchParams({
      "filter[body]": message,
      "filter[datetime][gte]": String(now - 60000),
      limit: "1"
    });
    const duplicateResult = await fikaroRequest("/suggestion?" + duplicateQuery.toString());
    if (Array.isArray(duplicateResult?.data) && duplicateResult.data.length) {
      return res.status(409).json({error:"این پیام همین تازگی ارسال شده است."});
    }

    const payload = { name, body: message, datetime: now, user_id: userId };
    const created = await fikaroRequest("/suggestion", {method:"POST", body:payload});
    const item = normalizeSuggestion(created);
    recent.push(now); suggestionRateLimits.set(key,recent);
    res.status(201).json({ok:true,suggestion:item});
  } catch (error) {
    console.warn("Fikaro suggestion write failed; keeping this message in memory.");
    const item = {id:crypto.randomUUID(), name, message, createdAt:now};
    fallbackPublicSuggestions.push(item);
    if (fallbackPublicSuggestions.length > 200) fallbackPublicSuggestions.shift();
    recent.push(now); suggestionRateLimits.set(key,recent);
    res.status(201).json({ok:true,suggestion:item,storage:"memory"});
  }
});

app.get("/api/admin/suggestions", async (req,res)=>{
  if(!(await checkSuggestionAdmin(req,res))) return;
  res.set("Cache-Control","no-store");
  try {
    await getSuggestionSettings();
    const suggestions = await listStoredSuggestions(100);
    res.json({suggestions,enabled:suggestionsEnabled});
  } catch (error) {
    console.warn("Fikaro admin suggestions unavailable; serving in-memory fallback.");
    res.json({suggestions:[...fallbackPublicSuggestions].reverse(),enabled:suggestionsEnabled,storage:"memory"});
  }
});

app.patch("/api/admin/suggestions/settings",async (req,res)=>{
  if(!(await checkSuggestionAdmin(req,res))) return;
  if(typeof req.body?.enabled!=="boolean") return res.status(400).json({error:"وضعیت ارسالی معتبر نیست."});
  try {
    await saveSuggestionEnabled(req.body.enabled);
    res.json({ok:true,enabled:suggestionsEnabled,storage:"database"});
  } catch (error) {
    suggestionsEnabled=req.body.enabled;
    console.warn("Fikaro settings update failed; using in-memory setting.");
    res.json({ok:true,enabled:suggestionsEnabled,storage:"memory"});
  }
});

app.delete("/api/admin/suggestions/:id",async (req,res)=>{
  if(!(await checkSuggestionAdmin(req,res))) return;
  const id=String(req.params.id||"");
  if(!id) return res.status(400).json({error:"شناسه پیام معتبر نیست."});
  const fallbackIndex = fallbackPublicSuggestions.findIndex(item => item.id === id);
  if (fallbackIndex >= 0) {
    fallbackPublicSuggestions.splice(fallbackIndex,1);
    return res.json({ok:true});
  }
  try {
    await fikaroRequest("/suggestion/" + encodeURIComponent(id), {method:"DELETE"});
    res.json({ok:true});
  } catch (error) {
    if (Number(error?.status) === 404) return res.status(404).json({error:"این پیام پیدا نشد."});
    console.warn("Fikaro delete unavailable; no database record was changed.");
    return res.status(503).json({error:"حذف پیام از دیتابیس فعلاً انجام نشد. کمی بعد دوباره تلاش کن."});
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

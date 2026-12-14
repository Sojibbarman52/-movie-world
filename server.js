const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.join(ROOT, "uploads");
const DB_FILE = path.join(DATA_DIR, "videos.json");
for (const dir of [DATA_DIR, UPLOAD_DIR]) fs.mkdirSync(dir, { recursive: true });

const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 500));

if (!ADMIN_USERNAME || !ADMIN_PASSWORD || !SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error("Set ADMIN_USERNAME, ADMIN_PASSWORD and SESSION_SECRET (32+ characters) in your hosting environment.");
  process.exit(1);
}

function readVideos() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return []; }
}
function writeVideos(items) {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.json({ limit: "100kb" }));
app.set("trust proxy", 1);
app.use(session({
  name: "mw.sid",
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(ROOT, "public")));
app.use("/uploads", express.static(UPLOAD_DIR, { fallthrough: false, maxAge: "1h" }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false });
const requireAdmin = (req, res, next) => req.session && req.session.isAdmin ? next() : res.status(401).json({ error: "Admin login required" });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "");
    cb(null, crypto.randomUUID() + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === "video" && file.mimetype.startsWith("video/")) return cb(null, true);
    if (file.fieldname === "thumbnail" && file.mimetype.startsWith("image/")) return cb(null, true);
    cb(new Error("Choose a valid video and optional image thumbnail."));
  }
});

app.get("/api/videos", (_req, res) => {
  res.json(readVideos().map(({ id, title, category, description, videoUrl, thumbnailUrl, createdAt }) =>
    ({ id, title, category, description, videoUrl, thumbnailUrl, createdAt })));
});
app.get("/api/admin/status", (req, res) => res.json({ authenticated: !!(req.session && req.session.isAdmin) }));
app.post("/api/admin/login", loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!safeEqual(username || "", ADMIN_USERNAME) || !safeEqual(password || "", ADMIN_PASSWORD)) {
    return res.status(401).json({ error: "Incorrect username or password" });
  }
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Could not start admin session" });
    req.session.isAdmin = true;
    res.json({ ok: true });
  });
});
app.post("/api/admin/logout", requireAdmin, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});
app.post("/api/admin/videos", requireAdmin, upload.fields([{ name: "video", maxCount: 1 }, { name: "thumbnail", maxCount: 1 }]), (req, res) => {
  const video = req.files && req.files.video && req.files.video[0];
  if (!video) return res.status(400).json({ error: "A video file is required" });
  const thumb = req.files.thumbnail && req.files.thumbnail[0];
  const item = {
    id: crypto.randomUUID(),
    title: String(req.body.title || "").trim().slice(0, 100),
    category: String(req.body.category || "Other").slice(0, 40),
    description: String(req.body.description || "").trim().slice(0, 1000),
    videoUrl: "/uploads/" + video.filename,
    thumbnailUrl: thumb ? "/uploads/" + thumb.filename : "",
    createdAt: new Date().toISOString()
  };
  if (!item.title) {
    fs.unlinkSync(video.path);
    if (thumb) fs.unlinkSync(thumb.path);
    return res.status(400).json({ error: "Video title is required" });
  }
  const items = readVideos();
  items.unshift(item);
  writeVideos(items);
  res.status(201).json(item);
});
app.delete("/api/admin/videos/:id", requireAdmin, (req, res) => {
  const items = readVideos();
  const item = items.find(v => v.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Video not found" });
  for (const url of [item.videoUrl, item.thumbnailUrl]) {
    if (url && url.startsWith("/uploads/")) {
      const file = path.join(UPLOAD_DIR, path.basename(url));
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  }
  writeVideos(items.filter(v => v.id !== item.id));
  res.json({ ok: true });
});
app.use((err, _req, res, _next) => {
  console.error(err.message);
  const status = err instanceof multer.MulterError ? 400 : 400;
  res.status(status).json({ error: err.message || "Request failed" });
});
app.listen(PORT, () => console.log(`Movie World running on port ${PORT}`));

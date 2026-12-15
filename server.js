
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const crypto = require("crypto");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const app = express();

const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const PORT = Number(process.env.PORT || 3000);

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

const BUCKET = "videos";
const MAX_UPLOAD_MB = 50;
const SIGNED_URL_SECONDS = 3600;

if (
  !ADMIN_USERNAME ||
  !ADMIN_PASSWORD ||
  !SESSION_SECRET ||
  SESSION_SECRET.length < 32 ||
  !SUPABASE_URL ||
  !SUPABASE_SECRET_KEY
) {
  console.error("Missing required environment variables.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      "img-src": [
        "'self'",
        "data:",
        "blob:",
        "https://amnuvkakzwznksfplezp.supabase.co"
      ],
      "media-src": [
        "'self'",
        "blob:",
        "https://amnuvkakzwznksfplezp.supabase.co"
      ],
      "connect-src": [
        "'self'",
        "https://amnuvkakzwznksfplezp.supabase.co"
      ]
    }
  }
}));

app.use(express.json({ limit: "100kb" }));

app.use(session({
  name: "mw.sid",
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

app.use(express.static(path.join(__dirname, "public")));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false
});

const requireAdmin = (req, res, next) => {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: "Admin login required" });
};

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_MB * 1024 * 1024,
    files: 2
  },
  fileFilter: (_req, file, cb) => {
    if (
      file.fieldname === "video" &&
      file.mimetype.startsWith("video/")
    ) return cb(null, true);

    if (
      file.fieldname === "thumbnail" &&
      file.mimetype.startsWith("image/")
    ) return cb(null, true);

    cb(new Error("Choose a valid video and optional image thumbnail."));
  }
});

function safeExtension(originalName, fallback) {
  const ext = path.extname(originalName || "").toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : fallback;
}

async function uploadFile(file, storagePath) {
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(storagePath, file.buffer, {
      contentType: file.mimetype,
      cacheControl: "3600",
      upsert: false
    });

  if (error) throw error;
}

async function removeFiles(paths) {
  const validPaths = paths.filter(Boolean);
  if (!validPaths.length) return;

  const { error } = await supabase.storage
    .from(BUCKET)
    .remove(validPaths);

  if (error) throw error;
}

// Find the real thumbnail filename in Storage.
async function resolveStoragePath(storagePath, isThumbnail = false) {
  if (!storagePath) return null;

  const parts = storagePath.split("/");
  const fileName = parts.pop();
  const folder = parts.join("/");

  const { data, error } = await supabase.storage
    .from(BUCKET)
    .list(folder, { limit: 100 });

  if (error) throw error;

  const exactFile = (data || []).find(
    file => file.name === fileName
  );

  if (exactFile) return storagePath;

  if (isThumbnail) {
    const actualThumbnail = (data || []).find(file =>
      /^thumbnail\.(jpg|jpeg|png|webp|gif)$/i.test(file.name)
    );

    if (actualThumbnail) {
      return `${folder}/${actualThumbnail.name}`;
    }
  }

  throw new Error(`Storage file not found: ${storagePath}`);
}

async function makeSignedUrl(storagePath, isThumbnail = false) {
  if (!storagePath) return "";

  const actualPath = await resolveStoragePath(
    storagePath,
    isThumbnail
  );

  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(actualPath, SIGNED_URL_SECONDS);

  if (error) throw error;

  return data.signedUrl;
}

// Public video list
app.get("/api/videos", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("videos")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) throw error;

    const videos = await Promise.all(
      data.map(async item => ({
        id: item.id,
        title: item.title,
        category: item.category,
        description: item.description,
        videoUrl: await makeSignedUrl(item.video_path),
        thumbnailUrl: item.thumbnail_path
          ? await makeSignedUrl(item.thumbnail_path, true)
          : "",
        createdAt: item.created_at
      }))
    );

    res.json(videos);
  } catch (err) {
    console.error("Video list error:", err.message);
    res.status(500).json({ error: "Could not load videos" });
  }
});

// Admin status
app.get("/api/admin/status", (req, res) => {
  res.json({
    authenticated: !!(req.session && req.session.isAdmin)
  });
});

// Admin login
app.post("/api/admin/login", loginLimiter, (req, res) => {
  const { username, password } = req.body || {};

  if (
    !safeEqual(username || "", ADMIN_USERNAME) ||
    !safeEqual(password || "", ADMIN_PASSWORD)
  ) {
    return res.status(401).json({
      error: "Incorrect username or password"
    });
  }

  req.session.regenerate(err => {
    if (err) {
      return res.status(500).json({
        error: "Could not start admin session"
      });
    }

    req.session.isAdmin = true;
    res.json({ ok: true });
  });
});

// Admin logout
app.post("/api/admin/logout", requireAdmin, (req, res) => {
  req.session.destroy(() => {
    res.json({ ok: true });
  });
});

// Upload video and thumbnail
app.post(
  "/api/admin/videos",
  requireAdmin,
  upload.fields([
    { name: "video", maxCount: 1 },
    { name: "thumbnail", maxCount: 1 }
  ]),
  async (req, res) => {
    const video = req.files?.video?.[0];
    const thumb = req.files?.thumbnail?.[0];

    if (!video) {
      return res.status(400).json({
        error: "A video file is required"
      });
    }

    const title = String(req.body.title || "").trim().slice(0, 100);

    if (!title) {
      return res.status(400).json({
        error: "Video title is required"
      });
    }

    const id = crypto.randomUUID();

    const videoPath =
      `${id}/video${safeExtension(video.originalname, ".mp4")}`;

    const thumbnailPath = thumb
      ? `${id}/thumbnail${safeExtension(thumb.originalname, ".jpg")}`
      : null;

    try {
      await uploadFile(video, videoPath);

      if (thumb) {
        await uploadFile(thumb, thumbnailPath);
      }

      const item = {
        id,
        title,
        category: String(req.body.category || "Other").slice(0, 40),
        description: String(req.body.description || "").trim().slice(0, 1000),
        video_path: videoPath,
        thumbnail_path: thumbnailPath
      };

      const { data, error } = await supabase
        .from("videos")
        .insert(item)
        .select()
        .single();

      if (error) throw error;

      res.status(201).json({
        id: data.id,
        title: data.title,
        category: data.category,
        description: data.description,
        videoUrl: await makeSignedUrl(data.video_path),
        thumbnailUrl: data.thumbnail_path
          ? await makeSignedUrl(data.thumbnail_path, true)
          : "",
        createdAt: data.created_at
      });
    } catch (err) {
      console.error("Upload error:", err.message);

      try {
        await removeFiles([videoPath, thumbnailPath]);
      } catch (cleanupError) {
        console.error("Upload cleanup error:", cleanupError.message);
      }

      res.status(500).json({
        error: "Upload failed. Please try again."
      });
    }
  }
);

// Delete video
app.delete(
  "/api/admin/videos/:id",
  requireAdmin,
  async (req, res) => {
    try {
      const { data: item, error: findError } = await supabase
        .from("videos")
        .select("*")
        .eq("id", req.params.id)
        .maybeSingle();

      if (findError) throw findError;

      if (!item) {
        return res.status(404).json({
          error: "Video not found"
        });
      }

      const { error: deleteError } = await supabase
        .from("videos")
        .delete()
        .eq("id", item.id);

      if (deleteError) throw deleteError;

      try {
        await removeFiles([
          item.video_path,
          item.thumbnail_path
        ]);
      } catch (storageError) {
        console.error("Storage cleanup error:", storageError.message);
      }

      res.json({ ok: true });
    } catch (err) {
      console.error("Delete error:", err.message);
      res.status(500).json({
        error: "Could not delete video"
      });
    }
  }
);

// Error handler
app.use((err, _req, res, _next) => {
  console.error(err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: err.code === "LIMIT_FILE_SIZE"
        ? "Maximum file size is 50 MB"
        : err.message
    });
  }

  res.status(400).json({
    error: err.message || "Request failed"
  });
});

app.listen(PORT, () => {
  console.log(`Movie World running on port ${PORT}`);
});


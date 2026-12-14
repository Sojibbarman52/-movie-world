# Movie World — deployment starter

This is a starter web app: the public can watch published videos without logging in; only the admin can upload/delete videos.

## Run locally
1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env`.
3. Set a strong unique `ADMIN_PASSWORD` and a random `SESSION_SECRET` of at least 32 characters.
4. Run `npm install`, then `npm start`.
5. Open `http://localhost:3000` for the public site and `http://localhost:3000/admin.html` for admin login.

Do not share the `.env` file or commit it to a public repository.

## Before making it public
- Deploy to a Node.js host with HTTPS.
- Configure environment variables in the host dashboard (do not upload `.env`).
- Attach persistent storage for both `uploads/` and `data/`; ephemeral hosting storage can erase videos on redeploy/restart.
- For a real streaming site with larger traffic, use object storage + a CDN and a video processing/streaming service. This starter serves uploaded files directly and is not adaptive streaming.
- Configure a durable session store for production. The default Express memory session store is for local testing only.
- Set upload limits appropriate to your host and storage plan.
- Add privacy policy, terms, copyright/takedown contact, and only publish content you own or have permission to distribute.
- Ads are not pre-integrated. Ad network approval and policy compliance are separate; add ad code only after the site is deployed and approved.

## Important
The app is not live just because these files exist. A hosting account, domain (optional), persistent storage, and environment configuration are required. Keep admin credentials private.

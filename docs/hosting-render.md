# A free Desk server on Render, with Neon for its data

One shared Desk for your team, free, with no card: Render runs Desk, Neon keeps everything (accounts, spaces,
live documents, photos, attachments). Sign in to both with GitHub. About 20 minutes, most of it Render building.

**What to expect from free:** after 15 minutes with nobody using it, the server sleeps; the next visit takes
about a minute to wake, then it's quick again. Your data is never lost to sleep or restarts: it's all in Neon.

## 1. Neon: the database

1. Go to **neon.tech → Sign up → Continue with GitHub**.
2. **Create project**: name it `desk`, Postgres version as offered, region **AWS Asia Pacific (Singapore)**
   (next to Render's Singapore). Create.
3. On the project's dashboard, click **Connect**. In the dialog, **turn Connection pooling off** (Desk listens
   for changes, which pooled connections can't do), then **copy the connection string**. It looks like
   `postgresql://neondb_owner:…@ep-….ap-southeast-1.aws.neon.tech/neondb?sslmode=require`.
   Keep it to yourself: it's the key to your data.

## 2. Render: Desk itself

1. Go to **render.com → Get Started → GitHub**, and let Render see the `nirmalkcse/desk` repository.
2. **New + → Blueprint**, pick `nirmalkcse/desk`, and choose the branch **feat/live-collaboration**.
3. Render reads `render.yaml` and asks for **DATABASE_URL**: paste Neon's connection string. **Apply**.
4. The first build takes about 10 minutes. When it says **Live**, your Desk is at the address at the top of the
   service page, like `https://desk-xxxx.onrender.com`.

## 3. Make it yours

1. Open that address, **Create account** at the front door.
2. Make yourself its admin: in Render, open the service's **Logs** and find the line with the **setup code**.
   In Desk: your profile → **This server** → enter the code.

## 4. Desk opens it by default

Send the address to whoever looks after the Desk releases (or set it yourself): in GitHub, **Settings → Secrets
and variables → Actions → Variables → New repository variable**, `DESK_SERVER_URL` = your Render address. The
next release opens it straight away, so you and your friend both land on the shared Desk with nothing to paste.

## Good to know

- **Free limits:** one free web service runs all month (750 hours). Neon's free tier gives 0.5 GB, plenty for a
  team's tasks and documents; attachments are capped at 10 MB each here.
- **Email isn't set up**, so "forgot password" can't send links. Admins can reset people from the admin pages.
- **Updates:** Render redeploys by itself when that branch changes on GitHub.

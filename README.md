# Website and client portal

A public website for Charles Financial Services, and a working prototype of its client portal. The portal runs on your own computer with invented clients. **Don't put real client information in it.**

Clients can upload and download documents, see where their work stands, exchange messages and fill in a tax questionnaire. The practice sees every client in one list, sets the stage, asks for documents, shares files, adds clients and reviews an activity log.

## Run it

Needs [Node.js](https://nodejs.org) 22.13 or later.

```
npm install
npm start
```

Open http://localhost:3000 for the website and http://localhost:3000/login for the portal. Every demo account uses the password `demo-portal-only`:

| Account | Sees |
| --- | --- |
| `admin@example.com` | The practice side |
| `dana@example.com` | A client at the start, with documents still to send |
| `lee@example.com` | A client reviewing a draft letter |
| `bakery@example.com` | A business client in preparation |

`npm run reset` clears everything back to the demo data (stop the app first). `npm test` runs the tests.

## How the files fit together

- `src/server.js` starts the app; `src/app.js` holds every page and the access rules.
- `src/config.js` holds the stages, document types and questionnaire. Edit it to change them.
- `src/auth.js` handles passwords, sessions and sign-in lockout.
- `src/db.js` defines the SQLite database; `src/seed.js` fills it with demo data.
- `site/` is the public website: plain HTML and CSS with no build step.
- `views/` has the portal page templates and `public/style.css` the portal styling.
- `data/` (created on first start, never committed) holds the database and uploads.

## Publishing the website

`.github/workflows/pages.yml` publishes `site/`, and only `site/`, to GitHub Pages. To turn it on:

1. In the repository on GitHub, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Open the **Actions** tab, choose **Publish website**, then **Run workflow**.

Once there is a `main` branch, changes to `site/` on it publish by themselves.

The website doesn't mention the portal while the portal is a prototype. Add a client login link once a real one exists.

## Before real clients

The prototype has hashed passwords, per-client access checks, form protection, upload checks and an activity log. It does **not** have these, and needs them before it holds real tax data:

- Two-factor sign-in, password reset and invitation emails
- HTTPS hosting with secure cookies
- Encryption of stored files and the database, and tested backups
- Virus scanning of uploads
- Rules for how long records are kept and how they are deleted
- An independent security review
- A written information security plan, which the FTC Safeguards Rule requires of tax preparers (see IRS Publications 4557 and 5708)
- Removal of the demo accounts; `npm start` refuses to run with `NODE_ENV=production` until then

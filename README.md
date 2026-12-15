# TaskFlow — lightweight shared task board

A small, fast Trello-style task manager for internal teams. Everyone opens the same URL, types a username and works on the **same shared, persistent task database**: a Kanban board with drag and drop, a filterable task list, a live dashboard, and a flexible **Excel/CSV import**.

- **Kanban board**: five columns (To Do, In Progress, In Review, Done, Blocked). Drag cards between columns (long-press on touch screens). Each column has a quick-add field, and cards show overdue and due-soon flags.
- **Tasks**: title, description, status, priority, assignee, module/category, link, start and due dates. The app also records who created each task, who last updated it and when. Every task has a comments and activity history.
- **All tasks**: search, filters (status, priority, assignee, due date, module), sorting, and status changes inline.
- **Excel import**: `.xlsx`, `.xls`, `.csv`, `.ods`, with no fixed template. It finds the header row and auto-maps columns (English and French names, typos, broken accents). You can change the mapping and map status/priority values. You get a preview with validation and duplicate detection, and you can exclude rows before importing. Import runs in batches with a progress bar and ends with a per-row summary.
- **Dashboard**: every number comes from SQL queries on the database: counts by status, overdue, completion %, status donut, priority bars, per-assignee stacked bars, workload, and a created-vs-completed trend. You can filter by date range, assignee and module.
- **Real-time**: changes made by anyone appear for everyone within about a second (Server-Sent Events, with polling as a fallback). The app shows who is online.
- **Concurrent edits**: if two people edit the same task, the second save is not silently lost. TaskFlow shows a conflict and lets that person keep their version or load the other one.
- **Responsive and themed**: works on desktop and mobile (bottom navigation, swipeable columns). Light, dark or system theme. Keyboard shortcut **N** creates a new task.

---

## Access model (read this)

Users identify themselves with **a username only**. The first person to use a name *claims* it. The server then issues a random 256-bit **personal key** and keeps only its hash. The browser stores the key and sends it with every request.

- Nobody else can act under a claimed name without that key, which gives basic protection against impersonation.
- To use the same name on another device, copy the key from **Settings → Personal key** and enter it when signing in.
- An admin can release a name whose key was lost (**Settings → Administration**). This needs the server's `ADMIN_KEY`.

> ⚠️ **This is not secure authentication.** Anyone who knows the URL can create a new name, then view and edit all tasks. Use it for a trusted internal team. Keep the URL private and don't store confidential data in it. If you need real security, put the app behind your SSO or an access proxy, for example Cloudflare Access (free for small teams).

---

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 19 + TypeScript + Vite, Tailwind CSS v4 | Fast, small. No UI kit; about 100 KB gzipped for the first load. Charts and the spreadsheet parser load only when you open those pages. |
| Drag & drop | `@dnd-kit/core` | Accessible (keyboard), touch support |
| Charts | Recharts | Requested; only loads on the Dashboard |
| Spreadsheets | SheetJS (`xlsx` 0.20.3 from the official CDN) | Parsing runs **in the browser**; the server only receives validated JSON rows |
| Backend | Node.js + Express 5 | One service serves both the API and the built frontend |
| Database | PostgreSQL + Drizzle ORM, SQL migrations in `drizzle/` | Migrations run automatically at startup |
| Local dev DB | PGlite (embedded Postgres in WASM) | `npm run dev` works with no database to install |
| Validation | Zod (server), with the same rules in the client | |
| Tests | Vitest | 69 tests: API, import engine, persistence, live events |

```
src/
  shared/      domain types, zod schemas, spreadsheet mapping engine (used by client + tests)
  server/      Express app, auth (username + key), routes, SSE hub, Drizzle schema/client
  client/      React app: pages (Dashboard, Board, Tasks, Team, Import, Settings), components
drizzle/       SQL migrations
tests/         API + import tests
samples/       Example spreadsheets with different layouts (npm run samples)
render.yaml    Render blueprint
```

---

## Run locally

Requirements: Node.js 20+ (22 recommended).

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The API runs on port 3000. With no `DATABASE_URL`, data is stored in an embedded PostgreSQL (PGlite) under `./.data/`. It survives restarts, but it is for local development only.

To use a real PostgreSQL locally, copy `.env.example` to `.env`, set `DATABASE_URL`, and run the server with `node --env-file=.env` (or set the variable in your shell).

| Command | What it does |
|---|---|
| `npm run dev` | API (tsx watch) + Vite dev server with hot reload |
| `npm run build` | Typecheck, build the frontend to `dist/client`, bundle the server to `dist/server` |
| `npm start` | Run the production build (serves the app and the API on `PORT`) |
| `npm test` | Run all tests (uses an in-memory PGlite database) |
| `npm run samples` | Generate example spreadsheets in `samples/` |
| `npm run db:generate` | Generate a new SQL migration after editing `src/server/db/schema.ts` |

Run the tests against a real Postgres. Use a **throwaway** database: the tests empty its tables.

```powershell
$env:TEST_DATABASE_URL = "postgres://user:pass@host/db"; npm test
```

### Environment variables

| Name | Required | Description |
|---|---|---|
| `DATABASE_URL` | **Yes in production** | PostgreSQL connection string. The server refuses to start in production without it, so task data is never written to the local disk. |
| `PORT` | No | Defaults to 3000 (Render sets it for you) |
| `NODE_ENV` | No | `production` when deployed |
| `ADMIN_KEY` | No | Enables "release a username" in Settings → Administration |
| `DATABASE_SSL_NO_VERIFY` | No | `true` only if your provider uses a self-signed certificate |

---

## Free deployment (recommended: Render + Neon)

### Free-tier options compared

As checked in December 2026. Free tiers change, so check the provider's pricing page before you rely on them.

| Provider | Role | Free-tier notes | Verdict |
|---|---|---|---|
| **Render** (web service) | Frontend + API in one Node service | 750 instance-hours/month per workspace. **Sleeps after 15 min with no traffic; waking takes about 1 minute.** Local disk is wiped on every redeploy, restart and sleep. Bandwidth is limited and was reduced in 2026. | ✅ Hosts the app. Its sleep is the main trade-off. |
| Render Postgres (free) | Database | Free databases **expire after 30 days** | ❌ Not for persistent data |
| **Neon** | PostgreSQL | $0, no credit card. About 0.5–1 GB storage and about 100 compute-hours a month per project. It scales to zero when idle; the first query then takes about 1 s. | ✅ **Database** |
| Supabase | PostgreSQL | 500 MB. **Projects pause after about 1 week of inactivity** and must be restored manually. | ⚠️ Works as a fallback |
| Vercel / Netlify | Static frontend + functions | Great for static sites, but serverless functions can't hold the live-update (SSE) connections, and you would need two deployments | ❌ Not for this app |

**Chosen setup: one Render free web service** (it serves the React build and the API from the same origin, so there's no CORS to configure) **plus a Neon free database.** Neither needs a credit card at the time of writing. Task data lives only in Neon, so it survives every Render restart and redeploy.

### Step by step

1. **Push this folder to a GitHub (or GitLab) repository.**
2. **Create the database on Neon**
   - Sign up at https://neon.com, create a project (pick the region matching your Render service region, e.g. AWS US West (Oregon) for Render "oregon") and open **Connect**.
   - Copy the **connection string**. It looks like `postgresql://user:pass@ep-xxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`. The pooled or direct string both work.
3. **Create the web service on Render**
   - Go to https://render.com → **New → Blueprint** and select your repository. Render reads `render.yaml`.
   - When asked, paste the Neon string into **`DATABASE_URL`**. Render generates `ADMIN_KEY` for you; copy it from the dashboard if you need it.
   - *Without the blueprint:* **New → Web Service**, runtime **Node**, plan **Free**.
     - Build command: `npm ci --include=dev && npm run build`
     - Start command: `npm start`
     - Health check path: `/api/health`
     - Environment variables: `NODE_ENV=production`, `DATABASE_URL=…`
4. **Deploy.** The first build takes 2–3 minutes. Migrations run automatically on startup.
5. Open `https://<your-service>.onrender.com`, enter a username, then share the URL with your team.

**Verify the deployment:** `https://<service>.onrender.com/api/health` should return `{"ok":true,"db":"postgres"}`.

### Living with the free tiers

- **Cold starts:** after 15 idle minutes, the first visitor waits about a minute while Render wakes up. If an error appears during that time, the app tells the user the server may still be starting.
  - To reduce wake-ups during working hours, you can ping `/api/health` every 10–14 minutes with a free uptime monitor (e.g. UptimeRobot).
  - Keep the 750 hours/month budget in mind: a service kept awake 24/7 uses about 744 hours.
- **Single instance:** live updates go through the server's memory, which is correct for one instance, as on Render's free plan. If you ever scale to several instances, switch the event hub to Postgres `LISTEN/NOTIFY`.
- **Storage:** tasks are small, so thousands of tasks fit easily in Neon's free storage.
- **Backups:** Neon keeps a short restore window on the free plan. For extra safety, run a periodic `pg_dump "$DATABASE_URL" > backup.sql` from any machine.
- **Upgrading later** needs no code change: point `DATABASE_URL` at any Postgres, or move the service to a paid instance that doesn't sleep.

---

## Excel import: how mapping works

1. **Upload a file.** Parsing happens in your browser.
   - CSV files are decoded as UTF-8, UTF-16 or Windows-1252, so French accents from Excel/ClickUp exports display correctly. Comma, semicolon and tab separators are all detected.
   - For multi-sheet workbooks, TaskFlow picks the sheet that looks most like a task list. You can switch to another sheet.
2. **Header detection.** The header row can be anywhere in the first 15 rows, so title rows above it are fine. Columns are matched with synonyms in English and French, word matching and fuzzy matching. Some examples:
   - Title ← Task, Name, Subject, Summary, Nom, Intitulé, Titre…
   - Assignee ← Assigned To, Owner, Developer, Responsable, Personnes affectées…
   - Due date ← Deadline, Due, Échéance, Date limite…
   - Module ← Module, Category, Component, Epic, Étiquettes, Emplacement…

   If no column looks like a title, TaskFlow uses the column with the longest text.
3. **Value mapping.** Status and priority values are recognized automatically. Statuses include *new*, *backlog*, *WIP*, *en cours*, *dev completed*, *QA*, *terminé*, *standby*, *bloqué*. Priorities include *Basse*, *Normale*, *Haute*, *Urgente*, *P1*, *minor* and numbers 1–5. You can change any mapping and set the default for empty or unknown values.
4. **Dates.** TaskFlow reads Excel date cells and serial numbers, ISO dates, `dd/mm/yyyy` and `mm/dd/yyyy` (it detects which one from the data, and you can override it), and dates like "15 Dec 2026" or "3 janvier 2027".
5. **Validation and preview.**
   - Rows without a title are rejected.
   - Invalid dates, unknown values, multiple assignees and non-URL links produce warnings.
   - Possible duplicates are flagged, both against existing tasks and earlier rows in the file. They are skipped by default.
   - You can untick any row, and optionally add the unmapped columns to the description.
6. **Import.** Rows are sent in batches of 100, with a progress bar. The server validates each row again, and the final summary lists every created, skipped and failed row with its spreadsheet row number.

`samples/` contains three files with different structures to try.

---

## API (for scripts and integrations)

All endpoints are under `/api`. Every endpoint except `health` and `session` needs `Authorization: Bearer <personal key>`.

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Checks the database connection |
| POST | `/session` | `{username, key?}`: claim a new name (returns its key) or sign in with an existing name's key |
| GET / PATCH | `/session` | GET returns the current user. PATCH with `{username}` renames you, and tasks that mention your old name are updated. |
| POST | `/session/rotate` | Issue a new personal key |
| GET / POST | `/tasks` | GET lists all tasks; POST creates one |
| GET / PATCH / DELETE | `/tasks/:id` | Get (with activity) / update / delete. PATCH accepts `version` to detect conflicts (returns 409). |
| POST | `/tasks/:id/comments` | `{text}` |
| POST | `/import` | `{rows[], skipDuplicates, source}`: up to 500 rows per call |
| GET | `/stats` | Dashboard aggregates. Optional query: `from`, `to`, `assignee`, `category` |
| GET | `/team` | Members with workload, plus who is online |
| GET | `/events?key=` | Server-Sent Events stream (`changed`, `presence`) |

Dates are interpreted in the server's time zone (UTC on Render) for "created/completed per day". Overdue checks use the viewer's local date.

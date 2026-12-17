# Crowd Management System

A responsive React dashboard for live crowd analytics. It talks directly to the provided Crowd Management API (REST + Socket.IO); there is no custom backend.

**Live demo:** https://crowd-management-system-live.vercel.app (sign in with the test account from the task brief).

## Screens

- **Login:** email and password against the API, over the office background from the design.
- **Overview:** Live Occupancy, Today's Footfall and Avg Dwell Time with "vs yesterday" trends, the Overall Occupancy chart with a LIVE marker, and Demographics (gender donut and male/female chart).
- **Crowd Entries:** every visitor of the day (name, sex, entry, exit, dwell time), most recent activity first. A "Show 10 / 25 / 50 / 100 records" selector under the table sets the page size (remembered for the session) next to a "1–10 of 4,327" count. Visitors still inside show `--` for exit and dwell.
- **Top bar:** mall picker (opens on Avenue Mall if the API lists it, otherwise the first mall), date picker (defaults to today in the mall's time zone), notifications from live alerts, and an English / Arabic toggle.

## Dependencies

Runtime: `react` and `react-dom` 19, `react-router-dom` (routing, lazy pages), `recharts` (charts), `socket.io-client` (live updates), `lucide-react` (icons). Development: `vite` with `@vitejs/plugin-react`, and `oxlint`. No other packages.

## Requirements

- Node.js 20.19+ (or 22.12+)

## Run

```powershell
Set-Location frontend
npm install
npm run dev
```

Other scripts: `npm run build` (production build into `frontend/dist`), `npm run preview` (serve the build), `npm run lint` (oxlint).

## Configuration

Copy `frontend/.env.example` to `frontend/.env` to override any of these:

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | API origin used by the browser. Leave empty in development, where Vite proxies `/api`. |
| `VITE_API_PROXY_TARGET` | Target of the development `/api` proxy. Defaults to `https://hiring-dev.internal.kloudspot.com`. |
| `VITE_SOCKET_URL` | Socket.IO origin. Defaults to `https://hiring-dev.internal.kloudspot.com`. |

For a production build, `frontend/.env.production` sets `VITE_API_BASE_URL` and `VITE_SOCKET_URL` to the API origin (the API allows cross-origin requests), so `npm run build` needs no extra setup.

## Deployment (Vercel)

The `frontend` folder is deployed to Vercel as a static site: https://crowd-management-system-live.vercel.app

- `frontend/vercel.json` sets the Vite build (`npm run build` into `dist`), sends every page route (`/login`, `/dashboard`, `/entries`) to `index.html` so reloads and direct links work, and caches the hashed files in `/assets` for a year.
- To redeploy from `frontend`: `npx vercel deploy --prod`. The local `.vercel` folder (ignored by Git) links the folder to the Vercel project.

## Folder structure

```
.
├── README.md
├── .gitignore                  dependencies, build output, local env, editor files
└── frontend/
    ├── package.json            scripts and dependencies
    ├── index.html              HTML shell, fonts and favicon link
    ├── vite.config.js          Vite config, dev /api proxy, vendor chunk split
    ├── .env.example            environment variables (see above)
    ├── .env.production         API origin for production builds
    ├── vercel.json             Vercel build, page routing, asset caching
    ├── .oxlintrc.json          lint rules (React hooks)
    ├── public/
    │   ├── favicon.svg         kloudspot tab icon
    │   └── login-bg.jpg        login page background (from the design)
    └── src/
        ├── main.jsx            entry point: mounts <App />
        ├── app/
        │   └── App.jsx         router, login session, sign-out on expiry
        ├── pages/              one file per screen (lazy-loaded where large)
        │   ├── LoginPage.jsx
        │   ├── Dashboard.jsx   Overview: occupancy, footfall, dwell, demographics
        │   └── EntriesPage.jsx Crowd Entries: visitor table, latest activity first
        ├── layouts/
        │   └── ProtectedShell.jsx  sidebar, top bar, site and date pickers,
        │                           Socket.IO connection and alerts
        ├── components/         reusable UI
        │   ├── ErrorBanner.jsx
        │   ├── PageLoading.jsx
        │   ├── SitePicker.jsx
        │   ├── brand/          BrandMark (logo), SidebarPattern (background lines)
        │   └── icons/          EntriesIcon
        ├── services/           talking to the outside world
        │   ├── api.js          every REST call; 401 handling
        │   ├── entries.js      visitor history: day cache, prefetch, live updates
        │   ├── overview.js     Overview figures: cache, loading, other-mall warm-up
        │   └── session.js      reads the JWT expiry
        ├── utils/              pure helpers, no React
        │   ├── data.js         parsing API payloads, day bounds
        │   ├── time.js         site time-zone maths and formatting
        │   └── alerts.js       notification text
        ├── i18n/
        │   └── index.js        English and Arabic strings, RTL languages, locales
        ├── config/
        │   └── env.js          environment settings (socket URL)
        └── styles/
            ├── index.css       global base styles
            ├── App.css         component and page styles: one rule per selector,
            │                   responsive rules grouped at the end (widest first)
            └── rtl.css         right-to-left mirroring for Arabic
```

Conventions: pages own their page-specific helpers; anything shared by two or more files moves to `components/`, `services/` or `utils/`. Only `services/` makes network requests, and `utils/` stays free of React so it can be tested in isolation.

## Languages (English and Arabic)

- The **En / ع** toggle in the top bar switches language; the choice is kept for the browser session.
- All text comes from `src/i18n/index.js`, which holds the same keys for both languages. Dates and times use the matching locale; Arabic keeps Western digits so figures match the API data.
- Arabic sets `dir="rtl"` and `lang="ar"` on `<html>`. Flex rows, grids and text then mirror on their own; `src/styles/rtl.css` mirrors the few side-specific rules (sidebar position, menus, alerts panel, form icons, pagination arrows).
- Charts stay left-to-right (time runs left to right), and number ranges such as "1–10" are kept in order inside Arabic text.
- Fonts: IBM Plex Sans with IBM Plex Sans Arabic, loaded without blocking the first paint.

## How the data works

API reference: Swagger at `https://hiring-dev.internal.kloudspot.com/api-docs/`.

- **Login:** `POST /api/auth/login` with `email` and `password` returns a JWT (valid for 1 hour). Every other call sends it as a bearer token. The app signs out when the token expires or the API answers 401, and the login page explains why.
- **Sites:** `GET /api/sites`. Each site has its own IANA time zone (for example `Asia/Dubai`). Days ("Today"), clock times and chart hours are all shown in the selected site's zone, not the viewer's.
- **Analytics:** `POST /api/analytics/{occupancy,footfall,dwell,demographics}` with `siteId`, `fromUtc` and `toUtc` (epoch milliseconds). The Overview refreshes every 30 seconds.
- **Charts:** occupancy and demographics come back as hourly averages. The charts show the hours from the mall's midnight up to now, so early in a mall's local morning there are only a few points (for example San Francisco at 3 AM shows 0:00, 1:00 and 2:00). The staging simulator keeps occupancy at a steady 110–125 around the clock, so the line is naturally fairly flat on a 0-based axis. The API also returns the rest of the day as zero buckets; each series is cut at the moment it was requested, and a current hour that still reads 0 (no samples yet) is left out. Hourly buckets start on the UTC hour, which is :30 local time in half-hour zones such as Bengaluru (16:30, 17:30, …).
  - **Today's charts are live:** the LIVE marker follows the clock (in the mall's time zone), and both lines are carried on from the last hourly average to the latest real-time reading (occupancy, and male/female from the gender split), so they move every few seconds. The hourly averages themselves are refreshed every 30 seconds. Past days show only the hourly averages.
- **"vs yesterday" trends:** the API does not return them, so the app requests the previous day and compares:
  - footfall and dwell over exactly the same part of the day (midnight up to the moment today's figures were requested);
  - occupancy as this hour's average against the same hour yesterday (the API has no historical live counts, and a live head-count against an hourly average would compare two different measures).
  Changes under 10% show one decimal, because day-to-day differences are often below 1%.
- **Visitor entries:** `POST /api/analytics/entry-exit` with `pageNumber` and `pageSize`. The server takes about the same time for 10 rows as for thousands, so the whole day is loaded in one request and sorted and paged in the browser (most recent entry or exit first). Today's last 4 hours are refetched every 60 seconds.
- **Late exits:** the API only returns an exit that falls inside the requested window. For past days, visitors who left after midnight are looked up in a window that runs 4 hours past the end of the day.
- **Live updates (Socket.IO):** one connection per login carries every mall's events; the app filters them for the selected mall.
  - `live_occupancy` drives the Live Occupancy figure and the gender split (`siteOccupancy`, `genderCount`). Each mall gets a reading every few seconds. The latest one per mall is kept for the session, so a reload or mall switch shows it at once. Until the first reading, the card shows "Live Occupancy" with a loading placeholder; it falls back to "Hourly Avg Occupancy" (the API's latest hourly average) only if no reading arrives within 15 seconds.
  - `sim:event` entries and exits update the visitor table instantly.
  - `alert` events feed the notifications panel.
- **Saved in the browser session** (`sessionStorage`, gone when the tab closes): the login token, login name, site list and latest live reading per mall (all cleared on logout), plus the language and records-per-page preferences.

The UI shows API errors as they are and never substitutes sample data.

## Performance notes

The staging API is the bottleneck: it takes 0.3–25 s per analytics call (usually 1–3 s) and slows every request down when several run at once. The frontend is built around that:

- **Progressive Overview:** each card and chart renders as soon as its own request returns, without waiting for the rest.
- **Trend comparisons run second:** the "yesterday" calls start only after the current figures arrive. Yesterday's footfall and dwell are refetched with each refresh so their window stays aligned with today's; yesterday's hourly occupancy is complete and fetched once.
- **Background warm-up:** once the Overview has loaded, the app loads in the background, one request at a time, (1) the other malls' figures, so switching mall shows numbers at once and then refreshes, (2) this mall's visitor data and the Crowd Entries code, so opening Crowd Entries is instant, then (3) the other malls' trend comparisons. A click during the prefetch reuses the same request. Warmed malls are reloaded after 5 minutes.
- **Mall switches cancel stale work:** the previous mall's pending requests, prefetch and warm-up are aborted, so they stop competing with the new mall.
- **One live connection:** the Socket.IO connection is opened once per login and kept across mall and date changes. The latest live occupancy of every mall is remembered, so a switched-to mall shows its live count immediately.
- **Caching:** the site list is reused from the session on reload, so analytics requests start immediately. Overview results and up to 6 visitor days stay in memory for instant back-navigation.
- **No polling in hidden tabs:** refreshes pause while the tab is hidden and run once when it becomes visible again.
- **Lean code:** no unused components, helpers, strings or CSS classes; each selector is defined once.
- **Bundles:** React, Socket.IO, icons and charts are split into separately cached vendor files. The chart library (the largest dependency) loads only with the Overview, never on the login page. The web font loads without blocking the first paint.

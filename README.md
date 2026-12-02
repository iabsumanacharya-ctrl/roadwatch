# RoadWatch

Road damage reporting with photo + GPS, map clustering, repair priority ranking and an admin panel.
Stack: Node.js 20+, Express, SQLite (single file), Sharp (server-side photo compression), Leaflet + OpenStreetMap.

## Modules
| Module | What it does |
|---|---|
| Dashboard | Totals, open reports, duplicate clusters, high-priority count, workflow bars, recent incidents |
| Report damage | Photo upload (compressed in the browser, re-compressed on the server, stored in the DB as a JPEG **< 1 MB**), GPS auto-capture with a draggable map pin as fallback, stored with the report |
| Map & clusters | Open reports within 60 m (`CLUSTER_RADIUS_M`) are grouped; pins show count and highest priority; popups show photos |
| Repair priority | Clusters ranked 0–100: severity 30%, traffic 20%, road importance 20%, vulnerable users 15%, evidence 15% |
| Admin panel | Password login; change status, maintenance priority, traffic, road importance, vulnerable-users flag; delete reports |

## Zero-config deployment
No environment variables are required. On first start the app creates its database and a private session key automatically.
**First thing after deploying:** open `https://your-site/#admin` and create the admin password (8+ characters).
Optional: set `ADMIN_PASSWORD` to fix the password via environment instead. Forgot it? Run `node reset-admin.js` on the server.

Upload the zip **without** `node_modules` (the host installs dependencies for its own OS). Requirements: Node.js 20+, `npm install` run on the server, start command `npm start`, a persistent folder for `data/` (or set `DATA_DIR`), and HTTPS (browsers block GPS on plain HTTP).

**Demo mode:** set `SEED_DEMO=true` and the app loads 19 sample reports (with placeholder photos) whenever its database is empty, so a demo always has data, even on hosts that reset storage. Remove them any time with the admin panel's Delete button or `npm run seed:clear`. A `render.yaml` is included for one-click Render deploys (New → Blueprint).

Local test: `npm install && npm start` then open http://localhost:3000. Demo data: `npm run seed` (`npm run seed:clear` removes it).
Docker: `docker compose up -d --build` (data kept in the `roadwatch-data` volume).

## API summary
Public: `GET /api/dashboard`, `POST /api/reports` (multipart: photo, defect, road, lat, lng, accuracy, source, notes), `GET /api/reports/:id/photo`, `GET /api/map`, `GET /api/priority`
Admin (Bearer token from `POST /api/admin/login`): `GET /api/admin/reports`, `PATCH /api/admin/reports/:id`, `DELETE /api/admin/reports/:id`

## Notes
- Report submissions are rate-limited (20/hour/IP); login attempts 10 per 15 min/IP.
- Admin tokens last 8 hours. Single shared admin password; add per-user accounts later if needed.
- Not included (out of scope for this phase): AI detection screen.

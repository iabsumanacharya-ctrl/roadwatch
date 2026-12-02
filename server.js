'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const db = require('./db');

const PORT = process.env.PORT || 3000;
const CLUSTER_RADIUS_M = Number(process.env.CLUSTER_RADIUS_M) || 60;
const PHOTO_LIMIT = 1024 * 1024 - 1;      // hard limit: strictly below 1 MB
const PHOTO_TARGET = 900 * 1024;          // compression target

const STATUSES = ['Reported', 'Verified', 'Assigned', 'In Progress', 'Resolved'];
const LEVELS = ['High', 'Medium', 'Low'];
const DEFECTS = { 'Pothole': 100, 'Alligator crack': 90, 'Rutting': 75, 'Surface breakup / raveling': 65, 'Longitudinal crack': 50, 'Transverse crack': 45 };
const TRAFFIC = { Low: 30, Medium: 60, High: 100 };
const ROAD_CLASS = { Local: 30, Arterial: 70, Highway: 100 };
const levelFor = w => (w >= 85 ? 'High' : w >= 60 ? 'Medium' : 'Low');

// ---------- auth (admin password: env var, or created on first visit and stored hashed) ----------
const settings = {
  get: k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value,
  set: (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v),
};
let SECRET = process.env.SESSION_SECRET || settings.get('session_secret');
if (!SECRET) { SECRET = crypto.randomBytes(32).toString('hex'); settings.set('session_secret', SECRET); }
const hashPw = p => { const salt = crypto.randomBytes(16); return salt.toString('hex') + ':' + crypto.scryptSync(p, salt, 64).toString('hex'); };
const adminConfigured = () => !!(process.env.ADMIN_PASSWORD || settings.get('admin_hash'));
function passwordOk(p) {
  p = String(p ?? '');
  if (process.env.ADMIN_PASSWORD) return safeEq(p, process.env.ADMIN_PASSWORD);
  const h = settings.get('admin_hash'); if (!h) return false;
  const [salt, hash] = h.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(p, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const safeEq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const mac = p => crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
const issueToken = () => { const p = String(Date.now() + 8 * 3600e3); return `${p}.${mac(p)}`; };
function validToken(t) {
  const [p, s] = String(t || '').split('.');
  return !!(p && s && safeEq(s, mac(p)) && Number(p) > Date.now());
}
function requireAdmin(req, res, next) {
  const t = (req.get('authorization') || '').replace(/^Bearer /, '');
  if (!validToken(t)) return res.status(401).json({ error: 'Admin login required.' });
  next();
}

// ---------- tiny in-memory rate limiter ----------
function limit(max, windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 10000) hits.clear();
    const arr = (hits.get(req.ip) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    arr.push(now); hits.set(req.ip, arr); next();
  };
}

// ---------- photo compression (always < 1 MB, EXIF stripped, orientation fixed) ----------
async function compressPhoto(input) {
  await sharp(input).metadata(); // throws if not a valid image
  let width = 1600, quality = 78, out;
  for (let i = 0; i < 12; i++) {
    out = await sharp(input).rotate()
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= PHOTO_TARGET) return out;
    if (quality > 50) quality -= 8; else width = Math.round(width * 0.8);
  }
  if (out.length <= PHOTO_LIMIT) return out;
  throw new Error('Photo could not be compressed below 1 MB.');
}

// ---------- clustering + priority ----------
function distM(aLat, aLng, bLat, bLng) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const mapReport = r => ({
  id: r.id, code: 'RW-' + (1000 + r.id), defect: r.defect, road: r.road, notes: r.notes,
  lat: r.lat, lng: r.lng, status: r.status, level: r.level, traffic: r.traffic, road_class: r.road_class,
  near_vulnerable: !!r.near_vulnerable, has_photo: !!r.has_photo, is_demo: !!r.is_demo, created_at: r.created_at,
});
const REPORT_COLS = `r.id, r.defect, r.road, r.notes, r.lat, r.lng, r.status, r.level, r.traffic, r.road_class,
  r.near_vulnerable, r.is_demo, r.created_at, EXISTS(SELECT 1 FROM photos p WHERE p.report_id = r.id) AS has_photo`;

function buildClusters() {
  const rows = db.prepare(`SELECT ${REPORT_COLS} FROM reports r WHERE r.status != 'Resolved' ORDER BY r.id`).all();
  const groups = [];
  for (const r of rows) {
    let best = null, bd = Infinity;
    for (const g of groups) {
      const d = distM(g.lat, g.lng, r.lat, r.lng);
      if (d <= CLUSTER_RADIUS_M && d < bd) { best = g; bd = d; }
    }
    if (!best) { best = { rows: [], lat: r.lat, lng: r.lng }; groups.push(best); }
    best.rows.push(r);
    best.lat = best.rows.reduce((s, x) => s + x.lat, 0) / best.rows.length;
    best.lng = best.rows.reduce((s, x) => s + x.lng, 0) / best.rows.length;
  }
  return groups.map(g => {
    const n = g.rows.length;
    const roadCounts = {};
    g.rows.forEach(r => { roadCounts[r.road] = (roadCounts[r.road] || 0) + 1; });
    const road = Object.entries(roadCounts).sort((a, b) => b[1] - a[1])[0][0];
    const f = {
      severity: Math.max(...g.rows.map(r => DEFECTS[r.defect] || 50)),
      traffic: Math.max(...g.rows.map(r => TRAFFIC[r.traffic] || 60)),
      road_importance: Math.max(...g.rows.map(r => ROAD_CLASS[r.road_class] || 30)),
      vulnerable: g.rows.some(r => r.near_vulnerable) ? 100 : 20,
      evidence: Math.min(100, 40 + (g.rows.some(r => r.has_photo) ? 20 : 0) + 20 * (n - 1)),
    };
    const score = Math.round(.30 * f.severity + .20 * f.traffic + .20 * f.road_importance + .15 * f.vulnerable + .15 * f.evidence);
    const level = LEVELS.find(l => g.rows.some(r => r.level === l));
    return {
      id: 'C-' + g.rows[0].id, lat: g.lat, lng: g.lng, road, count: n, level, score, factors: f,
      defects: [...new Set(g.rows.map(r => r.defect))],
      latest: g.rows.map(r => r.created_at).sort().pop(),
      reports: g.rows.map(mapReport),
    };
  });
}

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/dashboard', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) c FROM reports').get().c;
  const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) c FROM reports GROUP BY status').all().map(x => [x.status, x.c]));
  const clusters = buildClusters();
  const of = new Map();
  clusters.forEach(c => c.reports.forEach(r => of.set(r.id, c)));
  const recent = db.prepare(`SELECT ${REPORT_COLS} FROM reports r ORDER BY r.id DESC LIMIT 5`).all().map(r => {
    const c = of.get(r.id);
    return { ...mapReport(r), nearby: c ? c.count : 1, score: c ? c.score : null };
  });
  res.json({
    total, open: total - (counts.Resolved || 0),
    groups: clusters.filter(c => c.count > 1).length,
    high: clusters.filter(c => c.level === 'High').length,
    workflow: STATUSES.map(s => ({ status: s, count: counts[s] || 0 })),
    recent,
  });
});

app.post('/api/reports', limit(20, 3600e3), upload.single('photo'), wrap(async (req, res) => {
  const b = req.body || {};
  const lat = Number(b.lat), lng = Number(b.lng);
  const road = String(b.road || '').trim().slice(0, 200);
  const notes = String(b.notes || '').trim().slice(0, 1000);
  if (!(b.defect in DEFECTS)) return res.status(400).json({ error: 'Choose a valid defect category.' });
  if (!road) return res.status(400).json({ error: 'Enter a road name or landmark.' });
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (!lat && !lng))
    return res.status(400).json({ error: 'A valid GPS location is required.' });
  if (!req.file) return res.status(400).json({ error: 'A road photo is required.' });

  let photo;
  try { photo = await compressPhoto(req.file.buffer); }
  catch { return res.status(422).json({ error: 'The uploaded file is not a usable image. Use a JPEG or PNG photo.' }); }

  const acc = Number(b.accuracy);
  const src = b.source === 'manual' ? 'manual' : 'device';
  const id = db.transaction(() => {
    const info = db.prepare(`INSERT INTO reports (defect, road, notes, lat, lng, gps_accuracy, gps_source, level)
      VALUES (?,?,?,?,?,?,?,?)`).run(b.defect, road, notes, lat, lng, Number.isFinite(acc) && acc > 0 ? acc : null, src, levelFor(DEFECTS[b.defect]));
    db.prepare('INSERT INTO photos (report_id, mime, bytes, data) VALUES (?,?,?,?)').run(info.lastInsertRowid, 'image/jpeg', photo.length, photo);
    return Number(info.lastInsertRowid);
  })();
  res.status(201).json({ id, code: 'RW-' + (1000 + id), defect: b.defect, photo_bytes: photo.length });
}));

app.get('/api/reports/:id/photo', (req, res) => {
  const p = db.prepare('SELECT mime, data FROM photos WHERE report_id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).end();
  res.set({ 'Content-Type': p.mime, 'Cache-Control': 'public, max-age=86400' }).send(p.data);
});

app.get('/api/map', (req, res) => res.json({ clusters: buildClusters() }));

app.get('/api/priority', (req, res) => {
  res.json({ clusters: buildClusters().sort((a, b) => b.score - a.score || b.count - a.count) });
});

// ---------- admin ----------
app.get('/api/admin/status', (req, res) => res.json({ configured: adminConfigured() }));

app.post('/api/admin/setup', limit(10, 15 * 60e3), (req, res) => {
  if (adminConfigured()) return res.status(409).json({ error: 'Admin password is already set.' });
  const p = String(req.body?.password ?? '');
  if (p.length < 8) return res.status(400).json({ error: 'Use at least 8 characters.' });
  settings.set('admin_hash', hashPw(p));
  res.json({ token: issueToken() });
});

app.post('/api/admin/login', limit(10, 15 * 60e3), (req, res) => {
  if (!adminConfigured()) return res.status(409).json({ error: 'Admin password is not set yet.' });
  if (!passwordOk(req.body?.password)) return res.status(401).json({ error: 'Incorrect password.' });
  res.json({ token: issueToken() });
});

app.get('/api/admin/reports', requireAdmin, (req, res) => {
  const rows = db.prepare(`SELECT ${REPORT_COLS} FROM reports r ORDER BY r.id DESC LIMIT 500`).all();
  res.json({ reports: rows.map(mapReport) });
});

app.patch('/api/admin/reports/:id', requireAdmin, (req, res) => {
  const b = req.body || {};
  const checks = [
    ['status', STATUSES.includes(b.status)], ['level', LEVELS.includes(b.level)],
    ['traffic', b.traffic in TRAFFIC], ['road_class', b.road_class in ROAD_CLASS],
  ];
  const bad = checks.find(([, ok]) => !ok);
  if (bad) return res.status(400).json({ error: `Invalid ${bad[0]}.` });
  const info = db.prepare(`UPDATE reports SET status=?, level=?, traffic=?, road_class=?, near_vulnerable=?,
    updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=?`)
    .run(b.status, b.level, b.traffic, b.road_class, b.near_vulnerable ? 1 : 0, Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'Report not found.' });
  res.json({ ok: true });
});

app.delete('/api/admin/reports/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM reports WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'Report not found.' });
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Photo is too large (15 MB maximum before compression).' : 'Upload failed.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Server error. Please try again.' });
});

(async () => {
  if (process.env.SEED_DEMO === 'true' && db.prepare('SELECT COUNT(*) c FROM reports').get().c === 0) {
    console.log('SEED_DEMO: added', await require('./seed').seedDemo(), 'demo reports');
  }
  app.listen(PORT, () => console.log(`RoadWatch running on http://localhost:${PORT}`));
})();

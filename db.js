'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Data location: DATA_DIR if set; Azure App Service (persistent /home); otherwise ./data
const dir = process.env.DATA_DIR || (process.env.WEBSITE_SITE_NAME && fs.existsSync('/home') ? '/home/roadwatch-data' : path.join(__dirname, 'data'));
fs.mkdirSync(dir, { recursive: true });

const db = new Database(path.join(dir, 'roadwatch.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS reports (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  defect         TEXT NOT NULL,
  road           TEXT NOT NULL,
  notes          TEXT NOT NULL DEFAULT '',
  lat            REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng            REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  gps_accuracy   REAL,
  gps_source     TEXT NOT NULL DEFAULT 'device',
  status         TEXT NOT NULL DEFAULT 'Reported',
  level          TEXT NOT NULL DEFAULT 'Medium',
  traffic        TEXT NOT NULL DEFAULT 'Medium',
  road_class     TEXT NOT NULL DEFAULT 'Local',
  near_vulnerable INTEGER NOT NULL DEFAULT 0,
  is_demo        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE TABLE IF NOT EXISTS photos (
  report_id INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  mime      TEXT NOT NULL,
  bytes     INTEGER NOT NULL CHECK (bytes < 1048576),
  data      BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_reports_status  ON reports(status);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at);
`);

module.exports = db;

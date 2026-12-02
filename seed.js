'use strict';
// Demo data with generated placeholder photos.
//   npm run seed        add demo reports      npm run seed:clear   remove them
// Or set SEED_DEMO=true: the server adds demo reports automatically whenever the database is empty.
const sharp = require('sharp');
const db = require('./db');

// Illustrative coordinates around Asansol – not verified survey locations.
const DEMO = [
  ['Pothole', 'Burnpur Road', 23.6795, 86.9190, 'Verified', 'High', 'High', 'Arterial', 1, 5],
  ['Alligator crack', 'GT Road', 23.6860, 86.9750, 'Reported', 'High', 'High', 'Highway', 0, 4],
  ['Longitudinal crack', 'Ushagram Road', 23.6730, 86.9540, 'Assigned', 'Medium', 'Medium', 'Local', 0, 3],
  ['Pothole', 'Court More Approach', 23.6890, 86.9660, 'In Progress', 'High', 'High', 'Arterial', 1, 6],
  ['Transverse crack', 'Chelidanga Road', 23.6950, 86.9820, 'Reported', 'Low', 'Low', 'Local', 0, 1],
];

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
async function placeholder(defect, road) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#4a5256"/>
  <rect y="190" width="640" height="14" fill="#d9d36a" opacity=".8"/><ellipse cx="320" cy="290" rx="95" ry="38" fill="#1d2326"/>
  <text x="320" y="70" font-family="sans-serif" font-size="28" fill="#fff" text-anchor="middle">${esc(defect)}</text>
  <text x="320" y="105" font-family="sans-serif" font-size="18" fill="#cfe0e0" text-anchor="middle">${esc(road)}</text>
  <text x="320" y="395" font-family="sans-serif" font-size="14" fill="#9fb2b4" text-anchor="middle">Sample image for demo</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}

async function seedDemo() {
  const ins = db.prepare(`INSERT INTO reports (defect, road, lat, lng, status, level, traffic, road_class, near_vulnerable, is_demo, notes, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,1,'Demo data',?,?)`);
  const insPhoto = db.prepare('INSERT INTO photos (report_id, mime, bytes, data) VALUES (?,?,?,?)');
  let n = 0, k = 0;
  for (const [d, r, la, ln, st, lv, tr, rc, nv, count] of DEMO) {
    const img = await placeholder(d, r);
    db.transaction(() => {
      for (let i = 0; i < count; i++, k++) {
        const ts = new Date(Date.now() - (k * 7 + 1) * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
        const id = ins.run(d, r, la + i * 0.00005, ln + i * 0.00004, st, lv, tr, rc, nv, ts, ts).lastInsertRowid;
        insPhoto.run(id, 'image/jpeg', img.length, img); n++;
      }
    })();
  }
  return n;
}
const clearDemo = () => db.prepare('DELETE FROM reports WHERE is_demo = 1').run().changes;

module.exports = { seedDemo, clearDemo };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--clear')) console.log('Removed', clearDemo(), 'demo reports');
    else console.log('Seeded', await seedDemo(), 'demo reports');
  })();
}

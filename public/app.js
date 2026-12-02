(() => {
'use strict';
const CENTER = [23.6889, 86.9661]; // Asansol
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kb = n => (n / 1024 < 1000 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const tok = () => sessionStorage.getItem('rw_admin');
const badge = l => `<span class="tag ${esc(String(l).toLowerCase())}">${esc(l)}</span>`;
const note = (el, html, err) => { el.innerHTML = `<div class="result${err ? ' err' : ''}">${html}</div>`; };
const tiles = m => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
const pin = (cls, txt) => L.divIcon({ className: '', html: `<div class="cpin ${cls}">${txt}</div>`, iconSize: [34, 34], iconAnchor: [17, 17] });

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (path.startsWith('/api/admin') && tok()) headers.Authorization = 'Bearer ' + tok();
  const r = await fetch(path, { ...opts, headers });
  let d = null; try { d = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(d?.error || 'Request failed.'); e.status = r.status; throw e; }
  return d;
}

function incidentCard(x) {
  return `<div class="incident"><div class="row"><strong>${esc(x.road)}</strong>${badge(x.level)}</div>
  <div class="tiny">${esc(x.code)} · ${esc(x.defect)} · ${esc(x.status)} · ${x.nearby} nearby report${x.nearby === 1 ? '' : 's'}</div>
  ${x.score == null ? '' : `<div class="row tiny" style="margin-top:8px"><span>Priority score</span><b>${x.score}/100</b></div><div class="bar"><span style="width:${x.score}%"></span></div>`}</div>`;
}

// ---------- navigation ----------
const loaders = { dashboard: loadDashboard, report: enterReport, clusters: loadMap, priority: loadPriority, admin: loadAdmin };
function go(page) {
  if (!loaders[page]) page = 'dashboard';
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('hidden', p.id !== page));
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  if (location.hash !== '#' + page) history.replaceState(null, '', '#' + page);
  window.scrollTo({ top: 0 });
  loaders[page]();
}
document.querySelectorAll('.nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.page)));
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
window.addEventListener('hashchange', () => go(location.hash.slice(1)));

// ---------- dashboard ----------
async function loadDashboard() {
  try {
    const d = await api('/api/dashboard');
    $('#statReports').textContent = d.total; $('#statOpen').textContent = d.open;
    $('#statGroups').textContent = d.groups; $('#statHigh').textContent = d.high;
    $('#recent').innerHTML = d.recent.length ? d.recent.map(incidentCard).join('') : '<p class="tiny">No reports yet. Create the first report.</p>';
    $('#workflow').innerHTML = d.workflow.map(w => `<div class="row"><span>${esc(w.status)}</span><b>${w.count}</b></div><div class="bar"><span style="width:${d.total ? Math.round(w.count / d.total * 100) : 0}%"></span></div>`).join('');
  } catch (e) { $('#recent').innerHTML = `<p class="tiny">${esc(e.message)}</p>`; }
}

// ---------- report damage ----------
const R = { lat: null, lng: null, acc: null, src: null, blob: null, map: null, marker: null };
function setPoint(lat, lng, acc, src) {
  Object.assign(R, { lat, lng, acc, src });
  $('#gps').value = `${lat.toFixed(5)}, ${lng.toFixed(5)}` + (acc ? ` (±${Math.round(acc)} m)` : '') + (src === 'manual' ? ' · set on map' : '');
  if (!R.map) return;
  if (!R.marker) {
    R.marker = L.marker([lat, lng], { draggable: true, icon: pin('sel', '') }).addTo(R.map);
    R.marker.on('dragend', () => { const p = R.marker.getLatLng(); setPoint(p.lat, p.lng, null, 'manual'); });
  } else R.marker.setLatLng([lat, lng]);
  if (src === 'device') R.map.setView([lat, lng], 17);
}
function locate() {
  const s = $('#gpsStatus');
  if (!navigator.geolocation) { s.textContent = 'Geolocation is unavailable. Tap the map to set the location.'; return; }
  s.textContent = 'Requesting location…';
  navigator.geolocation.getCurrentPosition(
    p => { setPoint(p.coords.latitude, p.coords.longitude, p.coords.accuracy, 'device'); s.textContent = 'Location captured from your device.'; },
    e => { s.textContent = (e.code === 1 ? 'Location permission denied. ' : 'Could not get your location. ') + 'Tap the map to set it manually.'; },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}
function enterReport() {
  if (!R.map) {
    R.map = L.map('pickMap').setView(CENTER, 13); tiles(R.map);
    R.map.on('click', e => setPoint(e.latlng.lat, e.latlng.lng, null, 'manual'));
    if (R.lat != null) setPoint(R.lat, R.lng, R.acc, R.src);
  }
  setTimeout(() => R.map.invalidateSize(), 60);
  if (R.lat == null) locate();
}
async function compress(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { try { bmp = await createImageBitmap(file); } catch { throw new Error('This image format is not supported by your browser. Use a JPEG or PNG photo.'); } }
  let scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), q = 0.82;
  const c = document.createElement('canvas');
  for (let i = 0; i < 12; i++) {
    c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (b && b.size <= 900 * 1024) { bmp.close?.(); return b; }
    if (q > 0.5) q -= 0.08; else scale *= 0.8;
  }
  throw new Error('Could not compress this photo below 1 MB. Try a different photo.');
}
$('#photo').addEventListener('change', async e => {
  const f = e.target.files[0], info = $('#photoInfo'), img = $('#photoPreview');
  R.blob = null; img.style.display = 'none'; info.textContent = '';
  if (!f) return;
  info.textContent = 'Compressing…';
  try {
    R.blob = await compress(f);
    img.src = URL.createObjectURL(R.blob); img.style.display = 'block';
    info.textContent = `Compressed ${kb(f.size)} → ${kb(R.blob.size)}`;
  } catch (err) { info.textContent = err.message; e.target.value = ''; }
});
$('#locBtn').addEventListener('click', locate);
$('#submitBtn').addEventListener('click', async () => {
  const m = $('#reportMessage'), btn = $('#submitBtn'), road = $('#road').value.trim();
  if (!R.blob) return note(m, 'Select a road photo first.', 1);
  if (!road) return note(m, 'Enter a road name or landmark.', 1);
  if (R.lat == null) return note(m, 'Location is missing. Tap “Use my location” or tap the map.', 1);
  const f = new FormData();
  f.append('photo', R.blob, 'road.jpg'); f.append('defect', $('#defect').value); f.append('road', road);
  f.append('lat', R.lat); f.append('lng', R.lng); f.append('source', R.src); f.append('notes', $('#notes').value.trim());
  if (R.acc) f.append('accuracy', R.acc);
  btn.disabled = true; btn.textContent = 'Submitting…';
  try {
    const d = await api('/api/reports', { method: 'POST', body: f });
    note(m, `<b>✓ Report submitted</b><div class="tiny">Report ID: ${esc(d.code)}<br>${esc(d.defect)} · ${esc(road)}<br>Photo stored: ${kb(d.photo_bytes)}</div>`);
    R.blob = null; $('#photo').value = ''; $('#photoPreview').style.display = 'none'; $('#photoInfo').textContent = '';
    $('#notes').value = ''; $('#road').value = '';
  } catch (err) { note(m, esc(err.message), 1); }
  finally { btn.disabled = false; btn.textContent = 'Submit report'; }
});

// ---------- map & clusters ----------
const M = { map: null, layer: null, clusters: [] };
function popup(c) {
  return `<b>${esc(c.road)}</b><div class="tiny">${c.count} open report${c.count === 1 ? '' : 's'} · score ${c.score}/100</div>` +
    c.reports.slice(0, 5).map(r => `<div class="popitem">${r.has_photo ? `<a href="/api/reports/${r.id}/photo" target="_blank" rel="noopener"><img class="thumb" loading="lazy" src="/api/reports/${r.id}/photo" alt="Report photo"></a>` : ''}<div><b>${esc(r.code)}</b> ${badge(r.level)}<div class="tiny">${esc(r.defect)} · ${esc(r.status)}</div></div></div>`).join('') +
    (c.count > 5 ? `<div class="tiny" style="margin-top:6px">+ ${c.count - 5} more</div>` : '');
}
async function loadMap() {
  if (!M.map) { M.map = L.map('bigMap').setView(CENTER, 13); tiles(M.map); M.layer = L.layerGroup().addTo(M.map); }
  setTimeout(() => M.map.invalidateSize(), 60);
  try {
    const { clusters } = await api('/api/map');
    M.clusters = clusters.filter(c => c.count > 1).sort((a, b) => b.count - a.count);
    M.layer.clearLayers();
    clusters.forEach(c => { c._m = L.marker([c.lat, c.lng], { icon: pin(c.level.toLowerCase(), c.count) }).bindPopup(popup(c), { maxWidth: 260 }).addTo(M.layer); });
    if (clusters.length) M.map.fitBounds(clusters.map(c => [c.lat, c.lng]), { padding: [40, 40], maxZoom: 16 });
    $('#clusterList').innerHTML = M.clusters.length ? M.clusters.map((c, i) =>
      `<div class="incident" data-i="${i}"><div class="row"><b>Cluster ${String.fromCharCode(65 + i % 26)}${i >= 26 ? Math.floor(i / 26) : ''} · ${esc(c.road)}</b><span class="tag">${c.count} reports</span></div><div class="tiny">${esc(c.defects.join(', '))} · Candidate duplicate group</div></div>`).join('')
      : '<p class="tiny">No duplicate clusters yet. Reports within about 60 m of each other are grouped here.</p>';
  } catch (e) { $('#clusterList').innerHTML = `<p class="tiny">${esc(e.message)}</p>`; }
}
$('#clusterList').addEventListener('click', e => {
  const el = e.target.closest('[data-i]'); if (!el) return;
  const c = M.clusters[+el.dataset.i];
  $('#bigMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
  M.map.flyTo([c.lat, c.lng], 18); c._m.openPopup();
});

// ---------- repair priority ----------
async function loadPriority() {
  try {
    const { clusters } = await api('/api/priority');
    $('#priorityList').innerHTML = clusters.length ? clusters.map((c, i) => {
      const f = c.factors;
      return `<div class="incident"><div class="row"><div><b>#${i + 1} · ${esc(c.road)}</b><div class="tiny">${esc(c.defects.join(', '))} · ${c.count} report${c.count === 1 ? '' : 's'}</div></div><div style="text-align:right"><strong style="font-size:22px">${c.score}</strong><div>${badge(c.level)}</div></div></div><div class="bar"><span style="width:${c.score}%"></span></div>
      <div class="tiny" style="margin-top:8px">Severity ${f.severity} · Traffic ${f.traffic} · Road ${f.road_importance} · Vulnerable ${f.vulnerable} · Evidence ${f.evidence}</div></div>`;
    }).join('') : '<p class="tiny">No open reports to rank.</p>';
  } catch (e) { $('#priorityList').innerHTML = `<p class="tiny">${esc(e.message)}</p>`; }
}

// ---------- admin ----------
const A = { reports: [] };
async function loadAdmin() {
  const on = !!tok();
  $('#adminLogin').classList.toggle('hidden', on); $('#adminPanel').classList.toggle('hidden', !on); $('#logoutBtn').classList.toggle('hidden', !on);
  if (!on) {
    try {
      const s = await api('/api/admin/status'); A.setup = !s.configured;
      $('#loginTitle').textContent = A.setup ? 'Create admin password' : 'Administrator login';
      $('#loginBtn').textContent = A.setup ? 'Create password & log in' : 'Log in';
      $('#setupHint').classList.toggle('hidden', !A.setup);
    } catch {}
    return;
  }
  try { A.reports = (await api('/api/admin/reports')).reports; renderAdmin($('#incidentSelect').value); }
  catch (e) { if (e.status === 401) { sessionStorage.removeItem('rw_admin'); loadAdmin(); } else note($('#adminMessage'), esc(e.message), 1); }
}
function renderAdmin(keep) {
  const sel = $('#incidentSelect');
  sel.innerHTML = A.reports.map(r => `<option value="${r.id}">${esc(r.code)} · ${esc(r.road)}</option>`).join('');
  if (keep && A.reports.some(r => String(r.id) === keep)) sel.value = keep;
  fillForm();
  $('#adminTable').innerHTML = A.reports.map(r => `<tr><td>${r.has_photo ? `<a href="/api/reports/${r.id}/photo" target="_blank" rel="noopener"><img class="thumb" loading="lazy" src="/api/reports/${r.id}/photo" alt=""></a>` : '–'}</td><td>${esc(r.code)}</td><td>${esc(r.road)}</td><td>${esc(r.defect)}</td><td>${esc(r.status)}</td><td><button class="btn danger small" data-del="${r.id}" type="button">Delete</button></td></tr>`).join('') || '<tr><td colspan="6" class="tiny">No reports yet.</td></tr>';
}
function fillForm() {
  const r = A.reports.find(x => String(x.id) === $('#incidentSelect').value);
  $('#adminDetail').innerHTML = r ? `${r.has_photo ? `<a href="/api/reports/${r.id}/photo" target="_blank" rel="noopener"><img class="thumb" src="/api/reports/${r.id}/photo" alt="Report photo"></a>` : ''}<div class="tiny">${esc(r.defect)} · ${esc(r.lat.toFixed(5))}, ${esc(r.lng.toFixed(5))}<br>${esc(r.notes || 'No notes')}</div>` : '';
  if (!r) return;
  $('#status').value = r.status; $('#severity').value = r.level; $('#traffic').value = r.traffic;
  $('#roadClass').value = r.road_class; $('#vulnerable').checked = r.near_vulnerable;
}
$('#incidentSelect').addEventListener('change', fillForm);
$('#loginBtn').addEventListener('click', async () => {
  try {
    const d = await api(A.setup ? '/api/admin/setup' : '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#adminPass').value }) });
    sessionStorage.setItem('rw_admin', d.token); $('#adminPass').value = ''; $('#loginMessage').innerHTML = ''; loadAdmin();
  } catch (e) { note($('#loginMessage'), esc(e.message), 1); }
});
$('#adminPass').addEventListener('keydown', e => { if (e.key === 'Enter') $('#loginBtn').click(); });
$('#logoutBtn').addEventListener('click', () => { sessionStorage.removeItem('rw_admin'); loadAdmin(); });
$('#saveBtn').addEventListener('click', async () => {
  const id = $('#incidentSelect').value; if (!id) return;
  try {
    await api('/api/admin/reports/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      status: $('#status').value, level: $('#severity').value, traffic: $('#traffic').value, road_class: $('#roadClass').value, near_vulnerable: $('#vulnerable').checked }) });
    note($('#adminMessage'), '<b>✓ Changes saved</b>'); loadAdmin();
  } catch (e) { note($('#adminMessage'), esc(e.message), 1); if (e.status === 401) loadAdmin(); }
});
$('#adminTable').addEventListener('click', async e => {
  const id = e.target.dataset.del; if (!id || !confirm('Delete this report and its photo permanently?')) return;
  try { await api('/api/admin/reports/' + id, { method: 'DELETE' }); loadAdmin(); }
  catch (err) { note($('#adminMessage'), esc(err.message), 1); }
});

go(location.hash.slice(1) || 'dashboard');
})();

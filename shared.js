'use strict';
const byId = (id) => document.getElementById(id);
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fmt = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d }));
const eur = (n) => fmt(n) + ' €';
const keys = {
  reviews: 'laveries-croisement-verifications-v1',
  osm: 'observatoire-laveries-reviews-v1',
  sites: 'laveries-opportunites-v2',
  legacy: 'laveries-opportunites-finance-v2',
  session: 'observatoire-session-v3',
  draft: 'observatoire-draft-v3',
};
function read(key, fallback = {}) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
let timerNotice;
function tell(s) {
  let n = byId('notice') || byId('backup-status');
  n.hidden = false;
  n.textContent = s;
  clearTimeout(timerNotice);
  timerNotice = setTimeout(() => {
    if (n.id === 'notice') n.hidden = true;
  }, 5500);
}
function store(key, obj) {
  try {
    localStorage.setItem(key, JSON.stringify(obj));
    return true;
  } catch {
    tell('Stockage local indisponible. Exportez les données avant de quitter.');
    return false;
  }
}
function fileSave(name, body, type = 'application/json') {
  const u = URL.createObjectURL(new Blob([body], { type })),
    a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}
function exportCSV(name, rows) {
  fileSave(
    name + '.csv',
    '\uFEFF' +
      rows
        .map((row) =>
          row
            .map((v) => {
              const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
              return '"' + (typeof v === 'string' && /^[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
            })
            .join(';'),
        )
        .join('\r\n') +
      '\r\n',
    'text/csv;charset=utf-8',
  );
}
function osmIds(p) {
  return (p.source_refs || []).filter((s) => s.source === 'osm').map((s) => s.id);
}
function reconcile(rows) {
  const reviews = read(keys.reviews),
    osm = read(keys.osm);
  for (const p of rows) {
    const ids = osmIds(p);
    if (ids.length !== 1 || p.possible_duplicates) continue;
    const id = ids[0],
      a = reviews[p.id],
      b = osm[id];
    if (!a && !b) continue;
    if (b && (!a || b.date > a.date)) reviews[p.id] = { ...a, ...b };
    else osm[id] = { status: a.status, date: a.date };
  }
  store(keys.reviews, reviews);
  store(keys.osm, osm);
  return reviews;
}
function mobileLabels() {
  document.querySelectorAll('table').forEach((t) => {
    const h = Array.from(t.querySelectorAll('thead th'), (e) => e.innerText || e.textContent);
    if (!h.length) return;
    t.querySelectorAll('tbody tr').forEach((tr) =>
      Array.from(tr.cells).forEach((td, i) => {
        if (!td.colSpan || td.colSpan === 1) td.dataset.title = h[i] || '';
      }),
    );
  });
}
function baseMap(m) {
  const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(m);
  let count = 0,
    loaded = false,
    fallback;
  layer.on('tileload', () => {
    loaded = true;
    if (fallback) m.removeLayer(fallback);
  });
  layer.on('tileerror', async () => {
    if (++count !== 3 || loaded) return;
    try {
      const g = await (await fetch('./data/iris-2022-contours.geojson')).json();
      if (!loaded) {
        fallback = L.geoJSON(g, {
          style: { weight: 0.7, color: '#90b0b4', fillOpacity: 0.07 },
          interactive: false,
          attribution: 'IGN / INSEE',
        })
          .addTo(m)
          .bringToBack();
        tell('Fond de rues indisponible. Affichage des contours de quartiers.');
      }
    } catch {
      tell('Fond indisponible. La liste reste accessible.');
    }
  });
}

'use strict';
const $ = byId,
  all = (s) => [...document.querySelectorAll(s)],
  val = (id) => $(id).value;
const mob = matchMedia('(max-width:850px)'),
  normalized = (s) =>
    String(s ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
const fx = 111320 * Math.cos((48.85 * Math.PI) / 180),
  fy = 111132;
const distance = (a, b) => Math.hypot((a.lon - b.lon) * fx, (a.lat - b.lat) * fy);
const position = (p) => [p.lat, p.lon],
  isPoint = (p) =>
    Number.isFinite(p?.lat) &&
    Number.isFinite(p?.lon) &&
    p.lat >= 48.35 &&
    p.lat <= 49.35 &&
    p.lon >= 1.6 &&
    p.lon <= 3.2;
const files = {};
function json(name) {
  if (!files[name])
    files[name] = fetch('./data/' + name)
      .then((r) => {
        if (!r.ok) throw Error('Données indisponibles (' + r.status + ')');
        return r.json();
      })
      .catch((e) => {
        delete files[name];
        throw e;
      });
  return files[name];
}
let towns = {},
  places = [],
  directory = [],
  osm = [],
  allSites = [],
  list = [],
  short = [],
  selected = null,
  loaded = false,
  cache = null,
  geometry,
  inspectId = '',
  reviews = {},
  osmReview = {},
  points = [],
  walk,
  walkVersion = 0,
  searchVersion = 0;
const session = read(keys.session),
  saved = read(keys.sites),
  filters = [
    'radius',
    'dept',
    'search',
    'evidence',
    'coverage',
    'small-share',
    'dedupe',
    'sort',
    'exclude-local',
    'show-competitors',
  ];
const state = () =>
  Object.fromEntries(filters.map((id) => [id, $(id).type === 'checkbox' ? $(id).checked : val(id)]));
const saveSession = () =>
  store(keys.session, {
    filters: state(),
    competitorPref,
    selected: selected?.id,
    point: selected?.manual ? selected : null,
    project: inspectId,
    center: map.getCenter(),
    zoom: map.getZoom(),
  });
const rad = () => +val('radius'),
  source = () => $('evidence').selectedOptions[0].textContent;
const map = L.map('map', { preferCanvas: true, zoomControl: false }).setView([48.855, 2.4], 11);
L.control.zoom({ position: 'topleft' }).addTo(map);
baseMap(map);
const areas = L.layerGroup().addTo(map),
  shops = L.layerGroup().addTo(map),
  focusLayer = L.layerGroup().addTo(map),
  temp = L.layerGroup().addTo(map);
let competitorPref = session.competitorPref ?? null;
const circleIcon = (n, cluster = false) =>
  L.divIcon({
    className: cluster ? 'pin cluster' : 'pin',
    html: String(n),
    iconSize: cluster ? [32, 26] : [28, 28],
  });
const nameOf = (p) => (p.manual ? p.name : p.commune + ' · ' + p.name);
const maps = (p) =>
  'https://www.google.com/maps/search/?api=1&query=' +
  encodeURIComponent(
    (p.name && !p.name.includes('nom absent') && !p.manual ? p.name + ' ' : '') +
      (p.address || p.lat + ',' + p.lon),
  );
function initGeo() {
  const rom = [
    '',
    'i',
    'ii',
    'iii',
    'iv',
    'v',
    'vi',
    'vii',
    'viii',
    'ix',
    'x',
    'xi',
    'xii',
    'xiii',
    'xiv',
    'xv',
    'xvi',
    'xvii',
    'xviii',
    'xix',
    'xx',
  ];
  for (let i = 1; i <= 20; i++) {
    const code = '751' + String(i).padStart(2, '0'),
      nom = 'Paris ' + i + (i === 1 ? 'er' : 'e');
    towns[code] = {
      code,
      nom,
      codesPostaux: [String(75000 + i), ...(i === 16 ? ['75116'] : [])],
      aliases: [
        nom,
        'paris ' + i,
        'paris ' + i + 'eme',
        'paris ' + rom[i],
        nom + ' arrondissement',
        i + 'e arrondissement',
        'paris ' + i + ' eme',
      ],
    };
  }
  for (const t of Object.values(towns))
    t.terms = [
      t.nom,
      t.nom + ' ' + t.code.slice(0, 2),
      t.code,
      ...(t.code === '75056' ? [] : t.codesPostaux),
      ...(t.aliases || []),
    ].map(normalized);
}
function townMatch(q) {
  q = normalized(q);
  return q && Object.values(towns).find((t) => t.terms.includes(q));
}
function match(p, q) {
  const t = townMatch(q),
    code = p.id.slice(0, 5);
  if (t) return t.code === '75056' ? code.startsWith('75') : code === t.code;
  return normalized([p.commune, p.name, p.id].join(' ')).includes(normalized(q));
}
window.locality = {
  match,
  townMatch,
  towns: () => towns,
  distance,
  focus: (p) => {
    $('search').value = '';
    $('dept').value = '';
    select(p.id || p);
  },
};
function filterCandidates(mode) {
  const dir = mode.startsWith('dir_');
  return (dir ? directory : osm).filter((p) => {
    if (!isPoint(p) || ($('exclude-local').checked && (dir ? reviews : osmReview)[p.id]?.status === 'excluded'))
      return false;
    if (mode === 'dir_all' || mode === 'all') return true;
    if (dir)
      return (
        !['probably_not_automatic', 'possibly_nonautomatic', 'uncertain_type', 'unclassified'].includes(
          p.quality,
        ) &&
        (mode === 'dir_plausible' || p.sources.length >= 2)
      );
    return p.quality === 'self_service_tagged' || (mode === 'plausible' && p.quality === 'possibly_automatic');
  });
}
const near = (p, r = rad(), arr = points) =>
  arr.filter((a) => Math.abs(p.lat - a.lat) * fy <= r && distance(p, a) <= r);
const denominators = {};
function score(p, count) {
  const d = p.catchments[rad()];
  if (
    !d ||
    d.coverage < Number(val('coverage')) ||
    d.small_pct == null ||
    d.renters_pct == null ||
    !Number.isFinite(d.homes)
  )
    return null;
  return (
    Math.round(
      10 *
        (0.38 * Math.min(100, (d.homes * 100) / denominators[rad()]) +
          0.25 * d.small_pct +
          0.22 * d.renters_pct +
          0.15 * Math.max(0, 100 - 16 * count)),
    ) / 10
  );
}
function calculate() {
  points = filterCandidates(val('evidence'));
  cache = places.map((p) => {
    const n = near(p).length;
    return { ...p, n, score: score(p, n), d: p.catchments[rad()] };
  });
  drawShops();
}
function drawShops() {
  if (competitorPref == null)
    $('show-competitors').checked = $('show-mobile').checked = !!selected || map.getZoom() >= 13;
  shops.clearLayers();
  if (!$('show-competitors').checked || !loaded) return;
  const groups = new Map(),
    zoom = map.getZoom();
  for (const a of points) {
    if (!map.getBounds().pad(0.15).contains(position(a))) continue;
    const pt = map.project(position(a)),
      id = zoom < 14 ? [Math.floor(pt.x / 52), Math.floor(pt.y / 52)].join(',') : a.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(a);
  }
  for (const g of groups.values()) {
    const a = g[0];
    if (g.length > 1) {
      const bounds = L.latLngBounds(g.map(position));
      L.marker(bounds.getCenter(), {
        icon: circleIcon(g.length, true),
        title: g.length + ' candidats',
        keyboard: false,
        zIndexOffset: -500,
      })
        .on('click', () => map.setView(bounds.getCenter(), Math.min(16, zoom + 2)))
        .addTo(shops);
    } else
      L.circleMarker(position(a), {
        radius: zoom < 14 ? 4 : 6,
        color: '#fff',
        weight: 1.6,
        fillColor: '#1666a6',
        fillOpacity: 0.94,
        bubblingMouseEvents: false,
      })
        .bindPopup(
          '<b>' +
            esc(a.name) +
            '</b><p>' +
            esc(a.address) +
            '</p><small>Activité à vérifier' +
            (a.ban ? ' · Adresse IGN' : '') +
            '</small><a target="_blank" rel="noopener" href="' +
            esc(maps(a)) +
            '">Google Maps ↗</a>',
        )
        .addTo(shops);
  }
}
function drawAreas() {
  areas.clearLayers();
  if (selected) return;
  const used = [];
  short.forEach((p, i) => {
    const px = map.project(position(p));
    if (used.some((u) => u.distanceTo(px) < 30)) return;
    used.push(px);
    L.marker(position(p), { icon: circleIcon(i + 1), title: nameOf(p), keyboard: false, zIndexOffset: 200 })
      .on('click', () => select(p.id))
      .addTo(areas);
  });
}
function rank(refit = false) {
  if (!loaded) return;
  if (!cache) calculate();
  const q = normalized(val('search')),
    t = townMatch(q),
    dep = val('dept'),
    sort = val('sort'),
    min = Number(val('dedupe'));
  list = cache.filter(
    (p) =>
      p.score != null &&
      (!dep || dep === p.department) &&
      p.d.small_pct >= Number(val('small-share')) &&
      (!q || (t ? (t.code === '75056' ? p.department === '75' : p.id.startsWith(t.code)) : p.text.includes(q))),
  );
  list.sort(
    (a, b) =>
      ({
        housing: b.d.homes - a.d.homes,
        small: b.d.small_pct - a.d.small_pct,
        renters: b.d.renters_pct - a.d.renters_pct,
        few: a.n - b.n,
      })[sort] || b.score - a.score,
  );
  short = [];
  for (const a of list) {
    if (!min || short.every((b) => distance(a, b) >= min)) short.push(a);
    if (short.length === 50) break;
  }
  const mode = $('evidence').selectedOptions[0].textContent;
  $('export-note').textContent =
    'Export des points · ' +
    (val('dept') || 'Tous les départements') +
    ' · ' +
    mode +
    ' · ' +
    fmt(points.filter((p) => !val('dept') || (p.dep || p.dept) === val('dept')).length) +
    ' points';
  $('rank-note').textContent = short.length
    ? short.length +
      ' secteurs sur ' +
      fmt(list.length) +
      ' quartiers éligibles · ' +
      fmt(rad()) +
      ' m. ' +
      mode +
      '.'
    : 'Aucun quartier éligible. Élargissez les filtres ou lancez une recherche d’adresse.';
  $('top-rows').innerHTML = short
    .map(
      (p, i) =>
        '<div class="sector"><button data-focus="' +
        p.id +
        '">' +
        (i + 1) +
        '. ' +
        esc(p.commune) +
        '<small>' +
        esc(p.name) +
        ' · ' +
        p.n +
        ' candidat' +
        (p.n > 1 ? 's' : '') +
        '</small></button><div><span class="score">' +
        fmt(p.score, 1) +
        '</span><button data-save="' +
        p.id +
        '">' +
        (saved[p.id] ? 'Ajouté ✓' : '+ Comparer') +
        '</button></div></div>',
    )
    .join('');
  $('download-csv').textContent = short.length + ' secteurs CSV';
  $('download-all').textContent = 'Tous les résultats (' + fmt(list.length) + ')';
  $('download-csv').disabled = $('download-all').disabled = !short.length;
  areas.clearLayers();
  drawAreas();
  if (refit && short.length) fit(short);
  if (selected && !selected.manual && !list.some((p) => p.id === selected.id)) clearSelection();
  else if (selected) detail();
  saveSession();
}
function padding() {
  return {
    paddingTopLeft: [32, 35],
    paddingBottomRight: [
      !mob.matches && !$('panel').hidden ? 400 : 30,
      mob.matches && selected ? Math.floor(map.getSize().y * 0.49) : 30,
    ],
    maxZoom: 15,
    animate: false,
  };
}
function fit(rows) {
  if (rows.length && map.getSize().x) map.fitBounds(L.latLngBounds(rows.map(position)), padding());
}
function center(p) {
  if (!p || !map.getSize().x) return;
  map.fitBounds(L.latLng(position(p)).toBounds(rad() * 2.35), padding());
}
function panel(on, details = false) {
  $('panel').hidden = !on;
  $('open-panel').hidden = on;
  $('panel').classList.toggle('sheet', details);
  $('panel').classList.remove('expanded');
  $('ranking').hidden = details;
  $('detail').hidden = !details;
  $('switch').textContent = on ? (details ? 'Agrandir' : 'Carte') : selected ? 'Fiche' : 'Liste';
  $('open-panel').textContent = selected ? 'Fiche du site' : 'Quartiers';
  $('panel').scrollTop = 0;
}
function clearWalk() {
  walkVersion++;
  if (walk) map.removeLayer(walk);
  walk = null;
  $('walk-status').textContent = 'Isochrones masqués.';
}
function clearSelection() {
  selected = null;
  focusLayer.clearLayers();
  clearWalk();
  panel(!mob.matches);
  drawAreas();
  drawShops();
  saveSession();
}
function select(id, pan = true) {
  let p = typeof id === 'string' ? places.find((x) => x.id === id) || saved[id]?.point : id;
  if (!p || !isPoint(p)) return;
  searchVersion++;
  $('suggestions').hidden = true;
  if (location.hash !== '#explorer') location.hash = 'explorer';
  clearWalk();
  selected = p;
  panel(true, true);
  detail();
  if (pan) center(p);
  saveSession();
  if (p.manual && !p.catchments) computeAddress(p);
}
function detail() {
  const p = selected;
  if (!p) return;
  areas.clearLayers();
  drawShops();
  const rivals = near(p).sort((a, b) => distance(a, p) - distance(b, p)),
    d = p.catchments?.[rad()],
    s = d ? score(p, rivals.length) : null;
  focusLayer.clearLayers();
  L.circle(position(p), {
    radius: rad(),
    color: '#c34c18',
    fillOpacity: 0.07,
    weight: 2,
    interactive: false,
  }).addTo(focusLayer);
  L.marker(position(p), {
    icon: L.divIcon({ className: '', html: '<div class="spot"></div>', iconSize: [18, 18] }),
    interactive: false,
    zIndexOffset: 900,
  }).addTo(focusLayer);
  const metric = (title, x) => '<div><small>' + title + '</small><strong>' + x + '</strong></div>';
  const rcounts = [300, 500, 1000].map((r) => near(p, r).length);
  const sensitivity = ['dir_multi', 'dir_plausible', 'dir_all'].map(
    (m) => near(p, rad(), filterCandidates(m)).length,
  );
  const indices = d ? sensitivity.map((n) => score(p, n)).filter((v) => v != null) : [];
  $('place-detail').innerHTML =
    '<p class="eyebrow">' +
    esc(p.manual ? 'Emplacement choisi' : p.commune + ' · IRIS ' + p.id) +
    '</p><h2>' +
    esc(p.name) +
    '</h2><p class="note">' +
    (p.manual ? p.lat.toFixed(5) + ' / ' + p.lon.toFixed(5) : 'Point représentatif du quartier') +
    ' · ' +
    fmt(rad()) +
    ' m</p><div class="metrics">' +
    metric('Candidats à vérifier', rivals.length) +
    metric('Indice indicatif', s == null ? '—' : fmt(s, 1) + '/100') +
    metric('Habitants estimés', fmt(d?.population)) +
    metric('Résidences principales estimées', fmt(d?.homes)) +
    '</div><p class="note">' +
    esc(source()) +
    '<br>300 / 500 / 1 000 m · <b>' +
    rcounts.join(' / ') +
    '</b> candidats</p>' +
    (d
      ? '<details><summary>Profil et sensibilité</summary><p>Petits logements ' +
        fmt(d.small_pct, 1) +
        ' % · Locataires ' +
        fmt(d.renters_pct, 1) +
        ' % · Couverture ' +
        fmt(d.coverage * 100, 1) +
        ' %.</p><p>Deux sources / plausibles / toutes les fiches · ' +
        sensitivity.join(' / ') +
        ' candidats. ' +
        (indices.length
          ? 'Indice de ' + fmt(Math.min(...indices), 1) + ' à ' + fmt(Math.max(...indices), 1) + '/100.'
          : '') +
        '</p><p class="note">Estimation surfacique INSEE, activité non contrôlée. Les zones en limite du périmètre peuvent être sous-estimées.</p></details>'
      : '<p class="note">' +
        (p.failed ? 'Démographie indisponible' : 'Estimation de la population en cours…') +
        '</p>') +
    '<p><a href="' +
    esc(maps({ ...p, manual: true })) +
    '" target="_blank" rel="noopener">Voir le lieu sur Google Maps ↗</a></p>';
  $('compete-list').innerHTML =
    '<p>' +
    rivals.length +
    ' candidat(s) dans le rayon · activité à vérifier.</p>' +
    rivals
      .map(
        (a) =>
          '<p><a href="' +
          esc(maps(a)) +
          '" target="_blank" rel="noopener">' +
          esc(a.name) +
          '</a> · ' +
          fmt(distance(a, p)) +
          ' m<small>' +
          esc(a.address) +
          ' · ' +
          esc((a.sources || ['OSM']).join(' + ')) +
          (a.ban ? ' · IGN/BAN' : '') +
          '</small><a href="https://www.google.com/maps/dir/?api=1&origin=' +
          position(p) +
          '&destination=' +
          position(a) +
          '&travelmode=walking" target="_blank" rel="noopener">À pied ↗</a></p>',
      )
      .join('');
  $('save-place').textContent = saved[p.id] ? 'Voir dans la comparaison →' : 'Ajouter à la comparaison';
}
function manual(lat, lon, name = 'Point sur la carte') {
  const p = { lat, lon, name, id: 'pt-' + lat.toFixed(6) + '-' + lon.toFixed(6), manual: true };
  if (!isPoint(p)) return tell('Choisissez un point à Paris ou en petite couronne.');
  $('search').value = '';
  $('dept').value = '';
  rank();
  select(p);
}
// Surface des intersections avec un polygone régulier à 80 côtés, comme le calcul de publication.
function area(poly) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    s += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(s) / 2;
}
function clipped(poly, r) {
  let v = poly,
    edge = Math.cos(Math.PI / 80) * r;
  for (let k = 0; k < 80 && v.length; k++) {
    const angle = (Math.PI * (2 * k + 1)) / 80,
      c = Math.cos(angle),
      s = Math.sin(angle),
      f = (a) => a[0] * c + a[1] * s - edge;
    let prev = v.at(-1),
      d = f(prev),
      out = [];
    for (const a of v) {
      const e = f(a);
      if (e <= 0 !== d <= 0) out.push(prev.map((x, i) => x + ((a[i] - x) * d) / (d - e)));
      if (e <= 0) out.push(a);
      prev = a;
      d = e;
    }
    v = out;
  }
  return area(v);
}
async function computeAddress(p) {
  try {
    if (!geometry) {
      const [geo, census] = await Promise.all([json('iris-2022-contours.geojson'), json('iris-2022.json')]);
      const lookup = new Map(census.rows.map((v) => [v.id, v]));
      geometry = geo.features.map((f) => {
        const g = f.geometry,
          base = lookup.get(f.properties.id),
          polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        const coords = polys.flat(2),
          xs = coords.map((a) => a[0]),
          ys = coords.map((a) => a[1]);
        return { base, polys, l: Math.min(...xs), r: Math.max(...xs), t: Math.max(...ys), b: Math.min(...ys) };
      });
    }
    const local = geometry.filter(
      (g) =>
        g.base &&
        g.l < p.lon + 1000 / fx &&
        g.r > p.lon - 1000 / fx &&
        g.b < p.lat + 1000 / fy &&
        g.t > p.lat - 1000 / fy,
    );
    p.catchments = {};
    for (const radius of [300, 500, 1000]) {
      let surface = 0,
        homes = 0,
        pop = 0,
        small = 0,
        rent = 0,
        sh = 0,
        rh = 0;
      for (const g of local) {
        let A = 0,
          B = 0;
        for (const poly of g.polys)
          poly.forEach((ring, i) => {
            const a = ring.map(([x, y]) => [(x - p.lon) * fx, (y - p.lat) * fy]),
              w = i === 0 ? 1 : -1;
            A += area(a) * w;
            B += clipped(a, radius) * w;
          });
        if (A < 100 || B <= 0) continue;
        const q = B / A,
          b = g.base,
          h = b.homes * q;
        surface += B;
        homes += h;
        pop += b.population * q;
        if (b.small_pct != null) {
          small += b.small_pct * h;
          sh += h;
        }
        if (b.renters_pct != null) {
          rent += b.renters_pct * h;
          rh += h;
        }
      }
      p.catchments[radius] = {
        population: surface ? Math.round(pop) : null,
        homes: surface ? Math.round(homes) : null,
        coverage: Math.min(1, surface / (Math.PI * radius ** 2)),
        small_pct: sh ? small / sh : null,
        renters_pct: rh ? rent / rh : null,
      };
    }
  } catch {
    p.failed = true;
  }
  if (saved[p.id]) {
    saved[p.id].point = p;
    store(keys.sites, saved);
    compare();
  }
  if (selected === p) {
    detail();
    saveSession();
  }
}
function suggest() {
  const q = normalized(val('search'));
  $('suggestions').replaceChildren();
  $('suggestions').hidden = !q;
  if (!q) return;
  const t = townMatch(q),
    options = Object.values(towns)
      .filter((a) => a.terms.some((v) => v.startsWith(q)))
      .sort((a, b) => (b === t) - (a === t))
      .slice(0, 5);
  $('suggestions').innerHTML =
    options
      .map(
        (a) =>
          '<button type="button" data-town="' +
          a.code +
          '">' +
          esc(a.nom) +
          ' (' +
          a.code.slice(0, 2) +
          ')</button>',
      )
      .join('') +
    short
      .slice(0, 3)
      .map((p) => '<button type="button" data-focus="' + p.id + '">' + esc(nameOf(p)) + '</button>')
      .join('') +
    '<button type="submit">Rechercher cette adresse →</button>';
}
function chooseTown(t) {
  searchVersion++;
  $('suggestions').hidden = true;
  $('search').value = t.nom;
  $('dept').value = t.code.slice(0, 2);
  clearSelection();
  rank(true);
  if (!short.length && t.lat) map.setView(position(t), 14);
  if (mob.matches) tell($('rank-note').textContent);
}
async function address(e) {
  e.preventDefault();
  const q = val('search').trim(),
    town = townMatch(q);
  $('suggestions').hidden = true;
  if (town) return chooseTown(town);
  if (!q) return reset();
  if (short.length && short.some((p) => normalized(p.name) === normalized(q) || p.id === q))
    return select(short[0].id);
  const seq = ++searchVersion;
  try {
    const res = await fetch(
      'https://data.geopf.fr/geocodage/search?q=' + encodeURIComponent(q) + '&limit=10&index=address',
      { signal: AbortSignal.timeout(10000) },
    );
    if (!res.ok) throw Error();
    const data = await res.json();
    if (seq !== searchVersion) return;
    allSites = data.features.filter((f) => /^(75|92|93|94)/.test(f.properties.postcode || f.properties.citycode));
    if (!allSites.length) return tell('Aucune adresse dans le périmètre. Précisez la commune ou le code postal.');
    if (allSites.length === 1 && allSites[0].properties.type === 'housenumber') return pickAddress(0);
    $('suggestions').hidden = false;
    $('suggestions').innerHTML = allSites
      .map(
        (a, i) =>
          '<button type="button" data-address="' +
          i +
          '">' +
          esc(a.properties.label) +
          (a.properties.type === 'housenumber' ? '' : ' · position approximative') +
          '</button>',
      )
      .join('');
  } catch {
    if (seq === searchVersion) tell('Recherche IGN indisponible. Choisissez un quartier ou cliquez sur la carte.');
  }
}
function pickAddress(i) {
  const a = allSites[i],
    c = a.geometry.coordinates;
  manual(c[1], c[0], a.properties.label + (a.properties.type === 'housenumber' ? '' : ' (approx.)'));
}
function reset() {
  searchVersion++;
  for (const id of filters) {
    const e = $(id);
    if (e.tagName === 'SELECT')
      e.selectedIndex = Math.max(
        0,
        [...e.options].findIndex((x) => x.defaultSelected),
      );
    else if (e.type === 'checkbox') e.checked = true;
    else e.value = '';
  }
  competitorPref = null;
  $('show-mobile').checked = false;
  cache = null;
  clearSelection();
  rank();
  map.setView([48.855, mob.matches ? 2.35 : 2.41], mob.matches ? 10 : 11);
  $('filter-panel').close();
  $('suggestions').hidden = true;
  temp.clearLayers();
}
function legacyInputs() {
  const a = read(keys.legacy),
    v = { ...finance.defaults };
  for (const [k, id] of Object.entries({
    price: 'price',
    debt: 'debt-share',
    interest: 'rate',
    years: 'years',
    services: 'services',
  }))
    if (Number.isFinite(+a[k]) && a[k] !== '') v['f-' + id] = a[k];
  if (a.investment != null) {
    v['f-mode'] = 'simple';
    for (const k of ['investment', 'fixed', 'variable']) if (a[k] != null) v['f-' + k] = a[k];
  }
  return v;
}
const ids = () => Object.keys(saved),
  place = (id) => places.find((p) => p.id === id) || saved[id]?.point;
function rawOf(id) {
  const s = saved[id];
  return s
    ? { ...finance.defaults, ...(s.raw || legacyInputs()), 'f-rent': s.rent, 'f-cycles': s.cycles }
    : read(keys.draft, finance.defaults);
}
function add(p) {
  if (!p || saved[p.id]) return;
  if (ids().length >= 6) return tell('Six sites maximum. Retirez un site depuis Comparer.');
  const raw = read(keys.draft, finance.defaults);
  saved[p.id] = { rent: +raw['f-rent'], cycles: +raw['f-cycles'], raw, ...(p.manual ? { point: p } : {}) };
  inspectId = p.id;
  store(keys.sites, saved);
  compare();
  rank();
  tell('Site ajouté à la comparaison');
}
function persist() {
  store(keys.sites, saved);
  compare();
  if (selected) detail();
  saveSession();
}
function compare() {
  const n = ids().length;
  $('badge').textContent = n;
  $('badge').hidden = !n;
  $('compare-info').textContent = n
    ? n + ' / 6 sites · ' + fmt(rad()) + ' m · ' + source() + ' · Activité non vérifiée.'
    : 'Sélectionnez un ou plusieurs quartiers ou une adresse dans Explorer.';
  $('comparison-rows').innerHTML = ids()
    .map((id) => {
      const p = place(id),
        site = saved[id],
        f = finance.model(rawOf(id)),
        s = f.scen;
      const k = esc(id);
      if (!p)
        return (
          '<article class="site">Secteur absent du dernier millésime · ' +
          k +
          ' <button data-remove="' +
          k +
          '">Retirer</button></article>'
        );
      const num = near(p).length;
      return (
        '<article class="site"><div class="row"><h2>' +
        esc(nameOf(p)) +
        '</h2><button data-remove="' +
        k +
        '">Retirer</button></div><p>' +
        num +
        ' candidat(s) · ' +
        fmt(p.catchments?.[rad()]?.population) +
        ' habitants estimés · ' +
        fmt(rad()) +
        ' m</p><div class="fields"><label>Loyer HT (€ / mois)<input required type="number" step="any" min="0" max="10000000000" data-rent="' +
        k +
        '" value="' +
        esc(site.rent) +
        '"></label><label>Cycles / jour<input required type="number" min="0" step="any" max="10000000000" data-cycles="' +
        k +
        '" value="' +
        esc(site.cycles) +
        '"></label></div><div class="flows">' +
        [
          ['CA lavage', eur(s[1].ca)],
          ...s.map((o) => [o.name, eur(o.afterDebt)]),
          ['Seuil / jour', fmt(f.breakeven, 1)],
        ]
          .map(
            ([label, v]) =>
              '<div class="' +
              (label === 'Central' ? 'central' : '') +
              '"><small>' +
              label +
              '</small><strong>' +
              v +
              '</strong></div>',
          )
          .join('') +
        '</div><p class="note">' +
        eur(f.capex) +
        ' investis · ' +
        eur(f.loan) +
        ' de prêt / mois · ' +
        fmt(f.unitVar, 3) +
        ' € de coût variable / cycle</p><div class="actions"><button data-sim="' +
        k +
        '" class="primary">Simuler ce site</button><button data-return="' +
        k +
        '">Revoir sur la carte</button></div></article>'
      );
    })
    .join('');
  for (const k of ['export-comparison', 'print-comparison', 'clear-comparison']) $(k).disabled = !n;
  saveSession();
}
function simulate(id) {
  inspectId = saved[id] ? id : '';
  $('apply-common').hidden = !inspectId || ids().length < 2;
  $('project').innerHTML =
    '<option value="">Simulation libre · valeurs pour les prochains sites</option>' +
    ids()
      .map((id) => '<option value="' + esc(id) + '">' + esc(place(id) ? nameOf(place(id)) : id) + '</option>')
      .join('');
  $('project').value = inspectId;
  finance.apply(rawOf(inspectId));
  finance.refresh();
  saveSession();
}
window.onFinance = (raw) => {
  if (inspectId && saved[inspectId]) {
    Object.assign(saved[inspectId], { raw, rent: +raw['f-rent'], cycles: +raw['f-cycles'] });
    store(keys.sites, saved);
  } else store(keys.draft, raw);
};
$('apply-common').onclick = () => {
  if (
    !finance.valid() ||
    !inspectId ||
    !confirm(
      'Remplacer les hypothèses des autres sites ? Le loyer et la fréquentation de chaque site seront conservés.',
    )
  )
    return;
  for (const id of ids()) saved[id].raw = finance.snapshot();
  store(keys.sites, saved);
  tell('Hypothèses communes enregistrées.');
};
$('project').onchange = () => simulate(val('project'));
$('comparison-rows').onchange = (e) => {
  const a = e.target,
    id = a.dataset.rent || a.dataset.cycles;
  if (!saved[id]) return;
  if (!a.checkValidity()) {
    a.reportValidity();
    a.value = saved[id][a.dataset.rent ? 'rent' : 'cycles'];
    return;
  }
  const key = a.dataset.rent ? 'rent' : 'cycles';
  saved[id][key] = +a.value;
  persist();
};
function exportRows(rows, name, withMoney = false) {
  const cols = [
    'identifiant',
    'site',
    'latitude',
    'longitude',
    'rayon_m',
    'source',
    'candidats_non_verifies',
    'population_estimee',
    'logements_estimes',
    'petits_pct',
    'locataires_pct',
    'couverture_pct',
    'indice',
    'exclusions_locales',
    'ids_candidats',
    'millesime_insee',
  ];
  if (withMoney)
    cols.push(
      'CA_lavage',
      'flux_prudent',
      'flux_central',
      'flux_dynamique',
      'seuil',
      'investissement',
      'mensualite',
      ...Object.keys(finance.defaults),
    );
  exportCSV(name, [
    cols,
    ...rows.filter(Boolean).map((p) => {
      const d = p.catchments?.[rad()],
        c = near(p),
        row = [
          p.id,
          nameOf(p),
          p.lat,
          p.lon,
          rad(),
          source(),
          c.length,
          d?.population,
          d?.homes,
          d?.small_pct,
          d?.renters_pct,
          d ? Math.round(d.coverage * 100) : null,
          d ? score(p, c.length) : null,
          $('exclude-local').checked ? 'oui' : 'non',
          c.map((v) => v.id).join('|'),
          2022,
        ];
      if (withMoney) {
        const raw = rawOf(p.id),
          f = finance.model(raw);
        row.push(
          f.scen[1].ca,
          ...f.scen.map((x) => x.afterDebt),
          f.breakeven,
          f.capex,
          f.loan,
          ...Object.keys(finance.defaults).map((k) => raw[k]),
        );
      }
      return row;
    }),
  ]);
}
async function walkTime() {
  if (!selected) return;
  const seq = ++walkVersion,
    p = selected;
  $('walk-status').textContent = 'Calcul des trajets à pied…';
  try {
    const req = {
      locations: [{ lat: p.lat, lon: p.lon }],
      costing: 'pedestrian',
      contours: [5, 10, 15].map((time) => ({ time })),
      polygons: true,
      denoise: 0.15,
      generalize: 20,
    };
    const res = await fetch(
      'https://valhalla1.openstreetmap.de/isochrone?json=' + encodeURIComponent(JSON.stringify(req)),
      { signal: AbortSignal.timeout(13000) },
    );
    const geo = await res.json();
    if (seq !== walkVersion) return;
    if (!res.ok || !geo.features?.length) throw Error();
    if (walk) map.removeLayer(walk);
    walk = L.geoJSON(geo, {
      interactive: false,
      style: (f) => ({
        color: { 5: '#077554', 10: '#1c66bc', 15: '#bc5922' }[f.properties.contour] || '#17639a',
        weight: 2,
        fillOpacity: 0.08,
      }),
    }).addTo(map);
    map.fitBounds(walk.getBounds(), padding());
    $('walk-status').textContent =
      '5 min en vert, 10 en bleu, 15 en orange via Valhalla. Ces contours ne modifient pas le classement.';
  } catch {
    if (seq === walkVersion)
      $('walk-status').textContent = 'Trajets piétons indisponibles. Le cercle reste à vol d’oiseau.';
  }
}
const oldRoutes = {
  '#financial-detailed': 'simuler',
  '#comparison-panel': 'comparer',
  '#rank-dashboard': 'donnees',
  '#osm-inventory': 'donnees',
  '#sirene-census': 'donnees',
  '#observatory': 'donnees',
};
function route() {
  const key =
    oldRoutes[location.hash] ||
    ['explorer', 'comparer', 'simuler', 'donnees'].find((id) => location.hash === '#' + id) ||
    'explorer';
  all('.view').forEach((e) => (e.hidden = e.id !== key));
  all('[data-nav]').forEach((a) =>
    a.dataset.nav === key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'),
  );
  document.title =
    document.querySelector('[data-nav="' + key + '"]').firstChild.nextSibling.textContent +
    ' · Observatoire des laveries';
  if (key === 'explorer') {
    map.invalidateSize();
    if (selected) center(selected);
    else if (!mob.matches && !$('panel').hidden) drawAreas();
  }
  if (key === 'comparer' && loaded) compare();
  if (key === 'donnees') window.updateCommune?.();
  if (key === 'simuler') simulate(inspectId);
  window.scrollTo(0, 0);
  if (key === 'donnees' && oldRoutes[location.hash] && loaded) tool(location.hash.slice(1));
}
let toolsReady;
async function tool(id) {
  try {
    if (id !== 'backup') {
      toolsReady ??= (async () => {
        const r = await fetch('./tools.html');
        if (!r.ok) throw Error();
        $('tools').innerHTML = await r.text();
        for (const path of ['observatoire.js', 'analytics.js', 'import.js'])
          await new Promise((ok, no) => {
            const s = document.createElement('script');
            s.src = './' + path;
            s.onload = ok;
            s.onerror = no;
            document.body.appendChild(s);
          });
      })();
      await toolsReady;
    }
    all('.tool').forEach((e) => (e.hidden = e.id !== id));
    $(id).scrollIntoView({ block: 'start' });
    mobileLabels();
  } catch {
    toolsReady = null;
    tell('Module indisponible. Réessayez après actualisation.');
  }
}
window.tempLayer = (data) => {
  temp.clearLayers();
  for (const a of data.filter(isPoint))
    L.circleMarker(position(a), { radius: 6, color: '#8a4c99' })
      .bindPopup(esc(a.name) + ' · ' + esc(a.address))
      .addTo(temp);
  competitorPref = $('show-competitors').checked = $('show-mobile').checked = false;
  drawShops();
  location.hash = 'explorer';
  setTimeout(() => {
    fit(data.filter(isPoint));
    tell('Points temporaires en violet. Vue d’ensemble pour revenir aux sources officielles.');
  }, 100);
};
$('save-all').onclick = () => {
  saveSession();
  fileSave(
    'observatoire-projets.json',
    JSON.stringify(
      {
        schema: 'observatoire-v3',
        data: Object.fromEntries(
          Object.values(keys)
            .filter((k) => localStorage.getItem(k))
            .map((k) => [k, read(k)]),
        ),
      },
      null,
      2,
    ),
  );
};
$('restore-all').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const old = Object.values(keys).map((k) => [k, localStorage.getItem(k)]);
  try {
    if (file.size > 5000000) throw Error();
    const { schema, data } = JSON.parse(await file.text());
    if (
      schema !== 'observatoire-v3' ||
      !data ||
      !data[keys.session]?.filters ||
      Object.keys(data).some(
        (k) =>
          !Object.values(keys).includes(k) || !data[k] || typeof data[k] !== 'object' || Array.isArray(data[k]),
      )
    )
      throw Error();
    const incoming = data[keys.sites] || {};
    const restored = data[keys.session];
    if (
      restored.point &&
      (!isPoint(restored.point) || !restored.point.manual || typeof restored.point.name !== 'string')
    )
      throw Error();
    for (const group of [keys.reviews, keys.osm])
      for (const entry of Object.values(data[group] || {})) {
        if (
          !entry ||
          typeof entry !== 'object' ||
          !['pending', 'confirmed', 'excluded', 'google_seen'].includes(entry.status ?? 'pending')
        )
          throw Error();
      }
    if (Object.keys(incoming).length > 6) throw Error();
    for (const [id, v] of Object.entries(incoming)) {
      if (
        !places.some((p) => p.id === id) &&
        !(/^pt-[0-9.]+-[0-9.]+$/.test(id) && isPoint(v.point) && id === v.point.id && v.point.manual)
      )
        throw Error();
      finance.apply({ ...v.raw, 'f-rent': v.rent, 'f-cycles': v.cycles });
      if (!finance.valid()) throw Error();
    }
    if (data[keys.draft]) {
      finance.apply(data[keys.draft]);
      if (!finance.valid()) throw Error();
    }
    if (!confirm('Remplacer les projets et contrôles de ce navigateur par la sauvegarde ?')) return;
    try {
      for (const k of Object.values(keys))
        if (data[k]) localStorage.setItem(k, JSON.stringify(data[k]));
        else localStorage.removeItem(k);
    } catch (err) {
      for (const [k, v] of old)
        if (v !== null) localStorage.setItem(k, v);
        else localStorage.removeItem(k);
      throw err;
    }
    location.replace('./#explorer');
    location.reload();
  } catch {
    $('restore-info').textContent = 'Format incompatible, projet invalide ou espace local insuffisant.';
  } finally {
    e.target.value = '';
  }
};
document.addEventListener('click', (e) => {
  const a = e.target.closest('button');
  if (!e.target.closest('#find') || a) $('suggestions').hidden = true;
  if (!a) return;
  const d = a.dataset;
  if (d.close !== undefined) $('filter-panel').close();
  if (!loaded) {
    if (d.tab) tell('Chargement des données en cours…');
    return;
  }
  if (d.tab) tool(d.tab);
  if (d.town) chooseTown(towns[d.town]);
  if (d.address != null) pickAddress(d.address);
  if (d.focus) {
    select(d.focus);
    $('panel').focus({ preventScroll: true });
  }
  if (d.save) saved[d.save] ? (location.hash = 'comparer') : add(place(d.save));
  if (d.remove) {
    delete saved[d.remove];
    persist();
    rank();
  }
  if (d.sim) {
    simulate(d.sim);
    location.hash = 'simuler';
  }
  if (d.return) {
    $('search').value = '';
    $('dept').value = '';
    $('small-share').value = '0';
    $('coverage').value = '0.8';
    rank();
    select(d.return);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('suggestions').hidden) {
    e.preventDefault();
    $('suggestions').hidden = true;
  }
});
$('find').onsubmit = address;
$('search').oninput = () => {
  searchVersion++;
  if (selected) clearSelection();
  rank();
  suggest();
};
$('search').onsearch = () => {
  if (!val('search')) reset();
};
$('filters').onclick = () => $('filter-panel').showModal();
$('show-mobile').onchange = () => {
  competitorPref = $('show-competitors').checked = $('show-mobile').checked;
  drawShops();
  saveSession();
};
$('show-competitors').onchange = () => {
  competitorPref = $('show-mobile').checked = $('show-competitors').checked;
  drawShops();
  saveSession();
};
for (const id of filters.filter((k) => !['show-competitors', 'search'].includes(k)))
  $(id).onchange = () => {
    if (['radius', 'evidence', 'exclude-local', 'coverage'].includes(id)) cache = null;
    if (id === 'dept') {
      $('search').value = '';
      clearSelection();
    }
    rank(id === 'dept');
    if (selected) center(selected);
    compare();
  };
$('reset-filters').onclick = $('home-map').onclick = reset;
$('back').onclick = () => {
  clearSelection();
  panel(true);
  fit(short);
};
$('hide').onclick = $('collapse').onclick = () => panel(false, !!selected);
$('open-panel').onclick = () => panel(true, !!selected);
$('switch').onclick = () => {
  if (selected && !$('panel').hidden && !$('panel').classList.contains('expanded')) {
    $('panel').classList.add('expanded');
    $('switch').textContent = 'Carte';
  } else panel($('panel').hidden, !!selected);
};
mob.onchange = () => panel(!mob.matches || !!selected, !!selected);
$('save-place').onclick = () => {
  if (selected) saved[selected.id] ? (location.hash = 'comparer') : add(selected);
};
$('clear-comparison').onclick = () => {
  if (confirm('Retirer tous les sites du comparateur ?')) {
    ids().forEach((k) => delete saved[k]);
    persist();
    rank();
  }
};
$('print-report').onclick = $('print-comparison').onclick = () => window.print();
$('walk-clear').onclick = clearWalk;
$('walk-iso').onclick = walkTime;
$('download-csv').onclick = () => exportRows(short, 'secteurs-affiches');
$('download-all').onclick = () => exportRows(list, 'tous-les-quartiers');
$('site-csv').onclick = () => exportRows([selected], 'analyse-du-site');
$('export-comparison').onclick = () => exportRows(ids().map(place), 'comparatif-laveries', true);
$('export').onclick = () =>
  exportCSV('points-filtres', [
    ['Nom', 'Adresse', 'Dép.', 'Latitude', 'Longitude', 'Source', 'Contrôle'],
    ...points
      .filter((p) => !val('dept') || (p.dep || p.dept) === val('dept'))
      .map((p) => [
        p.name,
        p.address,
        p.dep || p.dept,
        p.lat,
        p.lon,
        (p.sources || ['OSM']).join('+'),
        (reviews[p.id] || osmReview[p.id])?.status || 'non vérifié',
      ]),
  ]);
map.on('click', (e) => {
  if (loaded) manual(e.latlng.lat, e.latlng.lng);
});
map.on('moveend', () => {
  if (loaded) {
    drawShops();
    drawAreas();
    saveSession();
  }
});
window.addEventListener('hashchange', route);
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
window.refreshChecks = () => {
  reviews = reconcile(directory);
  osmReview = read(keys.osm);
  cache = null;
  rank();
  compare();
};
async function start() {
  panel(!mob.matches);
  $('export').disabled = true;
  const [a, b, c, g, t] = await Promise.all(
    [
      'opportunities.json',
      'annuaire-croise.json',
      'laveries-osm.json',
      'geocoded-addresses.json',
      'communes.json',
    ].map(json),
  );
  if (!a.rows?.length || !b.rows?.length || !c.rows?.length) throw Error('Données géographiques incomplètes');
  towns = t;
  initGeo();
  osm = c.rows;
  const ban = new Map(
    g.directory_generated_at === b.generated_at && g.address_only_not_business_verification
      ? g.rows.filter((p) => p.precision === 'BAN_housenumber_address_not_business').map((p) => [p.id, p])
      : [],
  );
  directory = b.rows.map((p) => {
    const x = p.lat == null ? ban.get(p.id) : null;
    return x ? { ...p, lat: x.lat, lon: x.lon, ban: true } : p;
  });
  reviews = reconcile(directory);
  osmReview = read(keys.osm);
  places = a.rows.map((p) => {
    const commune = towns[p.id.slice(0, 5)]?.nom || p.commune;
    return { ...p, commune, text: normalized([commune, p.name, p.id].join(' ')) };
  });
  for (const r of [300, 500, 1000]) {
    const v = places
      .map((p) => p.catchments[r].homes)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    denominators[r] = v[Math.round(0.9 * (v.length - 1))] || 1;
  }
  $('sources').textContent =
    fmt(places.length) +
    ' quartiers INSEE · ' +
    fmt(directory.length) +
    ' fiches candidates dont ' +
    fmt(directory.filter(isPoint).length) +
    ' positionnées · ' +
    fmt(osm.length) +
    ' points OSM. Annuaires du ' +
    b.generated_at.slice(0, 10) +
    ' · Calculs du ' +
    a.generated_at.slice(0, 10) +
    '.';
  for (const id of filters) {
    const x = session.filters?.[id],
      e = $(id);
    if (x == null) continue;
    if (e.type === 'checkbox') e.checked = !!x;
    else if (e.tagName !== 'SELECT' || [...e.options].some((o) => o.value === x)) e.value = x;
  }
  $('show-mobile').checked = $('show-competitors').checked;
  inspectId = typeof session.project === 'string' && Object.hasOwn(saved, session.project) ? session.project : '';
  if (isPoint({ lat: session.center?.lat, lon: session.center?.lng }) && Number.isFinite(session.zoom))
    map.setView(session.center, session.zoom);
  else if (mob.matches) map.setView([48.855, 2.35], 10);
  loaded = true;
  $('export').disabled = false;
  rank();
  compare();
  const current = place(session.selected) || session.point;
  if (isPoint(current)) {
    selected = current;
    panel(true, true);
    detail();
    center(selected);
    if (selected.manual && !selected.catchments) computeAddress(selected);
  }
  if (!location.hash && mob.matches && !current) panel(false);
  route();
  if (read(keys.legacy, null) && !read(keys.draft, null))
    $('sources').textContent +=
      ' Les anciennes hypothèses simplifiées sont conservées dans la sauvegarde. Contrôlez leur répartition dans Simuler.';
}
start().catch((e) => {
  console.error(e);
  $('rank-note').textContent = 'Chargement interrompu. Actualisez la page.';
  tell('Impossible de charger toutes les données. Réessayez dans quelques instants.');
});

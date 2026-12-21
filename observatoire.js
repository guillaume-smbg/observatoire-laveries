/* Observatoire — données publiques et analyses indicatives, sans secrets */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const safe = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const num = (x) =>
    x === null || x === undefined || String(x).trim() === ''
      ? null
      : Number.isFinite(Number(x))
        ? Number(x)
        : null;
  let communes = [],
    cells = [],
    candidate = null;
  const status = (s) => {
    $('data-status').textContent = s;
  };
  const distance = locality.distance;
  function getPoints() {
    return osm.filter((p) => osmReview[p.id]?.status !== 'excluded');
  }
  function coord() {
    return selected || null;
  }
  function competitorCounts(pt) {
    const d = getPoints().map((p) => distance(pt, p));
    return [300, 500, 1000].map((r) => d.filter((v) => v <= r).length);
  }
  function fmt(n) {
    return Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 0 });
  }
  function download(filename, content, mime) {
    const u = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = u;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
  function csv(rows) {
    return (
      '\ufeff' +
      rows.map((row) => row.map((x) => '"' + String(x ?? '').replace(/"/g, '""') + '"').join(';')).join('\r\n')
    );
  }
  async function fetchCommunes() {
    status('Chargement des populations communales officielles…');
    const departments = ['75', '92', '93', '94'];
    const batches = await Promise.allSettled(
      departments.map(async (d) => {
        const url =
          'https://geo.api.gouv.fr/departements/' +
          d +
          '/communes?fields=nom,code,population,centre&format=geojson&geometry=centre';
        const r = await fetch(url);
        if (!r.ok) throw Error(d + ' HTTP ' + r.status);
        const j = await r.json();
        return (j.features || [])
          .map((f) => ({
            code: f.properties?.code,
            nom: f.properties?.nom,
            population: num(f.properties?.population),
            department: d,
            lat: f.geometry?.coordinates?.[1],
            lon: f.geometry?.coordinates?.[0],
          }))
          .filter((x) => x.code && x.population !== null && Number.isFinite(x.lat) && Number.isFinite(x.lon));
      }),
    );
    communes = batches.flatMap((x) => (x.status === 'fulfilled' ? x.value : []));
    const errors = batches.map((x, i) => (x.status === 'rejected' ? departments[i] : null)).filter(Boolean);
    status(
      communes.length +
        ' communes chargées depuis geo.api.gouv.fr' +
        (errors.length ? ' ; échec : ' + errors.join(', ') : '') +
        '. Population communale, pas population à 500 m.',
    );
    renderCommunes();
  }
  let full = false;
  const toggle = document.createElement('button');
  toggle.textContent = 'Toutes les communes';
  $('commune-results').closest('.table-wrap').after(toggle);
  toggle.onclick = () => {
    full = !full;
    toggle.textContent = full ? 'Réduire la liste' : 'Toutes les communes';
    renderCommunes();
  };
  function renderCommunes() {
    const pts = getPoints();
    const rows = communes.map((c) => {
      const counts = competitorCounts(c);
      return {
        ...c,
        near500: counts[1],
        near1000: counts[2],
        ratio: pts.length ? (counts[2] / Math.max(c.population, 1)) * 10000 : null,
      };
    });
    const filter = $('municipality-filter').value.toLowerCase();
    const chosen = rows
      .filter(
        (c) => !filter || (c.nom || '').toLowerCase().includes(filter) || (c.department || '').includes(filter),
      )
      .sort((a, b) => {
        const sort = $('municipality-sort').value;
        return sort === 'competition'
          ? a.near1000 - b.near1000
          : sort === 'name'
            ? a.nom.localeCompare(b.nom)
            : b.population - a.population;
      })
      .slice(0, full ? communes.length : 5);
    $('commune-results').innerHTML =
      chosen
        .map(
          (c) =>
            '<tr><td><button type="button" class="tiny" data-commune="' +
            safe(c.code) +
            '">' +
            safe(c.nom) +
            '</button></td><td>' +
            c.department +
            '</td><td>' +
            fmt(c.population) +
            '</td><td>' +
            (pts.length ? c.near1000 : '—') +
            '</td></tr>',
        )
        .join('') || '<tr><td colspan="4">Aucune donnée disponible.</td></tr>';
    document.querySelectorAll('[data-commune]').forEach(
      (b) =>
        (b.onclick = () => {
          const c = communes.find((x) => x.code === b.dataset.commune);
          if (!c) return;
          manual(c.lat, c.lon, 'Centre de ' + c.nom);
          renderSite();
        }),
    );
  }
  function renderSite() {
    const p = coord();
    if (!p) {
      $('site-results').textContent = 'Cliquez sur la carte ou sélectionnez une commune.';
      return;
    }
    const counts = competitorCounts(p),
      near = communes.filter((c) => distance(p, c) < 5000).sort((a, b) => distance(p, a) - distance(p, b))[0];
    const around = cells.filter((c) => distance(p, c) < (c.radius || 500));
    let html =
      '<strong>Coordonnées :</strong> ' +
      p.lat.toFixed(5) +
      ', ' +
      p.lon.toFixed(5) +
      '<p>Points OSM à 300 / 500 / 1 000 m : <strong>' +
      counts.join(' / ') +
      '</strong></p>';
    if (near)
      html +=
        '<p>Commune de référence (centre le plus proche) : ' +
        safe(near.nom) +
        ' — ' +
        fmt(near.population) +
        ' habitants au niveau communal. Ce chiffre ne décrit pas le quartier.</p>';
    if (around.length) {
      const c = around[0];
      html +=
        '<p>Cellule démographique importée : ' +
        safe(c.id) +
        ' ; population : ' +
        fmt(c.population) +
        ' ; petits logements : ' +
        (c.smallHousing === null ? 'ND' : c.smallHousing + ' %') +
        ' ; locataires : ' +
        (c.renters === null ? 'ND' : c.renters + ' %') +
        '</p>';
      if (c.smallHousing !== null && c.renters !== null && getPoints().length) {
        const score = Math.max(
          0,
          Math.min(
            100,
            Math.round(
              0.4 * Math.min(100, c.population / 50) + 0.3 * c.smallHousing + 0.3 * c.renters - 5 * counts[1],
            ),
          ),
        );
        html +=
          '<p><strong>Indice expérimental : ' +
          score +
          '/100</strong> (formule heuristique non validée, comparaison interne uniquement).</p>';
      }
    } else html += '<p>Aucune donnée infracommunale importée : score de potentiel non calculé.</p>';
    $('site-results').innerHTML = html;
  }
  $('municipality-load').onclick = () =>
    fetchCommunes().catch((e) => status('Données communales indisponibles : ' + e.message));
  $('municipality-filter').oninput = renderCommunes;
  $('municipality-sort').onchange = renderCommunes;
  $('demography-template').onclick = () =>
    download(
      'modele-demographie.csv',
      csv([
        [
          'id',
          'lat',
          'lon',
          'population',
          'small_housing_share_pct',
          'renters_share_pct',
          'radius_m',
          'source',
          'year',
        ],
        ['EXEMPLE_A_SUPPRIMER', '', '', '', '', '', '500', '', ''],
      ]),
      'text/csv;charset=utf-8',
    );
  $('demography-file').onchange = async (e) => {
    try {
      const file = e.target.files[0];
      if (!file) return;
      const lines = (await file.text())
        .replace(/^\ufeff/, '')
        .trim()
        .split(/\r?\n/);
      const delim = lines[0].includes(';') ? ';' : ',';
      const head = lines
        .shift()
        .split(delim)
        .map((x) => x.trim().replace(/^"|"$/g, ''));
      const idx = (k) => head.indexOf(k);
      if (
        ['id', 'lat', 'lon', 'population', 'small_housing_share_pct', 'renters_share_pct', 'source', 'year'].some(
          (k) => idx(k) < 0,
        )
      )
        throw Error('Colonnes requises manquantes');
      const imported = lines
        .map((line) => {
          const v = line.split(delim).map((x) => x.trim().replace(/^"|"$/g, ''));
          return {
            id: v[idx('id')],
            lat: num(v[idx('lat')]),
            lon: num(v[idx('lon')]),
            population: num(v[idx('population')]),
            smallHousing: num(v[idx('small_housing_share_pct')]),
            renters: num(v[idx('renters_share_pct')]),
            radius: num(v[idx('radius_m')]) || 500,
            source: v[idx('source')],
            year: v[idx('year')],
          };
        })
        .filter(
          (x) =>
            x.id &&
            x.id !== 'EXEMPLE_A_SUPPRIMER' &&
            x.lat !== null &&
            x.lon !== null &&
            x.population !== null &&
            x.source &&
            x.year,
        );
      cells = imported;
      status(cells.length + ' cellules démographiques importées (données utilisateur, non vérifiées).');
      renderSite();
    } catch (err) {
      status('Import démographique refusé : ' + err.message);
    }
  };
  $('site-refresh').onclick = () => {
    renderSite();
    renderCommunes();
  };
  $('site-export').onclick = () => {
    const p = coord();
    if (!p) return status('Sélectionnez un emplacement');
    const c = competitorCounts(p);
    download(
      'analyse-emplacement.csv',
      csv([
        ['latitude', 'longitude', 'osm_300m', 'osm_500m', 'osm_1000m', 'date_export', 'statut'],
        [p.lat, p.lon, ...c, new Date().toISOString(), 'OSM non exhaustif, distances à vol d’oiseau'],
      ]),
      'text/csv;charset=utf-8',
    );
  };
  communes = Object.values(locality.towns())
    .filter((c) => c.population)
    .map((c) => ({ ...c, department: c.code.slice(0, 2) }));
  status(communes.length + ' communes · API Géo du 21 décembre 2026');
  renderCommunes();
  renderSite();
  window.updateCommune = () => {
    renderCommunes();
    renderSite();
  };
})();

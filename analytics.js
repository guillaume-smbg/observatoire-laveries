/* Evidence-led dashboard: input datasets are explicitly labelled, never fabricated. */
(() => {
  'use strict';
  const E = (id) => document.getElementById(id);
  const escapeHtml = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const nfr = (value) => Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 0 });
  const pct = (value) =>
    value == null || !Number.isFinite(Number(value))
      ? 'ND'
      : Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %';
  let iris = [],
    osm = null,
    meta = null,
    markers = null,
    contours = null,
    cachedScores = new Map(),
    reviewed = {},
    sirene = null,
    sireneMeta = null,
    osmAudit = null;
  try {
    reviewed = JSON.parse(localStorage.getItem('observatoire-laveries-reviews-v1') || '{}');
  } catch (_) {}
  const km = (a, b) => locality.distance(a, b) / 1000;
  const validPoint = (p) =>
    p &&
    Number.isFinite(Number(p.lat)) &&
    Number.isFinite(Number(p.lon)) &&
    Number(p.lat) >= 48.4 &&
    Number(p.lat) <= 49.3 &&
    Number(p.lon) >= 1.7 &&
    Number(p.lon) <= 3;
  const json = async (path) => {
    const r = await fetch(path, {});
    if (!r.ok) throw Error('HTTP ' + r.status);
    return r.json();
  };
  const setState = (text) => {
    E('observatory-state').textContent = text;
  };
  const download = (name, body) => {
    const blob = new Blob(['\ufeff' + body], { type: 'text/csv;charset=utf-8' }),
      url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const csv = (rows) =>
    rows.map((row) => row.map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(';')).join('\r\n');
  const weight = (id) => Number(E(id).value) || 0;
  let computed = null;
  function competition(pt) {
    if (!osm) return null;
    const scenario = E('rank-osm-evidence').value;
    const n = [0, 0, 0];
    for (const p of osm) {
      if (Math.abs(p.lat - pt.lat) > 0.00901 || reviewed[p.id]?.status === 'excluded') continue;
      if (
        scenario !== 'all' &&
        p.quality !== 'self_service_tagged' &&
        !(scenario === 'probable' && p.quality === 'possibly_automatic')
      )
        continue;
      const d = locality.distance(pt, p);
      if (d <= 1000) n[2]++;
      if (d <= 500) n[1]++;
      if (d <= 300) n[0]++;
    }
    return { c300: n[0], c500: n[1], c1000: n[2] };
  }
  function canScore(row) {
    return (
      !!osm &&
      (meta?.failed_departments || []).length === 0 &&
      Number.isFinite(row.population) &&
      Number.isFinite(row.homes) &&
      Number.isFinite(row.small_pct) &&
      Number.isFinite(row.renters_pct)
    );
  }
  function enriched() {
    const maxHomes = Math.max(1, ...iris.map((r) => r.homes || 0)),
      w = [weight('w-households'), weight('w-small'), weight('w-renters'), weight('w-competition')];
    const sum = w.reduce((a, b) => a + b, 0) || 1;
    return iris.map((row) => {
      const c = competition(row),
        scorable = canScore(row),
        radius = Number(E('rank-radius').value);
      const n = c ? c['c' + radius] : null;
      // Heuristic, not a measured business probability. Zero OSM hits does NOT mean zero real rivals.
      const attraction = Math.min(100, (100 * (row.homes || 0)) / maxHomes),
        small = row.small_pct || 0,
        rent = row.renters_pct || 0;
      const density = n == null ? null : Math.max(0, 100 - 20 * n);
      const score = scorable
        ? Math.max(0, Math.min(100, (attraction * w[0] + small * w[1] + rent * w[2] + density * w[3]) / sum))
        : null;
      return { ...row, ...c, score: score === null ? null : Math.round(score * 10) / 10 };
    });
  }
  function styleContour(feature) {
    const r = cachedScores.get(feature.properties?.id),
      metric = E('rank-heat-metric').value,
      dep = E('rank-dep').value;
    const val = r ? (metric === 'score' ? r.score : r[metric]) : null;
    if (!r || val === null || val === undefined || !Number.isFinite(val) || (dep && r.dep !== dep))
      return { color: '#7c8794', weight: 0.35, fillOpacity: 0 };
    const t = Math.max(0, Math.min(1, metric === 'population' ? val / 4500 : val / 100));
    const palette = ['#fff3cc', '#fdd67a', '#fbac4e', '#ee7538', '#d5472e', '#9c292a'];
    return {
      color: '#6b5a57',
      weight: 0.35,
      fillColor: palette[Math.min(5, Math.floor(t * 6))],
      fillOpacity: 0.42,
    };
  }
  function redrawContours() {
    if (!contours) return;
    contours.setStyle(styleContour);
  }
  async function toggleContours() {
    if (!E('rank-show-contours').checked) {
      if (contours) map.removeLayer(contours);
      return;
    }
    if (!contours) {
      E('rank-contour-info').textContent = 'Téléchargement des contours IRIS…';
      try {
        const geo = await json('./data/iris-2022-contours.geojson');
        if (geo.type !== 'FeatureCollection' || !Array.isArray(geo.features) || geo.features.length < 200)
          throw Error('Fichier de géométries absent ou incomplet');
        contours = L.geoJSON(geo, {
          style: styleContour,
          onEachFeature: (feature, layer) => {
            const id = String(feature.properties?.id || '');
            layer.bindTooltip('IRIS ' + escapeHtml(id));
            layer.on('click', (evt) => {
              L.DomEvent.stopPropagation(evt);
              const r = iris.find((x) => x.id === id);
              if (!r) return;
              E('iris-focus').innerHTML =
                '<strong>' +
                escapeHtml(r.commune || '') +
                ' — ' +
                escapeHtml(r.name || id) +
                '</strong>' +
                '<p>IRIS ' +
                escapeHtml(id) +
                ' : ' +
                nfr(r.population) +
                ' habitants (INSEE 2022), ' +
                pct(r.small_pct) +
                ' de résidences principales de moins de 40 m², ' +
                pct(r.renters_pct) +
                ' de locataires.</p>' +
                '<p>Zone IRIS officielle simplifiée en 2024 : les géométries sont distinctes des établissements OSM.</p>';
              if (r) locality.focus(r.id);
            });
          },
        });
        E('rank-contour-info').textContent =
          geo.features.length + ' contours IRIS simplifiés (source IGN/Insee, géographie 2024).';
      } catch (error) {
        E('rank-show-contours').checked = false;
        E('rank-contour-info').textContent =
          'Contours indisponibles : ' + error.message + '. L’analyse tabulaire reste accessible.';
        return;
      }
    }
    if (!E('rank-show-contours').checked) return;
    contours.addTo(map);
    location.hash = 'explorer';
    redrawContours();
  }
  E('rank-show-contours').onchange = toggleContours;
  E('rank-heat-metric').onchange = redrawContours;
  E('rank-show-markers').onchange = () => {
    if (E('rank-show-markers').checked) location.hash = 'explorer';
  };
  let visible = [];
  function display() {
    const dep = E('rank-dep').value,
      query = E('rank-search').value.toLocaleLowerCase('fr'),
      sort = E('rank-sort').value;
    const all = (computed ??= enriched());
    const target = locality.townMatch(query);
    cachedScores = new Map(all.map((r) => [r.id, r]));
    if (contours && map.hasLayer(contours)) redrawContours();
    visible = all.filter(
      (r) =>
        (!dep || r.dep === dep) &&
        (!query ||
          (target
            ? target.code === '75056'
              ? r.dep === '75'
              : r.id.startsWith(target.code)
            : r.text.includes(normalized(query)))) &&
        (r.population || 0) > 0,
    );
    visible.sort((a, b) => {
      if (sort === 'population') return (b.population || 0) - (a.population || 0);
      if (sort === 'small') return (b.small_pct || 0) - (a.small_pct || 0);
      if (sort === 'renters') return (b.renters_pct || 0) - (a.renters_pct || 0);
      if (sort === 'competition')
        return (a['c' + E('rank-radius').value] ?? Infinity) - (b['c' + E('rank-radius').value] ?? Infinity);
      return (b.score ?? -1) - (a.score ?? -1);
    });
    const scores = visible.filter((r) => r.score !== null).length;
    E('rank-summary').textContent = iris.length
      ? nfr(visible.length) +
        ' IRIS correspondant aux filtres · ' +
        nfr(scores) +
        ' indices calculables. ' +
        'Indice exploratoire, PAS une prévision de CA. Hypothèse de concurrence : ' +
        E('rank-osm-evidence').selectedOptions[0].textContent +
        '. Aucune catégorie OSM ne garantit la présence d’une laverie active.'
      : 'Données INSEE IRIS absentes : aucun classement publié.';
    const top = visible.slice(0, 100);
    E('rank-body').innerHTML =
      top
        .map(
          (r, i) =>
            '<tr><td><button class="tiny" data-iris="' +
            escapeHtml(r.id) +
            '" type="button">' +
            escapeHtml(r.commune || r.name || r.id) +
            '</button>' +
            '<small>' +
            escapeHtml(r.name || '') +
            ' · ' +
            escapeHtml(r.id) +
            '</small></td>' +
            '<td>' +
            nfr(r.population) +
            '</td><td>' +
            nfr(r.homes) +
            '</td><td>' +
            pct(r.small_pct) +
            '</td>' +
            '<td>' +
            pct(r.renters_pct) +
            '</td><td>' +
            (r.score === null ? 'ND' : r['c' + E('rank-radius').value]) +
            '</td>' +
            '<td>' +
            (r.score === null
              ? '<span title="Données insuffisantes">ND</span>'
              : '<b>' + r.score.toLocaleString('fr-FR') + '/100</b>') +
            '</td></tr>',
        )
        .join('') || '<tr><td colspan="7">Aucune ligne disponible. Essayez un autre filtre.</td></tr>';
    document.querySelectorAll('[data-iris]').forEach(
      (b) =>
        (b.onclick = () => {
          const r = iris.find((x) => x.id === b.dataset.iris);
          if (!r) return;
          locality.focus(r.id);
          E('iris-focus').innerHTML =
            '<strong>' +
            escapeHtml(r.commune) +
            ' — ' +
            escapeHtml(r.name) +
            '</strong>' +
            '<p>Population IRIS (INSEE 2022) : ' +
            nfr(r.population) +
            ' · résidences principales : ' +
            nfr(r.homes) +
            ' · logements de moins de 40 m² : ' +
            pct(r.small_pct) +
            ' · locataires : ' +
            pct(r.renters_pct) +
            '</p>' +
            '<p>Point cartographique représentatif de la zone IRIS, <strong>pas</strong> une adresse commerciale.</p>';
          if (markers)
            L.circleMarker([r.lat, r.lon], { radius: 11, color: '#ee7500', weight: 3, fillOpacity: 0.1 }).addTo(
              markers,
            );
        }),
    );
    if (markers) markers.clearLayers();
    else markers = L.layerGroup().addTo(map);
    if (E('rank-show-markers').checked)
      top.slice(0, 100).forEach((r, i) => {
        L.circleMarker([r.lat, r.lon], {
          radius: 5,
          weight: 1,
          color: '#ad5818',
          fillColor: '#f7ad42',
          fillOpacity: 0.65,
        })
          .bindTooltip(escapeHtml(r.name) + ' · ' + (r.score === null ? 'score ND' : 'indice ' + r.score + '/100'))
          .addTo(markers);
      });
  }
  function saveReviews() {
    try {
      localStorage.setItem('observatoire-laveries-reviews-v1', JSON.stringify(reviewed));
    } catch (_) {}
  }
  let inventoryRows = [],
    sireneRows = [];
  function osmSireneMatches(id) {
    return (sirene || []).filter((r) => r.closest_osm_id === id);
  }
  function osmQualityLabel(r) {
    return (
      {
        self_service_tagged: 'Libre-service renseigné dans OSM (non vérifié)',
        possibly_automatic: 'Nom évoquant une laverie (indice faible)',
        probably_not_automatic: 'Possiblement pressing ou non libre-service',
        unclassified: 'Catégorie non précisée',
      }[r.quality || 'unclassified'] || 'Catégorie non précisée'
    );
  }
  function sirenePriorityName(r) {
    return (
      !!r.commercial_name_present &&
      /laverie|lavomatic|speed queen|wash|laundro|lavomat|lavorie/i.test(String(r.name || ''))
    );
  }
  function sireneGoogleUrl(r) {
    const query = r.commercial_name_present
      ? String(r.name || '') + ' ' + String(r.postcode || '') + ' France'
      : 'laverie automatique ' + String(r.postcode || '') + ' France';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
  }
  function renderSirene() {
    const dept = E('sirene-dept').value,
      scope = E('sirene-scope').value,
      query = E('sirene-search').value.toLocaleLowerCase('fr');
    sireneRows = (sirene || []).filter(
      (r) =>
        (!dept || r.dep === dept) &&
        (!scope ||
          (scope === 'mapped'
            ? !!r.closest_osm_id
            : scope === 'unmapped_name'
              ? !r.closest_osm_id && sirenePriorityName(r)
              : !r.closest_osm_id)) &&
        (!query ||
          [r.name, r.postcode, r.dep].some((x) =>
            String(x || '')
              .toLocaleLowerCase('fr')
              .includes(query),
          )),
    );
    E('sirene-summary').textContent = sirene
      ? sireneRows.length.toLocaleString('fr-FR') +
        ' établissements administratifs correspondants aux filtres, sur ' +
        sirene.length.toLocaleString('fr-FR') +
        ' candidats. Cela ne prouve pas la présence d’une laverie automatique.'
      : 'Source SIRENE non encore publiée ou momentanément indisponible.';
    E('sirene-body').innerHTML =
      sireneRows
        .slice(0, 200)
        .map(
          (r) =>
            '<tr><td><strong>' +
            escapeHtml(r.name) +
            '</strong><small>' +
            escapeHtml(r.postcode || '') +
            ' · NAF ' +
            escapeHtml(r.activity) +
            '</small></td>' +
            '<td>' +
            escapeHtml(r.dep) +
            '</td>' +
            '<td>' +
            (r.closest_osm_id
              ? '<span title="Proximité géographique uniquement">' +
                escapeHtml(r.closest_osm_id) +
                ' · ' +
                escapeHtml(r.closest_osm_meters) +
                ' m (non confirmé)</span>'
              : 'Pas de point OSM rapproché dans la base') +
            '</td>' +
            '<td><a target="_blank" rel="noopener noreferrer" href="' +
            escapeHtml(r.registry_url) +
            '">Registre SIRENE ↗</a>' +
            '<small><a target="_blank" rel="noopener noreferrer" href="' +
            escapeHtml(sireneGoogleUrl(r)) +
            '">' +
            (r.commercial_name_present
              ? 'Rechercher le nom sur Google Maps ↗'
              : 'Rechercher des laveries du secteur ↗') +
            '</a></small></td></tr>',
        )
        .join('') || '<tr><td colspan="4">Aucun candidat SIRENE correspondant ou donnée absente.</td></tr>';
  }
  E('sirene-export').onclick = () => {
    if (!sirene) return;
    download(
      'candidats-sirene-9601B-non-verifies.csv',
      csv([
        [
          'siret',
          'nom_commercial_ou_libelle_generique',
          'code_postal',
          'departement',
          'latitude',
          'longitude',
          'naf',
          'etat_administratif',
          'osm_proche_id',
          'distance_osm_m',
          'registre',
          'limite',
        ],
        ...sireneRows.map((r) => [
          r.id,
          r.name,
          r.postcode,
          r.dep,
          r.lat,
          r.lon,
          r.activity,
          r.administrative_status,
          r.closest_osm_id || '',
          r.closest_osm_meters ?? '',
          r.registry_url,
          (sirenePriorityName(r) ? 'Nom évocateur (non vérifié) ; ' : '') +
            'Immatriculation ≠ commerce ouvert ni libre-service',
        ]),
      ]),
    );
  };
  ['sirene-dept', 'sirene-scope', 'sirene-search'].forEach((id) => E(id).addEventListener('input', renderSirene));
  function googleMapsSearch(r) {
    const name = String(r.name || '').trim();
    const generic = !name || name.toLowerCase().startsWith('laverie (nom absent)');
    const query = generic
      ? 'laverie automatique ' + Number(r.lat).toFixed(6) + ',' + Number(r.lon).toFixed(6)
      : [name, r.address, 'France'].filter(Boolean).join(', ');
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
  }
  function inventory() {
    const query = E('osm-search').value.toLocaleLowerCase('fr'),
      dep = E('osm-dept').value,
      decision = E('osm-status').value,
      quality = E('osm-quality').value,
      registry = E('osm-sirene').value;
    const nearSet = new Set((sirene || []).map((r) => r.closest_osm_id).filter(Boolean));
    inventoryRows = (osm || []).filter(
      (r) =>
        (!dep || r.dep === dep) &&
        (!quality || (r.quality || 'unclassified') === quality) &&
        (!registry || (registry === 'near' ? nearSet.has(r.id) : !nearSet.has(r.id))) &&
        (!query ||
          [r.name, r.address, r.id].some((x) =>
            String(x || '')
              .toLocaleLowerCase('fr')
              .includes(query),
          )) &&
        (!decision || (reviewed[r.id]?.status || 'pending') === decision),
    );
    const tabs = inventoryRows.slice(0, 200);
    E('osm-inventory-summary').textContent = osm
      ? nfr(inventoryRows.length) +
        ' établissements OSM parmi ' +
        nfr(osm.length) +
        ' recensés, visibles : ' +
        Math.min(tabs.length, 200) +
        '. La catégorie OSM peut inclure pressings et blanchisseries. Le lien Google ouvre une recherche, sans vérification automatique. Les statuts sont locaux à ce navigateur.'
      : 'Inventaire OSM statique non disponible : aucun établissement présenté comme recensé.';
    E('osm-inventory-body').innerHTML =
      tabs
        .map(
          (r) =>
            '<tr><td><button type="button" class="tiny" data-osm="' +
            escapeHtml(r.id) +
            '">' +
            escapeHtml(r.name) +
            '</button>' +
            '<small>' +
            escapeHtml(r.address || 'Adresse non renseignée') +
            ' · ' +
            escapeHtml(r.id) +
            '</small>' +
            '<a class="google-check" target="_blank" rel="noopener noreferrer" href="' +
            escapeHtml(googleMapsSearch(r)) +
            '">Rechercher sur Google Maps ↗</a></td>' +
            '<td>' +
            escapeHtml(r.dep) +
            '</td><td>' +
            escapeHtml(osmQualityLabel(r)) +
            (r.possible_duplicate_of
              ? '<small>Doublon possible : ' + escapeHtml(r.possible_duplicate_of) + '</small>'
              : '') +
            (nearSet.has(r.id)
              ? '<small>Établissement SIRENE à moins de 45 m — identité non confirmée</small>'
              : '<small>Pas de rapprochement SIRENE enregistré</small>') +
            '</td>' +
            '<td><select aria-label="Statut de vérification locale" data-review="' +
            escapeHtml(r.id) +
            '">' +
            [
              ['pending', 'À vérifier'],
              ['google_seen', 'Fiche Google concordante (non vérifié sur place)'],
              ['confirmed', 'Contrôlé sur place'],
              ['excluded', 'À exclure'],
            ]
              .map(
                ([v, l]) =>
                  '<option value="' +
                  v +
                  '"' +
                  ((reviewed[r.id]?.status || 'pending') === v ? ' selected' : '') +
                  '>' +
                  l +
                  '</option>',
              )
              .join('') +
            '</select></td></tr>',
        )
        .join('') || '<tr><td colspan="4">Aucun établissement correspondant.</td></tr>';
    document.querySelectorAll('[data-osm]').forEach(
      (b) =>
        (b.onclick = () => {
          const r = osm.find((x) => x.id === b.dataset.osm);
          if (r) manual(r.lat, r.lon, r.name);
        }),
    );
    document.querySelectorAll('[data-review]').forEach(
      (select) =>
        (select.onchange = () => {
          reviewed[select.dataset.review] = { status: select.value, date: new Date().toISOString() };
          saveReviews();
          window.refreshChecks();
          computed = null;
          display();
          E('osm-inventory-summary').textContent =
            'Contrôle local enregistré dans ce navigateur. Exportez le CSV pour conserver une sauvegarde.';
        }),
    );
  }
  E('osm-export-reviews').onclick = () => {
    if (!osm) return;
    download(
      'observatoire-verifications-locales.csv',
      csv([
        [
          'osm_id',
          'name',
          'department',
          'qualite_osm_non_verifiee',
          'possible_doublon',
          'sirene_proche',
          'status_local',
          'date_local',
          'latitude',
          'longitude',
          'source',
        ],
        ...osm.map((r) => [
          r.id,
          r.name,
          r.dep,
          r.quality || 'unclassified',
          r.possible_duplicate_of || '',
          osmSireneMatches(r.id)
            .map((x) => x.id)
            .join(','),
          reviewed[r.id]?.status || 'pending',
          reviewed[r.id]?.date || '',
          r.lat,
          r.lon,
          'OSM non vérifié globalement',
        ]),
      ]),
    );
  };
  E('rank-export').onclick = () => {
    const rows = visible.map((r) => [
      r.id,
      r.commune,
      r.name,
      r.dep,
      r.lat,
      r.lon,
      r.population,
      r.homes,
      r.small_pct,
      r.renters_pct,
      r.c300 ?? '',
      r.c500 ?? '',
      r.c1000 ?? '',
      r.score ?? '',
      meta?.generated_at || '',
      'INSEE RP 2022 / contours 2024; OSM non vérifié; filtre ' +
        E('rank-osm-evidence').value +
        '; indice exploratoire',
    ]);
    download(
      'observatoire-iris-classement-exploratoire.csv',
      csv([
        [
          'iris',
          'commune',
          'name',
          'dept',
          'lat',
          'lon',
          'population_2022',
          'residences_principales_2022',
          'moins_40m2_pct',
          'locataires_pct',
          'osm_300m',
          'osm_500m',
          'osm_1000m',
          'indice_exploratoire',
          'date_osm',
          'limites',
        ],
        ...rows,
      ]),
    );
  };
  [
    'rank-dep',
    'rank-search',
    'rank-sort',
    'rank-radius',
    'rank-osm-evidence',
    'rank-show-markers',
    'w-households',
    'w-small',
    'w-renters',
    'w-competition',
  ].forEach((id) =>
    E(id).addEventListener('input', () => {
      if (!['rank-dep', 'rank-search', 'rank-sort', 'rank-show-markers'].includes(id)) computed = null;
      display();
      mobileLabels();
    }),
  );
  ['osm-search', 'osm-dept', 'osm-status', 'osm-quality', 'osm-sirene'].forEach((id) =>
    E(id).addEventListener('input', inventory),
  );
  map.on('click', () => {
    const p = selected ? { lat: selected.lat, lng: selected.lon } : null;
    if (!p || !iris.length) return;
    const nearest = iris
      .map((r) => ({ r, dist: km({ lat: p.lat, lon: p.lng }, r) }))
      .sort((a, b) => a.dist - b.dist)[0];
    if (nearest)
      E('iris-focus').innerHTML =
        'IRIS au point représentatif le plus proche : <strong>' +
        escapeHtml(nearest.r.commune) +
        ' / ' +
        escapeHtml(nearest.r.name) +
        '</strong> (' +
        Math.round(nearest.dist * 1000) +
        ' m). <strong>Attention :</strong> ce calcul ne prouve pas que le point appartient à cet IRIS.';
  });
  async function bootstrap() {
    setState('Chargement des sources…');
    const responses = await Promise.allSettled([
      json('./data/iris-2022.json'),
      json('./data/laveries-osm.json'),
      json('./data/refresh-status.json'),
      json('./data/sirene-laundries.json'),
      json('./data/osm-audit.json'),
    ]);
    if (responses[0].status === 'fulfilled') {
      const payload = responses[0].value;
      iris = (Array.isArray(payload.rows) ? payload.rows : []).filter(validPoint).map((r) => ({
        ...r,
        commune: locality.towns()[r.id.slice(0, 5)]?.nom || r.commune,
        text: normalized([r.name, r.id, locality.towns()[r.id.slice(0, 5)]?.nom].join(' ')),
        lat: Number(r.lat),
        lon: Number(r.lon),
        population: Number(r.population),
        homes: Number(r.homes),
        small_pct: r.small_pct == null ? null : Number(r.small_pct),
        renters_pct: r.renters_pct == null ? null : Number(r.renters_pct),
      }));
      E('iris-source').textContent =
        nfr(iris.length) +
        ' IRIS INSEE RP 2022, géographie 2024 · chargement ' +
        String(payload.generated_at || 'inconnu').slice(0, 10);
    } else {
      E('iris-source').textContent = 'Jeu IRIS absent ou inaccessible. Aucune valeur démographique inventée.';
    }
    if (responses[1].status === 'fulfilled') {
      meta = responses[1].value;
      osm = (Array.isArray(meta.rows) ? meta.rows : [])
        .filter(validPoint)
        .map((p) => ({ ...p, lat: Number(p.lat), lon: Number(p.lon) }));

      E('osm-source').textContent =
        nfr(osm.length) +
        ' établissements OpenStreetMap non vérifiés · extraction ' +
        String(meta.generated_at || 'inconnue').slice(0, 10) +
        (meta.failed_departments?.length ? ' · collecte incomplète : ' + meta.failed_departments.join(', ') : '');
      E('status').textContent =
        'Inventaire OpenStreetMap sauvegardé au dernier rafraîchissement. Non exhaustif et non contrôlé ; certains établissements peuvent être des pressings.';
    } else
      E('osm-source').textContent =
        'Inventaire OSM préchargé absent. Utilisez le bouton de collecte manuelle de la carte.';
    if (responses[2].status === 'fulfilled') {
      const errors = responses[2].value.errors || {};
      if (Object.keys(errors).length)
        setState(
          'Actualisation partielle : ' +
            Object.entries(errors)
              .map(([k, v]) => k + ' : ' + v)
              .join(' / '),
        );
      else setState('Sources publiques chargées sans erreur signalée par le dernier traitement.');
    } else setState('Le diagnostic de rafraîchissement n’est pas encore publié.');
    if (responses[3].status === 'fulfilled') {
      sireneMeta = responses[3].value;
      sirene = (Array.isArray(sireneMeta.rows) ? sireneMeta.rows : [])
        .filter(validPoint)
        .map((p) => ({ ...p, lat: Number(p.lat), lon: Number(p.lon) }));
      const incomplete = Object.entries(sireneMeta.errors || {}).map(([dept, issue]) => dept + ': ' + issue);
      E('sirene-source').textContent =
        sirene.length.toLocaleString('fr-FR') +
        ' établissements déclarés sous 96.01B (candidats administratifs, non des laveries vérifiées) · extraction ' +
        String(sireneMeta.generated_at || '').slice(0, 10) +
        (incomplete.length ? ' · Couverture partielle : ' + incomplete.join(' ; ') : '');
    } else {
      E('sirene-source').textContent =
        'Deuxième source SIRENE indisponible : aucun rapprochement administratif certifié.';
    }
    if (responses[4].status === 'fulfilled') {
      osmAudit = responses[4].value;
      E('osm-audit-details').textContent =
        'Reconstruction OSM du ' +
        String(osmAudit.generated_at || 'inconnue').slice(0, 10) +
        ' — ' +
        (osmAudit.current_snapshot_count ?? 'ND') +
        ' points ; ' +
        (osmAudit.added_count ?? 'ND') +
        ' ajoutés / ' +
        (osmAudit.removed_count ?? 'ND') +
        ' disparus depuis la précédente extraction ; ' +
        (osmAudit.possible_duplicate_pairs ?? 'ND') +
        ' paires de doublons possibles (non supprimées).';
    } else E('osm-audit-details').textContent = 'Audit des variations OSM non disponible pour cette extraction.';
    renderSirene();
    display();
    inventory();
    mobileLabels();
  }
  bootstrap().catch((err) => setState('Erreur de chargement : ' + err.message));
})();

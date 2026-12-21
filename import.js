(() => {
  const el = document.getElementById.bind(document);
  let data = [];
  const show = () => window.tempLayer(data);
  el('import').onclick = () => el('file').click();
  el('file').onchange = async (e) => {
    try {
      const file = e.target.files[0];
      if (!file) return;
      const j = JSON.parse(await file.text());
      if (j.type !== 'FeatureCollection' || !Array.isArray(j.features)) throw Error('FeatureCollection attendue');
      data = j.features.flatMap((f) => {
        const c = f.geometry?.coordinates,
          p = f.properties || {};
        if (f.geometry?.type !== 'Point' || !Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1]))
          return [];
        return [
          {
            lat: c[1],
            lon: c[0],
            dep: String(p.department || ''),
            name: p.name || 'Laverie',
            address: p.address || '',
            source: p.source || 'fichier utilisateur',
          },
        ];
      });
      show();
      window.dispatchEvent(new CustomEvent('observatoire-data-changed', { detail: { kind: 'import' } }));
      el('status').textContent =
        data.length + ' points importés depuis votre fichier. Provenance et activité non vérifiées.';
    } catch (e) {
      el('status').textContent = 'Import impossible : ' + e.message;
    }
  };
  el('load').onclick = async () => {
    el('status').textContent = 'Interrogation d’OpenStreetMap en cours…';
    const query =
      '[out:json][timeout:60];(nwr["shop"="laundry"](48.68,2.10,49.04,2.62);nwr["amenity"="laundry"](48.68,2.10,49.04,2.62););out center;';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 85000);
      let response;
      try {
        response = await fetch('https://overpass.private.coffee/api/interpreter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(query),
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) throw Error('Overpass ' + response.status);
      const json = await response.json(),
        seen = new Set();
      data = [];
      for (const p of json.elements || []) {
        const lat = p.lat ?? p.center?.lat,
          lon = p.lon ?? p.center?.lon,
          key = p.type + ':' + p.id;
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || seen.has(key)) continue;
        seen.add(key);
        const t = p.tags || {};
        data.push({
          lat,
          lon,
          dep: (t['addr:postcode'] || '').slice(0, 2),
          name: t.name || 'Laverie (nom inconnu)',
          address: [t['addr:housenumber'], t['addr:street'], t['addr:city']].filter(Boolean).join(' '),
          source: 'OpenStreetMap ' + key,
        });
      }
      show();
      window.dispatchEvent(new CustomEvent('observatoire-data-changed', { detail: { kind: 'overpass' } }));
      el('status').textContent =
        data.length +
        ' points OSM chargés dans un rectangle approximatif. Vérification des départements, doublons et activité réelle non effectuée.';
    } catch (e) {
      el('status').textContent = 'Chargement impossible : ' + e.message + '. Réessayez ultérieurement.';
    }
  };
})();

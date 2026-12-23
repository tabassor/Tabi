// Tabi — agences Yamato autour d'une adresse, sur la carte, et remplissage du bordereau (yamato.js).
//
// Données : éléments `agences` du Drive familial (contrat v12), relevés sur la recherche officielle de Yamato
// (https://locations2.kuronekoyamato.co.jp/yamato01/). Ils ne sont JAMAIS dans ce dépôt public : Yamato n'autorise que la copie
// à usage privé, et sa recherche ne peut pas être lue depuis un autre site (pas d'en-tête CORS). Tout marche donc hors ligne.
// Agence absente des données : on ouvre sa fiche officielle, on copie la page, on la colle ici.

export const YSITE = 'https://locations2.kuronekoyamato.co.jp/yamato01/';
export const officeUrl = code => YSITE + 'Detail?id=' + code;
const nf = s => String(s == null ? '' : s).normalize('NFKC');

/* ---------- fonctions pures (exportées pour les tests) ---------- */
// Une même agence peut figurer dans deux relevés : le plus récent l'emporte.
export function mergeOffices(items){
  const by = new Map();
  for (const it of [...items].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))){
    if (it.service !== 'yamato' || !Array.isArray(it.list)) continue;
    for (const o of it.list) if (o && /^\d{6}$/.test(o.c) && isFinite(o.la) && isFinite(o.lo)) by.set(o.c, { ...o, at: it.at || '' });
  }
  return by;
}
export function nearest(offices, p, n, dist){
  return [...offices].map(o => ({ o, d: dist(p, { lat: o.la, lng: o.lo }) })).sort((a, b) => a.d - b.d || a.o.c.localeCompare(b.o.c)).slice(0, n);
}
// Horaires `h` : [semaine, samedi, dimanche, férié], « 0900-1900 » ou « » (fermé). Seul férié fixe géré : le 1er janvier.
export function hoursOn(o, day){
  if (!o || !Array.isArray(o.h) || !day) return null;
  for (const x of o.x || []) if (day >= x.a && day <= x.b) return x.h || '';
  const [y, m, d] = day.split('-').map(Number); const w = new Date(y, m - 1, d).getDay();
  return o.h[day.slice(5) === '01-01' ? 3 : w === 0 ? 2 : w === 6 ? 1 : 0] ?? null;
}
export function fmtHours(s){
  if (s == null) return 'horaires inconnus'; if (!s) return 'fermé';
  if (/^0000-2400$/.test(s)) return '24 h / 24';
  return s.split('-').map(t => +t.slice(0, 2) + ' h' + (t.slice(2) === '00' ? '' : ' ' + t.slice(2))).join(' – ');
}
// Fiche officielle copiée puis collée (page entière) : code, nom, code postal, adresse.
export function parseOfficePage(text){
  const lines = nf(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean), out = {};
  const i = lines.findIndex(l => /^営業所コード/.test(l));
  if (i >= 0){ const m = (lines[i].replace('営業所コード', '') + ' ' + (lines[i + 1] || '')).match(/(?:^|\D)(\d{6})(?!\d)/); if (m) out.c = m[1]; }
  const a = lines.map(l => l.match(/〒\s*(\d{3})-?(\d{4})\s+(\S.*)$/)).find(Boolean);
  if (a){ out.z = a[1] + '-' + a[2]; out.a = a[3].trim(); }
  const n = lines.find(l => /^ヤマト運輸\s+\S/.test(l) && !/検索/.test(l)) || lines.find(l => /(営業所|センター)(\(.*\))?$/.test(l) && !/営業所(コード|名)|検索/.test(l));
  if (n) out.n = n.replace(/^ヤマト運輸\s*/, '');
  return out.c && out.z && out.a && out.n ? out : null;
}

export function installAgences(X){
  const { h, S, all, num, dist, fmtDist, geoSearch, geoResolve, CONFIG } = X;
  const offices = () => mergeOffices(all('agences'));
  const byCode = c => offices().get(c) || null;
  const FAR = 25000; // au-delà, la zone n'est pas couverte par le relevé
  const ext = (url, t, cls) => h('a', { href: url, target: '_blank', rel: 'noopener', class: cls || null }, t);
  const gmaps = o => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('ヤマト運輸 ' + o.n + ' ' + o.a);

  // Un bloc par fiche ouverte : l'état et la carte survivent aux rafraîchissements de la fiche.
  // o : { sources() → [{id,label,lat,lng}], start (id), selected() → code, day() → AAAA-MM-JJ, onPick(agence) }
  function finder(o){
    const st = { q: '', src: o.start || '', at: null, label: '', res: null, busy: false, msg: '', list: [], paste: false, n: 8, session: '' };
    const root = h('div', { class: 'ya', id: 'ya' }), box = h('div', { class: 'ya-map', id: 'ya-map', role: 'region', 'aria-label': 'Carte des agences Yamato' });
    let map = null, marks = [], sig = '';
    const input = h('input', { type: 'text', id: 'ya-q', autocomplete: 'off', placeholder: 'Adresse, hôtel, gare, code postal…', oninput: e => { st.q = e.target.value; },
      onkeydown: e => { if (e.key === 'Enter'){ e.preventDefault(); search(); } } });

    function setAt(p, label){ st.at = p; st.label = label || ''; st.res = null; st.msg = ''; st.n = 8; paint(); }
    function useSource(id){ st.src = id; const s = o.sources().find(x => x.id === id); if (s) setAt({ lat: s.lat, lng: s.lng }, s.label); else { st.at = null; paint(); } }
    async function search(){
      const q = st.q.trim(); if (!q || st.busy) return;
      if (/^\d{6}$/.test(nf(q)) && byCode(nf(q))){ const a = byCode(nf(q)); st.src = ''; setAt({ lat: a.la, lng: a.lo }, a.n); return; }
      input.blur(); st.busy = true; st.res = null; st.msg = ''; paint();
      try { const r = await geoSearch(q); st.session = r.session; st.res = r.list; if (!r.list.length) st.msg = 'Adresse introuvable. Essaie en japonais, ou avec le code postal (ex. 100-0001).'; }
      catch { st.msg = S.online ? 'Recherche d’adresse indisponible pour le moment.' : 'Hors ligne : choisis une adresse du voyage dans la liste.'; }
      st.busy = false; paint();
    }
    async function choose(r){
      st.busy = true; paint();
      try { const p = await geoResolve(r, st.session); if (num(p.lat) == null) throw new Error('position'); st.src = ''; st.busy = false; setAt(p, r.name); }
      catch { st.busy = false; st.msg = 'Position de cette adresse indisponible.'; paint(); }
    }
    function locate(){
      if (!navigator.geolocation){ st.msg = 'Position indisponible sur cet appareil.'; paint(); return; }
      st.busy = true; paint();
      navigator.geolocation.getCurrentPosition(g => { st.busy = false; st.src = ''; setAt({ lat: g.coords.latitude, lng: g.coords.longitude }, 'Ma position'); },
        () => { st.busy = false; st.msg = 'Position refusée ou introuvable.'; paint(); }, { enableHighAccuracy: true, timeout: 12000 });
    }
    const pick = a => { o.onPick(a); paint(); };

    // Plusieurs agences partagent parfois le même bâtiment : un seul repère, toutes restent dans la liste.
    function drawMap(){
      if (!st.at || !st.list.length || !window.maplibregl){ box.hidden = true; return; }
      box.hidden = false;
      if (!map){
        try { map = new maplibregl.Map({ container: box, style: CONFIG.mapStyle, center: [st.at.lng, st.at.lat], zoom: 14, attributionControl: false }); }
        catch { box.hidden = true; return; }
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        map.on('error', e => console.warn('Tabi agences', e && e.error));
      }
      const sel = o.selected();
      marks.forEach(m => m.remove()); marks = [];
      const add = (el, lng, lat) => marks.push(new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map));
      add(h('div', { class: 'ya-here', title: st.label || 'Adresse cherchée' }), st.at.lng, st.at.lat);
      const seen = new Map();
      st.list.forEach((x, i) => { const k = x.o.la + ',' + x.o.lo; if (seen.has(k)) seen.get(k).push([x, i]); else seen.set(k, [[x, i]]); });
      for (const g of seen.values()){
        const [x, i] = g.find(([y]) => y.o.c === sel) || g[0];
        add(h('button', { type: 'button', class: 'ya-pin' + (x.o.c === sel ? ' on' : ''), 'data-code': x.o.c, 'aria-label': 'Choisir ' + x.o.n, title: x.o.n,
          onclick: e => { e.stopPropagation(); pick(x.o); const row = root.querySelector('.ya-row.on'); if (row) row.scrollIntoView({ block: 'nearest' }); } }, String(i + 1)), x.o.lo, x.o.la);
      }
      const s = [st.at.lat, st.at.lng, st.list.length].join();
      if (s !== sig){ sig = s; const b = new maplibregl.LngLatBounds(); b.extend([st.at.lng, st.at.lat]); st.list.slice(0, 5).forEach(x => b.extend([x.o.lo, x.o.la])); requestAnimationFrame(() => { map.resize(); map.fitBounds(b, { padding: 44, maxZoom: 16, duration: 0 }); }); }
      else requestAnimationFrame(() => map.resize());
    }
    function pasteBox(){
      const ta = h('textarea', { id: 'ya-paste', rows: 4, lang: 'ja', placeholder: '営業所コード … 〒…' });
      return h('div', { class: 'ya-paste' }, h('div', { class: 'muted small' }, 'Sur le site de Yamato, ouvre la fiche de l’agence, copie toute la page, colle-la ici.'), ta,
        h('button', { class: 'btn', type: 'button', id: 'ya-paste-ok', onclick: () => { const a = parseOfficePage(ta.value); if (!a){ st.msg = 'Fiche non reconnue : il faut le code, le nom et l’adresse avec 〒.'; ta.blur(); paint(); return; } ta.blur(); st.paste = false; st.msg = ''; pick(a); } }, 'Remplir avec cette fiche'));
    }
    function paint(){
      const src = o.sources(), known = [...offices().values()], day = o.day(), sel = o.selected();
      const near = st.at ? nearest(known, st.at, st.n, dist) : [];
      const covered = near.length && near[0].d <= FAR; st.list = covered ? near : [];
      const dates = known.map(x => x.at).filter(Boolean).sort(); const at = dates[dates.length - 1];
      root.replaceChildren(...[
        h('div', { class: 'eyebrow' }, 'Trouver l’agence sur la carte'),
        h('label', { class: 'f' }, 'Autour de', h('select', { id: 'ya-src', onchange: e => { e.target.blur(); useSource(e.target.value); } },
          h('option', { value: '' }, '— une autre adresse —'), src.map(s => h('option', { value: s.id, selected: s.id === st.src ? true : null }, s.label)))),
        h('div', { class: 'row', style: 'flex-wrap:nowrap' }, input, h('button', { class: 'btn', type: 'button', id: 'ya-go', disabled: st.busy ? true : null, onclick: search }, 'Chercher'),
          h('button', { class: 'btn', type: 'button', id: 'ya-me', disabled: st.busy ? true : null, 'aria-label': 'Autour de ma position', title: 'Autour de ma position', onclick: locate }, '⌖')),
        st.busy ? h('div', { class: 'row muted small' }, h('span', { class: 'spin' }), 'Recherche…') : null,
        st.res && st.res.length ? h('div', { class: 'results' }, st.res.map(r => h('button', { type: 'button', onclick: () => choose(r) }, h('strong', null, r.name), h('div', { class: 'muted small' }, r.sub)))) : null,
        st.msg ? h('div', { class: 'small warn-t', id: 'ya-msg' }, st.msg) : null,
        !known.length ? h('div', { class: 'banner warn small' }, 'Les agences ne sont pas encore sur ce téléphone : synchronise Tabi (↻), ou colle la fiche du site Yamato.')
          : st.at && !covered ? h('div', { class: 'banner warn small', id: 'ya-far' }, 'Pas d’agence relevée dans ce secteur. Cherche-la sur le site de Yamato puis colle sa fiche, ou demande à Claude d’ajouter le secteur.') : null,
        box,
        st.list.length ? h('div', { class: 'ya-list', id: 'ya-list' }, st.list.map((x, i) => { const hr = hoursOn(x.o, day); return h('div', { class: 'ya-row' + (x.o.c === sel ? ' on' : '') },
          h('button', { type: 'button', class: 'ya-pick', 'data-code': x.o.c, 'aria-pressed': x.o.c === sel ? 'true' : 'false', onclick: () => pick(x.o) },
            h('span', { class: 'ya-n mono' }, x.o.c === sel ? '✓' : i + 1),
            h('span', { class: 'ya-b' }, h('strong', { lang: 'ja' }, x.o.n), h('span', { class: 'muted small' }, fmtDist(x.d) + ' · code ' + x.o.c),
              h('span', { class: 'small' + (hr === '' ? ' warn-t' : ' muted') }, day ? 'Le ' + X.fmtDay(day) + ' : ' + fmtHours(hr) : 'Semaine : ' + fmtHours(x.o.h && x.o.h[0])))),
          ext(gmaps(x.o), 'Plan', 'small')); })) : null,
        st.list.length === st.n && st.n < 40 ? h('button', { class: 'btn ghost', type: 'button', id: 'ya-more', onclick: () => { st.n += 8; paint(); } }, 'Voir plus loin') : null,
        h('div', { class: 'muted small' }, at ? 'Agences relevées le ' + X.fmtDay(at.slice(0, 10)) + ' ; distance à vol d’oiseau ; horaires habituels, à vérifier en fin d’année. ' : '',
          ext(YSITE + '?&cond1=1&cond14=1', 'Site Yamato'), ' · ', h('button', { type: 'button', class: 'linkish', id: 'ya-paste-open', onclick: () => { st.paste = !st.paste; paint(); } }, 'Coller une fiche')),
        st.paste ? pasteBox() : null,
      ].flat().filter(Boolean));
      drawMap();
    }
    const typing = () => { const a = document.activeElement; return a && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
    if (st.src) useSource(st.src); else paint();
    return { el: root, refresh(){ if (!typing()) paint(); }, destroy(){ if (map){ map.remove(); map = null; } } };
  }
  return { finder, byCode, count: () => offices().size };
}

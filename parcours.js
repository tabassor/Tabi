// Tabi — étape « parcours » (v39) : une rue, une promenade, des illuminations… dessinée en entier sur la carte,
// avec son départ et son arrivée. Le trajet précédent mène au départ, le suivant part de l'arrivée.
// Module à part, chargé séparément par app.js : s'il manque ou plante, l'étape reste un simple point.
//
// Données (contrat Drive v10) :
//   parcours : { id: "par-<id de l'étape>", type: "parcours", placeId, points: [{lat,lng,name?,googlePlaceId?}, …], route, by, at }
//   points[0] = départ, dernier = arrivée, les autres = passages dans l'ordre. `route` : tracé à pied calculé par l'appli.
export const parId = id => 'par-' + id;
const G = 'https://www.google.com/maps/';
const ll = q => q.lat + ',' + q.lng;
// balise Google Maps propre à un bout du parcours : sa fiche Google si elle est connue, sinon ses coordonnées exactes
export const pinUrl = q => G + 'search/?api=1&query=' + encodeURIComponent(ll(q)) + (q.googlePlaceId ? '&query_place_id=' + encodeURIComponent(q.googlePlaceId) : '');
const goUrl = q => G + 'dir/?api=1&travelmode=transit&destination=' + encodeURIComponent(ll(q)) + (q.googlePlaceId ? '&destination_place_id=' + encodeURIComponent(q.googlePlaceId) : '');
const okPt = p => p && typeof p.lat === 'number' && typeof p.lng === 'number' && isFinite(p.lat) && isFinite(p.lng);
export const parSig = pts => pts.map(p => p.lat.toFixed(5) + ',' + p.lng.toFixed(5)).join(';');

const CSS = `
.mk.par{width:auto;height:24px;min-width:0;padding:0 8px;border-radius:12px;font:700 11.5px var(--f-body,inherit);white-space:nowrap}
.mk.par.pass{padding:0 7px}
.mk.par.off{opacity:.45}
.par-draw .mk{pointer-events:none}.par-draw .par-tools{display:none!important}
.par-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
`;
// v40 : mêmes couleurs que les trajets de la journée (gris de l'itinéraire, couleur du tampon une fois visité)
const css = (n, d) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;
const color = done => done ? css('--stamp', '#6338B0') : css('--route', '#8A93AB');

const sum = (pts, dist) => { let n = 0; for (let i = 1; i < pts.length; i++) n += dist(pts[i - 1], pts[i]); return n; };

export function installParcours(X){
  const { h, S, M, live, all, save, removeItem, toast, meName, walkRoute, shapeCoords, dist, fmtDist, markerEl, startPlacing, updateMap, renderAll, currentDay, schedule } = X;
  if (!document.getElementById('par-css')) document.head.append(h('style', { id: 'par-css' }, CSS));

  const straight = pts => sum(pts, dist);
  // Parcours d'une étape, ou null. `_pt` : étape déjà ramenée à un de ses bouts.
  function of(p){
    if (!p || p._pt || p.anchor || p.ev || !p.id) return null;
    const x = live(parId(p.id)); if (!x || x.type !== 'parcours' || !Array.isArray(x.points)) return null;
    const pts = x.points.filter(okPt); if (pts.length < 2) return null;
    const route = x.route && x.route.sig === parSig(pts) ? x.route : null;
    const a = pts[0], b = pts[pts.length - 1];
    const line = route && !route.drawn ? shapeCoords(route) : pts.map(q => [q.lng, q.lat]);
    const len = straight(pts);
    return { item: x, pts, a, b, route, line, loop: dist(a, b) < 40, len: route ? route.length : len * 1.25, min: Math.max(1, Math.round(route ? route.time / 60 : len * 1.25 / 78)) };
  }
  const end = (p, k) => { const x = of(p); return x ? { ...p, lat: x[k].lat, lng: x[k].lng, coordSource: 'carte', mapsUrl: pinUrl(x[k]), googlePlaceId: x[k].googlePlaceId || null, _pt: true, _pathMin: x.min } : p; };
  const entry = p => end(p, 'a'), exit = p => end(p, 'b');
  const label = x => 'Parcours · ' + (x.route ? '' : '≈ ') + fmtDist(x.len) + ' · ' + (x.route ? '' : '≈ ') + x.min + ' min';

  /* ---- carte ---- */
  let draft = null, tap = null; // { id, name, pts } pendant le dessin ; tap : le geste attendu
  let preview = null; // { id, day } : parcours d'une idée ou suggestion, montré sur la journée affichée
  function draw(E, lines, p, num, onclick){
    const x = of(p); if (!x) return null;
    const off = p.status === 'skipped', done = p.status === 'visited';
    if (!off) lines.push({ coords: x.line, color: color(done), width: 4, dash: !x.route });
    const mk = (cls, t, q) => E.marker(markerEl('par ' + cls + (done ? ' v' : '') + (off ? ' off' : ''), num + ' ' + t, () => openEnd(p, t, q), num + '. ' + p.name + ' · ' + t.toLowerCase() + (q.name ? ' : ' + q.name : '')), q);
    if (x.loop) mk('dep', 'Départ / arrivée', x.a); else { mk('arr', 'Arrivée', x.b); mk('dep', 'Départ', x.a); }
    return x.line;
  }
  // pendant le dessin : repères et boutons de la carte ne gênent plus les touchers
  const look = () => { if (M.el) M.el.classList.toggle('par-draw', !!draft); if (M.tools) M.tools.classList.add('par-tools'); };
  // toucher un badge : sa propre fiche, avec sa balise Google Maps
  const link = (t, href, cls) => h('a', { class: 'btn' + (cls ? ' ' + cls : ''), href, target: '_blank', rel: 'noopener' }, t);
  function openEnd(p, t, q){
    X.openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t },
      X.sheetHead(t + ' · ' + p.name, close),
      h('div', { class: 'sec' }, q.name ? h('div', null, h('b', null, q.name)) : null,
        h('div', { class: 'row' }, link('Y aller', goUrl(q), 'primary'), link('Voir dans Google Maps', pinUrl(q)),
          h('button', { class: 'btn', type: 'button', onclick: () => { close(); X.openPlace(p.id); } }, 'Fiche de l’étape'))),
      h('div', { style: 'height:10px' })));
  }
  function drawDraft(E, lines){
    if (preview){ const p = live(preview.id); if (!p || preview.day !== currentDay() || (p.day === preview.day && p.status !== 'suggested')) preview = null; else draw(E, lines, p, '★', () => X.openPlace(p.id)); }
    if (draft && M.placing !== tap) draft = null; // un autre placement a pris la main
    look();
    if (!draft) return;
    draft.pts.forEach((q, i) => E.marker(markerEl('par ' + (i === 0 ? 'dep' : i === draft.pts.length - 1 ? 'arr' : 'pass'), i === 0 ? 'Départ' : String(i + 1), () => {}, 'Point ' + (i + 1)), q));
    if (draft.pts.length > 1) lines.push({ coords: draft.pts.map(q => [q.lng, q.lat]), color: color(false), width: 4, dash: true });
  }
  function show(p, close){
    if (close) close();
    const x = of(p); if (!x) return;
    S.view = 'jour'; if (p.day) S.day = p.day;
    if (!p.day || p.status === 'suggested') preview = { id: p.id, day: currentDay() };
    M.focus = null; renderAll();
    setTimeout(() => { if (M.eng && M.eng.fit) M.eng.fit(x.line, 17, true); if (M.el) M.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 120);
  }

  /* ---- dessin au doigt : départ, passages, arrivée ---- */
  function arm(){
    const n = draft.pts.length;
    M.placing = tap = c => { if (!draft) return; draft.pts.push({ lat: c.lat, lng: c.lng }); arm(); };
    const btn = (t, fn, cls) => h('button', { class: 'btn' + (cls ? ' ' + cls : ''), type: 'button', onclick: fn }, t);
    M.banner.replaceChildren(h('div', null,
      h('span', null, n === 0 ? 'Touche le départ de « ' + draft.name + ' »' : n === 1 ? 'Touche la suite du parcours, ou directement l’arrivée' : 'Touche la suite, ou termine : le dernier point est l’arrivée'),
      h('div', { class: 'par-acts' },
        n > 1 ? btn('Terminer', () => finish(false), 'primary') : null,
        n > 1 ? btn('Revenir au départ', () => finish(true)) : null,
        n > 0 ? btn('Effacer le dernier', () => { draft.pts.pop(); arm(); }) : null,
        btn('Annuler', stop))));
    M.banner.hidden = false; updateMap();
  }
  function stop(){ draft = null; M.placing = null; M.banner.hidden = true; updateMap(); }
  async function finish(loop){
    const d = draft; if (!d || d.pts.length < 2) return;
    const pts = loop ? [...d.pts, { ...d.pts[0] }] : d.pts; stop();
    await store(d.id, pts, 'Parcours enregistré');
  }
  function edit(p, close){
    if (close) close();
    S.view = 'jour'; if (p.day) S.day = p.day; renderAll();
    startPlacing('', () => {}); if (!M.placing) return; // carte indisponible : startPlacing l'a dit
    const x = of(p); preview = null; draft = { id: p.id, name: p.name, pts: [] }; arm();
    if (M.ready && M.eng.fly){ if (x) M.eng.fit(x.line, 17, true); else if (okPt(p)) M.eng.fly(p, 16); }
  }
  async function store(id, points, msg){
    const p = live(id); if (!p) return;
    if (!okPt(p)) await save({ id, lat: points[0].lat, lng: points[0].lng, coordSource: 'carte' });
    await save({ id: parId(id), type: 'parcours', placeId: id, points, route: null, deleted: false, by: meName(), at: new Date().toISOString() }, msg);
    M.sig = ''; schedule(); kick();
  }

  /* ---- fiche et carte de l'étape ---- */
  function mapsUrl(x){
    const mid = x.pts.slice(1, -1), step = Math.max(1, mid.length / 3);
    const way = mid.length <= 3 ? mid : [0, 1, 2].map(i => mid[Math.floor(i * step)]); // 3 passages au plus sur téléphone (limite de Google Maps)
    return 'https://www.google.com/maps/dir/?api=1&travelmode=walking&origin=' + encodeURIComponent(ll(x.a)) + '&destination=' + encodeURIComponent(ll(x.b)) + (x.a.googlePlaceId ? '&origin_place_id=' + encodeURIComponent(x.a.googlePlaceId) : '') + (x.b.googlePlaceId ? '&destination_place_id=' + encodeURIComponent(x.b.googlePlaceId) : '') + (way.length ? '&waypoints=' + encodeURIComponent(way.map(ll).join('|')) : '');
  }
  function section(p, close){
    const x = of(p);
    const b = (t, fn, cls) => h('button', { class: 'btn' + (cls ? ' ' + cls : ''), type: 'button', onclick: fn }, t);
    if (!x) return h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Parcours'),
      h('div', { class: 'muted small' }, 'Une rue, une promenade, un quartier ? Dessine le parcours : il s’affichera en entier, avec le départ et l’arrivée.'),
      h('div', { class: 'row' }, b('Dessiner un parcours', () => edit(p, close))));
    return h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Parcours'),
      h('div', null, h('b', null, label(x).replace('Parcours · ', '')), x.loop ? ' · boucle' : ''),
      (x.loop ? [['Départ et arrivée', x.a]] : [['Départ', x.a], ['Arrivée', x.b]]).map(([t, q]) => h('div', { class: 'spread', style: 'margin-top:6px' },
        h('span', null, h('span', { class: 'muted small' }, t), q.name ? [h('br'), q.name] : null), link('Google Maps', pinUrl(q)))),
      x.route ? null : h('div', { class: 'muted small' }, navigator.onLine ? 'Tracé dans les rues en cours de calcul…' : 'Tracé dans les rues calculé au retour du réseau.'),
      h('div', { class: 'row' }, b('Voir le parcours', () => show(p, close), 'primary'),
        h('a', { class: 'btn', href: mapsUrl(x), target: '_blank', rel: 'noopener' }, 'Suivre dans Google Maps')),
      h('div', { class: 'row' }, b('Redessiner', () => edit(p, close)),
        x.loop ? null : b('Inverser le sens', () => store(p.id, x.pts.slice().reverse(), 'Sens inversé')),
        b('Retirer le parcours', async () => { await removeItem(parId(p.id)); M.sig = ''; toast('Parcours retiré : l’étape redevient un point'); })));
  }
  const chip = p => { const x = of(p); return x ? h('span', { class: 'chip par' }, label(x)) : null; };

  /* ---- tracé dans les rues, calculé en arrière-plan ---- */
  const tries = new Map(); let running = false, timer = null;
  function todo(){
    const cur = currentDay();
    return all('parcours').map(x => ({ x, p: live(x.placeId) })).filter(({ x, p }) => p && Array.isArray(x.points))
      .map(o => ({ ...o, w: of(o.p) })).filter(o => o.w && !o.w.route && (tries.get(parSig(o.w.pts)) || 0) < 3)
      .sort((a, b) => (b.p.day === cur) - (a.p.day === cur));
  }
  async function run(){
    timer = null; if (running || !navigator.onLine) return; running = true; let fail = false;
    try {
      for (let n = 0; n < 40; n++){
        const o = todo()[0]; if (!o || !navigator.onLine) break;
        const sig = parSig(o.w.pts);
        try {
          const r = await walkRoute(o.w.pts, 'via'); const now = of(live(o.p.id));
          if (now && parSig(now.pts) === sig){ // redessiné pendant le calcul : on jette
            const { steps, ...light } = r;
            // tracé aberrant (allée absente de la carte, passage fermé) : on garde la ligne dessinée
            if (r.length > straight(o.w.pts) * 2.2 + 200) Object.assign(light, { drawn: true, shapes: null, length: Math.round(straight(o.w.pts)), time: Math.round(straight(o.w.pts) / 1.3) });
            await save({ id: parId(o.p.id), route: { ...light, sig, at: new Date().toISOString() } }); M.sig = '';
          }
        } catch (e){ console.warn('Tabi parcours', e); tries.set(sig, (tries.get(sig) || 0) + 1); fail = true; }
        await new Promise(r => setTimeout(r, 1200)); // services publics : on reste raisonnable
        if (fail) break;
      }
    } finally { running = false; }
    if (todo().length){ clearTimeout(timer); timer = setTimeout(run, fail ? 30000 : 1500); }
  }
  const kick = () => { if (!running && !timer && todo().length) timer = setTimeout(() => { timer = null; run(); }, 800); };
  window.addEventListener('online', () => { tries.clear(); clearTimeout(timer); timer = null; kick(); });

  return { of, entry, exit, draw, drawDraft, section, chip, kick, show, sig: p => { const x = of(p); return x ? parSig(x.pts) + (x.route ? 'r' : '') : ''; } };
}

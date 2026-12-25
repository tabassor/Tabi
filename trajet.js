// Tabi — étape « transport » (v45) : un train, un bus… va d'un point de départ, à une heure, à un point d'arrivée, à une autre.
// Le trajet précédent mène au départ, le suivant part de l'arrivée, à l'heure d'arrivée. La ligne suivie est dessinée sur la carte.
// Module à part, chargé séparément par app.js : s'il manque ou plante, l'étape reste un simple point.
//
// Données (contrat Drive v13) :
//   trajet : { id: "traj-<id de l'étape>", type: "trajet", placeId, a: {lat,lng,name,time?,googlePlaceId?}, b: {…}, ref, shapes, src, by, at }
//   a.time absent = heure de l'étape. ref : heure de départ pour laquelle b.time est vraie (décalage si l'étape change d'heure).
//   shapes : tracé (polylignes encodées, précision 6), déposé par Claude, ou cherché une fois par l'appli auprès de NAVITIME.
import { pinUrl } from './parcours.js';
import { decode6 } from './routes.js';
import { toMin, toHM } from './depart.js';
export const trajId = id => 'traj-' + id;
const okPt = p => !!p && typeof p.lat === 'number' && typeof p.lng === 'number' && isFinite(p.lat) && isFinite(p.lng);
const ll = q => q.lat + ',' + q.lng;
const sigOf = (a, b) => [a, b].map(p => p.lat.toFixed(4) + ',' + p.lng.toFixed(4)).join(';');
const QUOTA_KEEP = 60; // requêtes NAVITIME gardées pour les recherches à la main

export function encode6(coords){
  let out = '', la = 0, ln = 0;
  const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 0x20){ out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const [x, y] of coords){ const a = Math.round(y * 1e6), b = Math.round(x * 1e6); put(a - la); put(b - ln); la = a; ln = b; }
  return out;
}

const CSS = `
.mk.traj{width:auto;height:24px;min-width:0;padding:0 8px;border-radius:7px;font:700 11.5px var(--f-body,inherit);white-space:nowrap}
.mk.traj.arr{margin-top:-30px}
.mk.traj.arr::after{content:"";position:absolute;left:50%;top:22px;width:2px;height:16px;margin-left:-1px;background:var(--c)}
.mk.traj.off{opacity:.45}
.tj{display:grid;grid-template-columns:auto 14px 1fr;column-gap:7px;align-items:center;margin-top:5px;font-size:13.5px;line-height:1.35}
.tj .t{font-family:var(--f-mono,ui-monospace,monospace);font-weight:700}
.tj .k{color:var(--muted);font-size:12px}
.tj .d{width:10px;height:10px;border-radius:50%;border:2px solid var(--c,var(--stamp));margin:auto;background:var(--surface)}
.tj .d.b{background:var(--c,var(--stamp))}
.tj .l{width:2px;height:100%;min-height:18px;background:var(--c,var(--stamp));margin:auto}
`;
const tint = (el, col) => { el.classList.add('jour'); el.style.setProperty('--c', col); return el; };

export function installTrajet(X){
  const { h, S, M, live, all, bookings, save, removeItem, toast, meName, markerEl, updateMap, renderAll, currentDay, todayIso, schedule, openPlace, openSheet, sheetHead, geoSearch, geoResolve, durTxt, navKey, navUsage, navQuota, bumpNav, navitimeRoutes } = X;
  if (!document.getElementById('traj-css')) document.head.append(h('style', { id: 'traj-css' }, CSS));

  const dec = new WeakMap(); // tracés déjà décodés
  // Trajet d'une étape, ou null. `_pt` : étape déjà ramenée à un de ses bouts.
  function of(p){
    if (!p || p._pt || p.anchor || p.ev || !p.id) return null;
    const x = live(trajId(p.id)); if (!x || x.type !== 'trajet' || !okPt(x.a) || !okPt(x.b)) return null;
    const dep = x.a.time || p.time || null;
    let arr = x.b.time || null, moved = false;
    // l'étape a changé d'heure depuis : on décale l'arrivée d'autant, en le signalant
    if (arr && dep && x.ref && x.ref !== dep){ arr = toHM(toMin(arr) + toMin(dep) - toMin(x.ref)); moved = true; }
    let segs = Array.isArray(x.shapes) ? dec.get(x.shapes) : [];
    if (!segs) dec.set(x.shapes, segs = x.shapes.map(decode6).filter(c => c.length > 1));
    const min = dep && arr ? ((toMin(arr) - toMin(dep)) % 1440 + 1440) % 1440 : null;
    return { item: x, a: { ...x.a, time: dep }, b: { ...x.b, time: arr }, moved, segs, line: segs.length ? segs.flat() : [[x.a.lng, x.a.lat], [x.b.lng, x.b.lat]], min };
  }
  const end = (p, k) => { const x = of(p); if (!x) return p; const q = x[k];
    return { ...p, lat: q.lat, lng: q.lng, time: q.time, coordSource: 'carte', mapsUrl: pinUrl(q), googlePlaceId: q.googlePlaceId || null, _pt: true, _off: k === 'b' }; };
  const entry = p => end(p, 'a'), exit = p => end(p, 'b');
  const tm = (x, k) => x[k].time ? (k === 'b' && x.moved ? '≈ ' : '') + x[k].time : '';

  /* ---- carte ---- */
  function draw(E, lines, p, num, col){
    const x = of(p); if (!x) return null;
    const off = p.status === 'skipped', done = p.status === 'visited';
    if (!off){
      if (x.segs.length) x.segs.forEach(c => lines.push({ coords: c, color: col, width: done ? 6 : 5, opacity: done ? 1 : 0.8, casing: true }));
      else lines.push({ coords: x.line, color: col, width: 4, dash: true });
    }
    const mk = (cls, t, k) => E.marker(tint(markerEl('traj ' + cls + (done ? ' v' : '') + (off ? ' off' : ''), num + ' ' + t + (x[k].time ? ' ' + tm(x, k) : ''), () => openEnd(p, t, k), num + '. ' + p.name + ' · ' + t.toLowerCase() + (x[k].name ? ' : ' + x[k].name : '') + (x[k].time ? ' à ' + x[k].time : '')), col), x[k]);
    mk('arr', 'Arrivée', 'b'); mk('dep', 'Départ', 'a');
    return x.line;
  }
  const link = (t, href, cls) => h('a', { class: 'btn' + (cls ? ' ' + cls : ''), href, target: '_blank', rel: 'noopener' }, t);
  const btn = (t, fn, cls) => h('button', { class: 'btn' + (cls ? ' ' + cls : ''), type: 'button', onclick: fn }, t);
  const goUrl = q => 'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + encodeURIComponent(ll(q)) + (q.googlePlaceId ? '&destination_place_id=' + encodeURIComponent(q.googlePlaceId) : '');
  function openEnd(p, t, k){
    openSheet(close => { const x = of(live(p.id)); if (!x) return null; const q = x[k];
      return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t },
        sheetHead(t + ' · ' + p.name, close),
        h('div', { class: 'sec' }, h('div', null, q.time ? h('b', { class: 'mono' }, tm(x, k) + ' ') : null, q.name || ''),
          h('div', { class: 'row' }, link('Y aller', goUrl(q), 'primary'), link('Voir dans Google Maps', pinUrl(q)), btn('Fiche de l’étape', () => { close(); openPlace(p.id); }))),
        h('div', { style: 'height:10px' })); });
  }
  let preview = null; // trajet d'une idée ou suggestion, montré sur la journée affichée
  function drawPreview(E, lines, col){
    if (!preview) return; const p = live(preview.id);
    if (!p || preview.day !== currentDay() || (p.day === preview.day && p.status !== 'suggested')) preview = null; else draw(E, lines, p, '★', col);
  }
  function show(p, close){
    if (close) close();
    const x = of(p); if (!x) return;
    S.view = 'jour'; if (p.day) S.day = p.day;
    if (!p.day || p.status === 'suggested') preview = { id: p.id, day: currentDay() };
    M.focus = null; renderAll();
    setTimeout(() => { if (M.eng && M.eng.fit) M.eng.fit(x.line, 16, true); if (M.el) M.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 120);
  }

  /* ---- ligne de la journée et fiche ---- */
  const table = x => h('div', { class: 'tj' },
    h('span', { class: 't' }, tm(x, 'a') || '--:--'), h('span', { class: 'd' }), h('span', null, h('span', { class: 'k' }, 'Départ '), x.a.name || 'Lieu de départ'),
    h('span', { class: 'k' }, x.min ? durTxt(x.min) : ''), h('span', { class: 'l' }), h('span'),
    h('span', { class: 't' }, tm(x, 'b') || '--:--'), h('span', { class: 'd b' }), h('span', null, h('span', { class: 'k' }, 'Arrivée '), x.b.name || 'Lieu d’arrivée'));
  const chip = p => { const x = of(p); return x ? table(x) : null; };
  function section(p, close){
    const x = of(p);
    if (!x) return h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Trajet'),
      h('div', { class: 'muted small' }, 'Un train, un bus, un bateau ? Indique où et quand il arrive : la ligne sera dessinée sur la carte et l’étape suivante partira de l’arrivée.'),
      h('div', { class: 'row' }, btn('Indiquer l’arrivée', () => edit(p, close))));
    return h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Trajet'), table(x),
      x.moved ? h('div', { class: 'small warn-t' }, 'L’heure de l’étape a changé : arrivée décalée d’autant, à vérifier.') : null,
      x.segs.length ? null : h('div', { class: 'muted small' }, 'Ligne exacte non connue : trait direct sur la carte.'),
      h('div', { class: 'row' }, btn('Voir le trajet', () => show(p, close), 'primary'),
        link('Google Maps : départ', pinUrl(x.a)), link('Google Maps : arrivée', pinUrl(x.b))),
      h('div', { class: 'row' }, btn('Modifier le trajet', () => edit(p, close)),
        btn('Retirer le trajet', async () => { await removeItem(trajId(p.id)); M.sig = ''; toast('Trajet retiré : l’étape redevient un point'); })));
  }

  /* ---- saisie : départ et arrivée, lieu et heure ---- */
  function edit(p, close0){
    if (close0) close0();
    const x = of(p), bk = bookings().filter(b => b.placeId === p.id && b.kind === 'transport' && !b.cancelled), b1 = bk.length === 1 ? bk[0] : null;
    const st = { a: x ? { ...x.a } : okPt(p) ? { lat: p.lat, lng: p.lng, name: p.name, googlePlaceId: p.googlePlaceId || null } : null, b: x ? { ...x.b } : null,
      t: { a: (x && x.a.time) || p.time || (b1 && b1.time) || '', b: (x && x.b.time) || (b1 && b1.endTime) || '' },
      q: { a: '', b: '' }, res: { a: null, b: null }, busy: '', err: '' };
    if (st.a && !x){ const m = /^(?:.*[,:]\s*)?([^,:→]+?)\s*→/.exec(p.name || ''); if (m) st.a.name = m[1]; }
    const draw = () => S.sheet && S.sheet.render();
    async function search(k){
      const q = st.q[k].trim(); if (!q) return;
      st.busy = k; st.err = ''; st.res[k] = null; draw();
      try { const r = await geoSearch(q); st.res[k] = { session: r.session, list: r.list.slice(0, 5) }; if (!r.list.length) st.err = 'Aucun résultat. Essaie le nom japonais ou anglais.'; }
      catch { st.err = 'Recherche indisponible pour l’instant.'; }
      st.busy = ''; draw();
    }
    async function pick(k, r){
      st.busy = k; draw();
      try { const c = await geoResolve(r, st.res[k].session); st[k] = { lat: +(+c.lat).toFixed(6), lng: +(+c.lng).toFixed(6), name: r.name, googlePlaceId: r.src === 'g' ? r.id : null }; st.res[k] = null; st.q[k] = ''; }
      catch { st.err = 'Position de ce lieu indisponible.'; }
      st.busy = ''; draw();
    }
    const bloc = (k, t) => h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, t),
      h('div', null, st[k] ? h('b', null, st[k].name || 'Lieu choisi') : h('span', { class: 'muted' }, 'Pas encore choisi')),
      h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('input', { type: 'search', style: 'flex:1;min-width:0', placeholder: st[k] ? 'Changer de lieu' : 'Gare, arrêt, port…', 'aria-label': t + ' : lieu', value: st.q[k], oninput: e => { st.q[k] = e.target.value; }, onkeydown: e => { if (e.key === 'Enter'){ e.preventDefault(); search(k); } } }),
        btn('Chercher', () => search(k))),
      st.busy === k ? h('div', { class: 'row muted small' }, h('span', { class: 'spin' }), 'Recherche…') : null,
      st.res[k] && st.res[k].list.length ? h('div', { class: 'results' }, st.res[k].list.map(r => h('button', { type: 'button', onclick: () => pick(k, r) }, h('strong', null, r.name), h('div', { class: 'muted small' }, r.sub || '')))) : null,
      h('label', { class: 'f' }, 'Heure', h('input', { type: 'time', 'aria-label': t + ' : heure', value: st.t[k], oninput: e => { st.t[k] = e.target.value; }, onchange: e => { st.t[k] = e.target.value; } })));
    async function store(close){
      if (!st.a || !st.b){ st.err = st.a ? 'Choisis le lieu d’arrivée.' : 'Choisis le lieu de départ.'; return draw(); }
      if (st.t.b && !st.t.a){ st.err = 'Indique aussi l’heure de départ.'; return draw(); }
      const cur = live(p.id); if (!cur) return close();
      const clean = (q, time) => { const { time: _t, ...r } = q; return time ? { ...r, time } : r; };
      const same = x && sigOf(x.a, x.b) === sigOf(st.a, st.b);
      const upd = {}; if (!okPt(cur)) Object.assign(upd, { lat: st.a.lat, lng: st.a.lng, coordSource: 'carte' });
      if (!cur.time && st.t.a) upd.time = st.t.a;
      if (Object.keys(upd).length) await save({ id: p.id, ...upd });
      const time = upd.time || cur.time || null;
      await save({ id: trajId(p.id), type: 'trajet', placeId: p.id, a: clean(st.a, st.t.a && st.t.a !== time ? st.t.a : null), b: clean(st.b, st.t.b || null), ref: st.t.a || null,
        shapes: same ? x.item.shapes || null : null, src: same ? x.item.src || null : null, deleted: false, by: meName(), at: new Date().toISOString() }, 'Trajet enregistré');
      tries.delete(sigOf(st.a, st.b)); M.sig = ''; schedule(); close(); kick();
    }
    openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Trajet' }, sheetHead('Trajet · ' + p.name, close),
      bloc('a', 'Départ'), bloc('b', 'Arrivée'),
      h('div', { class: 'sec' }, st.err ? h('div', { class: 'small warn-t', role: 'alert' }, st.err) : null, h('div', { class: 'row' }, btn('Enregistrer', () => store(close), 'primary'), btn('Annuler', close)))));
  }

  /* ---- ligne suivie, cherchée une seule fois auprès de NAVITIME quand personne ne l'a déposée ---- */
  const tries = new Set(); let running = false, timer = null;
  const todo = () => all('trajet').map(x => ({ x, p: live(x.placeId) })).filter(({ x, p }) => p && p.day && p.day >= todayIso() && !x.shapes && okPt(x.a) && okPt(x.b) && !tries.has(sigOf(x.a, x.b)));
  async function run(){
    timer = null; if (running) return; running = true;
    try {
      for (let o; navigator.onLine && navKey() && navUsage() < navQuota() - QUOTA_KEEP && (o = todo()[0]);){
        const sig = sigOf(o.x.a, o.x.b), t = of(o.p); tries.add(sig);
        try {
          const rs = await navitimeRoutes(navKey(), t.a, t.b, o.p.day + 'T' + (t.a.time || '10:00') + ':00', 'start'); await bumpNav();
          // même durée à peu près, sinon c'est un autre chemin (NAVITIME ne donne pas les bus)
          const r = rs.filter(r => r.shapes.length && r.secs.some(s => s.t === 'm' && s.move !== 'walk') && (!t.min || (r.min >= t.min * 0.5 && r.min <= t.min * 1.6 + 10)))
            .sort((u, v) => t.min ? Math.abs(u.min - t.min) - Math.abs(v.min - t.min) : u.min - v.min)[0];
          const now = live(o.x.id);
          if (r && now && !now.shapes && sigOf(now.a, now.b) === sig){ await save({ id: now.id, shapes: r.shapes.map(s => encode6(s.coords)), src: 'NAVITIME' }); M.sig = ''; }
        } catch (e){ console.warn('Tabi trajet', e); if (e.status) await bumpNav().catch(() => {}); if (e.status === 429 || e.status === 403) break; }
        await new Promise(r => setTimeout(r, 1200));
      }
    } finally { running = false; }
  }
  const kick = () => { if (!running && !timer && navKey() && todo().length) timer = setTimeout(run, 3000); };

  return { of, entry, exit, draw, drawPreview, section, chip, kick, show };
}

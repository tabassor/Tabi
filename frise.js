// Tabi — vue « Frise » (onglet Itinéraire) : tout le voyage d'un coup d'œil.
// Lecture seule, construite à partir des étapes, réservations et hôtels existants : aucune donnée dupliquée.
// Pastilles d'état (vert réservé, rouge à réserver, violet option), compteur du reste à faire,
// frise verticale (téléphone) ou horizontale (bouton, paysage, grand écran), dossier à imprimer.

const PAL = ['#0B7A75', '#B4532A', '#2F6DB5', '#7A6A12', '#A8326E', '#4B5BA8', '#2B7A57', '#C0392B'];
const STATES = ['none', 'todo', 'done', 'option'];
const STATE_L = { done: 'Réservé', todo: 'À réserver', option: 'Option à décider', free: 'Sans réservation' };
const STATE_S = { done: '✓', todo: '!', option: '?', free: '–' };
const MAIN = new Set(['visite', 'temple', 'musee', 'expo', 'parc', 'vue', 'activite', 'onsen', 'facade', 'ambiance', 'photo']);
const SECOND = new Set(['resto', 'cafe']);
const MINOR = new Set(['transport', 'hotel']);
const SUMMARY_MAX = 4;
// Formats d'impression (paysage). B4 = format japonais JIS (257 × 364 mm), celui des konbini.
const PR_FMT = {
  a4: { l: 'A4 paysage', size: '297mm 210mm', fs: 7.5 },
  a3: { l: 'A3 paysage', size: '420mm 297mm', fs: 10.5 },
  b4: { l: 'B4 paysage (Japon, konbini)', size: '364mm 257mm', fs: 9 },
};

export function installFrise(X){
  const { h, S, all, live, save, toast, fmtDay, todayIso, tripDays, trip, daySeq, bookings, bookingsOf, mediaOf, places, placesOf,
    openPlace, openBooking, openSheet, sheetHead, kindIcon, kindKey, KINDS, LS, renderAll } = X;

  const F = {
    itin: LS.get('tabi.itinMode') === 'frise' ? 'frise' : 'liste',
    mode: LS.get('tabi.friseMode') === 'detail' ? 'detail' : 'resume',
    dir: 'auto', flip: new Set(), filter: false, centered: false,
  };
  const active = () => S.view === 'itin' && F.itin === 'frise';
  const mqH = matchMedia('(min-width: 900px), (orientation: landscape) and (max-height: 540px)');
  // Tourner le téléphone ré-applique le choix automatique (le bouton ⇆ vaut jusqu'à la prochaine rotation).
  mqH.addEventListener && mqH.addEventListener('change', () => { F.dir = 'auto'; F.centered = false; if (active()) renderAll(); });
  const horiz = () => F.dir === 'h' || (F.dir === 'auto' && mqH.matches);

  /* ---------- heure du Japon ---------- */
  // `bookingOpens` : ISO ; sans fuseau, il est lu en heure du Japon (+09:00).
  function jst(s){
    if (!s || typeof s !== 'string') return null;
    let t = s.trim();
    if (/^\d{4}-\d\d-\d\d$/.test(t)) t += 'T00:00';
    if (!/[zZ]$|[+-]\d\d:?\d\d$/.test(t)) t += (/T\d\d:\d\d$/.test(t) ? ':00' : '') + '+09:00';
    const d = new Date(t); return isNaN(d) ? null : d;
  }
  const toJstInput = s => { const d = jst(s); return d ? new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16) : ''; };
  const fmtJst = d => d.toLocaleString('fr-FR', { timeZone: 'Asia/Tokyo', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function opensText(s, noCount){
    const d = jst(s); if (!d) return null;
    const ms = d.getTime() - Date.now();
    if (ms <= 0) return { t: 'ventes ouvertes', now: true };
    const hrs = ms / 3600e3;
    const soon = noCount ? '' : hrs < 48 ? ' · dans ' + Math.max(1, Math.round(hrs)) + ' h' : hrs < 24 * 7 ? ' · dans ' + Math.round(hrs / 24) + ' j' : '';
    return { t: 'ouvre le ' + fmtJst(d) + ' (Japon)' + soon, soon: hrs < 24 * 7 };
  }

  /* ---------- états de réservation ---------- */
  const linkedActive = p => bookings().filter(b => b.placeId === p.id && !b.cancelled);
  // Une réservation liée non annulée l'emporte toujours ; sinon le champ `booking` ; sinon rien à réserver.
  function rawState(p){
    if (p.ev) return 'done';
    if (linkedActive(p).length) return 'done';
    return STATES.includes(p.booking) ? p.booking : 'none';
  }
  const isPrivate = p => {
    if (p.ev){ const b = live(p.bookingId); return !!(b && b.private); }
    if (p.private) return true;
    const l = p.lieuId && live(p.lieuId); if (l && l.private) return true;
    return bookings().some(b => b.placeId === p.id && b.private);
  };
  // Groupes d'options : `options` relie deux étapes ; le lien se lit dans les deux sens, les chaînes forment un groupe.
  function optionGroups(){
    const ps = places(); const ids = new Set(ps.map(p => p.id)); const par = new Map();
    const find = x => { while (par.has(x) && par.get(x) !== x) x = par.get(x); return x; };
    ps.forEach(p => { if (p.options && ids.has(p.options) && p.options !== p.id){ par.set(p.id, par.get(p.id) || p.id); par.set(p.options, par.get(p.options) || p.options); const a = find(p.id), b = find(p.options); if (a !== b) par.set(a, b); } });
    const g = new Map(); for (const id of par.keys()) g.set(id, find(id));
    return g;
  }

  /* ---------- modèle d'une journée ---------- */
  const cleanCity = s => (s || '').split(/[(（,、]/)[0].trim();
  const quarter = s => { const m = /[(（]([^)）]+)[)）]/.exec(s || ''); return (m ? m[1] : s || '').trim(); };
  function dayModel(d, i, ds, groups){
    const { A, stops } = daySeq(d);
    const items = stops.filter(p => p.kind !== 'hotel' || p.ev).map(p => ({ p, key: p.id || 'b:' + p.bookingId, state: rawState(p), priv: isPrivate(p),
      grp: p.id ? groups.get(p.id) || null : null, skipped: p.status === 'skipped' }));
    // options du même jour : choix fait si l'une est réservée ; sinon toutes en violet
    const byG = new Map();
    items.forEach(it => { if (it.grp && !it.skipped){ if (!byG.has(it.grp)) byG.set(it.grp, []); byG.get(it.grp).push(it); } });
    for (const [gid, mem] of byG){
      if (mem.length < 2){ mem[0].grp = null; continue; }
      const chosen = mem.find(m => m.state === 'done');
      mem.forEach(m => { if (chosen){ if (m !== chosen){ m.dropped = true; m.state = 'none'; } } else m.state = 'option'; });
      mem.forEach(m => { m.mates = mem; });
      byG.set(gid, mem);
    }
    items.forEach(it => { if (it.grp && !it.mates) it.grp = null; });
    // nuit
    let night = null;
    if (i < ds.length - 1){
      if (A.end){ const b = live(A.end.bookingId); night = { name: A.end.name, bookingId: A.end.bookingId, city: A.end.city, state: 'done', priv: !!(b && b.private) }; }
      else {
        const tr = bookingsOf(d).find(b => b.kind === 'transport' && !b.cancelled && b.endDate && b.endDate > d);
        night = tr ? { name: tr.title, bookingId: tr.id, transit: true, state: 'none', priv: !!tr.private } : { todo: true, state: 'todo' };
      }
    }
    // titre : quartier ou ville la plus présente parmi les étapes, sinon la ville de la nuit
    const cnt = new Map(); items.forEach(it => { const c = quarter(it.p.city); if (c) cnt.set(c, (cnt.get(c) || 0) + 1); });
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
    const title = top.join(' · ') || cleanCity((A.end && A.end.city) || (A.start && A.start.city)) || '';
    const segCity = cleanCity((A.end && A.end.city) || (A.start && A.start.city) || '') || null;
    return { d, i, A, items, night, title, segCity, today: d === todayIso() };
  }
  function model(){
    const ds = tripDays(); const groups = optionGroups();
    const days = ds.map((d, i) => dayModel(d, i, ds, groups));
    // tronçons : nuits consécutives dans la même ville
    // jours sans ville (départ, vol de nuit) : rattachés au tronçon suivant, ou au précédent
    const first = (days.find(m => m.segCity) || {}).segCity || 'Voyage';
    const segs = []; let prev = null;
    days.forEach(m => {
      const c = m.segCity || prev || first;
      const cur = segs[segs.length - 1];
      if (cur && cur.key === c.toLowerCase()) cur.days.push(m);
      else segs.push({ key: c.toLowerCase(), city: c, days: [m] });
      prev = c;
    });
    segs.forEach((s, k) => { s.color = PAL[k % PAL.length]; s.days.forEach(m => { m.color = s.color; m.seg = s; }); });
    const todos = days.flatMap(m => m.items.filter(it => it.state === 'todo' && !it.skipped).map(it => ({ m, it })));
    const nightTodos = days.filter(m => m.night && m.night.todo);
    const options = new Set(days.flatMap(m => m.items.filter(it => it.state === 'option' && !it.skipped).map(it => it.grp)));
    return { days, segs, nTodo: todos.length + nightTodos.length, nOpt: options.size };
  }

  // Mode résumé : rouges et violettes toujours ; puis réservées, activités marquantes, restos, le reste ; trajets exclus.
  function pick(items){
    const score = it => it.state === 'todo' || it.state === 'option' ? 0 : MINOR.has(it.p.kind) ? 9 : it.dropped ? 8
      : it.state === 'done' ? 1 : MAIN.has(it.p.kind) ? 2 : SECOND.has(it.p.kind) ? 3 : 4;
    const units = []; const seen = new Set();
    items.forEach((it, k) => {
      // groupe d'options non tranché : une seule unité ; tranché : l'étape retenue seule, les autres écartées du résumé
      if (it.mates && !it.mates.some(m => m.dropped)){ if (seen.has(it.grp)) return; seen.add(it.grp); units.push({ k, s: Math.min(...it.mates.map(score)), list: it.mates }); }
      else units.push({ k, s: score(it), list: [it] });
    });
    const must = units.filter(u => u.s === 0);
    const rest = units.filter(u => u.s > 0 && u.s < 8).sort((a, b) => a.s - b.s || a.k - b.k).slice(0, Math.max(0, SUMMARY_MAX - must.length));
    const shown = [...must, ...rest].sort((a, b) => a.k - b.k);
    return { shown, hidden: units.length - shown.length };
  }
  function units(items){
    const out = []; const seen = new Set();
    items.forEach((it, k) => { if (it.mates){ if (seen.has(it.grp)) return; seen.add(it.grp); out.push({ k, list: it.mates }); } else out.push({ k, list: [it] }); });
    return out;
  }

  /* ---------- rendu écran ---------- */
  const pastille = st => STATE_L[st] ? h('span', { class: 'pst pst-' + st, title: STATE_L[st], 'aria-label': STATE_L[st], role: 'img' }, STATE_S[st]) : null;
  const openItem = it => it.p.ev ? openBooking(it.p.bookingId) : openPlace(it.p.id);
  function stepEl(it, detail){
    const p = it.p; const lb = p.ev ? live(p.bookingId) : linkedActive(p)[0] || null;
    const tickets = lb ? mediaOf('bookingId', lb.id, 'billet').length : 0;
    const op = it.state === 'todo' && p.bookingOpens ? opensText(p.bookingOpens) : null;
    const trajet = p.kind === 'transport'; const ps = trajet && it.state === 'none' ? 'free' : it.state;
    return h('li', { class: 'fr-st' + (trajet ? ' trajet' : '') + (it.skipped ? ' skip' : '') + (it.dropped ? ' drop' : '') + (p.status === 'visited' ? ' done' : '') },
      h('button', { class: 'fr-sb', type: 'button', onclick: () => openItem(it), 'aria-label': (p.time ? p.time + ' ' : '') + p.name + (STATE_L[ps] ? ' · ' + STATE_L[ps] : '') },
        detail || p.time ? h('span', { class: 'fr-t mono' }, p.time || '') : null,
        detail ? h('span', { class: 'fr-k k-' + kindKey(p.kind) }, kindIcon(kindKey(p.kind))) : null,
        h('span', { class: 'fr-n' }, p.name),
        pastille(ps)),
      op ? h('div', { class: 'fr-op' + (op.soon ? ' soon' : '') }, op.t) : null,
      detail && (p.bookingUrl || tickets) ? h('div', { class: 'fr-links' },
        p.bookingUrl ? h('a', { class: 'btn ghost', href: p.bookingUrl, target: '_blank', rel: 'noopener' }, 'Réserver ↗') : null,
        tickets ? h('button', { class: 'btn ghost', type: 'button', onclick: () => openBooking(lb.id) }, 'Billet' + (tickets > 1 ? 's · ' + tickets : '')) : null) : null);
  }
  function unitEl(u, detail){
    if (u.list.length === 1) return stepEl(u.list[0], detail);
    return h('li', { class: 'fr-grp' }, h('div', { class: 'fr-grp-l small' }, u.list.some(x => x.dropped) ? 'Choix fait' : 'Au choix'),
      h('ul', { class: 'fr-grp-in' }, u.list.map(it => stepEl(it, detail))));
  }
  function nightEl(n){
    if (!n) return null;
    if (n.todo) return h('div', { class: 'fr-night todo' }, pastille('todo'), 'Nuit à réserver');
    return h('button', { class: 'fr-night', type: 'button', onclick: () => openBooking(n.bookingId) },
      n.transit ? '✈ Nuit en transport · ' : 'Nuit à ', h('b', null, n.name), n.state === 'done' ? pastille('done') : null);
  }
  function dayEl(m, D){
    const open = F.filter || ((F.mode === 'detail') !== F.flip.has(m.d));
    let list, more = 0;
    if (F.filter){ list = units(m.items.filter(it => it.state === 'todo' && !it.skipped)); }
    else if (open) list = units(m.items);
    else { const r = pick(m.items); list = r.shown; more = r.hidden; }
    const head = h('button', { class: 'fr-dh', type: 'button', 'aria-expanded': String(open), onclick: () => { if (F.filter) return; F.flip.has(m.d) ? F.flip.delete(m.d) : F.flip.add(m.d); renderAll(); } },
      h('span', { class: 'fr-date' }, h('b', null, fmtDay(m.d, { weekday: 'short', day: 'numeric', month: 'short' })), h('span', { class: 'mono muted' }, ' J' + (m.i + 1)), m.today ? h('span', { class: 'chip solid' }, 'aujourd’hui') : null),
      m.title ? h('span', { class: 'fr-title' }, m.title) : null);
    const nt = !F.filter || (m.night && m.night.todo) ? nightEl(m.night) : null;
    return h('article', { class: 'fr-day' + (m.today ? ' today' : '') + (open ? ' open' : ''), 'data-d': m.d, style: '--c:' + m.color },
      head,
      list.length ? h('ul', { class: 'fr-steps' }, list.map(u => unitEl(u, open))) : (F.filter ? null : h('div', { class: 'muted small fr-empty' }, 'Journée libre')),
      more ? h('button', { class: 'fr-more small', type: 'button', onclick: () => { F.flip.add(m.d); renderAll(); } }, '+ ' + more + ' étape' + (more > 1 ? 's' : '')) : null,
      nt);
  }
  function viewFrise(){
    const t = trip(); const D = model();
    const H = horiz();
    // garder le défilement horizontal d'un rendu à l'autre (synchro toutes les 45 s)
    const old = document.querySelector('.frise .fr-track'); const sx = old && old.dataset.dir === 'h' ? old.scrollLeft : null;
    const segs = D.segs.map(s => {
      const days = F.filter ? s.days.filter(m => m.items.some(it => it.state === 'todo' && !it.skipped) || (m.night && m.night.todo)) : s.days;
      if (!days.length) return null;
      const a = s.days[0].d, b = s.days[s.days.length - 1].d;
      return h('section', { class: 'fr-seg', style: '--c:' + s.color, 'aria-label': s.city },
        h('div', { class: 'fr-seg-h' }, h('span', { class: 'fr-seg-n' }, s.city), h('span', { class: 'mono muted small' }, fmtDay(a, { day: 'numeric', month: 'numeric' }) + (a !== b ? ' → ' + fmtDay(b, { day: 'numeric', month: 'numeric' }) : ''))),
        h('div', { class: 'fr-days' }, days.map(m => dayEl(m, D))));
    }).filter(Boolean);
    const track = h('div', { class: 'fr-track', 'data-dir': H ? 'h' : 'v' }, segs.length ? segs : h('div', { class: 'empty' }, h('h3', null, 'Rien à réserver'), h('span', null, 'Toutes les étapes marquées « à réserver » sont faites.')));
    requestAnimationFrame(() => {
      if (sx != null && H && F.centered){ track.scrollLeft = sx; return; }
      if (F.centered) return; F.centered = true;
      const ds = tripDays(); const td = todayIso();
      const target = ds.includes(td) ? td : td > ds[ds.length - 1] ? ds[ds.length - 1] : null;
      const el = target && track.querySelector('.fr-day[data-d="' + target + '"]'); if (!el) return;
      if (H){ track.scrollLeft = Math.max(0, el.offsetLeft - (track.clientWidth - el.clientWidth) / 2); const top = track.getBoundingClientRect().top; if (top < 0 || top > innerHeight * 0.6) window.scrollTo(0, Math.max(0, scrollY + top - 160)); }
      else el.scrollIntoView({ block: 'center' });
    });
    const bar = h('div', { class: 'fr-bar' },
      D.nTodo || F.filter ? h('button', { class: 'btn fr-count' + (F.filter ? ' on' : ''), type: 'button', 'aria-pressed': String(F.filter), onclick: () => { F.filter = !F.filter; F.centered = !F.filter ? false : true; renderAll(); } },
        F.filter ? '← Toute la frise' : [pastille('todo'), D.nTodo + ' réservation' + (D.nTodo > 1 ? 's' : '') + ' à faire'])
        : h('span', { class: 'chip solid' }, '✓ Rien à réserver'),
      D.nOpt && !F.filter ? h('span', { class: 'chip fr-optc' }, D.nOpt + ' option' + (D.nOpt > 1 ? 's' : '') + ' à décider') : null,
      h('div', { class: 'seg-row', role: 'group', 'aria-label': 'Niveau de détail' },
        ['resume', 'detail'].map(k => h('button', { class: 'seg' + (F.mode === k ? ' on' : ''), type: 'button', 'aria-pressed': String(F.mode === k), onclick: () => { F.mode = k; F.flip.clear(); LS.set('tabi.friseMode', k); renderAll(); } }, k === 'resume' ? 'Résumé' : 'Détail'))),
      h('button', { class: 'btn', type: 'button', onclick: () => { F.dir = H ? 'v' : 'h'; F.centered = false; renderAll(); }, 'aria-label': H ? 'Frise verticale' : 'Frise horizontale', title: H ? 'Frise verticale' : 'Frise horizontale' }, H ? '⇅' : '⇆'),
      h('button', { class: 'btn', type: 'button', onclick: openPrint }, 'Imprimer'));
    return [
      h('div', { class: 'frise' + (H ? ' h' : ' v') },
        h('div', null, h('div', { class: 'eyebrow' }, tripDays().length + ' jours · ' + fmtDay(t.start, { day: 'numeric', month: 'short' }) + ' → ' + fmtDay(t.end, { day: 'numeric', month: 'short', year: 'numeric' })), h('h2', null, t.name)),
        bar,
        h('div', { class: 'fr-legend small muted' }, pastille('done'), 'réservé', pastille('todo'), 'à réserver', pastille('option'), 'option à décider', pastille('free'), 'trajet sans réservation'),
        track)];
  }
  function switcher(){
    return h('div', { class: 'seg-row itin-sw', role: 'tablist', 'aria-label': 'Présentation' },
      [['liste', 'Liste'], ['frise', 'Frise']].map(([k, l]) => h('button', { class: 'seg' + (F.itin === k ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(F.itin === k),
        onclick: () => { if (F.itin === k) return; F.itin = k; F.centered = false; F.filter = false; LS.set('tabi.itinMode', k); window.scrollTo(0, 0); renderAll(); } }, l)));
  }

  /* ---------- dossier à imprimer ---------- */
  function openPrint(){
    const st = { fmt: LS.get('tabi.prFmt') || ((Intl.DateTimeFormat().resolvedOptions().timeZone || '') === 'Asia/Tokyo' ? 'b4' : 'a4'), detail: true };
    if (!PR_FMT[st.fmt]) st.fmt = 'a4';
    openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Imprimer la frise' },
      sheetHead('Imprimer la frise', close),
      h('div', { class: 'sec' },
        h('label', { class: 'f' }, 'Format', h('select', { id: 'pr-fmt', onchange: e => { st.fmt = e.target.value; LS.set('tabi.prFmt', st.fmt); } },
          Object.entries(PR_FMT).map(([k, v]) => h('option', { value: k, selected: k === st.fmt ? true : null }, v.l)))),
        h('label', { class: 'row' }, h('input', { type: 'checkbox', id: 'pr-detail', checked: st.detail, onchange: e => { st.detail = e.target.checked; } }), 'Ajouter une page de détail par tronçon'),
        h('div', { class: 'muted small' }, 'Une page « vue d’ensemble » (résumé), puis le détail. Jamais imprimés : adresses, numéros de réservation, téléphones, liens, lieux et rendez-vous marqués « privé ».'),
        h('div', { class: 'muted small' }, 'Sur iPhone, Safari choisit lui-même le format du papier. Pour un format exact (ou un PDF pour le konbini), imprime depuis Chrome sur ordinateur ou Android, « Enregistrer en PDF ».'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { close(true); printNow(st.fmt, st.detail); } }, 'Imprimer')))));
  }
  const prSym = st => STATE_L[st] ? h('span', { class: 'pr-s pr-' + st }, STATE_S[st]) : null;
  function prItem(it, detail, tag){
    const p = it.p; const op = it.state === 'todo' && p.bookingOpens ? opensText(p.bookingOpens, true) : null;
    return h(tag || 'li', { class: (it.dropped ? 'drop' : '') + (it.skipped ? ' skip' : '') },
      p.time ? h('span', { class: 'pr-t' }, p.time + ' ') : null, p.name, ' ', prSym(it.state),
      detail && op && !op.now ? h(tag ? 'span' : 'div', { class: 'pr-op' }, op.t) : null);
  }
  function prDay(m, detail){
    const items = m.items.filter(it => !it.priv);
    const list = detail ? units(items) : pick(items).shown;
    const n = m.night;
    return h('div', { class: 'pr-day', style: '--c:' + m.color },
      h('div', { class: 'pr-dh' }, h('b', null, fmtDay(m.d, { weekday: 'short', day: 'numeric', month: 'short' })), ' J' + (m.i + 1)),
      m.title ? h('div', { class: 'pr-ti' }, m.title) : null,
      h('ul', null, list.map(u => { const l = u.list.filter(x => !x.priv); if (!l.length) return null; return l.length === 1 ? prItem(l[0], detail) : h('li', { class: 'pr-grp' }, l.map((it, k) => [k ? ' / ' : '', prItem(it, detail, 'span')])); })),
      n ? h('div', { class: 'pr-night' }, n.todo ? [prSym('todo'), ' Nuit à réserver'] : n.priv ? 'Nuit : —' : [(n.transit ? 'Nuit en transport : ' : 'Nuit : '), n.name]) : null);
  }
  function printNow(fmt, detail){
    const t = trip(); const D = model(); const P = PR_FMT[fmt] || PR_FMT.a4;
    let root = document.getElementById('printRoot');
    if (!root){ root = h('div', { id: 'printRoot' }); document.body.append(root); }
    const n = D.days.length; const cols = n > 8 ? Math.ceil(n / 2) : Math.max(n, 1);
    const legend = h('div', { class: 'pr-leg' }, prSym('done'), ' réservé  ', prSym('todo'), ' à réserver  ', prSym('option'), ' option à décider');
    const segNames = h('div', { class: 'pr-segs' }, D.segs.map(s => h('span', { style: '--c:' + s.color }, h('i'), s.city + ' · ' + fmtDay(s.days[0].d, { day: 'numeric', month: 'numeric' }) + (s.days.length > 1 ? '→' + fmtDay(s.days[s.days.length - 1].d, { day: 'numeric', month: 'numeric' }) : ''))));
    const pages = [h('section', { class: 'pr-page' },
      h('div', { class: 'pr-head' }, h('h1', null, t.name), h('span', null, fmtDay(t.start, { day: 'numeric', month: 'long' }) + ' → ' + fmtDay(t.end, { day: 'numeric', month: 'long', year: 'numeric' }) + ' · vue d’ensemble'), legend),
      segNames,
      h('div', { class: 'pr-grid', style: '--cols:' + cols }, D.days.map(m => prDay(m, false))))];
    if (detail) D.segs.forEach(s => {
      for (let k = 0; k < s.days.length; k += 7){
        const chunk = s.days.slice(k, k + 7);
        pages.push(h('section', { class: 'pr-page' },
          h('div', { class: 'pr-head', style: '--c:' + s.color }, h('h1', null, h('i', { class: 'pr-sw' }), s.city), h('span', null, fmtDay(chunk[0].d, { day: 'numeric', month: 'long' }) + (chunk.length > 1 ? ' → ' + fmtDay(chunk[chunk.length - 1].d, { day: 'numeric', month: 'long' }) : '') + ' · détail'), legend.cloneNode(true)),
          h('div', { class: 'pr-grid', style: '--cols:' + Math.max(chunk.length, 4) }, chunk.map(m => prDay(m, true)))));
      }
    });
    root.replaceChildren(h('style', null, '@page{size:' + P.size + ';margin:8mm}'), ...pages);
    root.style.setProperty('--pr-fs', P.fs + 'pt');
    document.body.classList.add('printing');
    // retrait différé : sur certains navigateurs mobiles, « afterprint » arrive avant que la page soit mise en forme
    const done = () => { window.removeEventListener('afterprint', done); setTimeout(() => document.body.classList.remove('printing'), 1500); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { try { window.print(); } catch { toast('Impression impossible sur ce navigateur.'); done(); } }, 60);
  }

  /* ---------- fiche d'étape : réglage de la réservation ---------- */
  function stateChip(p){
    if (!p || p.status === 'suggested') return null;
    const st = rawState(p); if (!STATE_L[st]) return null;
    return h('span', { class: 'chip fr-chip-' + st }, pastille(st), STATE_L[st] + (st === 'done' && !linkedActive(p).length ? ' (déclaré)' : ''));
  }
  function placeFields(p){
    const linked = linkedActive(p).length;
    const mates = placesOf(p.day || null).filter(x => x.id !== p.id);
    return h('fieldset', { class: 'fr-fs' }, h('legend', { class: 'eyebrow' }, 'Réservation (frise)'),
      linked ? h('div', { class: 'muted small' }, 'Réservation liée : l’étape est « réservée » quel que soit ce choix.') : null,
      h('div', { class: 'grid2' },
        h('label', { class: 'f' }, 'État', h('select', { name: 'booking', id: 'pe-booking' },
          [['', 'Automatique'], ['none', 'Rien à réserver'], ['todo', 'À réserver'], ['option', 'Option à décider'], ['done', 'Réservé']].map(([v, l]) => h('option', { value: v, selected: (p.booking || '') === v ? true : null }, l)))),
        h('label', { class: 'f' }, 'Ouverture des ventes (heure du Japon)', h('input', { type: 'datetime-local', name: 'bookingOpens', id: 'pe-opens', value: toJstInput(p.bookingOpens) }))),
      h('label', { class: 'f' }, 'Lien de réservation', h('input', { type: 'url', name: 'bookingUrl', id: 'pe-burl', value: p.bookingUrl || '', placeholder: 'https://…' })),
      h('label', { class: 'f' }, 'Alternative à (option)', h('select', { name: 'options', id: 'pe-options' }, h('option', { value: '' }, 'Aucune'),
        mates.map(x => h('option', { value: x.id, selected: p.options === x.id ? true : null }, (x.time ? x.time + ' · ' : '') + x.name)),
        p.options && !mates.some(x => x.id === p.options) && live(p.options) ? h('option', { value: p.options, selected: true }, live(p.options).name + ' (autre jour)') : null)),
      h('label', { class: 'row' }, h('input', { type: 'checkbox', name: 'private', id: 'pe-private', checked: !!p.private }), 'Privé : jamais imprimé'));
  }
  function readPlaceFields(fd){
    const o = fd.get('bookingOpens');
    return {
      booking: STATES.includes(fd.get('booking')) ? fd.get('booking') : null,
      bookingUrl: /^https?:\/\//.test(String(fd.get('bookingUrl') || '').trim()) ? String(fd.get('bookingUrl')).trim() : null,
      bookingOpens: o ? o + '+09:00' : null,
      options: fd.get('options') || null,
      private: fd.get('private') === 'on' ? true : null,
    };
  }

  return { active, viewFrise, switcher, stateChip, placeFields, readPlaceFields, model, F };
}

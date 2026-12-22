// Heure de départ de chaque étape (v36) : trajet le plus rapide entre la marche et les transports en commun, jamais le taxi.
// Sources, dans l'ordre : horaires déposés par Claude (type `depart`, tableaux horaires de Google Maps), sinon NAVITIME
// (recherche par heure d'arrivée ; le forfait RapidAPI donne des durées moyennes, sans les bus), sinon la marche seule.
// Module chargé à part : s'il manque, Tabi garde l'ancien affichage des trajets.
export const MARGIN = 5;            // minutes d'avance visées à l'arrivée
export const MARGIN_TRAIN = 10;     // avance visée avant un train, un bus ou un avion
export const WALK_SURE = 10;        // en dessous, on marche sans interroger les transports
const STAY_MIN = 20;                // moins que ça sur place : signalé
const QUOTA_KEEP = 60;              // requêtes NAVITIME gardées pour les recherches à la main

export const toMin = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
export const toHM = n => { const x = ((Math.round(n) % 1440) + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
// Minutes avant la cible, en acceptant un départ la veille (étape peu après minuit).
const before = (t, target) => { const d = target - t; return d < -720 ? d + 1440 : d; };
export const marginFor = b => b.kind === 'transport' ? MARGIN_TRAIN : MARGIN;

// Meilleur itinéraire NAVITIME : arrive à temps, avec un vrai transport, et permet de partir le plus tard possible.
export function bestTransit(routes, deadline){
  const l = (routes || []).filter(r => r.min != null && r.secs.some(x => x.t === 'm' && x.move !== 'walk')).map(r => {
    const d = toMin(r.dep), a = toMin(r.arr);
    const ok = d != null && a != null && before(a, deadline) >= 0;
    return { r, dep: ok ? d : ((deadline - r.min) % 1440 + 1440) % 1440, arr: ok ? a : deadline };
  });
  l.sort((x, y) => before(x.dep, deadline) - before(y.dep, deadline) || x.r.min - y.r.min);
  return l[0] || null;
}
// Choix entre marche et transports : celui qui permet de partir le plus tard ; à égalité, la marche.
export function decide({ target, margin, walkMin, transit, mode }){
  const w = walkMin != null ? { mode: 'walk', min: walkMin, dep: toHM(target - margin - walkMin), arr: toHM(target - margin) } : null;
  const t = transit ? { mode: 'transit', ...transit } : null;
  if (mode === 'walk') return w;
  if (mode === 'transit') return t;
  if (!w || !t) return w || t;
  return before(toMin(w.dep), target) <= before(toMin(t.dep), target) ? w : t;
}

export function installDepart(X){
  const { S, live, bookings, hasPos, pkey, legSig, legInfo, daySeq, tripDays, currentDay, todayIso, save, setLeg, computeWalk, navKey, navUsage, navQuota, bumpNav, navitimeRoutes, navTranslate, trOf, dist, canNet } = X;
  const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const near = (p, q) => !!q && typeof q.lat === 'number' && typeof q.lng === 'number' && dist(p, q) <= 200;

  // Étape qui est elle-même un trajet réservé (train, bus, vol) : on part à l'heure du billet.
  const isRide = a => !a.anchor && a.kind === 'transport' && toMin(a.time) != null &&
    (a.booking === 'done' || bookings().some(b => b.placeId === a.id && b.kind === 'transport' && !b.cancelled));
  const targetOf = b => b.anchor ? null : toMin(b.time);
  const claude = (a, b, target) => {
    const c = live('dep-' + pkey(a) + '-' + pkey(b));
    return c && c.type === 'depart' && toMin(c.target) === target && (!c.day || !b.day || c.day === b.day) && near(a, c.a) && near(b, c.b) ? c : null;
  };
  const goFresh = (L, a, b, target) => L && L.go && L.go.sig === legSig(a, b, []) && toMin(L.go.target) === target && L.go.margin === marginFor(b) && (!b.day || L.go.day === b.day) ? L.go : null;

  // g : { L, route, walkMin, chosen } calculé par legInfo.
  function info(a, b, g){
    if (!hasPos(a) || !hasPos(b)) return null;
    if (isRide(a)) return { ride: true, dep: a.time, mode: 'transit' };
    if (g.chosen === 'taxi') return null;
    const target = targetOf(b), c = target != null ? claude(a, b, target) : null;
    if (target == null) return null;
    const go = goFresh(g.L, a, b, target);
    let transit = c ? c.transit || null : go ? go.transit || null : null, src = c ? 'claude' : 'navitime';
    // itinéraire choisi à la main dans la fiche du trajet : respecté s'il arrive à l'heure
    const N = g.L && g.L.nav, r = N && N.chosen != null && N.sig === legSig(a, b, []) && (!b.day || N.day === b.day) ? N.routes[N.chosen] : null;
    if (r && toMin(r.dep) != null && toMin(r.arr) != null && before(toMin(r.arr), target) >= 0 && before(toMin(r.arr), target) <= 45){
      transit = { min: r.min, dep: r.dep, arr: r.arr, lines: (g.L.pick && g.L.pick.lines) || null, secs: r.secs }; src = 'choix';
    }
    const known = !!(c || go || r);
    const walkMin = g.route ? g.walkMin : c && c.walk ? c.walk : g.walkMin;
    const pending = !known && g.chosen !== 'walk' && walkMin > WALK_SURE;
    const noKey = pending && !navKey();
    if (pending && b.day && (b.day < todayIso() || (b.day === todayIso() && target < nowMin()))) return null; // heure passée : plus rien à calculer
    if (noKey && walkMin > 60) return null; // sans clé NAVITIME, on ne propose pas des heures de marche
    if (pending && !noKey) return { pending: true, mode: null, target: b.time };
    const best = decide({ target, margin: marginFor(b), walkMin, transit, mode: noKey ? 'walk' : g.chosen });
    if (!best) return { none: true, mode: 'transit', target: b.time };
    const stay = !a.anchor && toMin(a.time) != null ? toMin(best.dep) - toMin(a.time) : null;
    return { ...best, target: b.time, src: best.mode === 'walk' ? 'marche' : src, walkMin, transit, walkOnly: noKey,
      approx: best.mode === 'walk' ? !g.route && !(c && c.walk) : src === 'navitime',
      stay: stay != null && stay < -720 ? stay + 1440 : stay, tight: stay != null && a.status !== 'visited' && stay > -720 && stay < STAY_MIN };
  }

  /* ---- calcul en arrière-plan : journée affichée d'abord, puis les jours suivants ---- */
  const failed = new Set(); let running = false, timer = null, stopUntil = 0;
  function todo(){
    const td = todayIso(), out = [], cur = currentDay();
    const days = [...new Set([cur, ...tripDays()])].filter(d => d && d >= td);
    for (const day of days){
      const { route } = daySeq(day);
      for (let i = 1; i < route.length; i++){
        const a = route[i - 1], b = route[i], target = targetOf(b);
        if (target == null || !hasPos(a) || !hasPos(b) || b.status === 'visited' || isRide(a) || (day === td && target < nowMin())) continue;
        const g = legInfo(a, b); if (g.chosen === 'taxi' || claude(a, b, target)) continue;
        const key = legSig(a, b, []) + '|' + b.time + '|' + day; if (failed.has(key)) continue;
        const needWalk = !g.route && g.straight < 5000;
        const needNav = g.chosen !== 'walk' && !!navKey() && !goFresh(g.L, a, b, target) && !(g.route && g.walkMin <= WALK_SURE);
        if (needWalk || needNav) out.push({ a, b, day, target, key, needWalk });
      }
    }
    return out;
  }
  async function step({ a, b, day, target, key, needWalk }){
    if (needWalk){ try { await computeWalk(a, b); } catch (e){ console.warn('Tabi départ, marche', e); } }
    const g = legInfo(a, b);
    if (g.chosen === 'walk' || !navKey() || (g.route && g.walkMin <= WALK_SURE)){ if (!g.route) failed.add(key); return; }
    if (goFresh(g.L, a, b, target)) return;
    if (navUsage() >= navQuota() - QUOTA_KEEP){ failed.add(key); return; }
    const margin = marginFor(b), deadline = target - margin;
    // cible juste après minuit : l'arrivée visée tombe la veille
    const at = deadline >= 0 ? day : X.addDays(day, -1);
    let routes;
    try { routes = await navitimeRoutes(navKey(), a, b, at + 'T' + toHM(deadline) + ':00', 'goal'); await bumpNav(); }
    catch (e){
      if (e.status) await bumpNav().catch(() => {});
      if (!e.status || e.status === 429 || e.status === 403) stopUntil = Date.now() + 15 * 60e3; // réseau, quota ou clé : on n'insiste pas
      failed.add(key); throw e;
    }
    const best = bestTransit(routes, deadline); let transit = null;
    if (best){
      let tr = null; try { tr = await navTranslate(a, b, [best.r]); } catch {}
      const N = { tr }, lines = best.r.secs.filter(x => x.t === 'm' && x.move !== 'walk').map(x => trOf(N, x.line)).filter(Boolean).join(' → ') || null;
      transit = { min: best.r.min, dep: toHM(best.dep), arr: toHM(best.arr), lines, secs: best.r.secs, tr };
    }
    await setLeg(a, b, { go: { sig: legSig(a, b, []), day: b.day || day, target: b.time, margin, transit, at: new Date().toISOString() } });
  }
  async function run(){
    if (running || !canNet() || !navigator.onLine || S.sync !== 'ok' || Date.now() < stopUntil) return;
    running = true;
    try {
      for (let n = 0; n < 80; n++){
        const next = todo()[0]; if (!next || !navigator.onLine || Date.now() < stopUntil) break;
        try { await step(next); } catch (e){ console.warn('Tabi départ', e); }
        if (S.items.size && todo()[0] && todo()[0].key === next.key) failed.add(next.key);
        await new Promise(r => setTimeout(r, 1200)); // services publics : on reste raisonnable
      }
    } finally { running = false; }
    X.schedule();
  }
  // appelé à chaque rendu : attend que les modifications soient posées avant de calculer
  const kick = () => { if (running) return; clearTimeout(timer); timer = setTimeout(run, 2500); };

  // Prochain départ de la journée en cours.
  function next(day){
    if (day !== todayIso()) return null;
    const { route } = daySeq(day), now = nowMin();
    for (let i = 1; i < route.length; i++){
      const a = route[i - 1], b = route[i], target = targetOf(b);
      if (b.status === 'visited' || target == null || target < now) continue;
      const d = legInfo(a, b).go; if (!d || !d.dep) return null;
      return { a, b, d, late: toMin(d.dep) < now };
    }
    return null;
  }
  return { info, kick, next, run, todo };
}

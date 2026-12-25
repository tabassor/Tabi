// Heure de départ de chaque étape (v36) : trajet le plus rapide entre la marche et les transports en commun, jamais le taxi.
// Sources, dans l'ordre : horaires déposés par Claude (type `depart`, tableaux horaires de Google Maps), sinon NAVITIME
// (recherche par heure d'arrivée ; le forfait RapidAPI donne des durées moyennes, sans les bus), sinon la marche seule.
// Module chargé à part : s'il manque, Tabi garde l'ancien affichage des trajets.
export const MARGIN = 5;            // minutes d'avance visées à l'arrivée
export const MARGIN_TRAIN = 10;     // avance visée avant un train, un bus ou un avion
export const WALK_SURE = 10;        // en dessous, on marche sans interroger les transports
const CONN_MIN = 10;                // marge en dessous de laquelle une correspondance est signalée (v45)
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
// Sans heure d'arrivée : simplement le trajet le plus court en transports.
export function shortest(routes){
  return (routes || []).filter(r => r.min != null && r.secs.some(x => x.t === 'm' && x.move !== 'walk')).sort((x, y) => x.min - y.min)[0] || null;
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
  const { S, live, bookings, hasPos, pkey, legSig, legInfo, daySeq, tripDays, currentDay, todayIso, save, setLeg, computeWalk, navKey, navUsage, navQuota, bumpNav, navitimeRoutes, navTranslate, trOf, dist } = X;
  const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const near = (p, q) => !!q && typeof q.lat === 'number' && typeof q.lng === 'number' && dist(p, q) <= 200;

  // Étape qui est elle-même un trajet réservé (train, bus, vol) : on part à l'heure du billet.
  // v45 : `_off` = descendu du train ou du bus (trajet.js), l'heure est celle de l'arrivée et le trajet suivant se calcule normalement.
  const isRide = a => !a._off && !a.anchor && a.kind === 'transport' && toMin(a.time) != null &&
    (a.booking === 'done' || bookings().some(b => b.placeId === a.id && b.kind === 'transport' && !b.cancelled));
  const targetOf = b => b.anchor ? null : toMin(b.time);
  const claude = (a, b, target) => {
    const c = live('dep-' + pkey(a) + '-' + pkey(b));
    return c && c.type === 'depart' && toMin(c.target) === target && (!c.day || !b.day || c.day === b.day) && near(a, c.a) && near(b, c.b) ? c : null;
  };
  const goFresh = (L, a, b, target) => L && L.go && L.go.sig === legSig(a, b, []) && toMin(L.go.target) === target && L.go.margin === marginFor(b) && (!b.day || L.go.day === b.day) ? L.go : null;

  const passed = (b, target) => target != null && !!b.day && (b.day < todayIso() || (b.day === todayIso() && target < nowMin()));
  // Durée en transports déjà connue pour ces deux points, quelle que soit l'heure : même trajet, sinon trajet inverse.
  function prior(L, a, b){
    if (L && L.go && L.go.sig === legSig(a, b, []) && L.go.transit) return { ...L.go.transit, from: 'navitime' };
    const c = live('dep-' + pkey(a) + '-' + pkey(b));
    if (c && c.type === 'depart' && c.transit && near(a, c.a) && near(b, c.b)) return { ...c.transit, from: 'claude' };
    const R = live('leg_' + pkey(b) + '_' + pkey(a));
    if (R && R.go && R.go.sig === legSig(b, a, []) && R.go.transit) return { min: R.go.transit.min, lines: null, from: 'navitime' };
    return null;
  }
  const noRoute = (L, a, b) => !!(L && L.go && L.go.sig === legSig(a, b, []) && !L.go.transit);

  // g : { L, route, walkMin, chosen } calculé par legInfo.
  function info(a, b, g){
    if (!hasPos(a) || !hasPos(b)) return null;
    if (isRide(a)) return { ride: true, dep: a.time, mode: 'transit' };
    if (g.chosen === 'taxi') return null;
    const target = targetOf(b), old = prior(g.L, a, b);
    // Pas d'heure à tenir (étape sans heure, retour à l'hôtel) ou heure passée : la durée seule.
    if (target == null || passed(b, target)){
      const w = { mode: 'walk', min: g.walkMin }, t = old ? { mode: 'transit', min: old.min, lines: old.lines } : null;
      const noKey = !navKey();
      if (g.chosen === 'walk') return { ...w, durationOnly: true };
      if (!t && g.walkMin > WALK_SURE && !noRoute(g.L, a, b)) return noKey || b.status === 'visited' || (b.day || todayIso()) < todayIso() ? null : { pending: true, durationOnly: true, mode: null };
      const best = g.chosen === 'transit' ? t : !t || w.min <= t.min ? w : t;
      return best && (best.mode === 'transit' || g.route || g.walkMin <= WALK_SURE) ? { ...best, durationOnly: true, approx: true } : null;
    }
    const c = claude(a, b, target), go = goFresh(g.L, a, b, target);
    let transit = c ? c.transit || null : go ? go.transit || null : null, src = c ? 'claude' : 'navitime';
    // itinéraire choisi à la main dans la fiche du trajet : respecté s'il arrive à l'heure
    const N = g.L && g.L.nav, r = N && N.chosen != null && N.sig === legSig(a, b, []) && (!b.day || N.day === b.day) ? N.routes[N.chosen] : null;
    const rOk = !!(r && toMin(r.dep) != null && toMin(r.arr) != null && before(toMin(r.arr), target) >= 0 && before(toMin(r.arr), target) <= 45);
    if (rOk){ transit = { min: r.min, dep: r.dep, arr: r.arr, lines: (g.L.pick && g.L.pick.lines) || null, secs: r.secs }; src = 'choix'; }
    const known = !!(c || go || rOk), margin = marginFor(b);
    const walkMin = g.route ? g.walkMin : c && c.walk ? c.walk : g.walkMin;
    // L'heure a changé mais pas le trajet : on décale tout de suite avec la durée connue, le calcul exact suit.
    const provisional = !known && !!old;
    if (provisional){ transit = { min: old.min, dep: toHM(target - margin - old.min), arr: toHM(target - margin), lines: old.lines, secs: null }; src = 'provisoire'; }
    const pending = !known && !provisional && g.chosen !== 'walk' && walkMin > WALK_SURE;
    const noKey = pending && !navKey();
    if (noKey && walkMin > 60) return null; // sans clé NAVITIME, on ne propose pas des heures de marche
    if (pending && !noKey) return { pending: true, mode: null, target: b.time };
    const best = decide({ target, margin, walkMin, transit, mode: noKey ? 'walk' : g.chosen });
    if (!best) return { none: true, mode: 'transit', target: b.time };
    if (a._off && toMin(a.time) != null){
      const t0 = toMin(a.time), fixed = best.mode === 'transit' && (src === 'claude' || src === 'choix'); // horaire précis : il faut l'attraper
      const slack = fixed ? before(t0, toMin(best.dep)) : before(t0, target) - best.min;
      // la marge visée ne fait pas partir avant d'être arrivé
      const early = !fixed && before(toMin(best.dep), target) > before(t0, target) ? { dep: toHM(t0), arr: toHM(t0 + best.min) } : null;
      return { ...best, ...early, target: b.time, src: best.mode === 'walk' ? 'marche' : src, walkMin, transit, walkOnly: noKey, conn: b._pt || isRide(b) ? 'ride' : 'stop', stay: slack, tight: slack < (b._pt || isRide(b) ? CONN_MIN : 0),
        approx: best.mode === 'walk' ? !g.route && !(c && c.walk) : src === 'navitime' || src === 'provisoire' };
    }
    const stay = !a.anchor && toMin(a.time) != null ? toMin(best.dep) - toMin(a.time) : null;
    return { ...best, target: b.time, src: best.mode === 'walk' ? 'marche' : src, walkMin, transit, walkOnly: noKey,
      approx: best.mode === 'walk' ? !g.route && !(c && c.walk) : src === 'navitime' || src === 'provisoire',
      stay: stay != null && stay < -720 ? stay + 1440 : stay, tight: stay != null && a.status !== 'visited' && stay > -720 && stay < Math.max(STAY_MIN, a._pathMin || 0) };
  }

  /* ---- calcul en arrière-plan : journée affichée d'abord, puis les jours suivants ----
     Seuls les trajets dont l'heure, le jour, les étapes ou les positions ont changé sont redemandés : les autres sont dans `leg.go`.
     Ne dépend ni de la connexion Google ni de la synchronisation : les résultats partent dans le Drive à la synchro suivante. */
  const tries = new Map(); let running = false, timer = null, stopUntil = 0; const born = Date.now();
  const giveUp = key => tries.set(key, 9), given = key => (tries.get(key) || 0) >= 2;
  function todo(){
    const td = todayIso(), out = [], cur = currentDay();
    const days = [...new Set([cur, ...tripDays()])].filter(d => d && d >= td);
    for (const day of days){
      const { route } = daySeq(day);
      for (let i = 1; i < route.length; i++){
        const a = X.outOf(route[i - 1]), b = X.into(route[i]), target = targetOf(b);
        if (!hasPos(a) || !hasPos(b) || b.status === 'visited' || isRide(a)) continue;
        const g = legInfo(a, b); if (g.chosen === 'taxi') continue;
        const free = target == null || passed(b, target);
        if (!free && claude(a, b, target)) continue;
        const key = legSig(a, b, []) + '|' + (free ? '' : b.time) + '|' + day; if (given(key)) continue;
        const needWalk = !g.route && g.straight < 5000;
        const needNav = g.chosen !== 'walk' && !!navKey() && !(g.route && g.walkMin <= WALK_SURE) &&
          (free ? !prior(g.L, a, b) && !noRoute(g.L, a, b) : !goFresh(g.L, a, b, target));
        if (needWalk || needNav) out.push({ a, b, day, target, free, key, needWalk, needNav });
      }
    }
    return out;
  }
  async function step({ a, b, day, target, free, key, needWalk, needNav }){
    let walkFailed = false;
    if (needWalk){ try { await computeWalk(a, b); } catch (e){ walkFailed = true; console.warn('Tabi départ, marche', e); } }
    const g = legInfo(a, b);
    if (!needNav || (g.route && g.walkMin <= WALK_SURE)){ if (walkFailed) throw new Error('marche indisponible'); return; }
    if (navUsage() >= navQuota() - QUOTA_KEEP){ giveUp(key); return; }
    const margin = marginFor(b), noTime = target == null, deadline = noTime ? null : target - margin;
    // cible juste après minuit : l'arrivée visée tombe la veille
    const when = noTime ? day + 'T' + (toMin(a.time) != null ? toHM(toMin(a.time)) : '10:00') + ':00' : (deadline >= 0 ? day : X.addDays(day, -1)) + 'T' + toHM(deadline) + ':00';
    let routes;
    try { routes = await navitimeRoutes(navKey(), a, b, when, noTime ? 'start' : 'goal'); await bumpNav(); }
    catch (e){
      if (e.status) await bumpNav().catch(() => {});
      if (e.status === 429 || e.status === 403) stopUntil = Date.now() + 15 * 60e3; // quota ou clé : on n'insiste pas
      else if (!e.status){ stopUntil = Date.now() + 30e3; e.net = true; }           // réseau : nouvel essai dans 30 s
      throw e;
    }
    const sh = noTime ? shortest(routes) : null, best = noTime ? (sh ? { r: sh } : null) : bestTransit(routes, deadline); let transit = null;
    if (best){
      let tr = null; try { tr = await navTranslate(a, b, [best.r]); } catch {}
      const N = { tr }, lines = best.r.secs.filter(x => x.t === 'm' && x.move !== 'walk').map(x => trOf(N, x.line)).filter(Boolean).join(' → ') || null;
      transit = { min: best.r.min, dep: noTime ? best.r.dep || null : toHM(best.dep), arr: noTime ? best.r.arr || null : toHM(best.arr), lines, secs: best.r.secs, tr };
    }
    await setLeg(a, b, { go: { sig: legSig(a, b, []), day: b.day || day, target: b.time || null, margin, transit, at: new Date().toISOString() } });
  }
  // Au lancement, on laisse la première synchro apporter les données à jour (20 s au plus) ; ensuite, seul le réseau compte.
  let synced = false;
  function blockedFor(){
    if (S.sync === 'ok') synced = true;
    if (!navigator.onLine) return -1; // l'événement « online » relancera
    if (!synced && Date.now() - born < 20e3) return 2000;
    return Math.max(0, stopUntil - Date.now());
  }
  async function run(){
    if (running) return;
    const w = blockedFor(); if (w < 0) return; if (w > 0){ again(w + 200); return; }
    running = true; let n = 0;
    try {
      for (; n < 80; n++){
        if (blockedFor()) break;
        const next = todo()[0]; if (!next) break;
        try { await step(next); } catch (e){ console.warn('Tabi départ', e); if (!e.net) tries.set(next.key, (tries.get(next.key) || 0) + 1); }
        const left = todo()[0]; if (left && left.key === next.key && !stopUntil) tries.set(next.key, (tries.get(next.key) || 0) + 1);
        await new Promise(r => setTimeout(r, 1200)); // services publics : on reste raisonnable
      }
    } finally { running = false; }
    if (n) X.schedule();
    if (Date.now() >= stopUntil) stopUntil = 0;
    if (todo().length) again(Math.max(3000, stopUntil - Date.now() + 200)); // rien n'est abandonné en route
  }
  const again = ms => { clearTimeout(timer); timer = setTimeout(run, ms); };
  // appelé à chaque rendu : attend que les modifications soient posées avant de calculer (une boucle en cours les prendra d'elle-même)
  const kick = () => { if (!running && Date.now() >= stopUntil) again(1200); };
  window.addEventListener('online', () => { if (!running){ stopUntil = 0; again(1500); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });

  // Prochain départ de la journée en cours.
  function next(day){
    if (day !== todayIso()) return null;
    const { route } = daySeq(day), now = nowMin();
    for (let i = 1; i < route.length; i++){
      const a = X.outOf(route[i - 1]), b = X.into(route[i]), target = targetOf(b);
      if (b.status === 'visited' || target == null || target < now) continue;
      const d = legInfo(a, b).go; if (!d || !d.dep) return null;
      return { a, b, d, late: toMin(d.dep) < now };
    }
    return null;
  }
  return { info, kick, next, run, todo };
}

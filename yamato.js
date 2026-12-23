// Tabi — aide au bordereau Yamato « 宅急便（発払い）» rempli à la main (agence Yamato ou konbini),
// pour les voyageurs logés sans réception. Tout est calculé dans le téléphone : fonctionne hors ligne.
//
// Source des cases, de leur ordre et de leurs libellés (vérifiée le 06/12/2026) :
//   - FAQ Yamato n° 4072 « 手書き用送り状（伝票）の書き方 » et son image du bordereau (品番901, 発払) :
//     https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/4072/
//   - FAQ Yamato n° 1700 « 営業所で荷物を受け取りたい場合の送り状の書き方 » :
//     https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1700/
//   - FAQ n° 1420 (pas de réception en agence pour un envoi déposé en konbini), n° 1631 (date souhaitée :
//     du lendemain du dépôt à 7 jours), page « 営業所受け取りサービス » (garde 7 jours, pièce d'identité).
// Le bordereau imprimé peut varier selon le stock : la fiche suit l'image publiée par Yamato.
// Données : réservation `kind: "bagages"` avec un objet `yamato` (contrat Drive v6, voir drive-readme.md).

const SLOTS = [
  { v: 'none', ja: '指定無し', fr: 'Pas de préférence' },
  { v: 'am', ja: '午前中', fr: 'Matin (jusqu’à midi)' },
  { v: '14-16', ja: '14時〜16時', fr: '14 h – 16 h' },
  { v: '16-18', ja: '16時〜18時', fr: '16 h – 18 h' },
  { v: '18-20', ja: '18時〜20時', fr: '18 h – 20 h' },
  { v: '19-21', ja: '19時〜21時', fr: '19 h – 21 h' },
];
const SLOT = Object.fromEntries(SLOTS.map(s => [s.v, s]));
export const YAMATO_SOURCES = [
  { n: '4072', url: 'https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/4072/', l: 'Bordereau à la main (FAQ 4072)' },
  { n: '1700', url: 'https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1700/', l: 'Retrait en agence (FAQ 1700)' },
  { n: '1420', url: 'https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1420/', l: 'Agence et konbini (FAQ 1420)' },
  { n: '1631', url: 'https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1631/', l: 'Date souhaitée (FAQ 1631)' },
  { n: 'tc', url: 'https://www.kuronekoyamato.co.jp/ytc/customer/send/services/tc-receive/', l: 'Service de retrait en agence' },
];
const CENTER_SEARCH = 'https://locations2.kuronekoyamato.co.jp/yamato01/?&cond1=1&cond14=1';
const TRACK = 'https://toi.kuronekoyamato.co.jp/cgi-bin/tneko';

/* ---------- petites fonctions pures (exportées pour les tests) ---------- */
const nf = s => String(s == null ? '' : s).normalize('NFKC');
// Code postal japonais dans un texte : « 〒162-0801 », « 1620801 », chiffres pleine chasse acceptés.
export function splitPostcode(s){
  const t = nf(s).trim(); if (!t) return { postcode: '', rest: '' };
  const m = t.match(/(?:〒\s*)?(\d{3})\s*[-‐‑–—―ー−]\s*(\d{4})(?!\d)|〒\s*(\d{3})(\d{4})(?!\d)/);
  if (!m) return { postcode: '', rest: t };
  const pc = (m[1] || m[3]) + '-' + (m[2] || m[4]);
  const rest = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/^[\s,、]+|[\s,、]+$/g, '').replace(/\s{2,}/g, ' ').replace(/^(日本|Japan)[\s,、]*/i, '').trim();
  return { postcode: pc, rest };
}
export const digits = s => nf(s).replace(/[^\d]/g, '');
export const telNoHyphen = s => { const d = nf(s).trim(); return d.startsWith('+') ? '+' + digits(d) : digits(d); };
export const validCenterCode = s => /^\d{6}$/.test(digits(s)) && digits(s).length === 6;
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const plus = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
export const jaDate = s => { if (!s) return ''; const d = parseDay(s); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
// FAQ 1631 : date souhaitée entre le lendemain du dépôt et 7 jours après (翌々日配達 : décalée d'un jour, non géré ici).
export function dateWindow(deposit){ return deposit ? { min: plus(deposit, 1), max: plus(deposit, 7) } : null; }

// Ce qu'il faut écrire, case par case, dans l'ordre du bordereau. Chaque case : n (numéro sur le plan), ja (libellé imprimé),
// fr (traduction), act ('write' | 'check' | 'none' | 'printed'), val (texte à écrire), lines (adresse sur plusieurs lignes).
export function slipCases(y){
  y = y || {}; const to = y.to || {}, fr = y.from || {}; const center = to.mode === 'centre';
  const slot = SLOT[y.slot || 'none'] || SLOT.none;
  const toLines = center
    ? [{ sub: '（宅急便センター受け取りサービス：センターコード）', fr: 'Code de l’agence (6 chiffres)', val: digits(to.centerCode) },
       { sub: '（宅急便センター受け取りサービス：センター名）', fr: 'Nom de l’agence', val: to.centerName || '' },
       { sub: '（宅急便センター受け取りサービス：都道府県市区町村）', fr: 'Adresse de l’agence (préfecture, ville…)', val: to.address || '' }]
    : [{ sub: '', fr: 'Adresse', val: to.address || '' }];
  return [
    { n: 1, block: 'to', ja: 'お届け先　郵便番号', en: 'Postcode', fr: center ? 'Code postal de l’agence' : 'Code postal du destinataire', act: 'write', val: to.postcode || '', need: true },
    { n: 2, block: 'to', ja: '電話 TEL（ハイフンなし）', fr: 'Téléphone du destinataire, sans tirets', act: 'write', val: telNoHyphen(to.phone), need: true },
    { n: 3, block: 'to', ja: '住所・Receiver’s address', fr: center ? 'Adresse : en agence, code, nom puis adresse de l’agence' : 'Adresse du destinataire', act: 'write', lines: toLines, val: toLines.map(l => l.val).filter(Boolean).join('\n'), need: true },
    { n: 4, block: 'to', ja: '氏名・Receiver’s name　様', fr: 'Nom de la personne qui reçoit (様 est déjà imprimé)', act: 'write', val: to.name || '', need: true },
    { n: 5, block: 'from', ja: 'ご依頼主　郵便番号', en: 'Postcode', fr: 'Code postal de l’expéditeur (logement de départ)', act: 'write', val: fr.postcode || '', need: true },
    { n: 6, block: 'from', ja: '電話 TEL', fr: 'Téléphone de l’expéditeur', act: 'write', val: nf(fr.phone).trim(), need: true },
    { n: 7, block: 'from', ja: '住所・Shipper’s address', fr: 'Adresse de l’expéditeur (logement de départ)', act: 'write', val: fr.address || '', need: true },
    { n: 8, block: 'from', ja: '氏名・Shipper’s name　様', fr: 'Nom de l’expéditeur (様 est déjà imprimé)', act: 'write', val: fr.name || '', need: true },
    { n: 9, block: 'right', ja: 'お問い合わせ送り状番号', fr: 'Numéro de suivi : déjà imprimé, à noter après le dépôt', act: 'printed', val: '' },
    { n: 10, block: 'right', ja: 'お届け（お受け取り）希望日　月　日', fr: center ? 'Date souhaitée de retrait' : 'Date de livraison souhaitée', act: y.date ? 'write' : 'none', val: jaDate(y.date) },
    { n: 11, block: 'right', ja: 'お届け先の（お受け取り）ご希望時間帯', fr: 'Créneau horaire souhaité : cocher une seule case (« 指定無し » s’il n’y en a pas)', act: 'check', val: slot.ja, sub: slot.fr },
    { n: 12, block: 'right', ja: '品名（ワレモノ・なまもの）・Contents', fr: 'Contenu, précis : « 雑貨 » ou « 日用品 » seuls peuvent bloquer ou retarder l’envoi (Yamato)', act: 'write', val: y.item || '', need: true },
    { n: 13, block: 'right', ja: 'ゴルフ・スキー・空港 ／ クラブ本数 ／ プレー日又は搭乗日', fr: 'Golf, ski, aéroport : seulement pour ces envois', act: 'none', val: '' },
    { n: 14, block: 'right', ja: '宅急便センター受け取りサービス', fr: 'Retrait en agence Yamato', act: center ? 'check' : 'none', val: center ? '☑' : '' },
    { n: 15, block: 'right', ja: 'クール　冷凍・冷蔵', fr: 'Envoi réfrigéré ou congelé : non', act: 'none', val: '' },
    { n: 16, block: 'staff', ja: '集荷・持込／サイズ／運賃・料金・合計／発店コード／受付日／お届け予定日／取扱店・CVS名／担当者', fr: 'Zone du personnel (taille, prix, cachets)', act: 'none', val: '' },
  ];
}
// Points bloquants ou à vérifier, calculés à partir des données (aucun réseau).
export function slipChecks(y, where, closedOn){
  y = y || {}; const to = y.to || {}, out = [];
  const cases = slipCases(y);
  const missing = cases.filter(c => c.need && !String(c.val || '').trim()).map(c => c.n);
  if (missing.length) out.push({ lvl: 'warn', t: 'À compléter : case' + (missing.length > 1 ? 's ' : ' ') + missing.join(', ') + '.' });
  if (to.mode === 'centre'){
    if (to.centerCode && !validCenterCode(to.centerCode)) out.push({ lvl: 'warn', t: 'Le code d’agence doit avoir 6 chiffres.' });
    if (closedOn) out.push({ lvl: 'warn', t: 'D’après Yamato, l’agence est fermée le ' + jaDate(closedOn) + ' : change la date de retrait ou d’agence.' });
    out.push({ lvl: 'warn', t: 'Retrait en agence : à déposer dans une agence Yamato, pas en konbini (FAQ 1420).' });
  }
  const w = dateWindow(y.deposit);
  if (y.date && w && (y.date < w.min || y.date > w.max)) out.push({ lvl: 'warn', t: 'Date souhaitée hors de la plage permise : du ' + jaDate(w.min) + ' au ' + jaDate(w.max) + ' pour un dépôt le ' + jaDate(y.deposit) + ' (FAQ 1631).' });
  if (y.date && y.deposit && y.date <= y.deposit) out.push({ lvl: 'warn', t: 'La date souhaitée doit suivre le jour du dépôt.' });
  if (where === 'konbini' && to.mode === 'centre') out.push({ lvl: 'stop', t: 'Impossible depuis un konbini : choisis une livraison à une adresse, ou dépose en agence.' });
  return out;
}

export function installYamato(X){
  // Agences sur la carte : module chargé à part ; s'il manque, la saisie à la main reste possible.
  let AG = null, agMod = null, lastFinder = null;
  import('./agences.js').then(m => { agMod = m; AG = m.installAgences(X); if (S.sheet) S.sheet.render(); }).catch(e => console.warn('Tabi agences', e));
  const { h, S, all, live, save, toast, uid, meName, fmtDay, todayIso, bookings, places, openSheet, sheetHead, LS, schedule } = X;

  /* ---------- adresses disponibles : réservations et étapes qui ont une adresse ---------- */
  function sources(){
    const bs = bookings().filter(b => !b.cancelled && b.kind !== 'bagages' && (b.addressJa || b.address))
      .map(b => ({ id: b.id, label: b.title + (b.date ? ' · ' + fmtDay(b.date) : ''), b, date: b.date || '', hotel: b.kind === 'hotel' }));
    const used = new Set(bs.map(x => x.b.placeId).filter(Boolean));
    const ps = places().filter(p => (p.addressJa || p.address) && !used.has(p.id))
      .map(p => ({ id: p.id, label: p.name + (p.day ? ' · ' + fmtDay(p.day) : ''), p, date: p.day || '', hotel: p.kind === 'hotel' }));
    return [...bs, ...ps].sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.label.localeCompare(b.label));
  }
  // Adresse d'un élément : japonais d'abord (addressJa), sinon l'adresse courante ; un lieu lié complète une réservation.
  function addrOf(x){
    if (!x) return { postcode: '', address: '', phone: '', nameJa: '' };
    const p = x.p || (x.b && live(x.b.placeId)) || null, b = x.b || null;
    const pick = k => (b && b[k]) || (p && p[k]) || '';
    const raw = pick('addressJa') || pick('address');
    const sp = splitPostcode(raw);
    return { postcode: sp.postcode, address: sp.rest, phone: pick('phone'), nameJa: pick('nameJa'), fromJa: !!pick('addressJa') };
  }
  // Les mêmes, quand leur position est connue : points de départ de la recherche d'agences.
  const geoSources = () => sources().map(x => { const p = x.p || (x.b && live(x.b.placeId)) || null; const g = [x.b, p].find(v => v && typeof v.lat === 'number' && typeof v.lng === 'number');
    return g ? { id: x.id, label: x.label, lat: g.lat, lng: g.lng } : null; }).filter(Boolean);
  const sender = () => { try { return JSON.parse(LS.get('tabi.yamato.sender') || '{}') || {}; } catch { return {}; } };

  /* ---------- brouillon initial ---------- */
  function draft(ctx){
    const src = sources(); const me = sender();
    const fromSrc = ctx.bookingId ? src.find(x => x.id === ctx.bookingId) || src.find(x => x.p && x.p.id === (live(ctx.bookingId) || {}).placeId)
      : ctx.placeId ? src.find(x => x.id === ctx.placeId) || src.find(x => x.b && x.b.placeId === ctx.placeId) : null;
    const fb = fromSrc && fromSrc.b, fp = fromSrc && fromSrc.p;
    const deposit = (fb && fb.kind === 'hotel' && fb.endDate) || (fb && fb.date) || (fp && fp.day) || todayIso();
    const dest = src.find(x => x.hotel && x.id !== (fromSrc && fromSrc.id) && x.date > deposit) || null;
    const fa = addrOf(fromSrc), ta = addrOf(dest);
    const w = dateWindow(deposit);
    const date = dest && dest.date && w && dest.date >= w.min && dest.date <= w.max ? dest.date : '';
    return {
      deposit, date, slot: 'none', item: '衣類（スーツケース）', pieces: 1,
      from: { srcId: fromSrc ? fromSrc.id : '', name: me.name || '', phone: me.phone || '', postcode: fa.postcode, address: fa.address },
      to: { mode: 'adresse', srcId: dest ? dest.id : '', name: me.name || '', phone: me.phone || '', postcode: ta.postcode, address: ta.address, centerCode: '', centerName: '' },
    };
  }

  /* ---------- fiche ---------- */
  function open(ctx){
    ctx = ctx || {};
    const existing = ctx.bookingId && live(ctx.bookingId) && live(ctx.bookingId).yamato ? live(ctx.bookingId) : null;
    // Réservation « bagages » déjà saisie sans bordereau : le bordereau s'y rattache, daté du même jour de dépôt.
    const bare = !existing && ctx.bookingId && live(ctx.bookingId) && live(ctx.bookingId).kind === 'bagages' ? live(ctx.bookingId) : null;
    let y = existing ? JSON.parse(JSON.stringify(existing.yamato)) : draft(bare ? {} : ctx);
    if (bare && bare.date){ y.deposit = bare.date; const w = dateWindow(y.deposit); if (y.date && w && (y.date < w.min || y.date > w.max)) y.date = ''; }
    y.from = y.from || {}; y.to = y.to || {};
    let bid = existing ? existing.id : bare ? bare.id : null, where = 'agence', dirty = !existing;
    let paint = () => {}, finder = null, codeMsg = null;
    const other = { adresse: null, centre: null }; // saisie de l'autre mode (adresse / agence), rendue si on y revient
    const LOC = ['srcId', 'postcode', 'address', 'centerCode', 'centerName'];
    const setMode = m => {
      if (y.to.mode === m) return;
      other[y.to.mode === 'centre' ? 'centre' : 'adresse'] = Object.fromEntries(LOC.map(k => [k, y.to[k] || '']));
      // l'adresse du logement ne doit pas rester dans les cases de l'agence, et inversement
      const back = other[m] || (m === 'centre' ? { srcId: y.to.srcId || '', postcode: '', address: '', centerCode: '', centerName: '' }
        : (() => { const a = addrOf(sources().find(s => s.id === y.to.srcId)); return { srcId: y.to.srcId || '', postcode: a.postcode, address: a.address, centerCode: '', centerName: '' }; })());
      Object.assign(y.to, back); set('to.mode', m); codeMsg = null; reload();
    };
    // Agence choisie sur la carte, dans la liste, par son code ou par sa fiche collée : les quatre cases d'un coup.
    const fillOffice = a => {
      set('to.centerCode', a.c); set('to.centerName', a.n); set('to.postcode', a.z); set('to.address', a.a); codeMsg = null;
      for (const [id, v] of [['ym-cc', a.c], ['ym-cn', a.n], ['ym-to-pc', a.z], ['ym-to-addr', a.a]]){ const el = document.getElementById(id); if (el) el.value = v; }
      codeNote(); paint(); toast('Agence choisie · ' + a.n);
    };
    const codeNote = () => { const el = document.getElementById('ym-code-msg'); if (!el) return; el.replaceChildren(...(codeMsg ? [codeMsg.t, ' ', h('a', { href: agMod.officeUrl(codeMsg.c), target: '_blank', rel: 'noopener' }, 'Ouvrir sa fiche Yamato')] : [])); };
    const onCode = v => {
      set('to.centerCode', v); codeMsg = null; const c = digits(v);
      if (AG && c.length === 6){
        const a = AG.byCode(c);
        if (a){ fillOffice(a); if (finder) finder.refresh(); return; }
        // code inconnu : ne pas garder le nom et l'adresse d'une autre agence
        for (const [k, id] of [['centerName', 'ym-cn'], ['postcode', 'ym-to-pc'], ['address', 'ym-to-addr']]){ set('to.' + k, ''); const el = document.getElementById(id); if (el) el.value = ''; }
        codeMsg = { c, t: 'Code absent des agences relevées. Vérifie-le, ou copie la fiche officielle puis « Coller une fiche ».' };
      }
      codeNote(); paint();
    };
    const closedOn = () => { const a = AG && y.to.mode === 'centre' && AG.byCode(digits(y.to.centerCode)); return a && y.date && agMod.hoursOn(a, y.date) === '' ? y.date : null; };
    const set = (path, v) => { const k = path.split('.'); let o = y; while (k.length > 1) o = o[k.shift()]; o[k[0]] = v; dirty = true; };
    // Choix structurant (liste, bouton radio) : on quitte le champ puis on reconstruit la fiche (Tabi gèle l'affichage pendant la saisie).
    const reload = () => { const a = document.activeElement; if (a && a.closest && a.closest('.sheet.ym') && a.blur) a.blur(); S.sheet && S.sheet.render(); };
    const fill = (side, id) => {
      const x = sources().find(s => s.id === id); const a = addrOf(x);
      set(side + '.srcId', id || ''); set(side + '.postcode', a.postcode); set(side + '.address', a.address);
      if (side === 'to' && x && x.hotel && x.date){ const w = dateWindow(y.deposit); if (w && x.date >= w.min && x.date <= w.max) set('date', x.date); }
      reload();
    };

    async function persist(){
      const me = { name: y.from.name || '', phone: y.from.phone || '' }; LS.set('tabi.yamato.sender', JSON.stringify(me));
      const dest = y.to.mode === 'centre' ? (y.to.centerName || 'agence Yamato') : ((sources().find(s => s.id === y.to.srcId) || {}).label || '').split(' · ')[0] || 'destination';
      const prev = bid ? live(bid) : null;
      const keep = (arr) => (Array.isArray(arr) ? arr : []).filter(x => !(x && x.src === 'yamato'));
      const dls = keep(prev && prev.deadlines), todos = keep(prev && prev.todos);
      if (y.to.mode === 'centre' && y.date){
        dls.push({ date: plus(y.date, 6), label: 'Dernier jour de garde à l’agence Yamato (7 jours, à confirmer au guichet)', src: 'yamato' });
        todos.push({ text: 'Retrait à l’agence : passeport de la personne au nom du bordereau, numéro de suivi ; vérifier « ご来店予定（保管中） » sur le suivi Yamato', done: false, src: 'yamato' });
      }
      const data = { title: prev && prev.title && !prev.yamato ? prev.title : 'Bagages Yamato → ' + dest, kind: 'bagages', date: y.deposit || null, yamato: JSON.parse(JSON.stringify(y)),
        deadlines: dls.length ? dls : null, todos: todos.length ? todos : null };
      if (bid) await save({ id: bid, ...data }, 'Envoi enregistré');
      else { bid = uid(); await save({ id: bid, type: 'booking', ...data, source: 'manuel', createdBy: meName(), createdAt: new Date().toISOString() }, 'Envoi enregistré'); }
      dirty = false; reload();
    }

    openSheet(close => {
      const src = sources(); const bk = bid ? live(bid) : null;
      // Saisie : l'aperçu du bordereau se met à jour à chaque frappe, sans toucher aux champs (le clavier reste ouvert).
      const inp = (path, attrs) => h('input', { ...attrs, value: path.split('.').reduce((o, k) => (o || {})[k], y) || '', oninput: e => { set(path, e.target.value); paint(); },
        onchange: e => { if (/^(date|number)$/.test(e.target.type)){ set(path, e.target.value); paint(); } } });
      const srcSel = side => h('select', { id: 'ym-' + side + '-src', onchange: e => fill(side, e.target.value) },
        h('option', { value: '' }, '— saisie libre —'), src.map(s => h('option', { value: s.id, selected: s.id === y[side].srcId ? true : null }, s.label)));
      const w = dateWindow(y.deposit);
      const preview = h('div', { class: 'ym-preview' });
      paint = () => {
        const cs = slipCases(y), ck = slipChecks(y, where, closedOn());
        preview.replaceChildren(
          ck.length ? h('div', { class: 'sec' }, ck.map(c => h('div', { class: 'banner warn small' + (c.lvl === 'stop' ? ' ym-stop' : '') }, c.t))) : null,
          h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Le bordereau, case par case'), slipMap(cs)),
          h('div', { class: 'sec ym-cases' }, cs.map(caseCard)));
        const sv = document.getElementById('ym-save'); if (sv && bid) sv.textContent = dirty ? 'Enregistrer les changements' : 'Enregistré ✓';
      };
      paint();
      if (y.to.mode === 'centre' && AG){
        if (!finder){ if (lastFinder) lastFinder.destroy(); try { finder = lastFinder = AG.finder({ start: geoSources().some(s => s.id === y.to.srcId) ? y.to.srcId : '', sources: geoSources, selected: () => digits(y.to.centerCode), day: () => y.date || '', onPick: fillOffice }); } catch (e){ console.warn('Tabi agences', e); } }
        else finder.refresh();
      }
      setTimeout(codeNote);
      return h('div', { class: 'sheet ym', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Bordereau Yamato' },
        sheetHead('Bordereau Yamato 宅急便', close),
        h('div', { class: 'sec' },
          h('div', { class: 'muted small' }, 'Bordereau 宅急便（発払）à remplir à la main, au stylo bille en appuyant fort dans les cadres épais (le papier est en plusieurs feuillets). Japonais ou lettres capitales.'),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', id: 'ym-show', onclick: () => present(y) }, '窓口 Montrer au guichet'),
            h('button', { class: 'btn', type: 'button', id: 'ym-save', onclick: persist }, bk ? (dirty ? 'Enregistrer les changements' : 'Enregistré ✓') : 'Enregistrer l’envoi'),
            bk && bk.confirmation ? h('a', { class: 'btn', href: TRACK, target: '_blank', rel: 'noopener' }, 'Suivi Yamato') : null),
),
        h('details', { class: 'sec', open: !existing ? true : null },
          h('summary', { class: 'eyebrow', style: 'cursor:pointer;padding-block:4px' }, 'Réglages de l’envoi'),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Jour du dépôt', inp('deposit', { type: 'date', id: 'ym-deposit' })),
            h('label', { class: 'f' }, 'Où je dépose', h('select', { id: 'ym-where', onchange: e => { where = e.target.value; reload(); } },
              h('option', { value: 'agence', selected: where === 'agence' ? true : null }, 'Agence Yamato'), h('option', { value: 'konbini', selected: where === 'konbini' ? true : null }, 'Konbini')))),
          h('div', { class: 'eyebrow', style: 'margin-top:6px' }, 'Expéditeur ご依頼主'),
          h('label', { class: 'f' }, 'Logement de départ', srcSel('from')),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Nom (capitales)', inp('from.name', { type: 'text', id: 'ym-from-name', autocomplete: 'name', placeholder: 'NOM Prénom' })),
            h('label', { class: 'f' }, 'Téléphone', inp('from.phone', { type: 'tel', id: 'ym-from-phone', placeholder: '+33… ou 080…' }))),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Code postal', inp('from.postcode', { type: 'text', id: 'ym-from-pc', inputmode: 'numeric', placeholder: '162-0801' })),
            h('label', { class: 'f' }, 'Adresse (japonais)', inp('from.address', { type: 'text', id: 'ym-from-addr', lang: 'ja' }))),
          h('div', { class: 'eyebrow', style: 'margin-top:6px' }, 'Destination お届け先'),
          h('div', { class: 'row', role: 'radiogroup' },
            h('label', { class: 'row' }, h('input', { type: 'radio', name: 'ym-mode', id: 'ym-mode-adresse', checked: y.to.mode !== 'centre', onchange: () => setMode('adresse') }), 'À une adresse'),
            h('label', { class: 'row' }, h('input', { type: 'radio', name: 'ym-mode', id: 'ym-mode-centre', checked: y.to.mode === 'centre', onchange: () => setMode('centre') }), 'En agence Yamato センター受取')),
          y.to.mode === 'centre' ? [
            finder ? finder.el : null,
            h('div', { class: 'grid2' },
              h('label', { class: 'f' }, 'Code de l’agence (6 chiffres)', h('input', { type: 'text', id: 'ym-cc', inputmode: 'numeric', maxlength: '8', autocomplete: 'off', value: y.to.centerCode || '', oninput: e => onCode(e.target.value) })),
              h('label', { class: 'f' }, 'Nom de l’agence (japonais)', inp('to.centerName', { type: 'text', id: 'ym-cn', lang: 'ja', placeholder: '…センター' }))),
            h('div', { class: 'grid2' },
              h('label', { class: 'f' }, 'Code postal de l’agence', inp('to.postcode', { type: 'text', id: 'ym-to-pc', inputmode: 'numeric' })),
              h('label', { class: 'f' }, 'Adresse de l’agence', inp('to.address', { type: 'text', id: 'ym-to-addr', lang: 'ja' }))),
            h('div', { class: 'small warn-t', id: 'ym-code-msg', 'aria-live': 'polite' }),
            h('div', { class: 'muted small' }, 'Choisis l’agence sur la carte, ou tape son code : le reste se remplit. À la main : ', h('a', { href: CENTER_SEARCH, target: '_blank', rel: 'noopener' }, 'recherche Yamato'), '.'),
          ] : [
            h('label', { class: 'f' }, 'Lieu d’arrivée', srcSel('to')),
            h('div', { class: 'grid2' },
              h('label', { class: 'f' }, 'Code postal', inp('to.postcode', { type: 'text', id: 'ym-to-pc', inputmode: 'numeric' })),
              h('label', { class: 'f' }, 'Adresse (japonais)', inp('to.address', { type: 'text', id: 'ym-to-addr', lang: 'ja' }))),
          ],
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Nom de qui reçoit', inp('to.name', { type: 'text', id: 'ym-to-name' })),
            h('label', { class: 'f' }, 'Son téléphone', inp('to.phone', { type: 'tel', id: 'ym-to-phone' }))),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, y.to.mode === 'centre' ? 'Date de retrait souhaitée' : 'Date de livraison souhaitée', inp('date', { type: 'date', id: 'ym-date', min: w ? w.min : null, max: w ? w.max : null })),
            h('label', { class: 'f' }, 'Créneau', h('select', { id: 'ym-slot', onchange: e => { set('slot', e.target.value); reload(); } }, SLOTS.map(s => h('option', { value: s.v, selected: s.v === (y.slot || 'none') ? true : null }, s.fr + ' · ' + s.ja))))),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Contenu (品名)', inp('item', { type: 'text', id: 'ym-item', lang: 'ja' })),
            h('label', { class: 'f' }, 'Nombre de bagages', inp('pieces', { type: 'number', id: 'ym-pieces', min: '1', max: '20' }))),
          h('div', { class: 'muted small' }, 'Un bordereau par bagage : recopier la même fiche sur chacun.'),
          bk ? h('label', { class: 'f' }, 'N° de suivi (imprimé sur le bordereau, à noter après le dépôt)', h('input', { type: 'text', id: 'ym-track', inputmode: 'numeric', value: bk.confirmation || '', onchange: e => save({ id: bid, confirmation: e.target.value.trim() || null }, 'Numéro enregistré') })) : null),
        preview,
        h('div', { class: 'sec' }, h('div', { class: 'muted small' }, 'Sources Yamato (vérifiées le 06/12/2026) : ',
          YAMATO_SOURCES.map((s, i) => [i ? ' · ' : '', h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.l)]))),
        h('div', { style: 'height:8px' }));
    });
  }

  // Plan du bordereau : zones placées comme sur l'image publiée par Yamato (FAQ 4072), numérotées comme les cartes.
  function slipMap(cases){
    const Z = { 1: [2, 6, 40, 11], 2: [2, 17, 40, 10], 3: [2, 27, 40, 22], 4: [2, 49, 40, 9], 5: [2, 58, 40, 9], 6: [2, 67, 40, 8], 7: [2, 75, 40, 15], 8: [2, 90, 40, 8],
      9: [44, 6, 40, 6], 10: [44, 12, 22, 12], 11: [67, 12, 30, 12], 12: [44, 25, 47, 19], 13: [44, 45, 47, 6], 14: [78, 52, 20, 7], 15: [78, 60, 20, 8], 16: [44, 52, 33, 46] };
    return h('div', { class: 'ym-map', 'aria-hidden': 'true' },
      h('div', { class: 'ym-map-side' }, '宅急便 発払'),
      cases.map(c => { const z = Z[c.n]; return h('div', { class: 'ym-z ym-' + c.act + (c.need && !String(c.val || '').trim() ? ' ym-miss' : ''), style: `left:${(4 + z[0] * 0.94).toFixed(1)}%;top:${z[1]}%;width:${(z[2] * 0.94).toFixed(1)}%;height:${z[3]}%` }, String(c.n)); }));
  }
  const ACT = { write: 'À écrire', check: 'À cocher', none: 'Ne rien écrire', printed: 'Déjà imprimé' };
  function caseCard(c){
    const miss = c.need && !String(c.val || '').trim();
    return h('div', { class: 'ym-case ym-' + c.act + (miss ? ' ym-miss' : ''), id: 'ym-case-' + c.n },
      h('div', { class: 'ym-case-head' }, h('span', { class: 'ym-num mono' }, c.n), h('span', { class: 'ym-ja', lang: 'ja' }, c.ja), h('span', { class: 'chip' }, ACT[c.act])),
      h('div', { class: 'muted small' }, c.fr),
      c.lines && c.lines.length > 1 ? c.lines.map(l => h('div', { class: 'ym-line' }, h('div', { class: 'muted small', lang: 'ja' }, l.sub, ' ', h('span', { lang: 'fr' }, '· ' + l.fr)), h('div', { class: 'ym-val', lang: 'ja' }, l.val || '…')))
        : c.act === 'write' || c.act === 'check' ? h('div', { class: 'ym-val', lang: 'ja' }, miss ? '…' : c.val, c.sub ? h('span', { class: 'muted small', lang: 'fr' }, '  ' + c.sub) : null) : null,
      miss ? h('div', { class: 'warn-t small' }, 'À compléter dans les réglages.') : null);
  }

  /* ---------- mode « montrer au guichet » : japonais seulement, gros caractères ---------- */
  async function present(y){
    let lock = null; try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch {}
    const to = y.to || {}, fr = y.from || {}, center = to.mode === 'centre', slot = SLOT[y.slot || 'none'] || SLOT.none;
    const root = h('div', { class: 'present ym-present', role: 'dialog', 'aria-modal': 'true', 'aria-label': '送り状', lang: 'ja' });
    const close = () => { root.remove(); try { lock && lock.release(); } catch {} document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    const row = (k, v, big) => v ? h('div', { class: 'ymp-row' }, h('div', { class: 'ymp-k' }, k), h('div', { class: 'ymp-v' + (big ? ' big' : '') }, v)) : null;
    root.append(
      h('div', { class: 'present-top' }, h('b', null, '宅急便（発払い）'), h('button', { class: 'btn', type: 'button', id: 'ymp-close', onclick: close, 'aria-label': 'Fermer' }, '✕')),
      h('div', { class: 'ymp-phrase' }, '宅急便で送りたいです。送り状の内容をご確認ください。'),
      h('div', { class: 'ymp-block' }, h('div', { class: 'ymp-h' }, 'お届け先'),
        center ? h('div', { class: 'ymp-center' }, '☑ 宅急便センター受け取りサービス') : null,
        row('〒', to.postcode, true),
        center ? [row('センターコード', digits(to.centerCode), true), row('センター名', to.centerName, true)] : null,
        row('住所', to.address, true), row('氏名', to.name ? to.name + '　様' : '', true), row('電話', telNoHyphen(to.phone))),
      h('div', { class: 'ymp-block' }, h('div', { class: 'ymp-h' }, 'ご依頼主'),
        row('〒', fr.postcode), row('住所', fr.address), row('氏名', fr.name ? fr.name + '　様' : ''), row('電話', nf(fr.phone).trim())),
      h('div', { class: 'ymp-block' },
        row(center ? 'お受け取り希望日' : 'お届け希望日', jaDate(y.date) || '指定無し', true),
        row('希望時間帯', slot.ja, true),
        row('品名', y.item, true),
        row('個数', (+y.pieces || 1) + '個')));
    document.body.append(root);
  }

  // Bouton à poser dans une fiche (étape ou réservation).
  function button(ctx){
    return h('button', { class: 'btn', type: 'button', 'data-ym': '1', onclick: () => open(ctx) }, ctx.bookingId && live(ctx.bookingId) && live(ctx.bookingId).yamato ? 'Bordereau Yamato' : 'Envoyer des bagages (Yamato)');
  }
  return { open, button, present };
}

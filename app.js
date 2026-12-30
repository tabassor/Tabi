// Tabi — application principale. Données : un fichier JSON par élément dans le dossier Drive « data »,
// cache local IndexedDB, envois différés hors ligne. Voir README.md pour le format.
import { CONFIG } from './config.js';
import { drive, signIn, hasToken, tokenStale, clearToken, preloadGis, resetNet } from './drive.js';
import { idb } from './store.js';
import { KIND_ICONS } from './icons.js';
import { walkRoute, transitNear, poisAlong, shapeCoords, navitimeRoutes, translateNames, translateGate, googleAutocomplete, googlePlace, kindFromGoogle, googleNearby, osmNearby, kindFromOsmTags } from './routes.js';
import { installLieux } from './lieux.js';
import { installFrise } from './frise.js';
import { installYamato } from './yamato.js';

/* ================= utilitaires ================= */
const $ = s => document.querySelector(s);
function h(tag, attrs, ...kids){
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})){
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)){ if (c == null || c === false) continue; el.append(c instanceof Node ? c : document.createTextNode(String(c))); }
  return el;
}
// v50 : adresses web cliquables. rich(texte) rend le texte avec ses liens ; seuls http(s):// et www. sont reconnus.
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"«»“”、。，（）「」【】]+/gi;
const trimUrl = u => { for (;;){ const c = u.slice(-1); if (/[.,;:!?…'’*\]}]/.test(c) || (c === ')' && u.split(')').length > u.split('(').length)) u = u.slice(0, -1); else return u; } };
const webUrl = u => { u = String(u || '').trim(); if (/^www\./i.test(u)) u = 'https://' + u; try { return /^https?:$/.test(new URL(u).protocol) ? u : null; } catch { return null; } };
const webLink = (u, label, cls) => h('a', { class: cls || 'lien', href: webUrl(u), target: '_blank', rel: 'noopener', onclick: e => e.stopPropagation() }, label || u);
function rich(text){
  const s = String(text ?? ''), out = []; let i = 0;
  for (const m of s.matchAll(URL_RE)){ const u = trimUrl(m[0]); if (!webUrl(u)) continue; out.push(s.slice(i, m.index), webLink(u)); i = m.index + u.length; }
  out.push(s.slice(i)); return out.filter(x => x !== '');
}
const urlsIn = text => [...new Set([...String(text || '').matchAll(URL_RE)].map(m => trimUrl(m[0])).filter(webUrl))];
// Bouton vers le site de réservation d'une étape (champ « Lien de réservation »)
const bookingLink = (p, reserved) => p && webUrl(p.bookingUrl) ? webLink(p.bookingUrl, reserved || p.booking === 'done' ? 'Lien de réservation ↗' : 'Réserver ↗', 'btn') : null;
const LS = { get(k){ try { return localStorage.getItem(k); } catch { return null; } }, set(k, v){ try { localStorage.setItem(k, v); } catch {} } };
// Suggestions : proposées par Claude (sans suggestedBy) ou par l'un de nous (suggestedBy = prénom).
const suggBy = p => p.suggestedBy || 'Claude';
const mySugg = p => !!p.suggestedBy && p.suggestedBy === meName();
const pendingSugg = () => all('place').filter(p => p.status === 'suggested' && !mySugg(p)).length;
let GD = null; // guide « Premiers pas » (guide.js), installé plus bas
// Listes de départ (listes.js) et note pratique (pratique.js) : chargées à part, chaque appel est protégé.
// Si l'un de ces modules manque ou plante, il disparaît de l'écran et l'itinéraire s'affiche normalement.
let LI = null, PR = null, DP = null, PC = null, TJ = null, AP = null; // AP : appels (appel.js) ; DP : heures de départ (depart.js) ; PC : étapes « parcours » (parcours.js) ; TJ : étapes « transport » (trajet.js)
// v45 : module qui dessine une étape étendue (un départ et une arrivée), ou null pour un simple point
const trk = p => TJ && safe(() => TJ.of(p), 'trajet') ? TJ : PC && safe(() => PC.of(p), 'parcours') ? PC : null;
const safe = (f, where) => { try { return f(); } catch (e){ console.warn('Tabi module ' + (where || ''), e); return null; } };
function toast(msg){ const r = $('#toastRoot'); r.replaceChildren(h('div', { class: 'toast', role: 'status' }, msg)); clearTimeout(toast.t); toast.t = setTimeout(() => r.replaceChildren(), 3400); }
const pad2 = n => String(n).padStart(2, '0');
const isoDay = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDay = (s, o) => parseDay(s).toLocaleDateString('fr-FR', o || { weekday: 'short', day: 'numeric', month: 'short' });
const fmtTime = iso => { const d = new Date(iso); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const todayIso = () => isoDay(new Date());
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
function daysBetween(a, b){ const out = []; if (!a || !b) return out; let d = parseDay(a); const e = parseDay(b); let g = 0; while (d <= e && g < 120){ out.push(isoDay(d)); d.setDate(d.getDate() + 1); g++; } return out; }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const num = v => typeof v === 'number' && isFinite(v) ? v : null;
async function pool(list, n, fn){ const q = [...list]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); })); }

const KINDS = { visite: 'Visite', temple: 'Temple / sanctuaire', musee: 'Musée', expo: 'Exposition', parc: 'Parc / jardin', vue: 'Point de vue',
  facade: 'Façade / architecture', ambiance: 'Rue / ambiance', photo: 'Spot photo',
  magasin: 'Magasin', resto: 'Restaurant', cafe: 'Café', onsen: 'Onsen / bain', activite: 'Activité', hotel: 'Hôtel', transport: 'Transport', autre: 'Autre' };
// Icône de catégorie : tracé au trait (icons.js), ou symbole cartographique ♨ pour les onsen.
function kindIcon(k){
  if (k === 'onsen') return h('span', { class: 'ki ki-onsen', 'aria-hidden': 'true' }, '♨');
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  for (const [a, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['class', 'ki']]) svg.setAttribute(a, v);
  for (const d of KIND_ICONS[k] || KIND_ICONS.autre){ const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}
const kindKey = k => KINDS[k] || BK[k] ? k : 'autre';
const kindChip = k => h('span', { class: 'chip k-' + kindKey(k) }, kindIcon(kindKey(k)), KINDS[k] || BK[k] || 'Autre');
// Fin d'année au Japon : du 29/12 au 3/01, beaucoup de musées, jardins, boutiques et restaurants ferment ou changent d'horaires.
const isNewYear = d => !!d && (d.slice(5) >= '12-29' || d.slice(5) <= '01-03');
const NY_KINDS = new Set(['visite', 'musee', 'expo', 'parc', 'magasin', 'resto', 'cafe', 'activite']);
const yen = n => '¥' + Math.round(n).toLocaleString('fr-FR').replace(/ | /g, ' ');
const money = (n, cur) => !cur || cur === 'JPY' ? yen(n) : n.toLocaleString('fr-FR') + ' ' + cur;

/* ================= état ================= */
const S = {
  items: new Map(), account: null, folders: null,
  online: navigator.onLine, sync: 'idle', syncErr: null, lastSync: null, pendingCount: 0,
  view: (v => v === 'idees' ? 'lieux' : v)(LS.get('tabi.view') || 'jour'), day: null, sheet: null, deferred: false,
};
// Un élément portant `deleted: true` (pierre tombale) est masqué partout : c'est ainsi que Claude retire un fichier qu'il a créé.
const all = t => [...S.items.values()].filter(x => x.type === t && !x.deleted);
const trip = () => S.items.get('trip') || null;
const live = id => { const x = id && S.items.get(id); return x && !x.deleted ? x : null; };
const meName = () => S.account ? (S.account.displayName || S.account.emailAddress || '').split(' ')[0] : '';

/* ================= données locales + file d'envoi ================= */
async function loadLocal(){
  for (const [, v] of await idb.all('items')) S.items.set(v.id, v);
  S.account = await idb.get('meta', 'account') || null;
  S.folders = await idb.get('meta', 'folders') || null;
  S.lastSync = await idb.get('meta', 'lastSync') || null;
  for (const [k, v] of await idb.get('meta', 'shadow') || []) shadow.set(k, v);
  await countPending();
}
async function countPending(){ S.pendingCount = (await idb.all('outbox')).length; }
async function save(patch, msg){
  let prev = S.items.get(patch.id) || {};
  // élément retiré puis recréé avec le même id (trajet, coche) : il repart de zéro, dans le même fichier
  if (prev.deleted && patch.type && !('deleted' in patch)) prev = Object.fromEntries(Object.entries(prev).filter(([k]) => k.startsWith('_')));
  const it = { ...prev, ...patch, updatedAt: new Date().toISOString(), updatedBy: meName(), _pending: true };
  S.items.set(it.id, it); await idb.put('items', it.id, it);
  await idb.put('outbox', it.id, { kind: 'put', id: it.id, ts: Date.now() + Math.random() });
  await countPending(); if (msg) toast(msg); schedule(); kick(); renew();
  return it;
}
async function removeItem(id){
  const it = S.items.get(id); if (!it) return;
  S.items.delete(id); await idb.del('items', id);
  await idb.put('outbox', id, { kind: 'del', id, body: { ...clean(it), thumb: undefined }, fileId: it._fileId || null, ts: Date.now() + Math.random() });
  if (it.type === 'media' && it._localBlob){ await idb.del('blobs', id); await idb.del('outbox', 'u:' + id); }
  if (it.type === 'media') await idb.del('blobs', 'c:' + id);
  await countPending(); schedule(); kick(); renew();
}
function clean(it){ const o = {}; for (const [k, v] of Object.entries(it)) if (!k.startsWith('_')) o[k] = v; return o; }

/* ================= synchronisation Drive ================= */
const canNet = () => hasToken() && CONFIG.clientId && S.account && !checking;
let kickT = null, checking = false; // checking : jeton reçu, compte pas encore vérifié
function kick(delay = 1200){ clearTimeout(kickT); kickT = setTimeout(() => syncNow(), delay); }
const FATAL = e => e.code === 'auth' || e.code === 'network' || e.code === 'server'; // arrête la synchro ; les autres erreurs ne touchent qu'un élément

async function ensureFolders(){
  if (S.folders && S.folders.root === CONFIG.rootFolderId) return S.folders;
  const root = CONFIG.rootFolderId;
  try { await drive.get(root, 'id,name'); }
  catch (e){ if (e.code === 'access') throw Object.assign(new Error('Le dossier « Tabi - Japon » n’est pas partagé avec ce compte Google.'), { code: 'noaccess' }); throw e; }
  const F = 'application/vnd.google-apps.folder';
  const f = { root };
  for (const name of ['data', 'photos', 'billets']){
    const c = await drive.child(root, name, F);
    f[name] = c ? c.id : (await drive.createFolder(root, name)).id;
  }
  S.folders = f; await idb.put('meta', 'folders', f); return f;
}
// Envoi des modifications, quatre à la fois. Les photos et billets partent à part (sendFiles) pour ne pas retarder le reste.
async function flush(){
  let bad = null, fatal = null;
  const box = await idb.all('outbox'); const files = new Set(box.filter(([, v]) => v.kind === 'upload').map(([, v]) => v.id));
  const ops = box.map(([key, v]) => ({ key, ...v })).filter(o => o.kind !== 'upload' && !(o.kind === 'put' && files.has(o.id))) // la fiche d'une photo part après la photo
    .sort((a, b) => a.ts - b.ts);
  await pool(ops, 4, async op => {
    if (fatal) return;
    try {
      if (op.kind === 'put'){
        const it = S.items.get(op.id);
        if (!it){ await idb.del('outbox', op.key); return; }
        const body = clean(it), create = () => drive.createJson(S.folders.data, `${it.type}_${it.id}.json`, body);
        const r = it._fileId ? await drive.updateJson(it._fileId, body).catch(e => { if (e.status !== 404) throw e; return create(); }) : await create();
        // fichier archivé entre-temps par un autre téléphone : cette modification est la plus récente, il revient dans data/
        if (r.parents && r.parents.length && !r.parents.includes(S.folders.data)) await drive.move(r.id, S.folders.data, r.parents[0]);
        const cur = S.items.get(op.id); const latest = await idb.get('outbox', op.key);
        const same = latest && latest.ts === op.ts;
        if (!cur){ // retiré pendant l'envoi : la suppression vise le fichier qui vient d'être écrit
          if (latest && latest.kind === 'del'){ await idb.put('outbox', op.key, { ...latest, fileId: r.id }); kick(300); }
          else await drive.trash(r.id).catch(() => {});
          return;
        }
        Object.assign(cur, { _fileId: r.id, _version: String(r.version), _md5: r.md5Checksum || null, _mtime: r.modifiedTime || '', _sentAt: Date.now() }); if (same) cur._pending = false;
        await idb.put('items', cur.id, cur);
        if (same) await idb.del('outbox', op.key);
      } else if (op.kind === 'del'){
        // Pierre tombale plutôt que corbeille : Drive ne laisse que le propriétaire d'un fichier le jeter, et une
        // ancienne copie du même élément referait surface.
        if (op.fileId && op.body) await drive.updateJson(op.fileId, { ...op.body, deleted: true, updatedAt: new Date(op.ts).toISOString(), updatedBy: meName() }).catch(e => { if (e.status !== 404) throw e; });
        else if (op.fileId) await drive.trash(op.fileId).catch(e => { if (e.status !== 404) throw e; });
        const latest = await idb.get('outbox', op.key);
        if (latest && latest.ts === op.ts) await idb.del('outbox', op.key);
      }
    } catch (e){
      if (FATAL(e)) fatal = e;
      else { bad = e; console.warn('Tabi: envoi refusé', op.key, e); } // un élément refusé ne bloque pas les autres
    }
  });
  await countPending();
  if (fatal) throw fatal;
  return bad;
}
// Photos et billets : en arrière-plan, un par un, une fois les données à jour.
let sending = false;
async function sendFiles(){
  if (sending) return; sending = true;
  try {
    for (const [key, op] of (await idb.all('outbox')).filter(([, v]) => v.kind === 'upload').sort((a, b) => a[1].ts - b[1].ts)){
      const rec = await idb.get('blobs', op.id);
      if (!rec || !S.items.get(op.id)){ await idb.del('outbox', key); continue; }
      try {
        const r = await drive.upload(rec.folder === 'billets' ? S.folders.billets : S.folders.photos, rec.name, rec.blob, rec.mime, { tabiId: op.id });
        await idb.del('outbox', key); await idb.del('blobs', op.id);
        if (S.items.get(op.id)) await save({ id: op.id, fileId: r.id, webViewLink: r.webViewLink || null, _localBlob: false });
        else await drive.trash(r.id).catch(() => {});
      } catch (e){
        if (FATAL(e)) throw e;
        S.sync = 'error'; S.syncErr = 'Une photo ou un billet n’a pas pu être envoyé : ' + (e.message || e.code); console.warn('Tabi: envoi refusé', key, e);
      }
    }
  } catch (e){ console.warn('Tabi: envoi des photos interrompu', e); } // repris à la prochaine synchro
  finally { sending = false; await countPending(); renderSync(); }
}
// Les versions remplacées d'un élément quittent data/ pour archives/ : plus personne ne les relit, et rien n'est perdu.
// Un jour de délai, pour que chaque téléphone ait reçu la version récente avant.
let archiving = false;
async function archiveOld(){
  if (archiving) return; archiving = true; let n = 0, stop = false;
  try {
    const old = [...shadow].filter(([fid, x]) => { const w = x.id && !x.no && Date.now() - Date.parse(x.m) > 864e5 && S.items.get(x.id);
      return w && w.type === x.t && w._fileId && w._fileId !== fid && !w._pending; });
    if (!old.length) return;
    if (!S.folders.archives){
      const c = await drive.child(S.folders.root, 'archives', 'application/vnd.google-apps.folder');
      S.folders.archives = c ? c.id : (await drive.createFolder(S.folders.root, 'archives')).id; await idb.put('meta', 'folders', S.folders);
    }
    await pool(old, 4, async ([fid, x]) => {
      if (stop) return;
      try { await drive.move(fid, S.folders.archives, S.folders.data); shadow.delete(fid); n++; }
      catch (e){ if (FATAL(e)) stop = true; else x.no = 1; } // refusé par Drive : il reste en place, simplement ignoré
    });
  } catch (e){ console.warn('Tabi archives', e); }
  finally { archiving = false; if (n) console.info('Tabi : ' + n + ' anciennes versions archivées'); await idb.put('meta', 'shadow', [...shadow]); }
}
// Fichiers Drive écartés (doublon plus ancien d'un élément, fichier illisible) → { s : contenu lu, id, t : type, m : date }. Gardé sur l'appareil :
// sans cela, ils étaient tous retéléchargés à chaque ouverture (375 sur 937 fichiers le 28/12/2026).
const shadow = new Map();
const FULL_MS = 5 * 60e3;
let needFull = true, lastFull = 0, cursor = '';
// Le contenu (md5) fait foi : le numéro de version de Drive augmente aussi pour des raisons internes.
const sigOf = f => f.md5Checksum || String(f.version);
const known = (loc, f) => (f.md5Checksum && loc._md5 ? loc._md5 === f.md5Checksum : loc._version === String(f.version))
  || (Date.now() - (loc._sentAt || 0) < 120e3 && f.modifiedTime < loc._mtime); // liste Drive en retard sur notre propre envoi
async function resetSync(){ shadow.clear(); needFull = true; cursor = ''; await idb.del('meta', 'shadow'); }
// Réception. Le plus souvent, seulement les fichiers modifiés depuis la dernière fois ; la liste complète à l'ouverture,
// au bouton et toutes les 5 min (elle seule voit les fichiers mis à la corbeille dans Drive).
async function pull(){
  const full = needFull || !cursor || Date.now() - lastFull > FULL_MS; needFull = false;
  try { return await pullFiles(full); } catch (e){ if (full) needFull = true; throw e; }
}
async function pullFiles(full){
  const files = await drive.list(S.folders.data, full ? '' : `modifiedTime > '${cursor}'`);
  const seen = new Set(files.map(f => f.id)), there = id => !full || seen.has(id);
  const byFile = new Map([...S.items.values()].filter(x => x._fileId).map(x => [x._fileId, x]));
  const todo = [], stamp = []; let got = 0, dirty = false, fatal = null;
  const aside = (id, s, o) => { shadow.set(id, o ? { s, id: o.id, t: o.type, m: o._mtime || new Date().toISOString() } : { s }); dirty = true; };
  for (const f of files){
    if (!/\.json$/i.test(f.name)) continue;
    const loc = byFile.get(f.id);
    if (loc ? !known(loc, f) : (shadow.get(f.id) || {}).s !== sigOf(f)) todo.push(f);
    else if (loc && !loc._md5 && f.md5Checksum){ loc._md5 = f.md5Checksum; stamp.push([loc.id, loc]); }
  }
  if (stamp.length) await idb.putMany('items', stamp);
  const renamed = new Set();
  // Deux fichiers de types différents portant le même id (ex. un lieu et sa réservation) s'écraseraient
  // l'un l'autre à chaque synchronisation : le lieu garde l'id, l'autre élément est renommé « <type>-<id> ».
  const rekey = o => ({ ...o, id: o.type + '-' + o.id });
  const store = async it => {
    for (const x of [...S.items.values()]) if (x._fileId === it._fileId && x.id !== it.id){ S.items.delete(x.id); await idb.del('items', x.id); }
    S.items.set(it.id, it); got++; await idb.put('items', it.id, it);
  };
  await pool(todo, 10, async f => {
    if (fatal) return;
    try {
      const obj = await drive.readJson(f.id);
      if (!obj || typeof obj.id !== 'string' || typeof obj.type !== 'string'){ aside(f.id, sigOf(f)); return; }
      let it = { ...obj, _fileId: f.id, _version: String(f.version), _md5: f.md5Checksum || null, _mtime: f.modifiedTime || '' };
      const loc = S.items.get(it.id);
      // Deux fichiers pour le même élément (même id, même type) : le plus récent gagne (updatedAt, puis date Drive),
      // l'autre est mis de côté. C'est ce qui permet à Claude de corriger ou retirer un élément en déposant un nouveau fichier.
      if (loc && loc.type === it.type && loc._fileId && loc._fileId !== f.id && there(loc._fileId)){
        const newer = (it.updatedAt || '') > (loc.updatedAt || '') || ((it.updatedAt || '') === (loc.updatedAt || '') && it._mtime > (loc._mtime || ''));
        if (!newer || loc._pending){ aside(f.id, sigOf(f), it); return; }
        aside(loc._fileId, loc._md5 || loc._version, loc);
      }
      if (loc && loc.type !== it.type && loc._fileId !== f.id){
        if (it.type === 'place' && loc.type !== 'place'){ const m = rekey(loc); await store(m); renamed.add(m.id); }
        else { it = rekey(it); renamed.add(it.id); }
      }
      const cur = S.items.get(it.id);
      if (cur && cur._pending && cur.type === it.type) return; // modification locale pas encore envoyée : elle gagne
      if (shadow.delete(f.id)) dirty = true;
      await store(it);
    } catch (e){
      if (FATAL(e)) fatal = e;
      else { if (e instanceof SyntaxError) aside(f.id, sigOf(f)); console.warn('Tabi: fichier illisible', f.name, e); }
    }
  });
  // l'id corrigé est réécrit dans le fichier, pour que tous les appareils le voient
  for (const id of renamed) if (S.items.has(id)) await save({ id });
  if (full && !fatal){
    const gone = new Set();
    for (const it of [...S.items.values()]){
      if (!it._fileId || seen.has(it._fileId) || it._pending || Date.now() - (it._sentAt || 0) < 120e3) continue; // tout juste envoyé : pas encore dans la liste
      S.items.delete(it.id); await idb.del('items', it.id); got++; gone.add(it.id);
    }
    for (const k of [...shadow.keys()]) if (!seen.has(k)){ shadow.delete(k); dirty = true; }
    // un fichier gagnant a disparu : les autres versions du même élément sont relues juste après
    for (const [k, x] of [...shadow]) if (gone.has(x.id)){ shadow.delete(k); dirty = true; needFull = true; syncAgain = true; }
    lastFull = Date.now();
  }
  if (dirty) await idb.put('meta', 'shadow', [...shadow]);
  S.received = got;
  if (fatal){ if (got) schedule(); throw fatal; } // ce qui est déjà reçu est affiché ; le reste suivra
  // repère : dernière modification connue de Drive, avec 3 min de marge (la recherche Drive a un peu de retard)
  const last = files.reduce((m, f) => f.modifiedTime > m ? f.modifiedTime : m, '');
  if (last){ const c = new Date(Math.min(Date.parse(last), Date.now()) - 180e3).toISOString(); if (c > cursor) cursor = c; }
  return got > 0;
}
// Le README du dossier Drive est le contrat lu par Claude. Sa référence est drive-readme.md dans ce dépôt :
// l'appli le recopie dans le Drive quand sa version (« <!-- tabi-readme vN --> ») est plus récente.
let readmeDone = false;
const readmeVer = t => { const m = /<!--\s*tabi-readme v(\d+)\s*-->/.exec(t || ''); return m ? +m[1] : 0; };
async function syncReadme(){
  if (readmeDone) return; readmeDone = true;
  try {
    const r = await fetch('drive-readme.md', { cache: 'no-cache' }); if (!r.ok) return;
    const text = await r.text(); const v = readmeVer(text); if (!v) return;
    const f = await drive.child(S.folders.root, 'README.md');
    if (!f){ await drive.createText(S.folders.root, 'README.md', text); return; }
    if (readmeVer(await drive.readText(f.id)) < v) await drive.updateText(f.id, text);
  } catch (e){ readmeDone = false; console.warn('Tabi README', e); }
}
// Les billets sont gardés sur l'appareil pour être présentés sans réseau.
let ticketsT = 0;
async function cacheTickets(){
  if (Date.now() - ticketsT < 10 * 60e3) return; ticketsT = Date.now();
  const list = all('media').filter(m => m.role === 'billet' && m.fileId && !m._localBlob);
  await pool(list, 2, async m => {
    if (await idb.get('blobs', 'c:' + m.id)) return;
    try { const blob = await drive.blob(m.fileId); await idb.put('blobs', 'c:' + m.id, { blob, mime: m.mime, cached: true }); } catch (e){ if (e.code === 'auth' || e.code === 'network') throw e; }
  });
}
let running = null, syncAgain = false, retryT = null, netFails = 0;
// Synchronisation : après chaque modification (kick), toutes les 45 s à l'écran pour recevoir celles des autres, et au bouton.
// Une seule à la fois : un appel pendant une synchro attend la même, puis une autre repart si besoin.
function syncNow({ full, force } = {}){
  if (full) needFull = true;
  if (running){ syncAgain = true; return running; }
  if (!canNet() || (!navigator.onLine && !force)){ renderSync(); return Promise.resolve(); }
  running = doSync().finally(() => {
    running = null; renderSync();
    if (syncAgain){ syncAgain = false; if (S.sync === 'ok') kick(300); }
  });
  return running;
}
async function doSync(){
  clearTimeout(retryT); S.sync = 'busy'; S.syncErr = null; renderSync();
  try {
    await ensureFolders();
    const bad = await flush();
    const changed = await pull();
    netFails = 0; S.online = true;
    S.sync = 'ok'; S.lastSync = new Date().toISOString(); await idb.put('meta', 'lastSync', S.lastSync);
    if (changed) schedule();
    if (bad){ S.sync = 'error'; S.syncErr = 'Une modification n’a pas pu être envoyée : ' + (bad.message || bad.code); }
    sendFiles(); syncReadme(); cacheTickets().catch(() => {}); archiveOld();
  } catch (e){
    console.warn('Tabi sync', e);
    if (e.code === 'network' || e.code === 'server'){
      // Chaque requête a déjà été essayée trois fois. Un premier échec reste discret ; « hors ligne » seulement s'il se répète.
      S.sync = 'retry'; netFails++;
      if (e.code === 'network' && netFails >= 2) S.online = false;
      retryT = setTimeout(() => syncNow(), [3e3, 10e3, 30e3][Math.min(netFails, 3) - 1]);
    } else { S.sync = 'error'; S.syncErr = e.code === 'auth' ? null : e.code === 'noaccess' ? e.message : 'Synchronisation interrompue : ' + (e.message || e.code); }
  }
}
// Bouton de synchronisation : envoie ce qui attend et va chercher les modifications des autres, avec un compte rendu.
async function syncManual(){
  if (!S.account || !hasToken()){ if (!await connect(!!S.account)) return; }
  else { if (running) await running; await syncNow({ full: true, force: true }); }
  const n = S.received || 0;
  toast(S.sync === 'ok' ? (n ? n + (n > 1 ? ' modifications reçues' : ' modification reçue') : 'Tout est à jour')
    : !hasToken() ? 'Connexion Google expirée : touche encore « Synchroniser ».'
    : S.sync === 'retry' ? (navigator.onLine ? 'Le réseau ne répond pas. Rien n’est perdu, nouvel essai automatique.' : 'Hors ligne : tes modifications partiront au retour du réseau.')
    : S.syncErr || 'Synchronisation en cours…');
}
setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, CONFIG.syncEveryMs);
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible'){ hiddenAt = Date.now(); if (S.pendingCount) syncNow(); return; } // en quittant l'appli : envoi immédiat
  if (Date.now() - hiddenAt > 15e3) resetNet();
  preloadGis(); kick(300);
});
window.addEventListener('online', () => { S.online = true; netFails = 0; preloadGis(); kick(300); renderSync(); });
window.addEventListener('offline', () => { S.online = false; renderSync(); });

/* ================= connexion ================= */
// Renvoie true si la connexion est faite (la synchro est alors terminée, réussie ou non). `auto` : sans message en cas d'échec.
async function connect(silent, auto){
  try {
    await signIn({ hint: S.account && S.account.emailAddress, silent });
    checking = true; // au retour de la fenêtre Google, l'appli redevient visible : pas de synchro avant d'avoir vérifié le compte
    let me; try { me = await drive.me(); } catch (e){ if (!S.account || !(e.code === 'network' || e.code === 'server')) throw e; me = S.account; }
    if (S.account && S.account.emailAddress && me.emailAddress !== S.account.emailAddress){
      // autre compte : on repart d'un cache propre
      for (const s of ['items', 'outbox', 'blobs']) await idb.clear(s);
      S.items.clear(); S.folders = null; await idb.del('meta', 'folders'); await resetSync();
    }
    S.account = me; await idb.put('meta', 'account', me); checking = false;
    await syncNow({ full: !auto, force: true }); renderAll(); return true;
  } catch (e){
    if (e.code === 'closed' || auto){ renderSync(); return false; }
    toast(e.code === 'config' ? 'Configuration Google en attente.' : e.code === 'denied' ? 'Accès Google refusé.' : e.code === 'popup' ? 'La fenêtre Google ne s’est pas ouverte : touche encore « Synchroniser ».' : 'Connexion Google impossible : ' + (e.message || e.code));
    return false;
  } finally { checking = false; }
}
// Le jeton Google dure une heure ; le premier toucher qui suit son expiration le renouvelle (le navigateur exige un geste).
// v38 : renouvelé un peu avant l'expiration, et aussi par une modification sans clic (glisser-déposer).
let renewT = 0;
function renew(){
  if (!S.account || !CONFIG.clientId || !navigator.onLine || !tokenStale() || Date.now() < renewT) return;
  if (navigator.userActivation && !navigator.userActivation.isActive) return; // sans geste, le navigateur bloquerait la fenêtre Google
  if (!preloadGis()) return; // service Google pas encore chargé : ce sera au prochain toucher
  renewT = Date.now() + 60e3; // refusé ou fermé : pas de nouvelle fenêtre avant une minute (le bouton, lui, marche toujours)
  connect(true, true);
}
document.addEventListener('click', e => { if (!(e.target.closest && e.target.closest('#sync'))) renew(); }, true);

function renderSync(){
  const b = $('#sync'); let cls = '', label = '';
  if (!CONFIG.clientId){ cls = 'warn'; label = 'Config'; }
  else if (!S.account){ cls = 'need'; label = 'Se connecter'; }
  else if (S.sync === 'busy' && hasToken()){ cls = 'busy'; label = 'Synchro…'; }
  else if (!S.online){ cls = 'off'; label = (navigator.onLine ? 'Réseau faible' : 'Hors ligne') + (S.pendingCount ? ' · ' + S.pendingCount : ''); }
  else if (!hasToken()){ cls = 'need'; label = 'Synchroniser' + (S.pendingCount ? ' · ' + S.pendingCount : ''); }
  else if (S.sync === 'retry'){ cls = 'busy'; label = 'Nouvel essai…'; }
  else if (S.sync === 'error' && S.syncErr){ cls = 'warn'; label = 'Erreur'; }
  else { label = S.pendingCount ? S.pendingCount + ' en attente' : 'À jour'; }
  b.className = 'sync ' + cls; b.replaceChildren(label, S.account && cls !== 'off' ? h('span', { class: 'sync-ico', 'aria-hidden': 'true' }, '↻') : '');
  b.title = 'Envoyer tes modifications et recevoir celles des autres' + (S.lastSync ? ' · dernière synchro ' + fmtTime(S.lastSync) : '');
  b.onclick = syncManual;
}

/* ================= installation sur le téléphone ================= */
let installEvt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderInstall(); });
window.addEventListener('appinstalled', () => { installEvt = null; renderInstall(); toast('Tabi est installée sur l’écran d’accueil'); });
async function installApp(){
  if (installEvt){
    const ev = installEvt; installEvt = null;
    try { await ev.prompt(); const r = await ev.userChoice; if (r && r.outcome !== 'accepted') installEvt = ev; } catch { installEvt = ev; }
    renderInstall(); return;
  }
  openInstallHelp();
}
function renderInstall(){
  const b = $('#installBtn'); if (!b) return;
  b.hidden = isStandalone() || !(installEvt || isIOS());
  b.onclick = installApp;
}
function installHelp(){
  if (isStandalone()) return h('div', { class: 'small' }, 'Tabi est déjà ouverte comme appli installée.');
  if (installEvt) return h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: installApp }, 'Installer Tabi'));
  if (isIOS()) return h('ol', { class: 'steps' },
    h('li', null, 'Ouvre Tabi dans Safari (pas dans Chrome : sur iPhone, seul Safari sait installer).'),
    h('li', null, 'Touche le bouton Partager (carré avec une flèche vers le haut).'),
    h('li', null, 'Choisis « Sur l’écran d’accueil », puis « Ajouter ».'));
  return h('div', { class: 'col' },
    h('ol', { class: 'steps' },
      h('li', null, 'Dans Chrome, touche le menu ⋮ en haut à droite.'),
      h('li', null, 'Choisis « Installer l’application ». Si seule l’option « Ajouter à l’écran d’accueil » apparaît, choisis-la puis « Installer » (et non « Créer un raccourci »).'),
      h('li', null, 'Si rien de tout ça n’apparaît : recharge la page une fois, attends quelques secondes, puis rouvre le menu.')),
    h('div', { class: 'muted small' }, 'État : ' + ('serviceWorker' in navigator ? (navigator.serviceWorker.controller ? 'mode hors ligne actif' : 'mode hors ligne en cours d’activation (recharge la page)') : 'navigateur sans mode hors ligne') + '.'));
}
function openInstallHelp(){
  openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, sheetHead('Installer Tabi', close), h('div', { class: 'sec' }, installHelp()), h('div', { style: 'height:10px' })));
}

/* ================= rendu ================= */
let raf = false;
function schedule(){ if (raf) return; raf = true; requestAnimationFrame(() => { raf = false; renderAll(); }); }
const typingIn = root => { const a = document.activeElement; return a && root && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
document.addEventListener('focusout', () => setTimeout(() => { if (S.deferred){ S.deferred = false; renderAll(); } }, 0));
function renderAll(){
  renderSync(); renderHeader(); renderTabs(); renderInstall();
  const main = $('#main');
  if (typingIn(main) || typingIn($('#sheetRoot'))){ S.deferred = true; return; }
  const y = window.scrollY;
  main.dataset.view = S.view; document.body.dataset.view = S.view;
  main.replaceChildren(...renderMain().flat(Infinity).filter(x => x != null && x !== false));
  if (S.view === 'jour' || S.view === 'itin' || S.view === 'lieux') updateMap();
  if (S.sheet) S.sheet.render();
  window.scrollTo(0, y);
  if (GD) GD.maybeAuto();
  if (DP) safe(() => DP.kick(), 'depart');
  if (PC) safe(() => PC.kick(), 'parcours');
  if (TJ) safe(() => TJ.kick(), 'trajet');
}

/* ---- dérivés ---- */
const tripDays = () => { const t = trip(); return t ? daysBetween(t.start, t.end) : []; };
function currentDay(){ const ds = tripDays(); if (!ds.length) return null; if (S.day && ds.includes(S.day)) return S.day; const t = todayIso(); return ds.includes(t) ? t : ds[0]; }
const places = () => all('place').filter(p => p.status !== 'suggested');
// v28 : une étape avec une heure est toujours rangée à son heure. Les étapes sans heure gardent leur place (ordre manuel) ;
// les étapes avec une heure occupent les places restantes, dans l'ordre chronologique (même heure : ordre manuel).
const placesOf = day => {
  const l = places().filter(p => (p.day || null) === day).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.time || '').localeCompare(b.time || ''));
  const timed = l.filter(p => p.time).sort((a, b) => a.time.localeCompare(b.time) || (a.order ?? 0) - (b.order ?? 0));
  let k = 0; return l.map(p => p.time ? timed[k++] : p);
};
const bookings = () => all('booking');
const bookingsOf = day => bookings().filter(b => b.date === day).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
const notesOf = (f, id) => all('note').filter(n => n[f] === id).sort((a, b) => (a.at || '').localeCompare(b.at || ''));
const mediaOf = (f, id, role) => all('media').filter(m => m[f] === id && (!role || m.role === role)).sort((a, b) => (a.at || '').localeCompare(b.at || ''));
// Ordre d'arrivée d'une étape dans une journée : avec une heure, elle se range avant la première étape plus tardive ;
// sans heure (ou sans étape plus tardive), elle va en fin de journée. `skip` = id de l'étape elle-même (déplacement).
const nextOrder = (day, time, skip) => {
  const l = placesOf(day).filter(p => p.id !== skip);
  if (time){ const i = l.findIndex(p => p.time && p.time > time); if (i >= 0) return (l[i].order ?? 0) - (i > 0 ? Math.min(0.5, ((l[i].order ?? 0) - (l[i - 1].order ?? 0)) / 2) : 0.5); }
  return (l.length ? Math.max(...l.map(p => p.order ?? 0)) : 0) + 1;
};
const duringTrip = day => { const t = trip(); const td = todayIso(); return !!(day && t && td >= t.start && td <= t.end && day <= td); };

/* ---- à suivre : tâches, échéances, sommes à régler sur place (champs todos, deadlines, toPay des réservations) ---- */
const liveBookings = () => bookings().filter(b => !b.cancelled);
const todoItems = () => liveBookings().flatMap(b => (Array.isArray(b.todos) ? b.todos : []).map((t, i) => ({ b, t: typeof t === 'string' ? { text: t } : t, i })))
  .filter(x => x.t && x.t.text && !x.t.done);
const deadlineItems = () => liveBookings().flatMap(b => (Array.isArray(b.deadlines) ? b.deadlines : []).map((d, i) => ({ b, d, i })))
  .filter(x => x.d && x.d.date && !x.d.done).sort((x, y) => (x.d.date + (x.d.time || '')).localeCompare(y.d.date + (y.d.time || '')));
const payItems = () => liveBookings().flatMap(b => (Array.isArray(b.toPay) ? b.toPay : []).map((p, i) => ({ b, p, i, date: (p && p.date) || b.date })))
  .filter(x => x.p && num(x.p.amount) != null && !x.p.paid);
const payOf = day => payItems().filter(x => x.date === day);
function payTotal(list){ const t = {}; list.forEach(x => { const c = x.p.currency || 'JPY'; t[c] = (t[c] || 0) + x.p.amount; }); return Object.entries(t).map(([c, n]) => money(n, c)).join(' + '); }
const checkinItems = () => liveBookings().filter(b => b.kind === 'hotel' && b.date && (b.checkinUntil || b.time));
// nombre d'éléments qui demandent une action : tâches ouvertes + échéances des 14 prochains jours
function attentionCount(){ const lim = addDays(todayIso(), 14); return todoItems().length + deadlineItems().filter(x => x.d.date <= lim).length; }
async function setSub(b, field, i, patch, msg){
  const arr = (Array.isArray(b[field]) ? b[field] : []).map(x => typeof x === 'string' ? { text: x } : { ...x });
  if (!arr[i]) return; arr[i] = { ...arr[i], ...patch }; await save({ id: b.id, [field]: arr }, msg);
}

function hotelStays(){
  return bookings().filter(b => b.kind === 'hotel' && b.date && !b.cancelled)
    .map(b => ({ b, from: b.date, to: b.endDate && b.endDate > b.date ? b.endDate : addDays(b.date, 1), guessed: !(b.endDate && b.endDate > b.date) }));
}
function hotelAnchor(st){
  const b = st.b, p = live(b.placeId);
  return { anchor: true, id: p ? p.id : null, bookingId: b.id, name: b.title, kind: 'hotel', guessed: st.guessed,
    lat: p && num(p.lat) != null ? p.lat : num(b.lat), lng: p && num(p.lng) != null ? p.lng : num(b.lng),
    coordSource: p && num(p.lat) != null ? p.coordSource : (num(b.lat) != null ? 'estime' : null),
    mapsUrl: (p && p.mapsUrl) || null, address: (p && p.address) || b.address || null, city: (p && p.city) || b.city || null,
    checkIn: b.time || null, checkOut: b.endTime || null };
}
function dayAnchors(day){
  const st = hotelStays();
  const s = st.find(x => x.from < day && day <= x.to), e = st.find(x => x.from <= day && day < x.to);
  return { start: s ? hotelAnchor(s) : null, end: e ? hotelAnchor(e) : null };
}
function dayModel(day){
  const A = dayAnchors(day);
  const ids = new Set([A.start && A.start.id, A.end && A.end.id].filter(Boolean));
  const ps = placesOf(day).filter(p => !ids.has(p.id));
  return { A, ps };
}
// Réservations qui sont des étapes de la journée (rendez-vous, restaurant, activité) : tout sauf hôtel, transport et annulées.
const inRoute = b => b.kind !== 'hotel' && b.kind !== 'transport' && b.kind !== 'bagages' && !b.cancelled;
// Étapes tirées des réservations du jour qui ne sont pas déjà représentées par leur lieu dans la journée.
function dayEvents(day, ps){
  const ids = new Set(ps.map(p => p.id));
  return bookingsOf(day).filter(b => inRoute(b) && !(b.placeId && ids.has(b.placeId))).map(b => {
    const p = live(b.placeId); const pp = p && num(p.lat) != null && num(p.lng) != null;
    const lat = pp ? p.lat : num(b.lat), lng = pp ? p.lng : num(b.lng);
    return { ev: true, id: null, bookingId: b.id, name: b.title, kind: b.kind, time: b.time || null, lat, lng,
      coordSource: pp ? p.coordSource : (lat != null ? 'estime' : null), address: (p && p.address) || b.address || null, city: (p && p.city) || b.city || null,
      mapsUrl: (p && p.mapsUrl) || null, status: null };
  });
}
// Insère une étape horodatée avant la première étape plus tardive ; sans heure, en fin de journée.
function insertByTime(list, e){
  const k = e.time ? list.findIndex(x => x.time && x.time > e.time) : -1;
  if (k < 0) list.push(e); else list.splice(k, 0, e);
}

/* ---- liens Google Maps ---- */
function placeQuery(p){ if (num(p.lat) != null && p.coordSource && p.coordSource !== 'estime') return p.lat + ',' + p.lng; return [p.name, p.address || p.city].filter(Boolean).join(', '); }
const tabelogUrl = p => p.tabelogUrl || 'https://www.google.com/search?q=' + encodeURIComponent('site:tabelog.com ' + p.name + (p.city ? ' ' + p.city : ''));
const placeUrl = p0 => placeUrlOf(into(p0)); // étape « parcours » : la balise de son départ, pas le milieu du tracé
const placeUrlOf = p => p.mapsUrl || 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(placeQuery(p));

/* ---- « À proximité » : recherche Google Maps autour d'une étape ou d'une réservation (v32).
   C'est un lien : rien n'est enregistré dans les données. Centre = position de l'étape, pas celle du téléphone.
   Android : intent officiel geo:lat,lng?q=… (ouvre l'appli Google Maps).
   Ailleurs : https://www.google.com/maps/search/<terme>/@lat,lng,16z (format non documenté par Google,
   celui de ses propres liens ; l'appli s'ouvre si le système redirige google.com/maps vers elle).
   Sans position précise : recherche « <terme> near <adresse> » (addressJa d'abord). ---- */
const NEAR_CHOICES = [
  { label: 'Konbini', ja: 'コンビニ', other: 'convenience store' },
  { label: 'Restaurant', ja: 'レストラン', other: 'restaurant' },
  { label: 'Café', ja: 'カフェ', other: 'café' },
  { label: 'Pharmacie', ja: '薬局', other: 'pharmacy' },
  { label: 'Distributeur (ATM)', ja: 'ATM', other: 'ATM' },
];
let NEAR_OPEN = null; // fiche dont le choix « À proximité » est ouvert (survit au rafraîchissement de la fiche)
const JA_RE = /[\u3040-\u30ff\u3400-\u9fff]/;
function nearAnchor(p, b){
  const has = x => !!x && num(x.lat) != null && num(x.lng) != null;
  const pick = k => (p && p[k]) || (b && b[k]) || '';
  const address = pick('addressJa') || pick('address');
  const ll = x => ({ lat: x.lat, lng: x.lng });
  let a = null;
  if (has(p) && p.coordSource !== 'estime') a = { coords: ll(p) };
  else if (address) a = { address };
  else if (has(p)) a = { coords: ll(p), est: true };
  else if (has(b)) a = { coords: ll(b), est: true };
  if (!a) return null;
  a.ja = a.coords ? (a.coords.lat >= 20 && a.coords.lat <= 46 && a.coords.lng >= 122 && a.coords.lng <= 154) : JA_RE.test(address);
  return a;
}
function nearUrl(a, term){
  if (a.coords){
    const ll = a.coords.lat.toFixed(6) + ',' + a.coords.lng.toFixed(6);
    if (/Android/i.test(navigator.userAgent)) return 'geo:' + ll + '?z=16&q=' + encodeURIComponent(term);
    return 'https://www.google.com/maps/search/' + encodeURIComponent(term) + '/@' + ll + ',16z';
  }
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(term + ' near ' + a.address);
}
function nearLinkAttrs(u){ return u.startsWith('geo:') ? { href: u } : { href: u, target: '_blank', rel: 'noopener' }; }
function nearBox(key, p, b){
  const a = nearAnchor(p, b); if (!a) return null;
  let inp;
  const go = () => { const t = (inp.value || '').trim(); if (!t) { inp.focus(); return; } const u = nearUrl(a, t); if (u.startsWith('geo:')) location.href = u; else window.open(u, '_blank', 'noopener'); };
  return h('details', { class: 'near', open: NEAR_OPEN === key, ontoggle: e => { NEAR_OPEN = e.currentTarget.open ? key : (NEAR_OPEN === key ? null : NEAR_OPEN); } },
    h('summary', { class: 'btn' }, '🔎 À proximité'),
    h('div', { class: 'near-box' },
      h('div', { class: 'muted small' }, a.coords ? 'Autour de l’étape' + (a.est ? ' (position estimée)' : '') + ', dans Google Maps' : 'Autour de l’adresse (pas de position précise), dans Google Maps'),
      h('div', { class: 'row' }, NEAR_CHOICES.map(c => h('a', Object.assign({ class: 'btn' }, nearLinkAttrs(nearUrl(a, a.ja ? c.ja : c.other))), c.label))),
      h('form', { class: 'row', style: 'flex-wrap:nowrap', onsubmit: e => { e.preventDefault(); go(); } },
        inp = h('input', { type: 'search', enterkeyhint: 'search', style: 'flex:1;min-width:0', placeholder: a.ja ? 'Autre (ex. 100円ショップ, ラーメン)' : 'Autre recherche', 'aria-label': 'Autre recherche à proximité' }),
        h('button', { class: 'btn', type: 'submit' }, 'Chercher'))));
}
function legUrl(from, to, mode){
  let u = 'https://www.google.com/maps/dir/?api=1&travelmode=' + mode + '&destination=' + encodeURIComponent(placeQuery(to));
  if (from && from.status !== 'visited') u += '&origin=' + encodeURIComponent(placeQuery(from));
  return u;
}
function parseCoords(s){
  if (!s) return null;
  for (const r of [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/]){
    const m = s.match(r); if (m){ const lat = +m[1], lng = +m[2]; if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }; }
  }
  return null;
}
const dist = (a, b) => { const R = 6371e3, t = Math.PI / 180, dLa = (b.lat - a.lat) * t, dLo = (b.lng - a.lng) * t; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const fmtDist = m => !isFinite(m) || m == null ? '' : m < 950 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 9500 ? 1 : 0).replace('.', ',') + ' km';

/* ================= carte ================= */
// Deux moteurs derrière la même interface : Google Maps (en ligne, si la clé l'autorise) et MapLibre/OpenStreetMap (toujours, hors ligne compris).
const M = { el: null, eng: null, kind: null, ready: false, placing: null, focus: null, sig: '', showIdeas: LS.get('tabi.ideas') === '1', transit: LS.get('tabi.transit') !== '0' };
const G = { failed: false, loading: null, reason: '' };
const mapPref = () => LS.get('tabi.mapEngine') || 'auto';
function wantedEngine(){
  if (mapPref() === 'osm') return 'osm';
  if (gKey() && S.online && !G.failed) return 'google';
  return 'osm';
}
function mapPanel(){
  if (!M.el){
    M.inner = h('div', { style: 'position:absolute;inset:0' });
    M.msg = h('div', { class: 'map-msg' }, 'Chargement de la carte…');
    M.banner = h('div', { class: 'map-banner', hidden: true });
    M.tools = h('div', { class: 'map-tools' });
    M.badge = h('button', { class: 'map-badge', type: 'button', onclick: () => {
      const next = M.kind === 'google' ? 'osm' : 'auto';
      if (next === 'auto' && !gKey()){ toast('Ajoute la clé Google dans les réglages du voyage.'); return; }
      if (next === 'auto' && !S.online){ toast('Carte Google disponible en ligne uniquement.'); return; }
      G.failed = false; G.reason = ''; G.loading = null; LS.set('tabi.mapEngine', next); ensureEngine(); } });
    M.el = h('div', { class: 'map' }, M.inner, M.msg, M.banner, M.tools, M.badge);
  }
  ensureEngine();
  return M.el;
}
function ensureEngine(){
  const want = wantedEngine();
  if (M.kind === want && M.eng) return;
  if (M.eng){ try { M.eng.destroy(); } catch {} }
  M.eng = null; M.ready = false; M.kind = want; M.sig = ''; M.msg.hidden = false; M.msg.textContent = 'Chargement de la carte…';
  M.inner.replaceChildren(); const box = h('div', { style: 'position:absolute;inset:0' }); M.inner.append(box);
  M.badge.textContent = want === 'google' ? 'Google · passer à OSM'
    : !gKey() ? 'OpenStreetMap'
    : G.failed ? 'OSM · Google indisponible (' + (G.reason || 'erreur') + ') · réessayer'
    : !S.online ? 'OSM · hors ligne'
    : 'OSM · passer à Google';
  M.badge.hidden = !gKey();
  const eng = want === 'google' ? googleEngine(box) : osmEngine(box);
  M.eng = eng;
}
function engineReady(eng){ if (M.eng !== eng) return; M.ready = true; M.msg.hidden = true; M.sig = ''; if (S.view === 'jour' || S.view === 'itin' || S.view === 'lieux') updateMap(); }
function mapClicked(c){
  if (!M.placing) return;
  const job = M.placing; M.placing = null; M.banner.hidden = true;
  job({ lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) });
}

/* ---- moteur OpenStreetMap (MapLibre) ---- */
function osmEngine(box){
  const eng = { markers: [] };
  if (!window.maplibregl){ M.msg.textContent = 'Carte indisponible : la bibliothèque cartographique ne s’est pas chargée.'; return eng; }
  let map;
  try { map = new maplibregl.Map({ container: box, style: CONFIG.mapStyle, center: [139.75, 35.68], zoom: 11, attributionControl: false }); }
  catch { M.msg.textContent = 'Carte indisponible sur cet appareil (WebGL).'; return eng; }
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
  map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }), 'top-right');
  map.on('load', () => {
    map.addSource('lines', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const lay = { 'line-join': 'round', 'line-cap': 'round' };
    map.addLayer({ id: 'l-casing', type: 'line', source: 'lines', filter: ['==', ['get', 'casing'], true], layout: lay, paint: { 'line-color': '#ffffff', 'line-width': ['+', ['get', 'width'], 4], 'line-opacity': 0.9 } });
    map.addLayer({ id: 'l-solid', type: 'line', source: 'lines', filter: ['!=', ['get', 'dash'], true], layout: lay, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': ['get', 'opacity'] } });
    map.addLayer({ id: 'l-dash', type: 'line', source: 'lines', filter: ['==', ['get', 'dash'], true], paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-dasharray': [2, 2] } });
    engineReady(eng);
  });
  map.on('error', e => { if (!M.ready){ M.msg.hidden = false; M.msg.textContent = S.online ? 'Fond de carte indisponible pour le moment.' : 'Hors ligne : seules les zones préparées s’affichent.'; } console.warn('Tabi carte', e && e.error); });
  map.on('click', e => mapClicked({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
  Object.assign(eng, {
    clear(){ eng.markers.forEach(m => m.remove()); eng.markers = []; },
    marker(el, p, offX){ eng.markers.push(new maplibregl.Marker({ element: el, offset: [offX || 0, 0] }).setLngLat([p.lng, p.lat]).addTo(map)); },
    lines(list){ const s = map.getSource('lines'); if (s) s.setData({ type: 'FeatureCollection', features: list.map(l => ({ type: 'Feature', properties: { color: l.color, width: l.width || 3, dash: !!l.dash, casing: !!l.casing, opacity: l.opacity ?? 1 }, geometry: { type: 'LineString', coordinates: l.coords } })) }); },
    fit(coords, maxZoom, animate){ if (coords.length === 1) map.jumpTo({ center: coords[0], zoom: Math.min(15, maxZoom) }); else if (coords.length > 1){ const b = new maplibregl.LngLatBounds(); coords.forEach(c => b.extend(c)); map.fitBounds(b, { padding: 50, maxZoom, duration: animate ? 600 : 0 }); } },
    fly(p, zoom){ map.flyTo({ center: [p.lng, p.lat], zoom }); },
    resize(){ map.resize(); },
    destroy(){ eng.clear(); map.remove(); },
    // couche transports : propre à Google
    transit(){},
  });
  return eng;
}

/* ---- moteur Google Maps (Maps JavaScript API) ---- */
function loadGoogleMaps(){
  if (window.google && google.maps && google.maps.Map) return Promise.resolve();
  if (G.loading) return G.loading;
  G.loading = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('délai')), 15000);
    window.__tabiGmaps = () => { clearTimeout(t); res(); };
    window.gm_authFailure = () => { G.failed = true; G.reason = 'clé refusée : active Maps JavaScript API'; toast('Carte Google refusée : active « Maps JavaScript API » et ajoute-la aux API autorisées de la clé.'); ensureEngine(); };
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(gKey()) + '&language=fr&region=JP&callback=__tabiGmaps&loading=async';
    s.async = true; s.onerror = () => { clearTimeout(t); rej(new Error('chargement')); };
    document.head.append(s);
  }).catch(e => { G.loading = null; throw e; });
  return G.loading;
}
function googleEngine(box){
  const eng = { markers: [], polys: [] };
  let map = null, transitLayer = null, me = null, watch = null;
  loadGoogleMaps().then(() => {
    if (M.eng !== eng) return;
    bumpG('map');
    map = new google.maps.Map(box, { center: { lat: 35.68, lng: 139.75 }, zoom: 11, mapTypeControl: false, streetViewControl: false, fullscreenControl: true, clickableIcons: true, gestureHandling: 'greedy' });
    transitLayer = new google.maps.TransitLayer(); if (M.transit) transitLayer.setMap(map);
    map.addListener('click', e => { if (M.placing && e.latLng){ if (e.stop) e.stop(); mapClicked({ lat: e.latLng.lat(), lng: e.latLng.lng() }); } });
    google.maps.event.addListenerOnce(map, 'idle', () => engineReady(eng));
  }).catch(e => { console.warn('Tabi Google Maps', e); if (M.eng === eng){ G.failed = true; G.reason = 'Google Maps ne s’est pas chargé'; toast('Carte Google indisponible, retour à OpenStreetMap.'); ensureEngine(); } });
  function overlay(el, p, offX){
    const o = new google.maps.OverlayView();
    o.onAdd = () => { el.style.position = 'absolute'; o.getPanes().overlayMouseTarget.appendChild(el); google.maps.OverlayView.preventMapHitsAndGesturesFrom(el); };
    o.draw = () => { const pt = o.getProjection().fromLatLngToDivPixel(new google.maps.LatLng(p.lat, p.lng)); if (!pt) return;
      el.style.left = (pt.x - el.offsetWidth / 2 + (offX || 0)) + 'px'; el.style.top = (pt.y - el.offsetHeight / 2) + 'px'; };
    o.onRemove = () => el.remove();
    o.setMap(map); return o;
  }
  Object.assign(eng, {
    clear(){ eng.markers.forEach(m => m.setMap(null)); eng.markers = []; },
    marker(el, p, offX){ if (map) eng.markers.push(overlay(el, p, offX)); },
    lines(list){
      eng.polys.forEach(p => p.setMap(null)); eng.polys = []; if (!map) return;
      for (const l of list){
        const path = l.coords.map(([lng, lat]) => ({ lat, lng }));
        if (l.casing) eng.polys.push(new google.maps.Polyline({ map, path, strokeColor: '#ffffff', strokeOpacity: 0.9, strokeWeight: (l.width || 3) + 4, zIndex: 1 }));
        eng.polys.push(l.dash
          ? new google.maps.Polyline({ map, path, strokeOpacity: 0, zIndex: 2, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: l.color, scale: (l.width || 3) }, offset: '0', repeat: '14px' }] })
          : new google.maps.Polyline({ map, path, strokeColor: l.color, strokeOpacity: l.opacity ?? 1, strokeWeight: l.width || 3, zIndex: 2 }));
      }
    },
    fit(coords, maxZoom){
      if (!map) return;
      if (coords.length === 1){ map.setCenter({ lat: coords[0][1], lng: coords[0][0] }); map.setZoom(Math.min(15, maxZoom)); return; }
      if (!coords.length) return;
      const b = new google.maps.LatLngBounds(); coords.forEach(([lng, lat]) => b.extend({ lat, lng }));
      map.fitBounds(b, 50);
      google.maps.event.addListenerOnce(map, 'idle', () => { if (map.getZoom() > maxZoom) map.setZoom(maxZoom); });
    },
    fly(p, zoom){ if (map){ map.panTo({ lat: p.lat, lng: p.lng }); map.setZoom(zoom); } },
    resize(){},
    destroy(){ eng.clear(); eng.polys.forEach(p => p.setMap(null)); if (watch != null) navigator.geolocation.clearWatch(watch); box.remove(); },
    transit(on){ if (transitLayer) transitLayer.setMap(on ? map : null); },
    locate(){
      if (!navigator.geolocation){ toast('Position indisponible sur cet appareil.'); return; }
      if (watch != null){ navigator.geolocation.clearWatch(watch); watch = null; if (me) me.setMap(null); me = null; toast('Suivi de position arrêté'); return; }
      let first = true;
      watch = navigator.geolocation.watchPosition(pos => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (me) me.setMap(null); me = overlay(h('div', { class: 'me-dot' }), p);
        if (first){ first = false; map.panTo(p); if (map.getZoom() < 15) map.setZoom(16); }
      }, () => toast('Position refusée ou indisponible.'), { enableHighAccuracy: true });
    },
  });
  return eng;
}

function startPlacing(text, cb){
  if (!M.eng){ toast('Carte indisponible.'); return; }
  if (S.sheet) S.sheet.close();
  if (S.view !== 'jour' && S.view !== 'lieux'){ S.view = 'jour'; renderAll(); }
  M.placing = cb;
  M.banner.replaceChildren(h('span', null, text), h('button', { class: 'btn', type: 'button', onclick: () => { M.placing = null; M.banner.hidden = true; } }, 'Annuler'));
  M.banner.hidden = false; M.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
function markerEl(cls, text, onclick, title){
  return h('button', { class: 'mk ' + cls, type: 'button', title, 'aria-label': title, onclick: e => { e.stopPropagation(); onclick(); } }, text);
}
function mapTools(extra){
  const tools = [...(extra || [])];
  if (M.kind === 'google'){
    tools.push(h('button', { class: 'btn', type: 'button', onclick: () => M.eng.locate && M.eng.locate() }, '◎ Ma position'));
    tools.push(h('button', { class: 'btn', type: 'button', 'aria-pressed': String(M.transit), onclick: () => { M.transit = !M.transit; LS.set('tabi.transit', M.transit ? '1' : '0'); M.eng.transit(M.transit); updateMap(); } }, M.transit ? 'Masquer métro' : 'Lignes de métro'));
  }
  M.tools.replaceChildren(...tools);
}
function updateMap(){
  if (!M.el) return;
  ensureEngine();
  if (!M.eng) return;
  if (S.view === 'itin'){ if (!FR.active()) updateOverview(); return; }
  if (S.view === 'lieux'){ L.updateLibMap(); return; }
  const day = currentDay();
  mapTools([
    h('button', { class: 'btn', type: 'button', onclick: hereNow }, '📍 Ici'),
    h('button', { class: 'btn', type: 'button', onclick: () => startPlacing('Touche la carte pour placer le nouveau lieu', c => openPlaceForm({ day, lat: c.lat, lng: c.lng, coordSource: 'carte' })) }, '＋ Lieu'),
    h('button', { class: 'btn', type: 'button', 'aria-pressed': String(M.showIdeas), onclick: () => { M.showIdeas = !M.showIdeas; LS.set('tabi.ideas', M.showIdeas ? '1' : '0'); M.sig = ''; updateMap(); } }, M.showIdeas ? 'Masquer les idées' : 'Idées')]);
  if (!M.ready || !day) return;
  const E = M.eng; E.clear();
  const { seq, route } = daySeq(day);
  const pts = seq.filter(hasPos), way = route.filter(hasPos);
  const ps = seq.filter(p => !p.anchor);
  const ideas = M.showIdeas ? placesOf(null).filter(hasPos) : [];
  // v43 : étapes et trajets à la couleur de la journée (déjà fait : trait plein plus épais ; à venir : plus léger)
  const cDay = dayColor(dayIdx(day));
  const mkDay = el => { el.classList.add('jour'); el.style.setProperty('--c', cDay); return el; };
  // idées (et suggestions de Claude pour ce jour) : repère à l'icône de leur catégorie
  for (const p of ideas) E.marker(markerEl('i k-' + kindKey(p.kind), kindIcon(kindKey(p.kind)), () => openPlace(p.id), 'Idée · ' + (KINDS[p.kind] || 'Autre') + ' : ' + p.name), p);
  if (M.showIdeas) for (const p of all('place').filter(x => x.status === 'suggested' && x.day === day && hasPos(x)))
    E.marker(markerEl('i sg k-' + kindKey(p.kind), kindIcon(kindKey(p.kind)), () => openPlace(p.id), 'Suggestion de ' + suggBy(p) + ' · ' + p.name), p);
  // lieux repérés de la bibliothèque, proches des étapes du jour
  if (M.showIdeas) L.dayMarkers(E, day);
  // étapes « parcours » : tracé entier, avec leur départ et leur arrivée à la place du repère unique
  const lines = [], parc = [];
  pts.forEach(p => {
    const i = ps.indexOf(p);
    const T = trk(p), c = T ? safe(() => T.draw(E, lines, p, i + 1, cDay), 'parcours') : null;
    if (Array.isArray(c)){ parc.push(...c); return; }
    E.marker(p.anchor ? (() => { const el = markerEl('h', 'H', () => openBooking(p.bookingId), p.name); el.style.background = cDay; el.style.borderColor = cDay; el.style.color = '#fff'; return el; })()
      : p.ev ? mkDay(markerEl('e', String(i + 1), () => openBooking(p.bookingId), (i + 1) + '. ' + (p.time ? p.time + ' ' : '') + p.name))
      : mkDay(markerEl((p.status === 'visited' ? 'v' : '') + (p.status === 'skipped' ? ' s' : ''), String(i + 1), () => openPlace(p.id), (i + 1) + '. ' + p.name)), p);
  });
  // tracés de la journée : tracé à pied réel quand il est calculé, sinon ligne droite pointillée
  for (let j = 1; j < way.length; j++){
    const a = way[j - 1], b = way[j]; const g = legInfo(a, b);
    const done = (a.anchor || a.status === 'visited') && !b.anchor && b.status === 'visited';
    const walk = g.eff === 'walk' && g.route; const nr = g.eff === 'transit' && navChosen(g);
    if (nr && nr.shapes.length) nr.shapes.forEach(sh => lines.push({ coords: sh.coords, color: cDay, width: done ? 5 : 4, opacity: done ? 1 : 0.7 }));
    else lines.push({ coords: walk ? shapeCoords(g.route) : [[g.a.lng, g.a.lat], [g.b.lng, g.b.lat]], color: cDay, width: done ? 5 : walk ? 4 : 3, opacity: done ? 1 : 0.7, dash: !walk && !done });
  }
  // trajet mis en avant (fiche trajet)
  const F = M.focus && legFromId(M.focus, day);
  const focusCoords = [];
  if (F){
    const g = legInfo(F.a, F.b);
    const fl = [];
    if (g.eff === 'walk' && g.route) fl.push(shapeCoords(g.route));
    if (g.eff !== 'walk' && g.L && g.L.lastMile && g.L.lastMile.route) fl.push(shapeCoords(g.L.lastMile.route));
    { const nr = g.eff === 'transit' && navChosen(g); if (nr) nr.shapes.forEach(sh => { lines.push({ coords: sh.coords, color: sh.color || '#0F7C8F', width: 6, casing: true }); focusCoords.push(...sh.coords); });
      if (nr) nr.secs.filter(x => x.t === 'p' && x.gate && hasPos(x)).forEach(x => E.marker(markerEl('ent', x.gate.replace(/^(Exit|出口)\s*/i, '').slice(0, 4) || 'M', () => toast(x.name + ' · ' + x.gate), x.name + ' · ' + x.gate), x)); }
    fl.forEach(c => { lines.push({ coords: c, color: cDay, width: 5, casing: true }); focusCoords.push(...c); });
    if (g.eff === 'walk'){
      g.via.forEach((v, k) => E.marker(markerEl('via', String.fromCharCode(97 + k), () => openLeg(F.a, F.b), 'Étape : ' + v.name), v));
      if (g.style === 'promenade' && g.L && g.L.pois) for (const p of g.L.pois) if (!g.via.some(v => v.id === p.id)) E.marker(markerEl('poi', '★', () => openPoi(F.a, F.b, p), p.cat + ' : ' + p.name), p);
    }
    if (!M.placing){
      M.banner.replaceChildren(h('span', null, F.a.name + ' → ' + F.b.name + ' · ' + legLabel(g)), h('button', { class: 'btn', type: 'button', onclick: () => { M.focus = null; M.banner.hidden = true; M.sig = ''; updateMap(); } }, 'Fermer'));
      M.banner.hidden = false;
    }
  } else if (!M.placing) M.banner.hidden = true;
  if (PC) safe(() => PC.drawDraft(E, lines, cDay), 'parcours');
  if (TJ) safe(() => TJ.drawPreview(E, lines, cDay), 'trajet');
  E.lines(lines);
  // cadrage : seulement quand la journée, le trajet affiché ou le moteur change
  const sig = M.kind + '|' + day + '|' + (F ? M.focus : '') + '|' + pts.length + '|' + parc.length;
  if (sig !== M.sig){
    let fit = pts.length ? [...pts.map(p => [p.lng, p.lat]), ...parc] : ideas.map(p => [p.lng, p.lat]);
    if (F) fit = focusCoords.length ? focusCoords : [[F.a.lng, F.a.lat], [F.b.lng, F.b.lat]];
    E.fit(fit, 17, !!F);
  }
  M.sig = sig;
  requestAnimationFrame(() => M.eng && M.eng.resize());
}
// passage en ligne / hors ligne : Google en ligne, OpenStreetMap sinon
window.addEventListener('online', () => { if (M.el && mapPref() !== 'osm'){ G.failed = false; ensureEngine(); } });
window.addEventListener('offline', () => { if (M.el && M.kind === 'google') ensureEngine(); });

/* ---- carte hors ligne : pré-téléchargement des tuiles d'une zone ---- */
function tilesFor(b, z){
  const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
  const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
  const out = []; const x0 = lon2x(b.w, z), x1 = lon2x(b.e, z), y0 = lat2y(b.n, z), y1 = lat2y(b.s, z);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  return out;
}
async function tileTemplate(){
  const style = await (await fetch(CONFIG.mapStyle)).json();
  for (const s of Object.values(style.sources || {})){
    if (s.type !== 'vector') continue;
    if (s.tiles && s.tiles[0]) return s.tiles[0];
    if (s.url){ const tj = await (await fetch(s.url)).json(); if (tj.tiles && tj.tiles[0]) return tj.tiles[0]; }
  }
  throw new Error('Modèle de tuiles introuvable.');
}
function zoneOf(pointsList, marginKm){
  const pts = pointsList.filter(p => num(p.lat) != null); if (!pts.length) return null;
  const dLat = marginKm / 111, lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length, dLng = marginKm / (111 * Math.cos(lat0 * Math.PI / 180));
  return { s: Math.min(...pts.map(p => p.lat)) - dLat, n: Math.max(...pts.map(p => p.lat)) + dLat, w: Math.min(...pts.map(p => p.lng)) - dLng, e: Math.max(...pts.map(p => p.lng)) + dLng };
}
function openOfflinePrep(){
  const st = { phase: 'form', done: 0, total: 0, fail: 0, ctl: null };
  const allPts = [...places(), ...hotelStays().map(hotelAnchor)];
  openSheet(close => {
    const zone = zoneOf(allPts, 1.5);
    const plan = zone ? [[10, 13, 0], [14, 15, 0], [16, 16, 0]].map(([a, b]) => { let n = 0; for (let z = a; z <= b; z++) n += tilesFor(zone, z).length; return n; }) : null;
    const total = plan ? plan[0] + plan[1] + plan[2] : 0;
    const body = [];
    if (!zone) body.push(h('div', { class: 'banner' }, 'Ajoute d’abord des lieux positionnés : la zone à préparer est calculée autour d’eux.'));
    else if (st.phase === 'form'){
      body.push(h('div', null, 'Zone couverte : tous les lieux et hôtels du voyage, plus 1,5 km de marge.'),
        h('div', { class: 'muted small' }, `${total} tuiles (zooms 10 à 16). Ordre de grandeur, non mesuré : 20 à 60 Ko par tuile, soit ${Math.round(total * 20 / 1024)} à ${Math.round(total * 60 / 1024)} Mo. Utilise le Wi-Fi.`),
        total > 12000 ? h('div', { class: 'banner warn' }, 'Zone très étendue (villes éloignées) : seuls les zooms 10 à 15 seront préparés pour limiter le volume.') : null,
        h('div', null, h('button', { class: 'btn primary', type: 'button', disabled: !S.online ? true : null, onclick: () => run(zone, total > 12000 ? 15 : 16) }, S.online ? 'Préparer la carte hors ligne' : 'Connexion requise')));
    } else if (st.phase === 'run'){
      body.push(h('div', { class: 'row' }, h('span', { class: 'spin' }), `${st.done} / ${st.total} tuiles${st.fail ? ' · ' + st.fail + ' échecs' : ''}`),
        h('div', null, h('button', { class: 'btn', type: 'button', onclick: () => st.ctl && st.ctl.abort() }, 'Arrêter')));
    } else body.push(h('div', { class: 'banner' }, st.msg));
    body.push(h('div', { class: 'muted small' }, 'Vérifie avant de partir : passe en mode avion et ouvre la carte. Les zones déjà affichées en ligne restent aussi en mémoire.'));
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, sheetHead('Carte hors ligne', close), h('div', { class: 'sec' }, body), h('div', { style: 'height:8px' }));
  });
  async function run(zone, maxZ){
    st.phase = 'run'; st.ctl = new AbortController(); S.sheet.render();
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      const tpl = await tileTemplate();
      const list = []; for (let z = 10; z <= maxZ; z++) list.push(...tilesFor(zone, z));
      st.total = list.length;
      let last = 0;
      await pool(list, 6, async ([z, x, y]) => {
        if (st.ctl.signal.aborted) return;
        try { const r = await fetch(tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal: st.ctl.signal }); if (!r.ok) st.fail++; else await r.arrayBuffer(); } catch { st.fail++; }
        st.done++; if (Date.now() - last > 400){ last = Date.now(); S.sheet && S.sheet.render(); }
      });
      st.phase = 'done'; st.msg = st.ctl.signal.aborted ? `Arrêté : ${st.done} tuiles en mémoire.` : `Carte prête : ${st.done - st.fail} tuiles en mémoire${st.fail ? ', ' + st.fail + ' échecs (relance plus tard)' : ''}.`;
    } catch (e){ st.phase = 'done'; st.msg = 'Préparation impossible : ' + (e.message || e); }
    S.sheet && S.sheet.render();
  }
}

/* ================= en-tête, onglets ================= */
function renderHeader(){
  const t = trip();
  $('#tripName').textContent = t ? t.name : 'Tabi';
  $('#tripBtn').onclick = openTripSheet;
  const days = $('#days'); const ds = tripDays(); const cur = currentDay(); const td = todayIso();
  const show = !!t && (S.view === 'jour' || S.view === 'souvenirs');
  days.hidden = !show; if (!show) return;
  const sig = ds.join() + cur + places().length;
  if (days.dataset.sig === sig) return;
  days.dataset.sig = sig;
  days.replaceChildren(...ds.map((d, i) => { const n = placesOf(d).length;
    return h('button', { class: 'day' + (d === td ? ' today' : ''), role: 'tab', style: '--c:' + dayColor(i), 'aria-current': String(d === cur), onclick: () => switchDay(d) },
      h('b', null, fmtDay(d, { weekday: 'short', day: 'numeric' })), h('i', null, 'J' + (i + 1) + (n ? ' · ' + n : ''))); }));
  const el = days.querySelector('[aria-current="true"]'); if (el) el.scrollIntoView({ inline: 'center', block: 'nearest' });
}
const ICONS = {
  jour: 'M9 4l-5 2v14l5-2 6 2 5-2V4l-5 2-6-2zM9 4v14M15 6v14',
  resa: 'M4 7h16v4a2 2 0 000 4v4H4v-4a2 2 0 000-4z M10 7v12',
  idees: 'M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z',
  souvenirs: 'M4 7h4l2-2h4l2 2h4v12H4z M12 10a3 3 0 100 6 3 3 0 000-6z',
  claude: 'M4 5h16v11H9l-5 4z M8 9h8M8 12h5',
  itin: 'M5 4h14M5 9h14M5 14h9M5 19h6M17 13l3 3-3 3M14 16h6',
  lieux: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z M12 7.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z',
};
const TABS = [['itin', 'Itinéraire'], ['jour', 'Journée'], ['resa', 'Résas'], ['lieux', 'Lieux'], ['souvenirs', 'Souvenirs'], ['claude', 'Claude']];
// Barre d'onglets flottante : construite une fois, puis mise à jour ; la pastille glisse sous l'onglet actif.
function renderTabs(){
  const nav = $('#tabs');
  if (!nav.dataset.built){
    nav.dataset.built = '1';
    nav.replaceChildren(h('span', { class: 'tab-ind', 'aria-hidden': 'true' }), ...TABS.map(([k, l]) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.7'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[k]); svg.append(p);
      return h('button', { type: 'button', 'data-k': k, onclick: () => switchView(k) }, h('span', { class: 'tab-ic' }, svg, h('b', { class: 'badge', hidden: true })), h('span', { class: 'tab-l' }, l));
    }));
  }
  const counts = { resa: S.account && trip() ? attentionCount() : 0, claude: pendingSugg() };
  const idx = Math.max(0, TABS.findIndex(([k]) => k === S.view));
  nav.style.setProperty('--i', idx);
  nav.querySelectorAll('button').forEach(btn => {
    const k = btn.dataset.k, n = counts[k] || 0, badge = btn.querySelector('.badge');
    btn.setAttribute('aria-current', String(S.view === k));
    badge.hidden = !n; badge.textContent = n > 9 ? '9+' : String(n);
    btn.setAttribute('aria-label', TABS.find(t => t[0] === k)[1] + (n ? ' (' + n + ')' : ''));
  });
}

/* ================= vues ================= */
function renderMain(){
  if (!CONFIG.clientId) return [welcome('config')];
  if (!S.account) return [welcome('login')];
  if (!trip()){
    if (S.sync === 'busy' || (!S.lastSync && hasToken())) return [h('div', { class: 'panel skel-wrap', 'aria-busy': 'true', 'aria-label': 'Lecture du dossier Drive' }, [70, 45, 85, 55].map(w => h('div', { class: 'skel-row' }, h('span', { class: 'skel skel-dot' }), h('span', { class: 'skel', style: 'width:' + w + '%' }))))];
    if (S.syncErr) return [h('div', { class: 'panel empty' }, h('h3', null, 'Dossier inaccessible'), h('span', null, S.syncErr))];
    if (!S.lastSync) return [h('div', { class: 'panel empty' }, h('h3', null, 'Première synchronisation'), h('span', null, 'Touche « Synchroniser » en haut pour lire le dossier Drive.'))];
    return [tripForm(true)];
  }
  const out = [];
  if (S.syncErr) out.push(h('div', { class: 'banner warn' }, S.syncErr));
  if ((S.view === 'jour' || S.view === 'itin') && LI) out.push(safe(() => LI.homeCard(), 'listes'));
  if (S.view === 'jour') out.push(...viewDay());
  else if (S.view === 'itin') out.push(...viewItin());
  else if (S.view === 'resa') out.push(...viewBookings());
  else if (S.view === 'lieux') out.push(...L.viewLieux());
  else if (S.view === 'souvenirs') out.push(...viewMemories());
  else out.push(...viewClaude());
  return out;
}
function welcome(kind){
  return h('div', { class: 'welcome' },
    h('h1', null, 'Tabi 旅'),
    h('p', { class: 'muted', style: 'margin:0' }, 'Carnet de voyage partagé : journées sur une vraie carte, lieux tamponnés au fil de la visite, réservations et billets, photos et notes. Tout est rangé dans votre dossier Google Drive « Tabi - Japon ».'),
    kind === 'config'
      ? h('div', { class: 'banner warn' }, 'Configuration en cours : l’identifiant de connexion Google n’est pas encore renseigné.')
      : h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: () => connect(false) }, 'Se connecter avec Google')),
    !isStandalone() ? h('button', { class: 'btn', type: 'button', onclick: installApp, style: 'align-self:flex-start' }, 'Installer Tabi sur ce téléphone') : null,
    h('p', { class: 'muted small', style: 'margin:0' }, 'Google affichera « application non validée » : c’est normal pour cette appli privée. Choisis « Paramètres avancés », puis « Accéder à Tabi ».'));
}

/* ---- Itinéraire : vue d'ensemble du voyage ---- */
const DAY_COLORS = ['#6338B0', '#0F7C8F', '#B4532A', '#2B7A57', '#2F6DB5', '#A8326E', '#7A6A12', '#4B5BA8', '#C0392B', '#11806A'];
const dayColor = i => DAY_COLORS[i % DAY_COLORS.length];
function goDay(d){ transit(() => { S.day = d; S.view = 'jour'; LS.set('tabi.view', 'jour'); M.focus = null; M.sig = ''; window.scrollTo(0, 0); }, 'fade'); }
// Transitions entre vues : API View Transitions du navigateur quand elle existe (glissement latéral entre jours,
// fondu entre onglets), sinon simple apparition en cascade. Rien si le téléphone demande moins d'animations.
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let enterT = 0;
function markEnter(){
  const main = $('#main'); if (!main || reducedMotion()) return;
  main.classList.remove('enter'); void main.offsetWidth; main.classList.add('enter');
  main.querySelectorAll('.itin-day, .stops[data-day] > *, .bk, .tl-item').forEach((el, i) => el.style.setProperty('--k', Math.min(i, 14)));
  clearTimeout(enterT); enterT = setTimeout(() => main.classList.remove('enter'), 900);
}
function transit(change, dir){
  const run = () => { change(); renderAll(); markEnter(); };
  if (!document.startViewTransition || reducedMotion()){ run(); return; }
  document.documentElement.dataset.vt = dir || 'fade';
  const t = document.startViewTransition(() => { change(); renderAll(); });
  t.finished.finally(() => { delete document.documentElement.dataset.vt; });
}
function switchDay(d){
  const cur = currentDay(); if (d === cur) return;
  transit(() => { S.day = d; }, cur && d < cur ? 'prev' : 'next');
}
function switchView(k){ if (S.view === k){ window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }); return; } transit(() => { S.view = k; LS.set('tabi.view', k); window.scrollTo(0, 0); }, 'fade'); }
function viewItin(){
  if (FR.active()) return [FR.switcher(), ...FR.viewFrise()];
  const t = trip(); const ds = tripDays(); const td = todayIso();
  const allP = places().filter(p => p.day && ds.includes(p.day));
  const cities = [...new Set(hotelStays().map(st => st.b.city).filter(Boolean))];
  const cards = ds.map((d, i) => {
    const { A, ps, stops } = daySeq(d);
    const bks = bookingsOf(d).filter(b => b.kind !== 'hotel' && !inRoute(b));
    const done = ps.filter(p => p.status === 'visited').length;
    const night = A.end ? A.end.name : null;
    const moving = A.start && A.end && A.start.bookingId !== A.end.bookingId;
    const np = all('media').filter(m => m.role === 'photo' && (m.day === d || (m.placeId && ps.some(p => p.id === m.placeId)) || (m.bookingId && bookingsOf(d).some(b => b.id === m.bookingId)))).length;
    return h('button', { class: 'itin-day' + (d === td ? ' today' : ''), type: 'button', onclick: () => goDay(d), 'aria-label': 'Ouvrir la journée du ' + fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }) },
      h('span', { class: 'itin-bar', style: 'background:' + dayColor(i) }),
      h('div', { class: 'itin-body' },
        h('div', { class: 'spread' },
          h('div', null, h('span', { class: 'itin-j mono', style: 'color:' + dayColor(i) }, 'J' + (i + 1)), h('b', null, ' ' + fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }))),
          h('div', { class: 'row' }, d === td ? h('span', { class: 'chip solid' }, 'aujourd’hui') : null,
            ps.length ? h('span', { class: 'chip' + (done === ps.length ? ' solid' : '') }, done + '/' + ps.length) : null)),
        stops.length ? h('ol', { class: 'itin-places' }, stops.map(p => h('li', { class: p.status === 'visited' ? 'v' : p.status === 'skipped' ? 's' : '' },
          p.time ? h('span', { class: 'mono muted' }, p.time + ' ') : null, p.name))) : h('div', { class: 'muted small' }, 'Journée libre, rien de prévu.'),
        bks.length ? h('div', { class: 'small muted' }, bks.map(b => (b.time ? b.time + ' ' : '') + b.title).join(' · ')) : null,
        payOf(d).length ? h('div', { class: 'small' }, h('span', { class: 'mono' }, payTotal(payOf(d))), h('span', { class: 'muted' }, ' à régler sur place')) : null,
        h('div', { class: 'row small muted' },
          moving ? h('span', null, '→ changement d’hôtel : ' + A.end.name) : night ? h('span', null, 'Nuit : ' + night) : (d !== ds[ds.length - 1] ? h('span', { class: 'warn-t' }, 'Pas d’hôtel pour cette nuit') : null),
          np ? h('span', null, '· ' + np + ' photo' + (np > 1 ? 's' : '')) : null)),
      h('span', { class: 'leg-go', 'aria-hidden': 'true' }, '›'));
  });
  const ideas = placesOf(null).length;
  return [
    FR.switcher(),
    h('div', { class: 'split' },
      h('div', { class: 'map-col' }, mapPanel()),
      h('div', null,
        h('div', null, h('div', { class: 'eyebrow' }, ds.length + ' jours · ' + fmtDay(t.start, { day: 'numeric', month: 'short' }) + ' → ' + fmtDay(t.end, { day: 'numeric', month: 'short', year: 'numeric' }) + (cities.length ? ' · ' + cities.join(', ') : '')),
          h('h2', null, t.name)),
        h('div', { class: 'stats small' }, h('div', null, h('b', null, allP.length), 'lieux prévus'), h('div', null, h('b', null, allP.filter(p => p.status === 'visited').length), 'visités'),
          h('div', null, h('b', null, hotelStays().length), 'hôtels'), h('div', null, h('b', null, bookings().filter(b => b.kind !== 'hotel').length), 'autres résas')),
        h('div', { class: 'itin-list' }, cards),
        ideas ? h('button', { class: 'btn', type: 'button', onclick: () => { L.setMode('idees'); switchView('lieux'); } }, ideas + ' idée' + (ideas > 1 ? 's' : '') + ' pas encore placée' + (ideas > 1 ? 's' : '')) : null))
  ];
}
function updateOverview(){
  mapTools([]);
  if (!M.focus && !M.placing) M.banner.hidden = true;
  if (!M.ready) return;
  const E = M.eng; E.clear();
  const ds = tripDays(); const lines = []; const fit = []; const pins = [];
  ds.forEach((d, i) => {
    const { A, stops: ps, route } = daySeq(d); const pts = route.filter(hasPos); const col = dayColor(i);
    for (let j = 1; j < pts.length; j++){
      const a = pts[j - 1], b = pts[j]; const g = legInfo(a, b);
      const nr = g.eff === 'transit' && navChosen(g);
      if (nr && nr.shapes.length) nr.shapes.forEach(sh => lines.push({ coords: sh.coords, color: col, width: 3, opacity: 0.85 }));
      else lines.push({ coords: g.eff === 'walk' && g.route ? shapeCoords(g.route) : [[g.a.lng, g.a.lat], [g.b.lng, g.b.lat]], color: col, width: 3, opacity: 0.85 });
    }
    // lieux du jour : petits points à la couleur du jour
    const placed = ps.filter(hasPos);
    placed.forEach(p => {
      fit.push([p.lng, p.lat]);
      const T = trk(p), pc = T && safe(() => T.of(p), 'parcours'); if (pc && pc.line){ lines.push({ coords: pc.line, color: col, width: 3, opacity: 0.85 }); fit.push(...pc.line); }
      const el = h('button', { class: 'dot' + (p.status === 'visited' ? ' v' : ''), type: 'button', title: 'J' + (i + 1) + ' · ' + p.name, 'aria-label': 'J' + (i + 1) + ' · ' + p.name, onclick: e => { e.stopPropagation(); goDay(d); } });
      el.style.setProperty('--c', col);
      E.marker(el, p);
    });
    // repère du jour : son numéro, au centre de ses lieux (ou à l'hôtel de la nuit si journée libre)
    let at = null;
    if (placed.length) at = { lat: placed.reduce((s, p) => s + p.lat, 0) / placed.length, lng: placed.reduce((s, p) => s + p.lng, 0) / placed.length };
    else { const h0 = [A.end, A.start].find(hasPos); if (h0) at = { lat: h0.lat, lng: h0.lng }; }
    if (at){ fit.push([at.lng, at.lat]); pins.push({ d, i, col, at }); }
  });
  // repères des jours qui tombent au même endroit : décalés côte à côte
  const groups = new Map();
  pins.forEach(pn => { const k = pn.at.lat.toFixed(3) + ',' + pn.at.lng.toFixed(3); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(pn); });
  for (const g of groups.values()) g.forEach((pn, k) => {
    const el = markerEl('daypin', String(pn.i + 1), () => goDay(pn.d), 'Jour ' + (pn.i + 1) + ' · ' + fmtDay(pn.d));
    el.style.background = pn.col; el.style.borderColor = '#fff';
    E.marker(el, pn.at, (k - (g.length - 1) / 2) * 30);
  });
  E.lines(lines);
  const sig = M.kind + '|itin|' + fit.length;
  if (sig !== M.sig){ E.fit(fit, 15, false); M.sig = sig; }
  requestAnimationFrame(() => M.eng && M.eng.resize());
}

/* ---- Journée ---- */
function daySeq(day){
  const { A, ps } = dayModel(day);
  const stops = ps.slice();
  dayEvents(day, ps).forEach(e => insertByTime(stops, e));
  const seq = [];
  if (A.start) seq.push(A.start);
  stops.forEach(p => seq.push(p));
  if (A.end && !(A.start && A.end.bookingId === A.start.bookingId && !stops.length)) seq.push(A.end);
  // trajets : une étape « pas faite » est sautée, on va directement à la suivante
  return { A, ps, stops, seq, route: seq.filter(p => p.status !== 'skipped') };
}
const dayIdx = day => tripDays().indexOf(day);
function viewDay(){
  const day = currentDay(); if (!day) return [h('div', { class: 'empty' }, 'Ajoute les dates du voyage pour voir les journées.')];
  const { A, ps, stops, seq, route } = daySeq(day);
  const bks = bookingsOf(day).filter(b => b.kind !== 'hotel' && !inRoute(b));
  const done = ps.filter(p => p.status === 'visited').length;
  const idx = dayIdx(day); const col = dayColor(idx);
  const prevOf = p => { const i = route.indexOf(p); return i > 0 ? route[i - 1] : null; };
  const rows = [];
  if (A.start) rows.push(anchorRow(A.start, 'Départ', null, false, col));
  else if (!A.end) rows.push(anchorRow(null, 'Départ', null, true, col));
  stops.forEach((p, i) => { const f = prevOf(p); rows.push(f ? legRow(f, p) : p.status === 'skipped' || route[0] !== p ? null : legStart(p)); rows.push(p.ev ? eventRow(p, i, f) : stopRow(p, i, f)); });
  if (!stops.length) rows.push(h('div', { class: 'empty' }, h('h3', null, 'Rien de prévu ce jour-là'), h('span', null, 'Ajoute un lieu, pioche dans les idées ou demande à Claude.')));
  const endA = seq[seq.length - 1];
  if (A.end && endA === A.end && route.length > 1){ const f = route[route.length - 2]; rows.push(legRow(f, A.end)); rows.push(anchorRow(A.end, A.start && A.end.bookingId === A.start.bookingId ? 'Retour' : 'Nuit', f, false, col)); }
  else if (A.end && !ps.length && !A.start) rows.push(anchorRow(A.end, 'Nuit', null, false, col));
  const list = h('div', { class: 'stops', 'data-day': day, style: '--c:' + col }, rows);
  return [
    h('div', { class: 'split' },
      h('div', { class: 'map-col' }, mapPanel()),
      h('div', null,
        h('div', { class: 'spread' },
          h('div', null, h('div', { class: 'eyebrow', style: 'color:' + col }, 'Jour ' + (idx + 1) + ' sur ' + tripDays().length), h('h2', null, fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long' }))),
          h('div', { class: 'chip solid' }, done + ' / ' + ps.length + ' tamponnés')),
        payOf(day).length ? h('div', { class: 'banner' }, h('b', null, 'À régler sur place : ' + payTotal(payOf(day))), ' · ', payOf(day).map(x => x.p.label || x.b.title).join(', ')) : null,
        isNewYear(day) && stops.some(p => NY_KINDS.has(p.kind) && !p.ev) ? h('div', { class: 'banner warn' }, 'Période du Nouvel An : beaucoup de musées, jardins, boutiques et restaurants ferment ou réduisent leurs horaires entre le 29 décembre et le 3 janvier. Vérifie les lieux marqués « Nouvel An ».') : null,
        bks.length ? h('div', { class: 'panel' }, h('div', { class: 'sec', style: 'padding-bottom:4px' }, h('div', { class: 'eyebrow' }, 'Transports et autres réservations du jour')), ...bks.map(bookingRow)) : null,
        nextDepart(day),
        h('div', { class: 'panel' }, list),
        L.nearPanel(day),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: hereNow, title: 'Ajoute l’endroit où tu te trouves, avec la date et l’heure' }, '📍 Je suis ici'),
          h('button', { class: 'btn', type: 'button', onclick: () => openPlaceForm({ day }) }, 'Ajouter un lieu'),
          h('button', { class: 'btn', type: 'button', onclick: () => openDayNote(day) }, 'Note ou photos du jour'),
          seq.length > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => prepareDayLegs(day) }, 'Préparer les trajets') : null),
        ps.length > 1 ? h('div', { class: 'muted small' }, 'Pour changer l’ordre, fais glisser un lieu par sa poignée ⋮⋮ : les trajets se recalculent. Touche un trajet pour choisir à pied, transports ou taxi, ou le mode promenade.') : null))
  ];
}
function anchorRow(a, label, from, hint, col){
  const stamp = h('div', { class: 'stamp hotel', style: col ? `border-color:${col};color:${col}` : '' }, 'H');
  if (!a) return hint ? h('div', { class: 'stop', style: 'grid-template-columns:22px 44px 1fr' }, h('span'), stamp,
    h('div', { class: 'muted', style: 'font-size:13.5px' }, 'Ajoute la réservation d’hôtel avec sa date de départ : il deviendra le point de départ et d’arrivée de chaque journée.')) : null;
  const sub = label === 'Départ' ? (a.checkOut ? 'Check-out ' + a.checkOut : '') : (label === 'Nuit' && a.checkIn ? 'Check-in ' + a.checkIn : '');
  return h('div', { class: 'stop' }, h('span'), stamp,
    h('div', { class: 'body', role: 'button', tabindex: '0', onclick: () => openBooking(a.bookingId), onkeydown: e => { if (e.key === 'Enter') openBooking(a.bookingId); } },
      h('div', { class: 'eyebrow' }, label), h('div', { class: 'name' }, a.name),
      h('div', { class: 'meta' }, sub ? h('span', { class: 'mono muted small' }, sub) : null,
        num(a.lat) == null ? h('span', { class: 'chip' }, 'Sans position') : null,
        a.guessed ? h('span', { class: 'chip warn' }, 'Date de départ manquante') : null),
      PR ? safe(() => PR.cardBlock({ bookingId: a.bookingId }), 'pratique') : null),
    from && hasPos(from) && hasPos(a) ? h('a', { class: 'btn ghost', href: legUrlFor(from, a), target: '_blank', rel: 'noopener', 'aria-label': 'Google Maps vers ' + a.name }, 'Y aller')
      : h('a', { class: 'btn ghost', href: placeUrl(a), target: '_blank', rel: 'noopener' }, 'Maps'));
}
function stopRow(p, i, from){
  const st = p.status;
  const np = mediaOf('placeId', p.id, 'photo').length, nn = notesOf('placeId', p.id).length;
  const linked = bookings().filter(b => b.placeId === p.id);
  return h('div', { class: 'stop' + (st === 'skipped' ? ' skipped' : ''), 'data-id': p.id },
    h('span', { class: 'grip', title: 'Glisser pour réordonner', 'aria-label': 'Déplacer ' + p.name, role: 'button', tabindex: '0', onpointerdown: e => startDrag(e, p.id), onkeydown: e => keyMove(e, p) }, '⋮⋮'),
    h('button', { class: 'stamp' + (p.kind === 'transport' ? ' trajet' : '') + (st === 'visited' ? ' done' : '') + (st === 'skipped' ? ' skip' : '') + (justStamped === p.id ? ' press' : ''), type: 'button', 'aria-label': st === 'visited' ? 'Retirer le tampon' : 'Tamponner : visité', onclick: () => toggleVisit(p) },
      st === 'visited' ? [h('b', { class: 'hk' }, '済'), p.visitedAt ? h('span', { class: 'hk-t' }, fmtTime(p.visitedAt)) : null] : String(i + 1).padStart(2, '0')),
    h('div', { class: 'body', onclick: () => openPlace(p.id), role: 'button', tabindex: '0', onkeydown: e => { if (e.key === 'Enter') openPlace(p.id); } },
      h('div', { class: 'name' }, into(p).time ? h('span', { class: 'mono muted', style: 'font-weight:600;margin-right:6px' }, into(p).time) : null, p.name),
      h('div', { class: 'meta' }, kindChip(p.kind),
        linked.length || p.booking === 'done' ? h('span', { class: 'chip solid' }, 'Réservé')
          : p.booking === 'todo' ? h('span', { class: 'chip warn' }, 'À réserver')
          : p.kind === 'transport' ? h('span', { class: 'chip' }, 'Sans réservation') : null,
        isNewYear(p.day) && NY_KINDS.has(p.kind) && !linked.length ? h('span', { class: 'chip warn', title: 'Fermetures fréquentes du 29/12 au 3/01 : vérifie les horaires' }, 'Nouvel An') : null,
        p.addedDuring ? h('span', { class: 'chip warn' }, 'Ajouté en route') : null,
        p.toIdentify ? h('span', { class: 'chip warn' }, 'À identifier') : null,
        num(p.lat) == null ? h('span', { class: 'chip' }, 'Sans position') : (p.coordSource === 'estime' ? h('span', { class: 'chip', title: 'Position estimée' }, '≈ position') : null),
        np ? h('span', { class: 'muted small' }, np + ' photo' + (np > 1 ? 's' : '')) : null,
        p.tabelogScore ? h('span', { class: 'chip k-resto', title: 'Note Tabelog' }, '食べログ ' + p.tabelogScore) : null,
        nn ? h('span', { class: 'muted small' }, nn + ' note' + (nn > 1 ? 's' : '')) : null,
        p._pending ? h('span', { class: 'muted small' }, '· non synchronisé') : null),
      trk(p) ? safe(() => trk(p).chip(p), 'parcours') : null,
      PR ? safe(() => PR.cardBlock({ placeId: p.id }), 'pratique') : null),
    from && hasPos(from) && hasPos(p) ? h('a', { class: 'btn ghost', href: legUrlFor(from, p), target: '_blank', rel: 'noopener', 'aria-label': 'Google Maps vers ' + p.name }, 'Y aller')
      : h('a', { class: 'btn ghost', href: placeUrl(p), target: '_blank', rel: 'noopener' }, 'Maps'));
}
// Étape issue d'une réservation (rendez-vous, restaurant…) sans lieu dans la journée : placée à son heure dans le parcours.
function eventRow(e, i, from){
  const open = () => openBooking(e.bookingId);
  return h('div', { class: 'stop ev' }, h('span'),
    h('button', { class: 'stamp ev', type: 'button', title: 'Réservation', 'aria-label': 'Ouvrir la réservation ' + e.name, onclick: open }, String(i + 1).padStart(2, '0')),
    h('div', { class: 'body', onclick: open, role: 'button', tabindex: '0', onkeydown: k => { if (k.key === 'Enter') open(); } },
      h('div', { class: 'name' }, e.time ? h('span', { class: 'mono muted', style: 'font-weight:600;margin-right:6px' }, e.time) : null, e.name),
      h('div', { class: 'meta' }, kindChip(e.kind), h('span', { class: 'chip solid' }, 'Réservé'),
        (n => n ? h('span', { class: 'muted small' }, n + ' photo' + (n > 1 ? 's' : '')) : null)(mediaOf('bookingId', e.bookingId, 'photo').length),
        num(e.lat) == null ? h('span', { class: 'chip', title: 'Ajoute une adresse ou crée le lieu depuis la réservation' }, 'Sans position') : (e.coordSource === 'estime' ? h('span', { class: 'chip', title: 'Position estimée' }, '≈ position') : null)),
      PR ? safe(() => PR.cardBlock({ bookingId: e.bookingId }), 'pratique') : null),
    from && hasPos(from) && hasPos(e) ? h('a', { class: 'btn ghost', href: legUrlFor(from, e), target: '_blank', rel: 'noopener', 'aria-label': 'Google Maps vers ' + e.name }, 'Y aller')
      : (hasPos(e) || e.address ? h('a', { class: 'btn ghost', href: placeUrl(e), target: '_blank', rel: 'noopener' }, 'Maps') : h('span')));
}
let justStamped = null, stampT = 0;
async function toggleVisit(p){
  const v = p.status === 'visited';
  if (!v){ justStamped = p.id; clearTimeout(stampT); stampT = setTimeout(() => { justStamped = null; }, 900); try { navigator.vibrate && navigator.vibrate([18, 40, 28]); } catch {} }
  await save({ id: p.id, status: v ? 'planned' : 'visited', visitedAt: v ? null : new Date().toISOString(), visitedBy: v ? null : meName() }, v ? 'Tampon retiré' : 'Tamponné · ' + p.name);
  // étape liée à un lieu de la bibliothèque : le tampon crée (ou retire, si elle est restée vide) la visite du jour
  if (p.lieuId) await (v ? L.onStepUnstamped(p) : L.onStepStamped(p));
}

// v44 : corriger la date et l'heure d'un tampon (posé en retard ou par erreur). L'heure prévue et l'auteur du tampon ne changent pas.
function askStampTime(id){
  const p = live(id); if (!p || p.status !== 'visited') return;
  const old = p.visitedAt ? new Date(p.visitedAt) : null;
  let day = old ? isoDay(old) : p.day || todayIso(), time = old ? fmtTime(p.visitedAt) : p.time || '';
  const day0 = day, time0 = time;
  openSheet(close => {
    const warn = h('div', { class: 'banner warn small', role: 'alert', style: 'display:none' });
    const say = t => { warn.textContent = t; warn.style.display = t ? '' : 'none'; };
    const back = () => { close(true); openPlace(id); };
    const f = h('form', { class: 'sec', novalidate: true, onsubmit: async e => {
      e.preventDefault();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return say('Choisis une date et une heure.');
      if (old && day === day0 && time === time0) return back();
      const at = parseDay(day); at.setHours(...time.split(':').map(Number), 0, 0);
      if (at > new Date()) return say('Cette heure n’est pas encore passée.');
      const cur = live(id); // le tampon a pu être retiré entre-temps sur un autre téléphone
      if (!cur || cur.status !== 'visited'){ close(true); toast('Ce tampon a été retiré entre-temps.'); return; }
      close(true);
      await save({ id, visitedAt: at.toISOString() }, 'Tampon corrigé · ' + (day === cur.day ? '' : fmtDay(day) + ' ') + time);
      if (cur.lieuId) await L.onStepRetimed(cur, time);
      openPlace(id);
    } },
      h('div', null, 'Heure réelle du passage : « ', h('b', null, p.name), ' ».'),
      h('div', { class: 'grid2' },
        h('label', { class: 'f' }, 'Date', h('input', { type: 'date', id: 'st-day', value: day, max: todayIso(), oninput: e => { day = e.target.value; say(''); } })),
        h('label', { class: 'f' }, 'Heure', h('input', { type: 'time', id: 'st-time', value: time, oninput: e => { time = e.target.value; say(''); } }))),
      p.time ? h('div', { class: 'muted small' }, 'L’heure prévue de l’étape (' + p.time + ') ne change pas.') : null,
      warn,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Enregistrer'),
        h('button', { class: 'btn', type: 'button', onclick: back }, 'Annuler')));
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Heure du tampon de ' + p.name },
      sheetHead('Heure du tampon', close), f, h('div', { style: 'height:8px' }));
  }, true);
}

/* ---- Réordonner les lieux d'une journée (glisser-déposer) ---- */
let drag = null;
function startDrag(e, id){
  if (e.button > 0) return;
  const row = e.currentTarget.closest('.stop'); const list = row && row.closest('.stops'); if (!list) return;
  e.preventDefault();
  const rows = [...list.querySelectorAll('.stop[data-id]')];
  drag = { id, row, list, rows, startY: e.clientY, pointer: e.pointerId, handle: e.currentTarget, rects: rows.map(r => r.getBoundingClientRect()), target: rows.indexOf(row), from: rows.indexOf(row), scrollY0: window.scrollY };
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  row.classList.add('dragging');
  e.currentTarget.addEventListener('pointermove', onDragMove);
  e.currentTarget.addEventListener('pointerup', onDragEnd);
  e.currentTarget.addEventListener('pointercancel', onDragEnd);
}
function onDragMove(e){
  if (!drag) return;
  const vh = window.innerHeight;
  if (e.clientY > vh - 70) window.scrollBy(0, 12); else if (e.clientY < 140) window.scrollBy(0, -12);
  const dy = e.clientY - drag.startY + (window.scrollY - drag.scrollY0);
  drag.row.style.transform = `translateY(${dy}px)`;
  const r0 = drag.rects[drag.from]; const center = r0.top + r0.height / 2 + dy;
  let t = 0; drag.rects.forEach((r, k) => { if (k !== drag.from && r.top + r.height / 2 < center) t++; });
  drag.target = t;
  drag.rows.forEach((r, k) => r.classList.toggle('drop-before', k !== drag.from && ((t <= drag.from && k === t) || (t > drag.from && k === t + 1))));
  drag.list.classList.toggle('drop-end', t > drag.from && t === drag.rows.length - 1);
}
async function onDragEnd(){
  if (!drag) return;
  const d = drag; drag = null;
  d.handle.removeEventListener('pointermove', onDragMove); d.handle.removeEventListener('pointerup', onDragEnd); d.handle.removeEventListener('pointercancel', onDragEnd);
  d.row.classList.remove('dragging'); d.row.style.transform = ''; d.rows.forEach(r => r.classList.remove('drop-before')); d.list.classList.remove('drop-end');
  if (d.target === d.from) return;
  const ids = d.rows.map(r => r.dataset.id); const [m] = ids.splice(d.from, 1); ids.splice(d.target, 0, m);
  await moveStep(d.list.dataset.day, ids, d.id);
}
async function keyMove(e, p){
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  const ids = placesOf(p.day).map(x => x.id); const i = ids.indexOf(p.id); const j = i + (e.key === 'ArrowUp' ? -1 : 1);
  if (j < 0 || j >= ids.length) return;
  ids.splice(i, 1); ids.splice(j, 0, p.id);
  await moveStep(p.day, ids, p.id);
}
/* ---- v33 : déplacer à la main une étape qui a une heure ----
   Les étapes avec une heure sont rangées par heure (v28) : un déplacement seul ne tiendrait pas.
   Si l'heure ne colle plus à la nouvelle place, Tabi demande : annuler, ou confirmer avec une nouvelle heure. */
const toMin = t => { const [a, b] = String(t).split(':').map(Number); return a * 60 + (b || 0); };
const fromMin = m => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
// heures des étapes datées les plus proches, avant et après la nouvelle place
function timeWindow(ids, id){
  const i = ids.indexOf(id); let prev = null, next = null;
  for (let k = i - 1; k >= 0; k--){ const x = live(ids[k]); if (x && x.time){ prev = x.time; break; } }
  for (let k = i + 1; k < ids.length; k++){ const x = live(ids[k]); if (x && x.time){ next = x.time; break; } }
  return { prev, next };
}
const fitsWindow = (t, w) => (!w.prev || t >= w.prev) && (!w.next || t <= w.next);
function suggestTime(w, cur){
  if (w.prev && w.next) return fromMin(Math.min(Math.max(Math.round((toMin(w.prev) + toMin(w.next)) / 10) * 5, toMin(w.prev)), toMin(w.next)));
  if (w.prev) return fromMin(Math.min(toMin(w.prev) + 30, 23 * 60 + 55));
  if (w.next) return fromMin(Math.max(toMin(w.next) - 30, 0));
  return cur;
}
async function moveStep(day, ids, id, after){
  const p = live(id);
  if (!p || !p.time){ await reorderDay(day, ids); return; }
  const w = timeWindow(ids, id);
  if (fitsWindow(p.time, w)){ await reorderDay(day, ids); return; }
  askMoveTime(p, day, ids, w, after);
}
// Monter / Descendre depuis la fiche d'une étape
function moveInList(list, from, to, after){
  const ids = list.map(x => x.id); const [m] = ids.splice(from, 1); ids.splice(to, 0, m);
  return moveStep(list[from].day || null, ids, m, after);
}
function askMoveTime(p, day, ids, w, after){
  let t = suggestTime(w, p.time), armed = false;
  const linked = bookings().some(b => b.placeId === p.id && !b.cancelled);
  const span = w.prev && w.next ? 'entre ' + w.prev + ' et ' + w.next : w.prev ? 'après ' + w.prev : 'avant ' + w.next;
  openSheet(close => {
    const warn = h('div', { class: 'banner warn small', role: 'status', style: 'display:none' });
    const ok = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (!/^\d{2}:\d{2}$/.test(t || '')){ warn.textContent = 'Choisis une heure.'; warn.style.display = ''; return; }
      if (!fitsWindow(t, w) && !armed){ armed = true; ok.textContent = 'Confirmer quand même';
        warn.textContent = 'À ' + t + ', l’étape sera rangée à son heure, pas à la place choisie (' + span + ').'; warn.style.display = ''; return; }
      close(true);
      await save({ id: p.id, time: t });
      await reorderDay(day, ids);
      toast('Déplacé · ' + p.name + ' à ' + t);
      if (after) after();
    } }, 'Confirmer');
    const inp = h('input', { type: 'time', id: 'mv-time', value: t, oninput: e => { t = e.target.value; armed = false; ok.textContent = 'Confirmer'; warn.style.display = 'none'; } });
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Déplacer ' + p.name },
      sheetHead('Déplacer l’étape', close),
      h('div', { class: 'sec' },
        h('div', null, 'Les étapes sont rangées par heure. Pour que « ', h('b', null, p.name), ' » (', h('span', { class: 'mono' }, p.time), ') reste à cette place, change son heure : ', span, '.'),
        h('label', { class: 'f' }, 'Nouvelle heure', inp),
        linked ? h('div', { class: 'muted small' }, 'Étape liée à une réservation : l’heure de la réservation ne change pas.') : null,
        warn,
        h('div', { class: 'row' }, ok,
          h('button', { class: 'btn', type: 'button', onclick: () => { close(true); if (after) after(); } }, 'Annuler'))),
      h('div', { style: 'height:8px' }));
  }, true);
}
async function reorderDay(day, ids){
  for (let k = 0; k < ids.length; k++){ const p = S.items.get(ids[k]); if (p && p.order !== k + 1) await save({ id: p.id, order: k + 1 }); }
  toast('Ordre mis à jour');
  M.sig = ''; refreshDayLegs(day);
}
// Recalcule en arrière-plan les trajets à pied devenus inconnus (après un ajout ou un changement d'ordre).
let refreshing = false;
async function refreshDayLegs(day){
  if (refreshing || !S.online || !day) return; refreshing = true;
  try {
    const { route: seq } = daySeq(day);
    for (let i = 1; i < seq.length; i++){
      const a = seq[i - 1], b = seq[i]; if (!hasPos(a) || !hasPos(b)) continue;
      const g = legInfo(a, b);
      if (!g.route && g.straight < 5000){ try { await computeWalk(a, b); } catch (e){ console.warn('Tabi trajet', e); break; } await new Promise(r => setTimeout(r, 1100)); }
    }
  } finally { refreshing = false; }
}

/* ---- Trajets entre deux étapes ---- */
const hasPos = p => !!p && num(p.lat) != null && num(p.lng) != null;
const pkey = p => p.anchor ? 'h' + p.bookingId : p.ev ? 'b' + p.bookingId : p.id;
const legId = (a, b) => 'leg_' + pkey(a) + '_' + pkey(b);
const legSig = (a, b, via) => [a, ...(via || []), b].map(p => p.lat.toFixed(5) + ',' + p.lng.toFixed(5)).join(';');
const walkMax = () => (trip() && trip().walkMax) || 20;
const GM = { walk: 'walking', transit: 'transit', taxi: 'driving' };
const MODES = { walk: 'À pied', transit: 'Transports', taxi: 'Taxi' };
// v39 : une étape « parcours » (parcours.js) se rejoint par son départ et se quitte par son arrivée.
// v45 : une étape « transport » aussi, à son heure de départ et à son heure d'arrivée (trajet.js).
const outOf = p => (trk(p) && safe(() => trk(p).exit(p), 'parcours')) || p;
const into = p => (trk(p) && safe(() => trk(p).entry(p), 'parcours')) || p;
function legInfo(a, b){
  a = outOf(a); b = into(b);
  const L = S.items.get(legId(a, b)) || null;
  const ok = hasPos(a) && hasPos(b);
  const straight = ok ? dist(a, b) : null;
  const via = ((L && L.via) || []).filter(hasPos);
  const route = ok && L && L.route && L.route.sig === legSig(a, b, via) ? L.route : null;
  const estMin = straight != null ? Math.max(1, Math.round(straight * 1.25 / 78)) : null; // ≈ 4,7 km/h et 25 % de détours : estimation grossière, remplacée par le tracé calculé
  const walkMin = route ? Math.max(1, Math.round(route.time / 60)) : estMin;
  const chosen = (L && L.mode) || 'auto';
  // v36 : en auto, le plus rapide entre marche et transports (depart.js) ; walkMax ne sert plus que tant que ce calcul n'est pas fait
  const go = ok && DP ? safe(() => DP.info(a, b, { L, route, walkMin, chosen }), 'depart') : null;
  const eff = chosen !== 'auto' ? chosen : (go && go.mode) || (walkMin != null && walkMin <= walkMax() ? 'walk' : 'transit');
  return { go, L, a, b, ok, straight, route, walkMin, estimated: !route, chosen, eff, style: (L && L.style) || 'fonctionnel', via };
}
function legLabel(g){
  if (!g.ok) return 'Position manquante';
  if (g.eff === 'walk') return `À pied${g.style === 'promenade' ? ' · promenade' : ''} · ${g.estimated ? '≈ ' : ''}${g.walkMin} min · ${fmtDist(g.route ? g.route.length : g.straight * 1.25)}`;
  if (g.eff === 'transit'){ const t = g.go && g.go.mode === 'transit' && g.go.min ? g.go : g.L && g.L.pick; return t && t.min ? 'Transports · ' + (g.go && g.go.durationOnly ? '≈ ' : '') + t.min + ' min' + (t.lines ? ' · ' + t.lines : '') : 'Transports · ' + fmtDist(g.straight) + ' à vol d’oiseau'; }
  return 'Taxi · ' + fmtDist(g.straight) + ' à vol d’oiseau';
}
function legUrlFor(a, b){
  a = outOf(a); b = into(b);
  const g = legInfo(a, b);
  let u = 'https://www.google.com/maps/dir/?api=1&travelmode=' + GM[g.eff] + '&destination=' + encodeURIComponent(placeQuery(b));
  if (a.status !== 'visited') u += '&origin=' + encodeURIComponent(placeQuery(a));
  if (b._pt && b.googlePlaceId) u += '&destination_place_id=' + encodeURIComponent(b.googlePlaceId);
  if (a._pt && a.googlePlaceId && a.status !== 'visited') u += '&origin_place_id=' + encodeURIComponent(a.googlePlaceId);
  if (g.eff === 'walk' && g.via.length) u += '&waypoints=' + encodeURIComponent(g.via.slice(0, 3).map(v => v.lat + ',' + v.lng).join('|'));
  return u;
}
const LEG_ICON = { walk: 'M13 4a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zM10 8l-2 5 2 1 1-3 2 2v5M10 8l3 1 2 3M9 21l2-6', transit: 'M7 4h10a2 2 0 012 2v9a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2zM5 11h14M8 20l2-3M16 20l-2-3', taxi: 'M5 15l1.5-5h11L19 15M4 15h16v3H4zM7 18v2M17 18v2', none: 'M12 6v12' };
function legIcon(mode){
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', LEG_ICON[mode] || LEG_ICON.none); svg.append(p);
  return svg;
}
function legRow(a, b){
  const g = legInfo(a, b);
  return h('button', { class: 'leg-btn', type: 'button', onclick: () => g.ok ? openLeg(a, b) : toast('Place les deux étapes sur la carte pour calculer le trajet.') },
    h('span'), h('span', { class: 'leg-line m-' + (g.ok ? g.eff : 'none') }, legIcon(g.ok ? g.eff : 'none')),
    h('span', { class: 'leg-txt' }, departLine(g), legLabel(g), g.go && g.go.arr ? ' · arrivée ' + g.go.arr : null, g.chosen === 'auto' && g.ok ? h('span', { class: 'muted' }, ' · auto') : null),
    h('span', { class: 'leg-go', 'aria-hidden': 'true' }, '›'));
}
/* ---- heure de départ (depart.js) ---- */
const durTxt = n => n >= 60 ? Math.floor(n / 60) + ' h' + (n % 60 ? ' ' + pad2(n % 60) : '') : n + ' min';
function departLine(g){
  const d = g.go; if (!d) return null;
  if (d.durationOnly) return d.pending ? h('span', { class: 'dep wait' }, navigator.onLine ? 'Durée : calcul en cours…' : 'Durée : calculée au retour du réseau') : null;
  if (d.pending) return h('span', { class: 'dep wait' }, navigator.onLine ? 'Heure de départ : calcul en cours…' : 'Heure de départ : calculée au retour du réseau');
  if (d.none) return h('span', { class: 'dep wait' }, 'Heure de départ inconnue : aucun trajet trouvé');
  if (d.ride) return h('span', { class: 'dep' }, 'Départ ', h('b', null, d.dep));
  const late = d.stay != null && d.stay < 0;
  if (d.conn) return h('span', { class: 'dep' + (d.tight ? (late ? ' bad' : ' warn') : '') }, 'Partir à ', h('b', null, (d.approx ? '≈ ' : '') + d.dep),
    d.tight ? h('span', { class: 'dep-alert' }, d.conn === 'stop' ? 'Arrivée ' + durTxt(-d.stay) + ' après l’heure prévue (taxi non compté)' : late ? 'Correspondance intenable : il manque ' + durTxt(-d.stay) : 'Correspondance courte : ' + durTxt(d.stay) + ' de marge') : null);
  return h('span', { class: 'dep' + (d.tight ? (late ? ' bad' : ' warn') : '') }, 'Partir à ', h('b', null, (d.approx ? '≈ ' : '') + d.dep),
    d.tight ? h('span', { class: 'dep-alert' }, late ? 'Intenable : il faudrait partir ' + durTxt(-d.stay) + ' avant l’heure de cette étape' : 'Serré : ' + durTxt(d.stay) + ' sur place') : null);
}
function nextDepart(day){
  const n = DP && safe(() => DP.next(day), 'depart'); if (!n) return null;
  return h('button', { class: 'banner next-dep' + (n.late ? ' warn' : ''), type: 'button', onclick: () => openLeg(n.a, n.b) },
    h('span', null, n.late ? 'Départ dépassé : ' : 'Prochain départ : ', h('b', null, (n.d.approx ? '≈ ' : '') + n.d.dep), ' vers ' + n.b.name + (n.b.time ? ' (' + n.b.time + ')' : '')));
}
function departSection(g){
  const d = g.go; if (!d) return null;
  const SRC = { claude: 'Horaires déposés par Claude (tableaux horaires Google Maps).', navitime: 'NAVITIME : durées moyennes, bus non compris. Vérifie l’horaire exact dans Google Maps avant de partir.', choix: 'Itinéraire que tu as choisi ci-dessous.', provisoire: 'L’heure a changé : durée déjà connue, en attendant le nouveau calcul.', marche: '' };
  const cmp = [d.walkMin ? 'à pied ' + durTxt(d.walkMin) : null, d.transit ? 'transports ' + durTxt(d.transit.min) + ' (départ ' + d.transit.dep + ')' : null].filter(Boolean).join(' · ');
  return h('div', { class: 'sec' }, departLine(g),
    d.dep && !d.ride && d.target ? h('div', { class: 'small' }, 'Pour être à l’heure à ' + d.target + ', arrivée prévue ' + d.arr + (d.lines ? ' · ' + d.lines : '')) : null,
    cmp && !d.ride ? h('div', { class: 'muted small' }, 'Comparé : ' + cmp + '. Le taxi n’est jamais compté.') : null,
    d.walkOnly ? h('div', { class: 'muted small' }, 'Transports non comparés : clé NAVITIME absente.') : null,
    SRC[d.src] ? h('div', { class: 'muted small' }, SRC[d.src]) : null,
    d.mode === 'transit' && d.src === 'navitime' && d.transit && d.transit.secs ? h('details', null, h('summary', { class: 'eyebrow', style: 'cursor:pointer;padding-block:4px' }, 'Détail du trajet'), navSteps(d.transit, g.a, g.b, { tr: d.transit.tr })) : null);
}
function legStart(p){
  return h('div', { class: 'leg-btn', style: 'cursor:default' }, h('span'), h('span', { class: 'leg-line m-none' }, legIcon('none')),
    h('span', { class: 'leg-txt muted' }, 'Premier lieu du jour · ajoute l’hôtel de la veille pour calculer le trajet d’accès'), h('span'));
}
function legFromId(id, day){
  const { route: seq } = daySeq(day);
  for (let i = 1; i < seq.length; i++) if (legId(seq[i - 1], seq[i]) === id) return { a: outOf(seq[i - 1]), b: into(seq[i]) };
  return null;
}
const setLeg = (a, b, patch, msg) => save({ id: legId(a, b), type: 'leg', from: pkey(a), to: pkey(b), ...patch }, msg);

async function computeWalk(a, b){
  a = outOf(a); b = into(b);
  const g = legInfo(a, b);
  const r = await walkRoute([a, ...g.via, b]);
  r.sig = legSig(a, b, g.via); r.at = new Date().toISOString();
  await setLeg(a, b, { route: r });
  return r;
}
async function computeNear(a, b){
  const [na, nb] = await Promise.all([transitNear(a), transitNear(b)]);
  const patch = { near: { a: na, b: nb, sig: legSig(a, b, []) } };
  const exit = nb.entrances[0];
  if (exit && exit.d > 40){
    patch.lastMile = { exit, route: null };
    try { const r = await walkRoute([exit, b]); r.sig = legSig(exit, b, []); patch.lastMile = { exit, route: r }; } catch (e){ console.warn(e); }
  } else patch.lastMile = exit ? { exit, route: null } : null;
  await setLeg(a, b, patch);
}
async function computePois(a, b, radius){
  const g = legInfo(a, b); if (!g.route) return;
  const pois = await poisAlong(shapeCoords(g.route), radius);
  await setLeg(a, b, { pois, poisRadius: radius, poisSig: g.route.sig });
}
const nearFresh = g => !!(g.L && g.L.near && g.L.near.sig === legSig(g.a, g.b, []) && ['a', 'b'].every(k => g.L.near[k] && [...g.L.near[k].entrances, ...g.L.near[k].stations, ...g.L.near[k].bus].every(e => num(e.lat) != null && num(e.d) != null)));
const poisFresh = (g, radius) => g.L && g.L.pois && g.route && g.L.poisSig === g.route.sig && g.L.poisRadius === radius;
const errText = e => S.online ? 'Service de calcul indisponible (' + (e.message || e) + '). Réessaie dans un moment.' : 'Hors ligne : calcul impossible maintenant.';

function openLeg(a, b){
  a = outOf(a); b = into(b);
  const st = { busy: '', err: '', radius: 300, auto: true };
  const run = async (label, fn) => {
    if (st.busy) return;
    if (!navigator.onLine){ st.err = 'Hors ligne : calcul impossible maintenant.'; S.sheet && S.sheet.render(); return; }
    st.busy = label; st.err = ''; S.sheet && S.sheet.render();
    try { await fn(); } catch (e){ console.warn(e); st.err = errText(e); }
    st.busy = ''; S.sheet && S.sheet.render();
  };
  const showOnMap = close => { close(); M.focus = legId(a, b); if (S.view !== 'jour') S.view = 'jour'; M.sig = ''; renderAll(); setTimeout(() => M.el && M.el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50); };
  openSheet(close => {
    const g = legInfo(a, b);
    if (!g.ok) return null;
    // à l'ouverture : tracé à pied (sa durée réelle décide du choix auto), une seule fois
    if (st.auto){
      st.auto = false;
      setTimeout(() => run('Calcul du trajet à pied…', async () => {
        if (!legInfo(a, b).route && g.straight < 5000) await computeWalk(a, b);
        const n = legInfo(a, b);
        if (n.eff === 'walk' && n.style === 'promenade' && !poisFresh(n, st.radius)) await computePois(a, b, st.radius);
      }), 0);
    }
    const seg = (on, label, fn) => h('button', { class: 'seg' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), onclick: fn }, label);
    const modeBtn = (m, label) => seg(g.chosen === m, label, async () => {
      await setLeg(a, b, { mode: m === 'auto' ? null : m });
      const n = legInfo(a, b); if (n.eff === 'walk' && !n.route) run('Calcul du trajet à pied…', () => computeWalk(a, b));
    });
    const gmapBtn = gKey() && navigator.onLine ? h('button', { class: 'btn', type: 'button', onclick: () => openGmap(a, b, g.eff, g.via) }, 'Carte Google') : null;
    const appBtn = h('a', { class: 'btn', href: legUrlFor(a, b), target: '_blank', rel: 'noopener' }, 'Appli Google Maps');
    const body = [safe(() => departSection(g), 'depart')];
    body.push(h('div', { class: 'sec' },
      h('div', { class: 'seg-row', role: 'group', 'aria-label': 'Mode de déplacement' }, modeBtn('auto', 'Auto'), modeBtn('walk', 'À pied'), modeBtn('transit', 'Transports'), modeBtn('taxi', 'Taxi')),
      g.chosen === 'auto' ? h('div', { class: 'muted small' }, 'Auto' + (g.go && g.go.mode ? ' (le plus rapide)' : '') + ' : ' + MODES[g.eff].toLowerCase() + ' · ' + (g.estimated ? '≈ ' : '') + g.walkMin + ' min à pied' + (g.go && g.go.mode ? '' : ' (transports au-delà de ' + walkMax() + ' min, en attendant le calcul)')) : null,
      st.busy ? h('div', { class: 'row muted small' }, h('span', { class: 'spin' }), st.busy) : null,
      st.err ? h('div', { class: 'banner warn' }, st.err) : null));

    if (g.eff === 'walk'){
      const pois = (g.L && g.L.pois) || [];
      body.push(h('div', { class: 'sec' },
        h('div', { class: 'spread' },
          g.route ? h('div', { class: 'leg-sum' }, h('b', { class: 'mono' }, g.walkMin + ' min'), h('span', { class: 'mono' }, fmtDist(g.route.length)), g.via.length ? h('span', { class: 'muted' }, g.via.length + ' détour' + (g.via.length > 1 ? 's' : '')) : null)
            : h('div', { class: 'muted' }, '≈ ' + g.walkMin + ' min à pied'),
          h('div', { class: 'seg-row', role: 'group', 'aria-label': 'Style' },
            seg(g.style === 'fonctionnel', 'Direct', () => setLeg(a, b, { style: 'fonctionnel' })),
            seg(g.style === 'promenade', 'Promenade', async () => { await setLeg(a, b, { style: 'promenade' }); const n = legInfo(a, b); if (n.route && !poisFresh(n, st.radius)) run('Recherche des lieux le long du trajet…', () => computePois(a, b, st.radius)); }))),
        h('div', { class: 'row' },
          g.route ? h('button', { class: 'btn primary', type: 'button', onclick: () => showOnMap(close) }, 'Voir sur la carte') : h('button', { class: 'btn primary', type: 'button', onclick: () => run('Calcul du trajet à pied…', () => computeWalk(a, b)) }, 'Calculer le trajet'),
          gmapBtn, appBtn)));
      if (g.via.length) body.push(h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Détours'),
        g.via.map((v, k) => h('div', { class: 'spread' }, h('span', null, String.fromCharCode(97 + k) + '. ' + v.name),
          h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await setLeg(a, b, { via: g.via.filter(x => x.id !== v.id) }); run('Recalcul du trajet…', () => computeWalk(a, b)); } }, 'Retirer')))));
      if (g.style === 'promenade' && g.route) body.push(h('div', { class: 'sec' },
        h('div', { class: 'spread' }, h('div', { class: 'eyebrow' }, 'À découvrir en chemin'),
          h('select', { id: 'poi-radius', 'aria-label': 'Distance au trajet', style: 'width:auto', onchange: e => { st.radius = +e.target.value; e.target.blur(); run('Recherche des lieux le long du trajet…', () => computePois(a, b, st.radius)); } },
            [150, 300, 500].map(r => h('option', { value: r, selected: r === ((g.L && g.L.poisRadius) || st.radius) ? true : null }, 'à ' + r + ' m')))),
        pois.length ? pois.slice(0, 12).map(p => poiRow(a, b, g, p)) : (g.L && g.L.pois ? h('div', { class: 'muted small' }, 'Rien de notable près du trajet.') : null),
        h('div', null, h('button', { class: 'btn ghost', type: 'button', onclick: () => askClaude(promenadePrompt(a, b, g)) }, 'Demander à Claude'))));
      if (g.route && g.route.steps && g.route.steps.length) body.push(h('details', { class: 'sec' }, h('summary', { class: 'eyebrow', style: 'cursor:pointer;padding-block:4px' }, 'Pas à pas'),
        h('ol', { class: 'steps' }, g.route.steps.map(([t, len]) => h('li', null, t, len ? h('span', { class: 'muted mono' }, ' · ' + fmtDist(len)) : null)))));
    } else if (g.eff === 'transit'){
      const pk = (g.L && g.L.pick) || {};
      if (navKey()) body.push(navSection(a, b, g, st));
      else if (pk.min || pk.lines) body.push(h('div', { class: 'sec' }, h('div', { class: 'banner' }, h('b', null, 'Retenu : '), [pk.min ? pk.min + ' min' : '', pk.lines, pk.exit ? 'sortie ' + pk.exit : '', pk.dep ? 'départ ' + pk.dep : ''].filter(Boolean).join(' · '))));
      body.push(h('div', { class: 'sec' }, h('div', { class: 'row' },
        navChosen(g) ? h('button', { class: 'btn', type: 'button', onclick: () => showOnMap(close) }, 'Voir sur la carte') : null, gmapBtn, appBtn)));
    } else {
      body.push(h('div', { class: 'sec' }, h('div', { class: 'muted' }, fmtDist(g.straight) + ' à vol d’oiseau'), h('div', { class: 'row' }, gmapBtn, appBtn)));
    }
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Trajet' },
      sheetHead(a.name + ' → ' + b.name, close), ...body, h('div', { style: 'height:12px' }));
  });
}
/* ---- Carte Google intégrée (Maps Embed API, clé rangée dans le Drive : data/config_config.json) ---- */
/* ---- NAVITIME (clé RapidAPI rangée dans le Drive : data/secret_navitime.json) ---- */
const navKey = () => { const x = S.items.get('navitime'); return (x && x.rapidApiKey) || ''; };
const navQuota = () => (S.items.get('navitime') || {}).monthlyQuota || 500;
const monthKey = () => todayIso().slice(0, 7);
const navUsage = () => { const u = S.items.get('navusage'); return u && u.month === monthKey() ? (u.n || 0) : 0; };
const bumpNav = () => save({ id: 'navusage', type: 'usage', month: monthKey(), n: navUsage() + 1 });
/* ---- Suivi de la consommation Google (compteurs tenus par l'appli, un fichier par appareil pour éviter les conflits) ---- */
// Tarifs Google Maps Platform (grille mondiale, relevée le 31/10/2026) : gratuit par mois, puis USD pour 1 000 appels.
const GSKU = {
  ac:  { label: 'Recherches de lieux', sku: 'Autocomplete Requests', free: 10000, price: 2.83, day: 500 },
  det: { label: 'Fiches lieu ajoutées', sku: 'Place Details Pro', free: 5000, price: 17, day: 100 },
  near: { label: 'Lieux autour de moi', sku: 'Nearby Search Pro', free: 5000, price: 32, day: null },
  map: { label: 'Chargements de carte', sku: 'Dynamic Maps', free: 10000, price: 7, day: 200 },
  emb: { label: 'Cartes d’itinéraire', sku: 'Maps Embed', free: Infinity, price: 0, day: null } };
const devId = (() => { let d = LS.get('tabi.dev'); if (!d){ d = uid(); LS.set('tabi.dev', d); } return d; })();
let gPend = {}, gT = null;
function bumpG(k){
  gPend[k] = (gPend[k] || 0) + 1;
  clearTimeout(gT); gT = setTimeout(flushG, 4000);
}
async function flushG(){
  const add = gPend; gPend = {}; if (!Object.keys(add).length) return;
  const id = 'gusage-' + devId, m = monthKey(), d = todayIso();
  const cur = S.items.get(id); const days = cur && cur.month === m ? { ...(cur.days || {}) } : {};
  const t = { ...(days[d] || {}) }; for (const [k, n] of Object.entries(add)) t[k] = (t[k] || 0) + n; days[d] = t;
  await save({ id, type: 'usage', month: m, device: devId, by: meName(), days });
}
window.addEventListener('pagehide', () => { if (Object.keys(gPend).length) flushG(); });
function gUsage(){
  const m = monthKey(), d = todayIso(), month = {}, today = {};
  for (const u of all('usage')) if (u.id.startsWith('gusage-') && u.month === m) for (const [day, t] of Object.entries(u.days || {}))
    for (const [k, n] of Object.entries(t)){ month[k] = (month[k] || 0) + n; if (day === d) today[k] = (today[k] || 0) + n; }
  for (const [k, n] of Object.entries(gPend)){ month[k] = (month[k] || 0) + n; today[k] = (today[k] || 0) + n; }
  return { month, today };
}
function usagePanel(){
  const { month, today } = gUsage(); let cost = 0;
  const rows = Object.entries(GSKU).map(([k, s]) => {
    const n = month[k] || 0, t = today[k] || 0; const over = Math.max(0, n - s.free); cost += over * s.price / 1000;
    const pct = isFinite(s.free) ? Math.min(100, n / s.free * 100) : 0;
    return h('div', { class: 'usage-row' },
      h('div', { class: 'spread' }, h('span', null, s.label, h('span', { class: 'muted small' }, ' · ' + s.sku)),
        h('span', { class: 'mono small' }, n.toLocaleString('fr-FR') + (isFinite(s.free) ? ' / ' + s.free.toLocaleString('fr-FR') : ' · gratuit'))),
      isFinite(s.free) ? h('div', { class: 'usage-bar' }, h('span', { style: 'width:' + pct.toFixed(1) + '%' + (pct > 80 ? ';background:var(--warn)' : '') })) : null,
      h('div', { class: 'muted small' }, isFinite(s.free)
        ? (n < s.free ? 'Reste ' + (s.free - n).toLocaleString('fr-FR') + ' gratuits' : 'Gratuité épuisée : ' + s.price.toString().replace('.', ',') + ' $ les 1 000') + ' · aujourd’hui : ' + t
        : 'Gratuit sans limite · aujourd’hui : ' + t));
  });
  const nextMonth = (() => { const [y, m] = monthKey().split('-').map(Number); return (m === 12 ? y + 1 : y) + '-' + String(m === 12 ? 1 : m + 1).padStart(2, '0') + '-01'; })();
  const nav = navUsage();
  rows.push(h('div', { class: 'usage-row' }, h('div', { class: 'spread' }, h('span', null, 'Trajets NAVITIME', h('span', { class: 'muted small' }, ' · RapidAPI')),
    h('span', { class: 'mono small' }, nav + ' / ' + navQuota())), h('div', { class: 'usage-bar' }, h('span', { style: 'width:' + Math.min(100, nav / navQuota() * 100).toFixed(1) + '%' }))));
  return [
    h('div', { class: 'small' }, 'Gratuité mensuelle · ' + fmtDay(monthKey() + '-01', { month: 'long', year: 'numeric' }) + ' · tous appareils confondus.'),
    h('div', { class: 'chip solid', style: 'justify-self:start' }, 'Renouvellement le ' + fmtDay(nextMonth, { weekday: 'long', day: 'numeric', month: 'long' })),
    ...rows,
    h('div', { class: cost > 0 ? 'banner warn' : 'small' }, cost > 0 ? 'Estimation au-delà de la gratuité : environ ' + cost.toFixed(2).replace('.', ',') + ' $ ce mois-ci.' : 'Estimation de facturation : 0 $ (tout reste dans la gratuité mensuelle).'),
    h('div', { class: 'muted small' }, 'Compté par Tabi depuis le 31/10/2026 : c’est une estimation (les recherches suivies d’un ajout peuvent être gratuites, les appels hors Tabi ne sont pas comptés). Les chiffres qui font foi sont dans Google Cloud.'),
    h('div', { class: 'row' },
      h('a', { class: 'btn', href: 'https://console.cloud.google.com/google/maps-apis/metrics?project=tabi-513210', target: '_blank', rel: 'noopener' }, 'Consommation réelle'),
      h('a', { class: 'btn', href: 'https://console.cloud.google.com/billing/linkedaccount?project=tabi-513210', target: '_blank', rel: 'noopener' }, 'Facturation'))];
}
function navChosen(g){ const N = g.L && g.L.nav; return N && N.chosen != null && N.sig === legSig(g.a, g.b, []) ? N.routes[N.chosen] || null : null; }
const MOVE_FR = { walk: 'à pied', local_train: 'omnibus', rapid_train: 'rapide', semiexpress_train: 'semi-express', express_train: 'express', ultraexpress_train: 'limited express', superexpress_train: 'Shinkansen', sleeper_ultraexpress: 'train de nuit', local_bus: 'bus', highway_bus: 'bus express', shuttle_bus: 'navette', ferry: 'ferry', domestic_flight: 'avion', car: 'voiture', bicycle: 'vélo' };
function navDefaultTime(a){
  const t = a.time || (a.anchor ? (a.checkOut || '09:30') : null);
  if (!t) return '10:00';
  const [hh, mm] = t.split(':').map(Number); const m = hh * 60 + mm + (a.anchor ? 0 : 60);
  return pad2(Math.floor(m / 60) % 24) + ':' + pad2(m % 60);
}
async function navSearch(a, b, st){
  if (st.navBusy) return;
  if (!navigator.onLine){ st.err = 'Hors ligne : recherche NAVITIME impossible maintenant.'; S.sheet && S.sheet.render(); return; }
  if (navUsage() >= navQuota()){ st.err = 'Quota mensuel NAVITIME atteint (' + navQuota() + ' requêtes).'; S.sheet && S.sheet.render(); return; }
  const day = b.day || a.day || currentDay();
  st.navBusy = true; st.err = ''; S.sheet && S.sheet.render();
  try {
    const routes = await navitimeRoutes(navKey(), a, b, day + 'T' + st.navTime + ':00');
    await bumpNav();
    let tr = null; try { tr = await navTranslate(a, b, routes); } catch {}
    await setLeg(a, b, { nav: { routes, tr, chosen: null, time: st.navTime, day, at: new Date().toISOString(), sig: legSig(a, b, []) } });
    if (!routes.length) st.err = 'NAVITIME n’a trouvé aucun itinéraire pour ce trajet.';
  } catch (e){ console.warn('Tabi NAVITIME', e); st.err = e.message || String(e); if (e.status) await bumpNav().catch(() => {}); }
  st.navBusy = false; S.sheet && S.sheet.render();
}
const trOf = (N, s) => { if (!s) return s; const v = N && N.tr && N.tr[String(s).normalize('NFKC').trim()]; return v || s; };
const jaHint = (N, s) => { const t = trOf(N, s); return t !== s ? h('span', { class: 'muted small' }, ' ' + s) : null; };
async function navTranslate(a, b, routes){
  const st = [], ln = [];
  for (const r of routes) for (const x of r.secs){ if (x.t === 'p' && x.name !== 'start' && x.name !== 'goal') st.push(x.name); if (x.t === 'm'){ if (x.line) ln.push(x.line); if (x.dest) st.push(x.dest); } }
  return translateNames(st, ln, a);
}
async function ensureNavTranslated(a, b){
  const g = legInfo(a, b); const N = g.L && g.L.nav;
  if (!N || N.tr || !navigator.onLine || ensureNavTranslated.busy) return;
  ensureNavTranslated.busy = true;
  try {
    const tr = await navTranslate(a, b, N.routes); await setLeg(a, b, { nav: { ...N, tr } });
    if (N.chosen != null && g.L.pick && g.L.pick.src === 'navitime') await navChoose(a, b, N.chosen);
  } catch (e){ console.warn(e); }
  ensureNavTranslated.busy = false;
}
async function navChoose(a, b, i){
  const g = legInfo(a, b); const N = g.L.nav; const r = N.routes[i];
  const trains = r.secs.filter(x => x.t === 'm' && x.move !== 'walk');
  const exit = [...r.secs].reverse().find(x => x.t === 'p' && x.gate);
  await setLeg(a, b, { nav: { ...N, chosen: i }, pick: { min: r.min, lines: trains.map(x => trOf(N, x.line)).filter(Boolean).join(' → ') || null, dep: r.dep || null, exit: exit ? translateGate(exit.gate) : null, src: 'navitime' } }, 'Itinéraire retenu');
}
function navLineChips(r, N){
  return r.secs.filter(x => x.t === 'm' && x.move !== 'walk').map(x => h('span', { class: 'line-chip', style: 'background:' + (x.color || '#0F7C8F') }, trOf(N, x.line) || MOVE_FR[x.move] || x.move));
}
function navSteps(r, a, b, N){
  return h('ol', { class: 'nav-steps' }, r.secs.map(x => x.t === 'p'
    ? h('li', { class: 'pt' }, h('b', null, x.name === 'start' ? a.name : x.name === 'goal' ? b.name : trOf(N, x.name)), x.name !== 'start' && x.name !== 'goal' ? jaHint(N, x.name) : null, x.gate ? h('span', { class: 'gate', title: x.gate }, translateGate(x.gate)) : null, x.plat ? h('span', { class: 'muted small' }, ' · quai ' + x.plat) : null)
    : x.move === 'walk'
      ? h('li', { class: 'mv walk' }, 'À pied' + (x.min != null ? ' · ' + x.min + ' min' : '') + (x.dist ? ' · ' + fmtDist(x.dist) : ''))
      : h('li', { class: 'mv', style: '--lc:' + (x.color || '#0F7C8F') },
          h('div', null, h('b', null, trOf(N, x.line) || MOVE_FR[x.move] || x.move), jaHint(N, x.line), x.dest ? ' → direction ' + trOf(N, x.dest) : ''),
          h('div', { class: 'muted small mono' }, [x.from && x.to ? x.from + ' – ' + x.to : '', x.min != null ? x.min + ' min' : '', MOVE_FR[x.move] || ''].filter(Boolean).join(' · ')),
          x.getoff ? h('div', { class: 'small' }, 'Voiture conseillée : ' + (/^\s*\d/.test(String(x.getoff).normalize('NFKC')) ? 'n° ' : '') + String(x.getoff).normalize('NFKC').replace(/号車/g, '').replace(/両目/g, '').replace(/前/g, ' (avant)').replace(/後/g, ' (arrière)').replace(/中/g, ' (milieu)')) : null)));
}
function navSection(a, b, g, st){
  const N = g.L && g.L.nav && g.L.nav.sig === legSig(a, b, []) ? g.L.nav : null;
  if (!st.navTime) st.navTime = (N && N.time) || navDefaultTime(a);
  if (N && !N.tr) setTimeout(() => ensureNavTranslated(a, b), 0);
  const used = navUsage(), q = navQuota();
  return h('div', { class: 'sec' },
    h('div', { class: 'eyebrow' }, 'Itinéraires NAVITIME'),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('label', { class: 'f', style: 'flex-direction:row;align-items:center;gap:8px' }, 'Départ', h('input', { type: 'time', id: 'nav-time', value: st.navTime, style: 'width:auto', onchange: e => { st.navTime = e.target.value || st.navTime; } })),
      h('button', { class: 'btn primary', type: 'button', disabled: st.navBusy ? true : null, onclick: () => navSearch(a, b, st) }, st.navBusy ? 'Recherche…' : N ? 'Relancer' : 'Chercher')),
    h('div', { class: 'muted small' }, used + ' / ' + q + ' requêtes ce mois · horaires indicatifs, à confirmer sur place' + (N ? ' · recherché le ' + fmtDay(isoDay(new Date(N.at))) + ' pour ' + N.time : '')),
    N ? N.routes.map((r, i) => h('div', { class: 'nav-route' + (N.chosen === i ? ' on' : '') },
      h('div', { class: 'spread' }, h('b', { class: 'mono' }, (r.dep || '?') + ' → ' + (r.arr || '?')),
        h('span', { class: 'small' }, [r.min != null ? r.min + ' min' : '', r.transfers != null ? r.transfers + ' corresp.' : '', r.fare != null ? '¥' + r.fare : ''].filter(Boolean).join(' · '))),
      h('div', { class: 'row' }, navLineChips(r, N)),
      (N.chosen === i || st.navOpen === i) ? navSteps(r, a, b, N) : null,
      h('div', { class: 'row' },
        N.chosen === i ? h('span', { class: 'chip solid' }, 'Retenu') : h('button', { class: 'btn', type: 'button', onclick: () => navChoose(a, b, i) }, 'Choisir'),
        N.chosen !== i ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { st.navOpen = st.navOpen === i ? null : i; S.sheet.render(); } }, st.navOpen === i ? 'Masquer le détail' : 'Détail') : null))) : null);
}

const gKey = () => { const c = S.items.get('config'); return (c && c.mapsEmbedKey) || ''; };
function gEmbedUrl(a, b, mode, via){
  const m = { walk: 'walking', transit: 'transit', taxi: 'driving' }[mode] || 'transit';
  let u = 'https://www.google.com/maps/embed/v1/directions?key=' + encodeURIComponent(gKey()) + '&origin=' + a.lat + ',' + a.lng + '&destination=' + b.lat + ',' + b.lng + '&mode=' + m + '&language=fr&region=JP';
  if (m === 'walking' && via && via.length) u += '&waypoints=' + encodeURIComponent(via.slice(0, 20).map(v => v.lat + ',' + v.lng).join('|'));
  return u;
}
function openGmap(a, b, mode, via){
  if (!S.online){ toast('Carte Google disponible en ligne uniquement.'); return; }
  let cur = mode; bumpG('emb');
  openSheet(close => {
    const frame = h('iframe', { class: 'gmap', src: gEmbedUrl(a, b, cur, via), loading: 'lazy', referrerpolicy: 'strict-origin-when-cross-origin', allowfullscreen: true, title: 'Itinéraire Google Maps' });
    const segs = ['transit', 'walk', 'taxi'].map(m => h('button', { class: 'seg' + (m === cur ? ' on' : ''), type: 'button', onclick: e => {
      cur = m; frame.src = gEmbedUrl(a, b, m, via); e.currentTarget.parentNode.querySelectorAll('.seg').forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, MODES[m]));
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Carte Google' },
      sheetHead(a.name + ' → ' + b.name, close),
      h('div', { class: 'sec' }, h('div', { class: 'seg-row', role: 'group', 'aria-label': 'Mode' }, segs), frame,
        h('div', { class: 'row' }, h('a', { class: 'btn', href: legUrlFor(a, b), target: '_blank', rel: 'noopener' }, 'Ouvrir dans l’appli Google Maps')),
        h('div', { class: 'muted small' }, 'Carte et itinéraire fournis par Google. Si la carte reste vide ou affiche une erreur, dis-le à Claude : c’est le test de la disponibilité des transports japonais.')),
      h('div', { style: 'height:10px' }));
  }, true);
}
function nearList(n){
  if (!n) return null;
  const items = [
    ...n.entrances.slice(0, 6).map(e => h('div', { class: 'near' }, h('span', { class: 'mk ent sm' }, e.ref || 'M'), h('span', null, (e.ref ? 'Sortie ' + e.ref : 'Entrée') + (e.name ? ' · ' + e.name : '') + (e.wc ? ' · accès fauteuil' : '')), h('span', { class: 'mono muted' }, fmtDist(e.d)))),
    ...n.stations.slice(0, 3).map(s => h('div', { class: 'near' }, h('span', { class: 'mk st sm' }, '駅'), h('span', null, s.name + (s.alt ? ' (' + s.alt + ')' : '') + (s.op ? ' · ' + s.op : '')), h('span', { class: 'mono muted' }, fmtDist(s.d)))),
    ...n.bus.slice(0, 3).map(s => h('div', { class: 'near' }, h('span', { class: 'mk bus sm' }, 'B'), h('span', null, s.name + (s.alt ? ' (' + s.alt + ')' : '')), h('span', { class: 'mono muted' }, fmtDist(s.d)))),
  ];
  return items.length ? h('div', { class: 'near-list' }, items) : h('div', { class: 'muted small' }, 'Aucune entrée de métro, gare ou arrêt de bus cartographié à proximité.');
}
function poiRow(a, b, g, p){
  const on = g.via.some(v => v.id === p.id);
  return h('div', { class: 'poi' },
    h('div', { style: 'min-width:0' }, h('div', { style: 'font-weight:600;overflow-wrap:anywhere' }, p.name, p.wiki ? h('span', { class: 'muted small' }, ' · W') : null),
      h('div', { class: 'muted small' }, p.cat + ' · ' + fmtDist(p.d) + ' du trajet' + (p.alt ? ' · ' + p.alt : ''))),
    h('div', { class: 'row', style: 'flex-wrap:nowrap' },
      h('button', { class: 'btn' + (on ? '' : ' primary'), type: 'button', onclick: () => togglePoi(a, b, p) }, on ? 'Retirer' : 'Passer par là'),
      h('button', { class: 'btn ghost', type: 'button', title: 'Garder en idée', onclick: () => poiToIdea(p) }, 'Idée')));
}
async function togglePoi(a, b, p){
  const g = legInfo(a, b);
  let via = g.via.some(v => v.id === p.id) ? g.via.filter(v => v.id !== p.id) : [...g.via, { id: p.id, name: p.name, cat: p.cat, lat: p.lat, lng: p.lng, idx: p.idx }];
  via = via.sort((x, y) => (x.idx ?? 0) - (y.idx ?? 0)).slice(0, 8);
  await setLeg(a, b, { via });
  if (!S.online){ toast('Détour enregistré : le trajet sera recalculé en ligne.'); return; }
  try { await computeWalk(a, b); toast(via.length > g.via.length ? 'Détour ajouté · ' + p.name : 'Détour retiré'); }
  catch (e){ toast(errText(e)); }
}
function poiToIdea(p){
  if (places().some(x => x.name === p.name)){ toast('Déjà dans le carnet'); return; }
  save({ id: uid(), type: 'place', name: p.name, kind: /Restaurant/.test(p.cat) ? 'resto' : 'visite', day: null, lat: p.lat, lng: p.lng, coordSource: 'osm', order: nextOrder(null), status: 'planned', note: p.cat + (p.alt ? ' · ' + p.alt : ''), createdBy: meName(), createdAt: new Date().toISOString() }, 'Gardé en idée · ' + p.name);
}
function openPoi(a, b, p){
  openSheet(close => {
    const g = legInfo(a, b); const on = g.via.some(v => v.id === p.id);
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, sheetHead(p.name, close),
      h('div', { class: 'sec' }, h('div', { class: 'muted' }, p.cat + ' · ' + fmtDist(p.d) + ' du trajet' + (p.alt ? ' · ' + p.alt : '')),
        h('div', { class: 'row' },
          h('button', { class: 'btn' + (on ? '' : ' primary'), type: 'button', onclick: async () => { close(); await togglePoi(a, b, p); } }, on ? 'Retirer du trajet' : 'Passer par là'),
          h('button', { class: 'btn', type: 'button', onclick: () => { poiToIdea(p); close(); } }, 'Garder en idée'),
          h('a', { class: 'btn', href: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.name + ' ' + p.lat + ',' + p.lng), target: '_blank', rel: 'noopener' }, 'Google Maps'))),
      h('div', { style: 'height:10px' }));
  });
}
function promenadePrompt(a, b, g){
  const c = shapeCoords(g.route); const step = Math.max(1, Math.floor(c.length / 8));
  const pts = c.filter((_, i) => i % step === 0).slice(0, 10).map(([lng, lat]) => lat.toFixed(4) + ',' + lng.toFixed(4)).join(' ; ');
  return `Je vais à pied de « ${a.name} » à « ${b.name} » (${g.walkMin} min, ${fmtDist(g.route.length)}) en mode promenade, le ${currentDay()}. Tracé approximatif : ${pts}. Propose 3 à 5 arrêts qui valent vraiment le détour à moins de 300 m du trajet (avec pourquoi et le bon moment), et dépose-les comme suggestions dans data/ (status "suggested", day "${currentDay()}").`;
}
async function prepareDayLegs(day){
  if (!S.online){ toast('Connexion requise pour préparer les trajets.'); return; }
  const { route: seq } = daySeq(day); let n = 0, fail = 0;
  const pairs = []; for (let i = 1; i < seq.length; i++) if (hasPos(seq[i - 1]) && hasPos(seq[i])) pairs.push([seq[i - 1], seq[i]]);
  if (!pairs.length){ toast('Aucun trajet calculable : place les étapes sur la carte.'); return; }
  toast('Préparation de ' + pairs.length + ' trajet(s)…');
  for (const [a, b] of pairs){
    const g = legInfo(a, b);
    try {
      if (!g.route && g.straight < 8000) await computeWalk(a, b);
      const g2 = legInfo(a, b);
      if (g2.eff === 'walk' && g2.style === 'promenade' && !(g2.L && g2.L.pois)) await computePois(a, b, 300);
      n++;
    } catch (e){ console.warn(e); fail++; }
    await new Promise(r => setTimeout(r, 1100)); // services publics : on reste raisonnable
  }
  toast(`${n} trajet(s) prêts${fail ? ', ' + fail + ' en échec' : ''}. Ils restent disponibles hors ligne.`);
}

/* ---- Lieu : création / modification ---- */
// Type de lieu déduit de la catégorie OpenStreetMap renvoyée par la recherche.
function kindFromOsm(r){
  const c = r.category || r.class || '', t = r.type || '';
  return kindFromOsmTags({ [c]: t });
}
// v52 : lieux déjà dans le voyage (hôtels, étapes datées, rendez-vous, gares d'un transport), à reprendre pour une nouvelle étape.
// Rangés : hôtel de la nuit, puis étapes du jour choisi, puis le reste du voyage dans l'ordre des dates. Un même lieu n'apparaît qu'une fois.
const COPIED = ['nameJa', 'addressJa', 'phone', 'lieuId', 'tabelogUrl', 'tabelogScore', 'private'];
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
function tripSpots(day){
  const out = [];
  const add = (x, group, when) => {
    if (!x.name) return;
    const k = plain(x.name);
    const same = out.find(o => plain(o.name) === k ? !hasPos(o) || !hasPos(x) || dist(o, x) < 300 : o.kind === 'hotel' && x.kind === 'hotel' && hasPos(o) && hasPos(x) && dist(o, x) < 60);
    if (same){ for (const f of COPIED) if (same[f] == null && x[f] != null) same[f] = x[f]; return; }
    out.push({ ...x, group, when });
  };
  const fromBooking = b => { const p = live(b.placeId), a = addrInfo(p, b), pos = hasPos(p) ? p : b;
    return { name: b.title, kind: KINDS[b.kind] ? b.kind : 'autre', city: a.city, address: a.address, nameJa: a.nameJa, addressJa: a.addressJa, phone: a.phone,
      lat: num(pos.lat), lng: num(pos.lng), coordSource: hasPos(pos) ? pos.coordSource || 'estime' : null, mapsUrl: (p && p.mapsUrl) || null, googlePlaceId: (p && p.googlePlaceId) || null,
      lieuId: (p && p.lieuId) || null, private: b.private || (p && p.private) || null }; };
  const steps = d => placesOf(d).filter(p => p.status !== 'suggested').forEach(p => {
    const t = TJ && safe(() => TJ.of(p), 'trajet'), g = d === day ? 'Étapes de cette journée' : 'Ailleurs dans le voyage';
    if (t) [t.a, t.b].forEach(q => add({ name: q.name, kind: 'transport', lat: q.lat, lng: q.lng, coordSource: 'carte', googlePlaceId: q.googlePlaceId || null,
      mapsUrl: 'https://www.google.com/maps/search/?api=1&query=' + q.lat + ',' + q.lng + (q.googlePlaceId ? '&query_place_id=' + encodeURIComponent(q.googlePlaceId) : '') }, g, d));
    else add(p, g, d);
  });
  const stays = hotelStays().sort((x, y) => x.from.localeCompare(y.from));
  if (day) stays.filter(s => s.from <= day && day <= s.to).forEach(s => add(fromBooking(s.b), 'Hôtel de cette journée', s.from));
  const days = tripDays(), rdv = d => bookingsOf(d).filter(inRoute).forEach(b => add(fromBooking(b), d === day ? 'Étapes de cette journée' : 'Ailleurs dans le voyage', d));
  if (day){ steps(day); rdv(day); }
  stays.forEach(s => add(fromBooking(s.b), 'Autres hôtels', s.from));
  days.filter(d => d !== day).forEach(d => { steps(d); rdv(d); });
  return out;
}
function openPlaceForm(init){
  // l'état du formulaire est gardé ici : il survit aux rafraîchissements de la fiche
  // init.asLieu : même formulaire (recherche Google / OpenStreetMap, carte, lien) pour repérer un lieu de la bibliothèque
  const asLieu = !!init.asLieu;
  const st = { results: null, searching: false, picked: null, dups: null, dupOk: false, from: 'search', copy: null, q: '',
    v: { name: init.name || '', kind: init.kind || (asLieu ? 'vue' : 'visite'), day: init.day || '', time: '', city: '', address: '', link: '', note: '',
      source: init.source || '', by: init.by || meName(), lived: init.lived || '', livedDate: init.livedDate || todayIso(), suggest: !!init.suggest },
    coords: num(init.lat) != null ? { lat: init.lat, lng: init.lng, coordSource: init.coordSource || 'carte' } : null };
  const bind = k => ({ id: 'pf-' + k, name: k, value: st.v[k], oninput: e => { st.v[k] = e.target.value; }, onchange: e => { st.v[k] = e.target.value; } });
  st.session = uid() + uid();
  const biasPoint = () => { const d = init.day || currentDay(); const ps = d ? daySeq(d).seq.filter(hasPos) : []; const p = ps[ps.length - 1] || places().find(hasPos) || hotelStays().map(hotelAnchor).find(hasPos); return p ? { lat: p.lat, lng: p.lng } : { lat: 35.68, lng: 139.76 }; };
  // reprendre un lieu du voyage : une nouvelle étape, avec sa position, son adresse et son lien ; l'étape d'origine ne change pas
  const pickSpot = x => {
    st.copy = x; st.results = null; st.picked = null; st.v.link = '';
    st.coords = hasPos(x) ? { lat: x.lat, lng: x.lng, coordSource: x.coordSource || 'carte' } : null;
    Object.assign(st.v, { name: x.name, kind: KINDS[x.kind] ? x.kind : 'visite', city: x.city || '', address: x.address || '' });
    st.gid = x.googlePlaceId || null; st.mapsUrl = x.mapsUrl || null;
    document.activeElement && document.activeElement.blur(); S.sheet.render();
    const sh = document.querySelector('#sheetRoot .sheet'); if (sh) sh.scrollTop = 0;
  };
  const spotList = () => {
    const words = plain(st.q).split(/\s+/).filter(Boolean);
    const l = tripSpots(st.v.day || null).filter(x => { const t = plain([x.name, x.nameJa, x.city, x.address, KINDS[x.kind]].join(' ')); return words.every(w => t.includes(w)); });
    if (!l.length) return [h('div', { class: 'muted small', style: 'padding:8px 10px' }, 'Aucun lieu du voyage ne correspond.')];
    let g = null; return l.flatMap(x => { const head = x.group !== g ? h('div', { class: 'eyebrow spot-g' }, g = x.group) : null;
      return [head, h('button', { type: 'button', onclick: () => pickSpot(x) }, h('strong', null, x.name), h('span', { class: 'chip', style: 'margin-left:6px' }, KINDS[x.kind] || 'Autre'),
        h('div', { class: 'muted small' }, [x.when && x.when !== st.v.day ? fmtDay(x.when) : '', x.city || x.address || ''].filter(Boolean).join(' · ')))].filter(Boolean); });
  };
  const pickGoogle = async r => {
    st.copy = null; st.from = 'search'; st.searching = true; S.sheet.render();
    try {
      bumpG('det'); const d = await googlePlace(gKey(), r.id, st.session);
      st.coords = { lat: +(+d.lat).toFixed(6), lng: +(+d.lng).toFixed(6), coordSource: 'google' };
      st.v.name = d.name || r.name; st.v.city = d.city || st.v.city; st.v.address = d.address; st.v.kind = kindFromGoogle(d.types.length ? d.types : r.types);
      st.gid = d.id; st.mapsUrl = d.mapsUrl; st.picked = d; st.results = null; st.session = uid() + uid();
    } catch (e){ toast('Détails du lieu indisponibles : ' + e.message); }
    st.searching = false; S.sheet && S.sheet.render();
  };
  const pick = r => {
    if (r.src === 'g') return pickGoogle(r);
    r = r.raw; st.gid = null; st.mapsUrl = null; st.copy = null; st.from = 'search';
    const a = r.address || {};
    st.coords = { lat: +(+r.lat).toFixed(6), lng: +(+r.lon).toFixed(6), coordSource: 'osm' };
    st.v.name = r.name || r.display_name.split(',')[0];
    st.v.city = a.city || a.town || a.village || a.city_district || a.suburb || a.county || st.v.city;
    st.v.address = r.display_name;
    st.v.kind = kindFromOsm(r);
    st.picked = r; st.results = null; S.sheet.render();
  };
  async function search(){
    const q = st.v.name.trim(); if (!q) return;
    st.searching = true; st.results = null; S.sheet.render();
    st.engine = 'osm'; st.gErr = null; st.results = [];
    // 1. Google (si une clé est enregistrée) ; la raison d'un refus est affichée sous les résultats.
    if (!gKey()) st.gErr = 'pas de clé Google enregistrée dans les réglages';
    else {
      try { bumpG('ac'); st.results = await googleAutocomplete(gKey(), q, biasPoint(), st.session); st.engine = 'google'; }
      catch (e){
        console.warn('Tabi Places', e);
        st.gErr = e.status === 403 ? 'clé refusée : ajoute « Places API (New) » aux API autorisées de la clé'
          : e.status === 429 ? 'quota du jour atteint' : e.status === 400 ? 'requête refusée (' + e.message + ')' : e.message;
      }
    }
    // 2. Sans résultat Google : OpenStreetMap (Nominatim, puis Photon, plus tolérant sur l'orthographe).
    if (!st.results.length){
      const qs = [...new Set([q, q.replace(/[-‐‑–]/g, ' ').replace(/\s+/g, ' ')])];
      try {
        for (const qq of qs){
          const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&namedetails=1&limit=6&accept-language=fr,en,ja&q=' + encodeURIComponent(qq));
          const l = r.ok ? await r.json() : [];
          if (l.length){ st.results = l.map(x => ({ src: 'osm', name: x.name || x.display_name.split(',')[0], sub: x.display_name, kind: kindFromOsm(x), raw: x })); st.engine = st.engine === 'google' ? 'google+osm' : 'osm'; break; }
        }
        if (!st.results.length){
          const b = biasPoint();
          const r = await fetch('https://photon.komoot.io/api/?limit=6&lang=en&lat=' + b.lat + '&lon=' + b.lng + '&q=' + encodeURIComponent(qs[qs.length - 1]));
          const j = r.ok ? await r.json() : {};
          st.results = (j.features || []).map(f => { const P = f.properties || {}; const c = f.geometry && f.geometry.coordinates || [];
            const parts = [P.name, P.street && (P.housenumber ? P.housenumber + ' ' : '') + P.street, P.district, P.city || P.town || P.village, P.state, P.country].filter(Boolean);
            const raw = { lat: c[1], lon: c[0], name: P.name || '', display_name: parts.join(', '), class: P.osm_key, type: P.osm_value,
              address: { city: P.city || P.town || P.village || P.district || P.county || '' } };
            return { src: 'osm', name: raw.name || parts[0] || q, sub: raw.display_name, kind: kindFromOsm(raw), raw };
          }).filter(r => r.raw.lat != null);
          if (st.results.length) st.engine = 'photon';
        }
      } catch { toast('Recherche OpenStreetMap indisponible (réseau).'); }
    }
    st.searching = false; S.sheet && S.sheet.render();
  }
  const canCopy = !asLieu && !st.coords && !init.name && tripSpots(null).length > 0;
  openSheet(close => {
    const listing = canCopy && st.from === 'trip' && !st.copy;
    const f = h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault();
      if (listing){ toast('Choisis un lieu dans la liste.'); return; }
      const v = st.v; const name = v.name.trim();
      if (!name){ toast('Donne un nom au lieu.'); return; }
      const c = parseCoords(v.link.trim());
      const coords = c ? { lat: c.lat, lng: c.lng, coordSource: /^https?:/.test(v.link.trim()) ? 'lien' : 'saisie' } : st.coords;
      if (asLieu){
        // doublon : un lieu de la bibliothèque à moins de 50 m est proposé avant d'en créer un nouveau
        if (!st.dupOk){ st.dups = L.dupsAt(coords); if (st.dups.length){ document.activeElement && document.activeElement.blur(); S.sheet.render(); return; } }
        document.activeElement && document.activeElement.blur();
        const mapsUrl = /^https?:\/\//.test(v.link.trim()) ? v.link.trim() : (st.mapsUrl || null);
        const l = await L.createFromForm({ ...v, name, lived: v.lived === '1', city: v.city.trim(), address: v.address.trim(), note: v.note.trim(), source: v.source.trim(), by: v.by.trim() }, coords, { gid: st.gid || null, mapsUrl });
        close(); L.openLieu(l.id); return;
      }
      const day = v.day || null;
      document.activeElement && document.activeElement.blur();
      const extra = {}; if (st.copy && !c) for (const f of COPIED) if (st.copy[f] != null) extra[f] = st.copy[f];
      await save({ id: uid(), type: 'place', ...extra, name, kind: v.kind || 'visite', day, time: v.time || null,
        city: v.city.trim() || null, address: v.address.trim() || null,
        lat: coords ? coords.lat : null, lng: coords ? coords.lng : null, coordSource: coords ? coords.coordSource : null,
        mapsUrl: /^https?:\/\//.test(v.link.trim()) ? v.link.trim() : (st.mapsUrl || null), googlePlaceId: st.gid || null, order: v.suggest ? null : nextOrder(day, v.time || null), status: v.suggest ? 'suggested' : 'planned', addedDuring: v.suggest ? null : duringTrip(day),
        ...(v.suggest ? { suggestedBy: meName(), suggestedAt: new Date().toISOString() } : {}),
        note: v.note.trim() || null, createdBy: meName(), createdAt: new Date().toISOString() },
        v.suggest ? 'Suggestion envoyée · ' + name : day ? 'Ajouté au ' + fmtDay(day) + ' · ' + name : 'Ajouté aux idées · ' + name);
      close();
      if (day && !v.suggest){ S.day = day; M.sig = ''; refreshDayLegs(day); }
    } },
      canCopy ? h('div', { class: 'seg-row', role: 'group', 'aria-label': 'Où prendre le lieu' }, [['search', 'Chercher'], ['trip', 'Déjà dans le voyage']].map(([k, t]) =>
        h('button', { class: 'seg' + (st.from === k ? ' on' : ''), type: 'button', 'aria-pressed': String(st.from === k), onclick: () => { st.from = k; st.results = null; document.activeElement && document.activeElement.blur(); S.sheet.render(); } }, t))) : null,
      listing ? h('label', { class: 'f' }, 'Lieu du voyage', h('input', { type: 'search', id: 'pf-q', placeholder: 'Filtrer : hôtel, gare, nom…', autocomplete: 'off', value: st.q,
        onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); }, oninput: e => { st.q = e.target.value; const b = e.target.form.querySelector('.spots'); if (b) b.replaceChildren(...spotList()); } })) : null,
      listing ? h('div', { class: 'results spots' }, spotList()) : null,
      listing ? null : h('label', { class: 'f' }, 'Nom ou adresse du lieu', h('div', { class: 'row', style: 'flex-wrap:nowrap' },
        h('input', { type: 'text', required: true, placeholder: 'Ex. Fushimi Inari Taisha', autocomplete: 'off', ...bind('name'),
          onkeydown: e => { if (e.key === 'Enter' && !st.coords){ e.preventDefault(); search(); } } }),
        h('button', { class: 'btn', type: 'button', disabled: !S.online ? true : null, onclick: search }, 'Chercher'))),
      st.copy ? h('div', { class: 'banner' }, '✓ Repris du voyage', st.v.address ? ' · ' + st.v.address.slice(0, 110) : '',
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { st.copy = null; st.coords = null; st.gid = null; st.mapsUrl = null; Object.assign(st.v, { name: '', address: '', city: '', kind: 'visite' }); st.from = 'trip'; S.sheet.render(); } }, 'Changer')) : null,
      st.searching ? h('div', { class: 'row muted small' }, h('span', { class: 'spin' }), 'Recherche…') : null,
      st.results ? (st.results.length ? h('div', { class: 'results' }, st.results.map(r => h('button', { type: 'button', onclick: () => pick(r) },
          h('strong', null, r.name), h('span', { class: 'chip', style: 'margin-left:6px' }, KINDS[r.src === 'g' ? kindFromGoogle(r.types) : r.kind]), h('div', { class: 'muted small' }, r.sub))),
          h('div', { class: 'muted small', style: 'padding:4px 10px;text-align:right' }, { google: 'Résultats Google', 'google+osm': 'Rien chez Google · résultats OpenStreetMap', osm: 'Résultats OpenStreetMap', photon: 'Résultats OpenStreetMap (Photon)' }[st.engine] || ''))
        : h('div', { class: 'muted small' }, 'Aucun résultat. Essaie le nom en anglais ou en japonais, colle un lien Google Maps, ou place le lieu sur la carte.')) : null,
      st.results && st.gErr ? h('div', { class: 'small warn-t' }, 'Recherche Google indisponible : ' + st.gErr + '.') : null,
      st.copy || listing ? null : st.coords ? h('div', { class: 'banner' }, '✓ Position trouvée', st.picked ? ' · ' + st.v.address.slice(0, 110) : ' (' + st.coords.lat.toFixed(5) + ', ' + st.coords.lng.toFixed(5) + ')',
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { st.coords = null; st.picked = null; S.sheet.render(); } }, 'Effacer'))
        : h('div', { class: 'muted small' }, 'Cherche le lieu pour remplir automatiquement sa position, sa ville et son type.'),
      h('div', { class: 'grid2' },
        h('label', { class: 'f' }, asLieu ? 'Catégorie' : 'Type', h('select', bind('kind'), Object.entries(KINDS).map(([k, l]) => h('option', { value: k, selected: k === st.v.kind ? true : null }, l)))),
        asLieu ? h('label', { class: 'f' }, 'Statut', h('select', { ...bind('lived'), onchange: e => { st.v.lived = e.target.value; S.sheet.render(); } },
            h('option', { value: '', selected: !st.v.lived ? true : null }, 'Repéré (à voir)'), h('option', { value: '1', selected: st.v.lived ? true : null }, 'Vécu (j’y suis allé)')))
          : h('label', { class: 'f' }, 'Quand', h('select', { ...bind('day'), onchange: e => { st.v.day = e.target.value; if (listing){ e.target.blur(); S.sheet.render(); } } }, h('option', { value: '', selected: !st.v.day ? true : null }, 'Idée (sans date)'), tripDays().map(d => h('option', { value: d, selected: d === st.v.day ? true : null }, 'J' + (dayIdx(d) + 1) + ' · ' + fmtDay(d)))))),
      h('div', { class: 'grid2' },
        asLieu ? (st.v.lived ? h('label', { class: 'f' }, 'Date de la visite', h('input', { type: 'date', ...bind('livedDate') })) : h('label', { class: 'f' }, 'Ajouté par', h('input', { type: 'text', list: 'pf-names', ...bind('by') }), h('datalist', { id: 'pf-names' }, [...new Set([meName(), ...all('lieu').map(x => x.by)].filter(Boolean))].map(n => h('option', { value: n })))))
          : h('label', { class: 'f' }, 'Heure (facultatif)', h('input', { type: 'time', ...bind('time') })),
        h('label', { class: 'f' }, 'Ville / quartier', h('input', { type: 'text', placeholder: 'Kyoto', ...bind('city') }))),
      st.copy && st.v.day ? h('div', { class: 'muted small' }, 'Sans heure, l’étape se range en fin de journée ; tu peux ensuite la glisser à sa place.') : null,
      st.v.address ? h('label', { class: 'f' }, 'Adresse', h('input', { type: 'text', ...bind('address') })) : null,
      h('label', { class: 'f' }, 'Lien Google Maps ou coordonnées (facultatif)', h('input', { type: 'text', placeholder: 'Lien « Partager » de Google Maps', ...bind('link') })),
      asLieu ? h('label', { class: 'f' }, 'Source de l’idée (facultatif)', h('input', { type: 'text', placeholder: 'Lien Instagram, site, livre…', ...bind('source') })) : null,
      h('label', { class: 'f' }, 'Note (facultatif)', h('input', { type: 'text', placeholder: asLieu ? 'Pourquoi s’y arrêter, meilleur moment…' : 'Pourquoi y aller, horaires…', ...bind('note') })),
      !asLieu ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'pf-suggest', checked: st.v.suggest ? true : null, onchange: e => { st.v.suggest = e.target.checked; const sb = e.target.form && e.target.form.querySelector('button[type=submit]'); if (sb) sb.textContent = st.v.suggest ? 'Suggérer' : 'Ajouter'; } }),
        h('span', null, 'Le suggérer aux autres', h('span', { class: 'muted small' }, ' : il n’entre pas dans le programme, les autres choisissent de l’ajouter, de le garder en idée ou de l’ignorer.'))) : null,
      asLieu && st.dups && st.dups.length ? h('div', { class: 'banner warn' }, h('div', null, 'Déjà dans ta bibliothèque à moins de 50 m :'),
        st.dups.map(({ l, d }) => h('div', { class: 'row', style: 'margin-top:6px' }, h('b', null, l.name), h('span', { class: 'muted small' }, fmtDist(d)),
          h('button', { class: 'btn small', type: 'button', onclick: async () => { if (st.v.lived) await L.createVisite(l.id, { date: st.v.livedDate || todayIso() }); close(); L.openLieu(l.id); } }, st.v.lived ? 'Ajouter une visite à ce lieu' : 'Ouvrir ce lieu'))),
        h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { st.dupOk = true; f.requestSubmit(); } }, 'Créer quand même un nouveau lieu'))) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, asLieu ? 'Ajouter à la bibliothèque' : st.v.suggest ? 'Suggérer' : 'Ajouter'),
        h('button', { class: 'btn', type: 'button', onclick: () => { const v = st.v; startPlacing('Touche la carte pour placer le lieu', c => openPlaceForm({ ...init, name: v.name, kind: v.kind, day: v.day || null, suggest: v.suggest, source: v.source, by: v.by, lived: v.lived, livedDate: v.livedDate, lat: c.lat, lng: c.lng, coordSource: 'carte' })); } }, 'Placer sur la carte')));
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, sheetHead(asLieu ? 'Repérer un lieu' : 'Nouveau lieu', close), f);
  });
}

/* ---- Lieu : fiche ---- */
/* ---- « Je suis ici » : pointer l'endroit où l'on se trouve, puis l'associer à un lieu connu ---- */
function hereNow(){
  if (!('geolocation' in navigator)){ toast('Ce navigateur ne donne pas la position.'); return; }
  toast('Recherche de ta position…');
  navigator.geolocation.getCurrentPosition(async pos => {
    const at = new Date().toISOString(); const c = pos.coords;
    const ds = tripDays(); const day = ds.includes(todayIso()) ? todayIso() : currentDay();
    const pin = { lat: +c.latitude.toFixed(6), lng: +c.longitude.toFixed(6), acc: Math.round(c.accuracy || 0), at };
    // place le point juste après le dernier lieu déjà tamponné de la journée
    const list = placesOf(day); let k = -1; list.forEach((x, i) => { if (x.status === 'visited') k = i; });
    const id = uid();
    await save({ id, type: 'place', name: 'Arrêt de ' + fmtTime(at), kind: 'visite', day, time: fmtTime(at), lat: pin.lat, lng: pin.lng, coordSource: 'gps', pin,
      status: 'visited', visitedAt: at, visitedBy: meName(), addedDuring: true, toIdentify: true, order: 0, createdBy: meName(), createdAt: at }, '📍 Point enregistré · ' + fmtTime(at));
    const ids = list.map(x => x.id); ids.splice(k + 1, 0, id);
    for (let n = 0; n < ids.length; n++){ const x = S.items.get(ids[n]); if (x && x.order !== n + 1) await save({ id: x.id, order: n + 1 }); }
    M.sig = ''; renderAll();
    openIdentify(id);
  }, e => toast(e.code === 1 ? 'Position refusée : autorise la localisation pour Tabi dans les réglages du téléphone.' : 'Position introuvable pour l’instant, réessaie à découvert.'),
  { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
}
function openIdentify(id){
  const st = { loading: true, list: [], src: '', err: null, name: '' };
  const p0 = live(id); if (!p0) return;
  const at = p0.pin || { lat: p0.lat, lng: p0.lng, acc: 0 };
  const radius = Math.max(40, Math.min(150, Math.round((at.acc || 30) * 1.5)));
  (async () => {
    if (!S.online){ st.loading = false; st.err = 'Hors ligne : le point est enregistré, tu pourras l’identifier plus tard depuis sa fiche.'; S.sheet && S.sheet.render(); return; }
    if (gKey()){
      try { bumpG('near'); st.list = await googleNearby(gKey(), at, radius); st.src = 'Google'; }
      catch (e){ console.warn('Tabi nearby', e); st.err = e.status === 403 ? 'Google refuse la recherche à proximité (clé) : OpenStreetMap utilisé.' : null; }
    }
    if (!st.list.length){
      try { st.list = await osmNearby(at, radius); st.src = 'OpenStreetMap'; } catch (e){ if (!st.err) st.err = 'Recherche des lieux proches indisponible pour l’instant.'; }
    }
    st.loading = false; S.sheet && S.sheet.render();
  })();
  const choose = async r => {
    await save({ id, name: r.name, kind: r.kind || 'visite', address: r.address || null, city: r.city || null, lat: r.lat, lng: r.lng,
      coordSource: r.src === 'google' ? 'google' : 'osm', googlePlaceId: r.gid || null, mapsUrl: r.mapsUrl || null, toIdentify: false, identifiedAt: new Date().toISOString() }, 'Associé à ' + r.name);
    S.sheet && S.sheet.close();
  };
  openSheet(close => {
    const p = live(id); if (!p) return null;
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Où es-tu ?' },
      sheetHead('Où es-tu ?', close),
      h('div', { class: 'sec' },
        h('div', { class: 'small' }, 'Point enregistré à ' + fmtTime(at.at || p.createdAt) + (at.acc ? ' · précision ± ' + at.acc + ' m' : '') + '. Choisis le lieu correspondant pour retrouver plus tard ce que tu as fait.'),
        st.loading ? h('div', { class: 'row muted small' }, h('span', { class: 'spin' }), 'Lieux connus dans un rayon de ' + radius + ' m…') : null,
        st.err ? h('div', { class: 'small warn-t' }, st.err) : null,
        !st.loading && st.list.length ? h('div', { class: 'results' }, st.list.map(r => h('button', { type: 'button', onclick: () => choose(r) },
          h('strong', null, r.name), h('span', { class: 'chip k-' + r.kind, style: 'margin-left:6px' }, KINDS[r.kind] || 'Visite'),
          h('div', { class: 'muted small' }, (r.d != null ? r.d + ' m' : '') + (r.address ? ' · ' + r.address : ''))))) : null,
        !st.loading && st.list.length ? h('div', { class: 'muted small', style: 'text-align:right' }, 'Résultats ' + st.src) : null,
        !st.loading && !st.list.length && !st.err ? h('div', { class: 'muted small' }, 'Aucun lieu connu ici.') : null),
      h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Ou nomme-le toi-même'),
        h('form', { class: 'row', style: 'flex-wrap:nowrap', onsubmit: async e => { e.preventDefault(); const v = e.currentTarget.querySelector('input').value.trim(); if (!v) return;
            const k = e.currentTarget.querySelector('select').value;
            await save({ id, name: v, kind: k, toIdentify: false }, 'Nommé · ' + v); close(); } },
          h('input', { type: 'text', placeholder: 'Ex. petite rue des lanternes', style: 'flex:1', value: p.toIdentify ? '' : p.name }),
          h('select', { 'aria-label': 'Catégorie', style: 'width:auto;max-width:120px' }, Object.entries(KINDS).map(([k, l]) => h('option', { value: k, selected: k === p.kind ? true : null }, l))),
          h('button', { class: 'btn', type: 'submit' }, 'OK'))),
      h('div', { class: 'sec' }, h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Plus tard'),
        h('span', { class: 'muted small' }, 'Le point reste dans la journée, marqué « À identifier ».'))),
      h('div', { style: 'height:8px' }));
  });
}
function openPlace(id, opts){
  // v33 : le menu « Modifier » reste ouvert quand la fiche se redessine (confirmation de suppression, synchro)
  let confirmDel = false, editOpen = !!(opts && opts.edit);
  openSheet(close => {
    const p = live(id); if (!p) return null;
    const notes = notesOf('placeId', id), photos = mediaOf('placeId', id, 'photo'), linked = bookings().filter(b => b.placeId === id);
    const list = placesOf(p.day || null); const pos = list.findIndex(x => x.id === id);
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.name },
      sheetHead(p.name, close),
      p.status === 'suggested' ? h('div', { class: 'sec sugg' },
        h('div', { class: 'eyebrow' }, (mySugg(p) ? 'Ta suggestion · en attente' : 'Suggestion de ' + suggBy(p)) + (p.day ? ' · pour le ' + fmtDay(p.day) : ' · sans date')),
        suggActions(p, currentDay(), close)) : null,
      h('div', { class: 'sec' },
        h('div', { class: 'row' }, kindChip(p.kind), h('span', { class: 'chip' }, p.day ? fmtDay(p.day) : 'Idée'), FR.stateChip(p), p.private ? h('span', { class: 'chip' }, 'Privé') : null,
          p.status === 'visited' ? h('span', { class: 'chip solid' }, 'Visité' + (p.visitedAt ? ' · ' + fmtDay(isoDay(new Date(p.visitedAt))) + ' ' + fmtTime(p.visitedAt) : '') + (p.visitedBy ? ' · ' + p.visitedBy : '')) : null,
          p.addedDuring ? h('span', { class: 'chip warn' }, 'Ajouté en route') : null),
        p.pin ? h('div', { class: 'muted small' }, '📍 Pointé sur place le ' + fmtDay(isoDay(new Date(p.pin.at))) + ' à ' + fmtTime(p.pin.at) + (p.pin.acc ? ' · précision ± ' + Math.round(p.pin.acc) + ' m' : '')) : null,
        p.pin ? h('div', null, h('button', { class: 'btn' + (p.toIdentify ? ' primary' : ''), type: 'button', onclick: () => { close(); openIdentify(id); } }, p.toIdentify ? 'Identifier ce lieu' : 'Changer le lieu associé')) : null,
        p.note ? h('div', { class: 'muted' }, rich(p.note)) : null,
        isNewYear(p.day) && NY_KINDS.has(p.kind) && !linked.length ? h('div', { class: 'banner warn small' }, 'Nouvel An : beaucoup de lieux ferment ou réduisent leurs horaires du 29/12 au 3/01. Vérifie avant d’y aller.') : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn' + (p.status === 'visited' ? '' : ' primary'), type: 'button', onclick: () => toggleVisit(p) }, p.status === 'visited' ? 'Retirer le tampon' : 'Tamponner : visité'),
          p.status === 'visited' ? h('button', { class: 'btn', type: 'button', onclick: () => askStampTime(id) }, 'Modifier l’heure du tampon') : null,
          p.status !== 'visited' ? h('button', { class: 'btn', type: 'button', onclick: () => save({ id, status: p.status === 'skipped' ? 'planned' : 'skipped' }) }, p.status === 'skipped' ? 'Remettre au programme' : 'Pas fait') : null,
          h('a', { class: 'btn', href: placeUrl(p), target: '_blank', rel: 'noopener' }, trk(p) ? 'Google Maps : départ' : 'Google Maps'),
          bookingLink(p, linked.some(b => !b.cancelled)),
          addrButton(addrInfo(p, linked[0])),
          AP ? safe(() => AP.button({ placeId: id, bookingId: linked[0] && linked[0].id }), 'appel') : null,
          p.status !== 'suggested' ? YM.button({ placeId: id }) : null,
          p.kind === 'resto' || p.kind === 'cafe' || p.tabelogUrl ? h('a', { class: 'btn', href: tabelogUrl(p), target: '_blank', rel: 'noopener' }, 'Tabelog' + (p.tabelogScore ? ' · ' + p.tabelogScore : '')) : null,
          num(p.lat) != null && M.eng ? h('button', { class: 'btn', type: 'button', onclick: () => { if (trk(p)) return trk(p).show(p, close); close(); if (S.view !== 'jour'){ S.view = 'jour'; renderAll(); } M.eng && M.eng.fly(p, 16); M.el.scrollIntoView({ block: 'center' }); } }, 'Voir sur la carte') : null),
        safe(() => nearBox('place:' + id, p, linked[0]), 'proximite')),
      TJ && (trk(p) === TJ || (p.kind === 'transport' && !trk(p))) ? safe(() => TJ.section(p, close), 'trajet') : PC ? safe(() => PC.section(p, close), 'parcours') : null,
      PR && p.status !== 'suggested' ? safe(() => PR.section({ placeId: id }), 'pratique') : null,
      h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Photos'),
        photos.length ? thumbs(photos) : h('span', { class: 'muted' }, 'Pas encore de photo.'),
        uploadButton('Ajouter des photos', 'image/*', { role: 'photo', placeId: id, day: p.day || null }, true)),
      h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Notes et impressions'),
        notes.map(noteEl), noteForm({ placeId: id, day: p.day || null })),
      linked.length ? h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Réservations liées'), linked.map(b => h('button', { class: 'doc', type: 'button', onclick: () => openBooking(b.id) }, h('span', null, b.title + (b.time ? ' · ' + b.time : ''))))) : null,
      p.status !== 'suggested' ? L.placeSection(p, close) : null,
      h('details', { class: 'sec', open: editOpen ? true : null, ontoggle: e => { editOpen = e.currentTarget.open; } }, h('summary', { class: 'eyebrow', style: 'cursor:pointer;padding-block:4px' }, 'Modifier'),
        (() => { const f = h('form', { class: 'form', style: 'padding:0', onsubmit: async e => {
          e.preventDefault(); const fd = new FormData(f); const link = String(fd.get('link') || '').trim(); const c = parseCoords(link);
          const upd = { id, name: String(fd.get('name')).trim() || p.name, kind: fd.get('kind'), time: fd.get('time') || null, city: String(fd.get('city') || '').trim() || null, address: String(fd.get('address') || '').trim() || null, note: String(fd.get('note') || '').trim() || null,
            nameJa: String(fd.get('nameJa') || '').trim() || null, addressJa: String(fd.get('addressJa') || '').trim() || null, phone: String(fd.get('phone') || '').trim() || null };
          if (fd.has('tabelogUrl')){ upd.tabelogUrl = String(fd.get('tabelogUrl') || '').trim() || null; upd.tabelogScore = String(fd.get('tabelogScore') || '').trim().replace('.', ',') || null; }
          if (link !== (p.mapsUrl || '')){ upd.mapsUrl = /^https?:\/\//.test(link) ? link : null; if (c){ upd.lat = c.lat; upd.lng = c.lng; upd.coordSource = /^https?:/.test(link) ? 'lien' : 'saisie'; } }
          if (fd.has('booking')) Object.assign(upd, FR.readPlaceFields(fd));
          const nd = fd.get('day') || null; if (nd !== (p.day || null)){ upd.day = nd; upd.order = nextOrder(nd, upd.time, id); }
          document.activeElement && document.activeElement.blur();
          await save(upd, 'Enregistré');
          if (link && !c && /^https?:/.test(link)) toast('Lien enregistré. Lien court : position non lue, utilise « Placer sur la carte ».');
        } },
          h('label', { class: 'f' }, 'Nom', h('input', { type: 'text', name: 'name', id: 'pe-name', value: p.name })),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Type', h('select', { name: 'kind', id: 'pe-kind' }, Object.entries(KINDS).map(([v, l]) => h('option', { value: v, selected: v === p.kind ? true : null }, l)))),
            h('label', { class: 'f' }, 'Jour', h('select', { name: 'day', id: 'pe-day' }, h('option', { value: '' }, 'Idée (sans date)'), tripDays().map(d => h('option', { value: d, selected: d === p.day ? true : null }, fmtDay(d)))))),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Heure', h('input', { type: 'time', name: 'time', id: 'pe-time', value: p.time || '' })),
            h('label', { class: 'f' }, 'Ville / quartier', h('input', { type: 'text', name: 'city', id: 'pe-city', value: p.city || '' }))),
          h('label', { class: 'f' }, 'Adresse', h('input', { type: 'text', name: 'address', id: 'pe-address', value: p.address || '' })),
          h('label', { class: 'f' }, 'Adresse en japonais (pour la carte à montrer)', h('input', { type: 'text', name: 'addressJa', id: 'pe-addrja', lang: 'ja', value: p.addressJa || '', placeholder: '〒… 都道府県 市区町村 番地' })),
          h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Nom en japonais', h('input', { type: 'text', name: 'nameJa', id: 'pe-nameja', lang: 'ja', value: p.nameJa || '' })),
            h('label', { class: 'f' }, 'Téléphone', h('input', { type: 'tel', name: 'phone', id: 'pe-phone', value: p.phone || '' }))),
          h('label', { class: 'f' }, 'Note', h('input', { type: 'text', name: 'note', id: 'pe-note', value: p.note || '' })),
          p.kind === 'resto' || p.kind === 'cafe' || p.tabelogUrl ? h('div', { class: 'grid2' },
            h('label', { class: 'f' }, 'Lien Tabelog', h('input', { type: 'url', name: 'tabelogUrl', id: 'pe-tbl', value: p.tabelogUrl || '', placeholder: 'https://tabelog.com/…' })),
            h('label', { class: 'f' }, 'Note Tabelog', h('input', { type: 'text', name: 'tabelogScore', id: 'pe-tbs', inputmode: 'decimal', value: p.tabelogScore || '', placeholder: '3,65' }))) : null,
          h('label', { class: 'f' }, 'Lien Google Maps ou coordonnées', h('input', { type: 'text', name: 'link', id: 'pe-link', value: p.mapsUrl || '' })),
          p.status !== 'suggested' ? FR.placeFields(p) : null,
          h('div', { class: 'muted small' }, num(p.lat) != null ? `Position ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} · source : ${({ lien: 'lien Google Maps', saisie: 'saisie', carte: 'placé sur la carte', osm: 'OpenStreetMap', estime: 'estimation' })[p.coordSource] || '?'}` : 'Pas de position.'),
          h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Enregistrer'),
            h('button', { class: 'btn', type: 'button', onclick: () => startPlacing('Touche la carte pour repositionner « ' + p.name + ' »', c => save({ id, lat: c.lat, lng: c.lng, coordSource: 'carte' }, 'Position enregistrée')) }, 'Placer sur la carte'),
            pos > 0 ? h('button', { class: 'btn', type: 'button', onclick: () => moveInList(list, pos, pos - 1, () => openPlace(id, { edit: true })) }, 'Monter') : null,
            pos >= 0 && pos < list.length - 1 ? h('button', { class: 'btn', type: 'button', onclick: () => moveInList(list, pos, pos + 1, () => openPlace(id, { edit: true })) }, 'Descendre') : null),
          h('div', { class: 'row', style: 'margin-top:6px' },
            confirmDel ? [h('span', { class: 'muted' }, 'Supprimer ce lieu ?'),
              h('button', { class: 'btn danger', type: 'button', onclick: async () => { close(); for (const b of linked) await save({ id: b.id, placeId: null }); await removeItem(id); toast('Lieu supprimé'); } }, 'Confirmer'),
              h('button', { class: 'btn', type: 'button', onclick: () => { confirmDel = false; S.sheet.render(); } }, 'Annuler')]
              : h('button', { class: 'btn danger', type: 'button', onclick: () => { confirmDel = true; S.sheet.render(); } }, 'Supprimer le lieu')));
          return f; })()));
  });
}
async function swapOrder(a, b){ const oa = a.order ?? 0, ob = b.order ?? 0; await save({ id: a.id, order: oa === ob ? ob + 0.5 : ob }); await save({ id: b.id, order: oa }); }

/* ---- notes, photos ---- */
const noteEl = n => h('div', { class: 'note' }, h('div', null, rich(n.text)), h('div', { class: 'by' }, (n.by || n.updatedBy || '') + (n.at ? ' · ' + fmtDay(isoDay(new Date(n.at))) + ' ' + fmtTime(n.at) : '') + (n._pending ? ' · non synchronisé' : '')));
function noteForm(link){
  const f = h('form', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-end', onsubmit: async e => {
    e.preventDefault(); const ta = f.querySelector('textarea'); const text = ta.value.trim(); if (!text) return; ta.blur(); ta.value = '';
    await save({ id: uid(), type: 'note', text, placeId: link.placeId || null, bookingId: link.bookingId || null, day: link.day || null, by: meName(), at: new Date().toISOString() });
  } }, h('textarea', { name: 'text', id: 'note-' + (link.placeId || link.bookingId || link.day), placeholder: 'Une impression, un détail à retenir…', rows: '2', style: 'flex:1' }), h('button', { class: 'btn primary', type: 'submit' }, 'Noter'));
  return f;
}
const urlCache = new Map();
async function mediaUrl(m, full){
  if (!full && m.thumb) return m.thumb;
  const key = m.id + (full ? ':f' : ':t'); if (urlCache.has(key)) return urlCache.get(key);
  let blob = null;
  if (m._localBlob){ const r = await idb.get('blobs', m.id); blob = r && r.blob; }
  else {
    const c = full && await idb.get('blobs', 'c:' + m.id); if (c) blob = c.blob;
    else if (m.fileId && hasToken() && S.online) blob = await drive.blob(m.fileId).catch(() => null);
  }
  if (!blob) return null;
  const u = URL.createObjectURL(blob); urlCache.set(key, u); return u;
}
function thumbs(list){
  return h('div', { class: 'thumbs' }, list.map(m => {
    const img = h('img', { alt: m.caption || 'Photo', loading: 'lazy' });
    mediaUrl(m, false).then(u => { if (u) img.src = u; }).catch(() => {});
    return h('button', { class: 'th', type: 'button', onclick: () => openPhoto(m.id) }, img, m._localBlob ? h('span', { class: 'pend' }, 'en attente') : null);
  }));
}
// Prépare un fichier (photo réduite + vignette, ou billet) et le met en file d'envoi vers Drive. Renvoie l'élément `media`.
// link : role (photo, billet, capture), placeId, bookingId, day, lieuId, visiteId. ex : EXIF déjà lu (facultatif).
async function addMediaFile(file, link, ex0){
  const isImg = file.type.startsWith('image/') && !/gif|svg/.test(file.type);
  const ex = ex0 || (link.role === 'photo' && isImg ? await readExif(file) : {});
  const blob = isImg ? await resize(file, 2560, 0.86) : file;
  const thumb = isImg ? await thumbData(blob) : null;
  const id = uid(); const mime = blob.type || file.type || 'application/octet-stream';
  const ext = mime.includes('jpeg') ? 'jpg' : (file.name.split('.').pop() || 'bin');
  const base = (file.name.replace(/\.[^.]+$/, '') || 'fichier').replace(/[^\w\-. ]+/g, '').slice(0, 60);
  await idb.put('blobs', id, { blob, name: `${link.role}_${id}_${base}.${ext}`, mime, folder: link.role === 'billet' ? 'billets' : 'photos' });
  const it = { id, type: 'media', role: link.role, placeId: link.placeId || null, bookingId: link.bookingId || null, day: link.day || null,
    lieuId: link.lieuId || null, visiteId: link.visiteId || null,
    name: file.name, mime, thumb, by: meName(), at: new Date().toISOString(),
    takenAt: ex.takenLocal ? new Date(ex.takenLocal).toISOString() : file.lastModified ? new Date(file.lastModified).toISOString() : null,
    takenLocal: ex.takenLocal || null, gps: ex.gps || null, fileId: null, _localBlob: true, _pending: true };
  // photo du jour sans étape : rattachée automatiquement à l'étape toute proche si la photo porte sa position GPS
  if (link.role === 'photo' && !it.placeId && !it.bookingId && !it.lieuId){
    if (!it.day && ex.takenLocal && tripDays().includes(ex.takenLocal.slice(0, 10))) it.day = ex.takenLocal.slice(0, 10);
    const g = guessTarget(it, it.day); if (g){ Object.assign(it, linkOfKey(g.key)); it.linkedBy = 'gps'; it._auto = true; }
  }
  S.items.set(id, it); await idb.put('items', id, it);
  await idb.put('outbox', 'u:' + id, { kind: 'upload', id, ts: Date.now() });
  await countPending(); schedule(); kick(300);
  return it;
}
function uploadButton(label, accept, link, multiple){
  const inp = h('input', { type: 'file', accept, multiple: multiple ? true : null, hidden: true, onchange: async () => {
    const files = [...inp.files]; inp.value = ''; if (!files.length) return;
    btn.disabled = true; let n = 0, auto = 0;
    for (const file of files){
      btn.textContent = 'Préparation ' + (++n) + '/' + files.length + '…';
      try {
        const it = await addMediaFile(file, link);
        if (it._auto){ auto++; delete it._auto; }
        if (link.onDone) await link.onDone(it);
      } catch (e){ console.warn(e); toast('Impossible de préparer ' + file.name + '.'); }
    }
    await countPending(); btn.disabled = false; btn.textContent = label;
    toast((files.length > 1 ? files.length + ' fichiers ajoutés' : 'Fichier ajouté') + (auto ? ' · ' + auto + ' rattachée' + (auto > 1 ? 's' : '') + ' à son étape par la position GPS' : '')); schedule(); kick(300);
  } });
  const btn = h('button', { class: 'btn', type: 'button', onclick: () => inp.click() }, label);
  return h('div', null, inp, btn);
}
// EXIF d'une photo JPEG : heure de prise de vue (DateTimeOriginal, heure locale de l'appareil) et position GPS si présentes.
// À lire sur le fichier d'origine : la réduction de taille (canvas) efface ces informations.
async function readExif(file){
  try {
    if (!/jpe?g/i.test(file.type) && !/\.jpe?g$/i.test(file.name)) return {};
    const v = new DataView(await file.slice(0, 196608).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return {};
    let o = 2;
    while (o + 4 < v.byteLength){
      const mk = v.getUint16(o), len = v.getUint16(o + 2);
      if (mk === 0xFFE1 && v.getUint32(o + 4) === 0x45786966){ // « Exif »
        const t = o + 10, le = v.getUint16(t) === 0x4949;
        const u16 = p => v.getUint16(t + p, le), u32 = p => v.getUint32(t + p, le);
        const ifd = p => { const n = u16(p), out = {}; for (let i = 0; i < n; i++){ const e = p + 2 + i * 12; out[u16(e)] = { type: u16(e + 2), count: u32(e + 4), off: e + 8 }; } return out; };
        const str = en => { const p = en.count > 4 ? u32(en.off) : en.off; let s = ''; for (let i = 0; i < en.count - 1; i++) s += String.fromCharCode(v.getUint8(t + p + i)); return s; };
        const rat = (en, k) => { const p = u32(en.off) + k * 8; const d = u32(p + 4); return d ? u32(p) / d : 0; };
        const dms = en => rat(en, 0) + rat(en, 1) / 60 + rat(en, 2) / 3600;
        const ifd0 = ifd(u32(4)); const out = {};
        if (ifd0[0x8769]){ const ex = ifd(u32(ifd0[0x8769].off)); const dt = ex[0x9003] || ex[0x9004]; if (dt){ const s = str(dt); const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/.exec(s); if (m) out.takenLocal = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`; } }
        if (ifd0[0x8825]){ const g = ifd(u32(ifd0[0x8825].off));
          if (g[2] && g[4]){ let lat = dms(g[2]), lng = dms(g[4]); if (g[1] && str(g[1]) === 'S') lat = -lat; if (g[3] && str(g[3]) === 'W') lng = -lng; if (lat || lng) out.gps = { lat: +lat.toFixed(6), lng: +lng.toFixed(6) }; } }
        return out;
      }
      if ((mk & 0xFF00) !== 0xFF00) break;
      o += 2 + len;
    }
  } catch {}
  return {};
}
// Étapes d'une journée auxquelles rattacher une photo : lieux, rendez-vous issus des réservations, hôtels.
function photoTargets(day){
  if (!day) return [];
  const out = [], seen = new Set();
  for (const p of daySeq(day).seq){
    const key = p.anchor ? (p.id ? 'p:' + p.id : 'b:' + p.bookingId) : p.ev ? 'b:' + p.bookingId : 'p:' + p.id;
    if (seen.has(key)) continue; seen.add(key);
    out.push({ key, label: (p.anchor ? 'Hôtel · ' : p.time ? p.time + ' · ' : '') + p.name, lat: num(p.lat), lng: num(p.lng), visitedAt: p.visitedAt || null, time: p.time || null, estimated: p.coordSource === 'estime' });
  }
  return out;
}
// Étape la plus probable : par la position GPS de la photo (à moins de 250 m, position du lieu non estimée), sinon null.
function guessTarget(m, day){
  if (!m.gps) return null;
  let best = null;
  for (const t of photoTargets(day)){ if (t.lat == null || t.estimated) continue; const d = dist(m.gps, t); if (d < 250 && (!best || d < best.d)) best = { ...t, d }; }
  return best;
}
// Étape suggérée par l'heure : le dernier lieu tamponné avant la prise de vue (dans les 3 heures).
function timeTarget(m, day){
  const at = m.takenLocal ? new Date(m.takenLocal) : m.takenAt ? new Date(m.takenAt) : null; if (!at || isNaN(at)) return null;
  let best = null;
  for (const t of photoTargets(day)){ if (!t.visitedAt) continue; const v = new Date(t.visitedAt); const dt = at - v; if (dt >= -15 * 60e3 && dt < 3 * 3600e3 && (!best || v > new Date(best.visitedAt))) best = t; }
  return best;
}
const linkOfKey = key => key && key.startsWith('p:') ? { placeId: key.slice(2), bookingId: null } : key && key.startsWith('b:') ? { placeId: null, bookingId: key.slice(2) } : { placeId: null, bookingId: null };
const keyOf = m => m.placeId ? 'p:' + m.placeId : m.bookingId ? 'b:' + m.bookingId : '';
function loadImg(blob){ return new Promise((res, rej) => { const u = URL.createObjectURL(blob); const i = new Image(); i.onload = () => { res(i); URL.revokeObjectURL(u); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('image')); }; i.src = u; }); }
async function resize(file, max, q){
  try { const img = await loadImg(file); const s = Math.min(1, max / Math.max(img.width, img.height)); const w = Math.round(img.width * s), hh = Math.round(img.height * s);
    const c = document.createElement('canvas'); c.width = w; c.height = hh; c.getContext('2d').drawImage(img, 0, 0, w, hh);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); return b && b.size < file.size ? b : file; } catch { return file; }
}
async function thumbData(blob){
  try { const img = await loadImg(blob); const S2 = 320; const s = Math.min(1, S2 / Math.min(img.width, img.height)); const w = Math.round(img.width * s), hh = Math.round(img.height * s);
    const c = document.createElement('canvas'); c.width = w; c.height = hh; c.getContext('2d').drawImage(img, 0, 0, w, hh); return c.toDataURL('image/jpeg', 0.7); } catch { return null; }
}
function openPhoto(id){
  let confirmDel = false;
  openSheet(close => {
    const m = live(id); if (!m) return null;
    const img = h('img', { alt: m.caption || 'Photo', src: m.thumb || '' });
    mediaUrl(m, true).then(u => { if (u) img.src = u; }).catch(() => {});
    return h('div', { class: 'sheet lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo' },
      sheetHead(m.caption || (m.role === 'billet' ? 'Billet' : 'Photo'), close),
      h('div', { class: 'sec' }, img,
        h('div', { class: 'muted small' }, 'Ajoutée par ' + (m.by || '?') + (m.takenAt ? ' · ' + fmtDay(isoDay(new Date(m.takenAt))) + ' ' + fmtTime(m.takenAt) : '') + (m._localBlob ? ' · en attente d’envoi' : '')),
        m.role === 'photo' ? photoLinker(m) : null,
        (() => { const f = h('form', { class: 'row', style: 'flex-wrap:nowrap', onsubmit: async e => { e.preventDefault(); const v = f.querySelector('input').value.trim(); f.querySelector('input').blur(); await save({ id, caption: v || null }, 'Légende enregistrée'); } },
          h('input', { type: 'text', id: 'cap-' + id, value: m.caption || '', placeholder: 'Légende', style: 'flex:1' }), h('button', { class: 'btn', type: 'submit' }, 'OK')); return f; })(),
        h('div', { class: 'row' },
          m.fileId ? h('a', { class: 'btn', href: 'https://drive.google.com/file/d/' + m.fileId + '/view', target: '_blank', rel: 'noopener' }, 'Ouvrir dans Drive') : null,
          confirmDel ? h('button', { class: 'btn danger', type: 'button', onclick: async () => { close(); const fid = m.fileId; await removeItem(id); if (fid && hasToken()) drive.trash(fid).catch(() => {}); toast('Supprimée (récupérable dans la corbeille Drive)'); } }, 'Confirmer la suppression')
            : h('button', { class: 'btn danger', type: 'button', onclick: () => { confirmDel = true; S.sheet.render(); } }, 'Supprimer'))));
  });
}
// Rattacher une photo à une étape de la journée (lieu, rendez-vous, hôtel) ou la laisser au journal du jour.
function photoLinker(m){
  const p0 = live(m.placeId), b0 = live(m.bookingId);
  const day = m.day || (p0 && p0.day) || (b0 && b0.date) || (m.takenLocal && tripDays().includes(m.takenLocal.slice(0, 10)) ? m.takenLocal.slice(0, 10) : null);
  const targets = photoTargets(day); const cur = keyOf(m);
  if (cur && !targets.some(t => t.key === cur)) targets.unshift({ key: cur, label: (p0 && p0.name) || (b0 && b0.title) || 'Étape' });
  const sugg = !cur ? (guessTarget(m, day) || timeTarget(m, day)) : null;
  const setLink = (key, d) => save({ id: m.id, ...linkOfKey(key), day: d !== undefined ? d : day, linkedBy: key ? 'main' : null }, key ? 'Photo rattachée' : 'Photo laissée au journal du jour');
  return h('div', { class: 'linker' },
    h('div', { class: 'grid2' },
      h('label', { class: 'f' }, 'Jour', h('select', { id: 'ph-day-' + m.id, onchange: e => { e.target.blur(); save({ id: m.id, day: e.target.value || null, placeId: null, bookingId: null }, 'Jour changé'); } },
        h('option', { value: '' }, 'Sans jour'), tripDays().map(d => h('option', { value: d, selected: d === day ? true : null }, fmtDay(d))))),
      h('label', { class: 'f' }, 'Étape', h('select', { id: 'ph-stop-' + m.id, disabled: !day && !targets.length ? true : null, onchange: e => { e.target.blur(); setLink(e.target.value); } },
        h('option', { value: '' }, 'Journal du jour (sans étape)'), targets.map(t => h('option', { value: t.key, selected: t.key === cur ? true : null }, t.label))))),
    sugg ? h('div', { class: 'row small' }, h('span', { class: 'muted' }, (m.gps && sugg.d != null ? 'Prise à ' + fmtDist(sugg.d) + ' de' : 'Prise peu après le tampon de') + ' :'),
      h('button', { class: 'btn primary small', type: 'button', onclick: () => setLink(sugg.key) }, sugg.label)) : null,
    m.linkedBy === 'gps' ? h('div', { class: 'muted small' }, 'Rattachée automatiquement par la position GPS de la photo.') : null);
}
function openDayNote(day){
  openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, sheetHead('Journal du ' + fmtDay(day), close),
    h('div', { class: 'sec' }, h('span', { class: 'muted small' }, 'Pour la journée, sans lieu précis.'),
      all('note').filter(n => n.day === day && !n.placeId && !n.bookingId).map(noteEl), noteForm({ day }),
      (loose => [thumbs(loose),
        loose.length ? h('div', { class: 'muted small' }, 'Touche une photo pour la rattacher à une étape de la journée : elle apparaîtra alors dans la fiche du lieu.') : null,
        (sg => sg.length ? h('button', { class: 'btn', type: 'button', onclick: async () => { for (const [m, t] of sg) await save({ id: m.id, ...linkOfKey(t.key), linkedBy: m.gps ? 'gps' : 'heure' }); toast(sg.length + ' photo' + (sg.length > 1 ? 's' : '') + ' rattachée' + (sg.length > 1 ? 's' : '') + ' (modifiable photo par photo)'); } },
          'Rattacher ' + sg.length + ' photo' + (sg.length > 1 ? 's' : '') + ' à leur étape (position ou heure)') : null)(loose.map(m => [m, guessTarget(m, day) || timeTarget(m, day)]).filter(x => x[1]))
      ])(all('media').filter(m => m.role === 'photo' && m.day === day && !m.placeId && !m.bookingId)),
      uploadButton('Ajouter des photos du jour', 'image/*', { role: 'photo', day }, true)), h('div', { style: 'height:8px' })));
}

/* ---- carte « adresse en japonais » : à montrer à un chauffeur de taxi ou à un passant ---- */
function addrInfo(p, b){
  const pick = k => (p && p[k]) || (b && b[k]) || null;
  return { name: (p && p.name) || (b && b.title) || '', nameJa: pick('nameJa'), addressJa: pick('addressJa'), address: pick('address'), phone: pick('phone'), city: pick('city') };
}
const hasAddr = a => !!(a.addressJa || a.address || a.phone);
function addrButton(a){ return hasAddr(a) ? h('button', { class: 'btn', type: 'button', onclick: () => openAddressCard(a) }, '住所 Carte adresse') : null; }
function openAddressCard(a){
  openSheet(close => h('div', { class: 'sheet addr-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Adresse à montrer' },
    sheetHead('À montrer', close),
    h('div', { class: 'sec', lang: 'ja' },
      h('div', { class: 'ja-name' }, a.nameJa || a.name),
      a.nameJa ? h('div', { class: 'muted', lang: 'fr' }, a.name) : null,
      a.addressJa ? h('div', { class: 'ja-addr' }, a.addressJa)
        : h('div', { lang: 'fr' }, h('div', { class: 'ja-addr latin' }, a.address || ''), h('div', { class: 'banner warn small' }, 'Adresse japonaise non renseignée : ajoute-la dans « Modifier » (champ « Adresse en japonais »), elle sera bien plus lisible pour un chauffeur.')),
      a.phone ? h('a', { class: 'ja-tel mono', href: 'tel:' + a.phone.replace(/[^\d+]/g, '') }, '☎ ' + a.phone) : null,
      h('div', { class: 'ja-phrase' }, 'この住所までお願いします。'),
      h('div', { class: 'muted small', lang: 'fr' }, '« À cette adresse, s’il vous plaît. » Tourne le téléphone vers ton interlocuteur.'))));
}

/* ---- Réservations ---- */
const BK = { hotel: 'Hôtel', resto: 'Restaurant', activite: 'Activité', transport: 'Transport', bagages: 'Bagages (takkyūbin)', autre: 'Autre' };
// Suivi d'une réservation : tâches en attente, échéances, sommes à régler sur place.
function bookingFollow(b){
  const todos = (Array.isArray(b.todos) ? b.todos : []).map(t => typeof t === 'string' ? { text: t } : t);
  const dls = Array.isArray(b.deadlines) ? b.deadlines : [], pays = Array.isArray(b.toPay) ? b.toPay : [];
  const addF = (fields, onAdd, label) => { const f = h('form', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-end', onsubmit: async e => {
      e.preventDefault(); const fd = new FormData(f); document.activeElement && document.activeElement.blur(); if (await onAdd(fd) !== false) f.reset(); } },
    fields, h('button', { class: 'btn', type: 'submit' }, label)); return f; };
  return h('details', { class: 'sec', open: todos.some(t => !t.done) || dls.some(d => !d.done) || pays.some(p => !p.paid) ? true : null },
    h('summary', { class: 'eyebrow', style: 'cursor:pointer;padding-block:4px' }, 'Suivi : en attente, échéances, à régler'),
    todos.map((t, i) => h('label', { class: 'check frow' }, h('input', { type: 'checkbox', checked: !!t.done, onchange: e => setSub(b, 'todos', i, { done: e.target.checked, doneAt: e.target.checked ? new Date().toISOString() : null, doneBy: e.target.checked ? meName() : null }) }),
      h('span', { class: 'grow' + (t.done ? ' muted strike' : '') }, t.text))),
    addF(h('input', { type: 'text', name: 't', id: 'todo-' + b.id, placeholder: 'Ex. réponse sur la navette', style: 'flex:1' }),
      async fd => { const t = String(fd.get('t') || '').trim(); if (!t) return false; await save({ id: b.id, todos: [...todos, { text: t, done: false, by: meName(), at: new Date().toISOString() }] }, 'Ajouté'); }, 'Ajouter'),
    dls.map((d, i) => h('div', { class: 'frow' }, h('span', { class: 'mono small' + (d.done ? ' muted' : '') }, fmtDay(d.date) + (d.time ? ' · ' + d.time : '')), h('span', { class: 'grow' + (d.done ? ' muted strike' : '') }, d.label || 'Échéance'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => setSub(b, 'deadlines', i, { done: !d.done }) }, d.done ? 'Rouvrir' : 'Fait'))),
    addF([h('input', { type: 'date', name: 'd', id: 'dl-d-' + b.id, style: 'width:auto' }), h('input', { type: 'text', name: 'l', id: 'dl-l-' + b.id, placeholder: 'Ex. annulation gratuite', style: 'flex:1' })],
      async fd => { const d = fd.get('d'); if (!d) return false; await save({ id: b.id, deadlines: [...dls, { date: d, label: String(fd.get('l') || '').trim() || 'Échéance' }] }, 'Échéance ajoutée'); }, 'Ajouter'),
    pays.map((p, i) => h('div', { class: 'frow' }, h('b', { class: 'mono' + (p.paid ? ' muted strike' : '') }, money(p.amount, p.currency)), h('span', { class: 'muted small grow' }, (p.label || '') + (p.date && p.date !== b.date ? ' · ' + fmtDay(p.date) : '')),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => setSub(b, 'toPay', i, { paid: !p.paid }, p.paid ? null : 'Marqué payé') }, p.paid ? 'Pas payé' : 'Payé'))),
    addF([h('input', { type: 'text', name: 'a', id: 'pay-a-' + b.id, inputmode: 'numeric', placeholder: '¥', style: 'width:90px' }), h('input', { type: 'text', name: 'l', id: 'pay-l-' + b.id, placeholder: 'Ex. taxe de bain', style: 'flex:1' })],
      async fd => { const a = Number(String(fd.get('a') || '').replace(/[^\d.]/g, '')); if (!a) return false; await save({ id: b.id, toPay: [...pays, { amount: a, currency: 'JPY', label: String(fd.get('l') || '').trim() || null, paid: false }] }, 'Montant ajouté'); }, 'Ajouter'));
}
// Billet en plein écran : fond blanc, image à la taille de l'écran, numéro de réservation en grand, écran maintenu allumé.
async function presentTicket(m, b){
  const isPdf = (m.mime || '').includes('pdf');
  let lock = null; try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch {}
  const root = h('div', { class: 'present', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Billet' });
  const close = () => { root.remove(); try { lock && lock.release(); } catch {} document.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  const img = h('img', { alt: m.name || 'Billet' });
  root.append(
    h('div', { class: 'present-top' }, h('b', null, b ? b.title : (m.name || 'Billet')), h('button', { class: 'btn', type: 'button', onclick: close }, 'Fermer')),
    isPdf ? h('div', { class: 'present-pdf' }, h('p', null, 'PDF : l’appli ne peut pas l’afficher en plein écran.'), h('button', { class: 'btn primary', type: 'button', onclick: () => openTicket(m) }, 'Ouvrir le PDF'),
      h('p', { class: 'small' }, 'Astuce : joins plutôt une capture d’écran du QR code (image), elle s’affichera ici, même sans réseau.')) : img,
    b && b.confirmation ? h('div', { class: 'present-conf mono' }, b.confirmation) : null,
    h('div', { class: 'present-hint small' }, 'Monte la luminosité de l’écran pour la lecture du code.'));
  document.body.append(root);
  if (!isPdf){ const u = await mediaUrl(m, true).catch(() => null); if (u) img.src = u; else if (m.thumb) img.src = m.thumb; else img.replaceWith(h('p', { class: 'present-pdf' }, 'Billet indisponible hors ligne sur cet appareil.')); }
}
function bookingRow(b){
  const nt = mediaOf('bookingId', b.id, 'billet').length;
  return h('div', { class: 'bk', role: 'button', tabindex: '0', onclick: () => openBooking(b.id), onkeydown: e => { if (e.key === 'Enter') openBooking(b.id); } },
    h('div', { class: 'spread' }, h('div', { style: 'font-weight:700;min-width:0;overflow-wrap:anywhere' }, b.title), kindChip(b.kind)),
    h('div', { class: 'row muted', style: 'font-size:13.5px' },
      b.date ? h('span', { class: 'mono' }, fmtDay(b.date) + (b.time ? ' · ' + b.time : '')) : h('span', null, 'Date inconnue'),
      b.endDate && b.endDate !== b.date ? h('span', { class: 'mono' }, '→ ' + fmtDay(b.endDate) + (b.endTime ? ' ' + b.endTime : '')) : null,
      b.confirmation ? h('span', { class: 'conf' }, b.confirmation) : null,
      nt ? h('span', { class: 'chip solid' }, nt + ' billet' + (nt > 1 ? 's' : '')) : null,
      b.cancelled ? h('span', { class: 'chip warn' }, 'Annulée') : null));
}
// « À suivre » : ce qui demande une action avant ou pendant le voyage, tiré des réservations.
function followPanel(){
  const td = todayIso();
  const dl = deadlineItems(), todos = todoItems(), pay = payItems(), ci = checkinItems();
  if (!dl.length && !todos.length && !pay.length && !ci.length) return null;
  const when = (d, t) => fmtDay(d) + (t ? ' · ' + t : '');
  const days = [...new Set(pay.map(x => x.date).filter(Boolean))].sort();
  return h('div', { class: 'panel follow' },
    h('div', { class: 'sec', style: 'padding-bottom:2px' }, h('div', { class: 'eyebrow' }, 'À suivre')),
    dl.length ? h('div', { class: 'sec' }, h('h3', null, 'Échéances'),
      dl.map(x => { const late = x.d.date < td, soon = !late && x.d.date <= addDays(td, 7);
        return h('div', { class: 'frow' },
          h('span', { class: 'mono small' + (late ? ' muted' : soon ? ' warn-t' : '') }, when(x.d.date, x.d.time)),
          h('button', { class: 'linkish grow', type: 'button', onclick: () => openBooking(x.b.id) }, x.d.label || 'Échéance', h('span', { class: 'muted' }, ' · ' + x.b.title)),
          late ? h('span', { class: 'chip' }, 'passée') : null,
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => setSub(x.b, 'deadlines', x.i, { done: true }, 'Échéance close') }, 'Fait')); })) : null,
    todos.length ? h('div', { class: 'sec' }, h('h3', null, 'En attente'),
      todos.map(x => h('label', { class: 'check frow' },
        h('input', { type: 'checkbox', onchange: () => setSub(x.b, 'todos', x.i, { done: true, doneAt: new Date().toISOString(), doneBy: meName() }, 'Coché') }),
        h('span', { class: 'grow' }, x.t.text, ' ', h('button', { class: 'linkish muted', type: 'button', onclick: e => { e.preventDefault(); openBooking(x.b.id); } }, '· ' + x.b.title))))) : null,
    pay.length ? h('div', { class: 'sec' }, h('h3', null, 'À régler sur place · ' + payTotal(pay)),
      h('div', { class: 'muted small' }, 'Prévoir du liquide : à la campagne, la carte passe mal.'),
      days.map(d => h('div', { class: 'frow' }, h('span', { class: 'mono small' }, fmtDay(d)), h('b', { class: 'mono' }, payTotal(payOf(d))),
        h('span', { class: 'muted small grow' }, payOf(d).map(x => (x.p.label || x.b.title)).join(' · '))))) : null,
    ci.length ? h('div', { class: 'sec' }, h('h3', null, 'Arrivées à l’hôtel'),
      ci.sort((a, b) => a.date.localeCompare(b.date)).map(b => h('div', { class: 'frow' }, h('span', { class: 'mono small' }, fmtDay(b.date)),
        h('button', { class: 'linkish grow', type: 'button', onclick: () => openBooking(b.id) }, b.title),
        h('span', { class: 'mono small' + (b.checkinUntil ? ' warn-t' : '') }, (b.time ? 'dès ' + b.time : '') + (b.checkinUntil ? ' · avant ' + b.checkinUntil : ''))))) : null);
}
function viewBookings(){
  const ds = tripDays(); const list = bookings();
  const inTrip = list.filter(b => b.date && ds.includes(b.date)).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const other = list.filter(b => !b.date || !ds.includes(b.date));
  const groups = {}; inTrip.forEach(b => { (groups[b.date] ||= []).push(b); });
  return [
    h('div', { class: 'spread' }, h('div', null, h('div', { class: 'eyebrow' }, list.length + ' réservation' + (list.length > 1 ? 's' : '')), h('h2', null, 'Réservations et billets')),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => askClaude('Importe mes nouvelles réservations Gmail pour ce voyage dans le dossier Drive « Tabi - Japon », en suivant le format du README.') }, 'Import Gmail par Claude'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => openBookingForm() }, 'Ajouter'))),
    followPanel(),
    !list.length ? h('div', { class: 'panel empty' }, h('h3', null, 'Aucune réservation pour l’instant'), h('span', null, 'Claude peut lire tes confirmations Gmail et les déposer ici : bouton « Import Gmail par Claude ». Tu peux aussi saisir une réservation et joindre ses billets.')) : null,
    ...Object.entries(groups).map(([d, l]) => h('div', { class: 'panel' }, h('div', { class: 'sec', style: 'padding-bottom:4px' }, h('div', { class: 'eyebrow' }, fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }))), ...l.map(bookingRow))),
    other.length ? h('div', { class: 'panel' }, h('div', { class: 'sec', style: 'padding-bottom:4px' }, h('div', { class: 'eyebrow' }, 'Hors des dates du voyage ou sans date')), ...other.map(bookingRow)) : null,
  ];
}
function openBooking(id){
  let confirmDel = false;
  openSheet(close => {
    const b = live(id); if (!b) return null;
    const tickets = mediaOf('bookingId', id, 'billet'); const place = live(b.placeId);
    const del = async withPlace => { close(); if (withPlace && place) await removeItem(place.id); await removeItem(id); toast(withPlace && place ? 'Réservation et lieu supprimés' : 'Réservation supprimée'); };
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': b.title },
      sheetHead(b.title, close),
      h('div', { class: 'sec' },
        h('div', { class: 'row' }, kindChip(b.kind), b.cancelled ? h('span', { class: 'chip warn' }, 'Annulée') : null, b.private ? h('span', { class: 'chip' }, 'Privé') : null, b.source === 'gmail' ? h('span', { class: 'chip' }, 'importée de Gmail') : null),
        h('div', { class: 'mono' }, b.date ? fmtDay(b.date, { weekday: 'long', day: 'numeric', month: 'long' }) + (b.time ? ' · ' + b.time : '') : 'Date inconnue', b.endDate && b.endDate !== b.date ? ' → ' + fmtDay(b.endDate) + (b.endTime ? ' · ' + b.endTime : '') : ''),
        b.confirmation ? h('div', { class: 'row' }, h('span', { class: 'muted' }, 'N° de réservation'), h('span', { class: 'conf' }, b.confirmation),
          h('button', { class: 'btn ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(b.confirmation); toast('Copié'); } catch { toast('Copie impossible : sélectionne le numéro.'); } } }, 'Copier')) : null,
        b.address ? h('div', null, b.address) : null, b.addressJa ? h('div', { lang: 'ja' }, b.addressJa) : null,
        b.phone ? h('a', { class: 'mono', href: 'tel:' + b.phone.replace(/[^\d+]/g, '') }, '☎ ' + b.phone) : null,
        b.kind === 'hotel' && (b.time || b.checkinUntil) ? h('div', { class: 'mono small' }, 'Arrivée ' + (b.time ? 'dès ' + b.time : '') + (b.checkinUntil ? ' · au plus tard ' + b.checkinUntil : '')) : null,
        b.details ? h('div', { class: 'muted' }, rich(b.details)) : null,
        h('div', { class: 'row' },
          b.address || place ? h('a', { class: 'btn', href: place ? placeUrl(place) : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(b.address), target: '_blank', rel: 'noopener' }, 'Google Maps') : null,
          bookingLink(place, !b.cancelled),
          addrButton(addrInfo(place, b)),
          AP && !b.cancelled ? safe(() => AP.button({ bookingId: id }), 'appel') : null,
          !b.cancelled && (b.kind !== 'transport' || b.yamato) ? YM.button({ bookingId: id }) : null,
          b.gmailUrl ? h('a', { class: 'btn', href: b.gmailUrl, target: '_blank', rel: 'noopener' }, 'Ouvrir le mail') : null,
          place ? h('button', { class: 'btn', type: 'button', onclick: () => openPlace(place.id) }, 'Voir le lieu') : null),
        safe(() => nearBox('booking:' + id, place, b), 'proximite'),
        b.gmailUrl ? h('div', { class: 'muted small' }, 'Le mail ne s’ouvre que dans la boîte Gmail qui l’a reçu. Pour que vous l’ayez tous les deux, joins le billet ci-dessous.') : null),
      PR ? safe(() => PR.section({ bookingId: id }), 'pratique') : null,
      bookingFollow(b),
      h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Billets et documents'),
        tickets.length ? tickets.map(m => h('div', { class: 'row', style: 'flex-wrap:nowrap' },
          h('button', { class: 'doc', type: 'button', style: 'flex:1', onclick: () => presentTicket(m, b) }, h('span', null, m.name || 'Document'), h('span', { class: 'muted', style: 'margin-left:auto' }, (m.mime || '').includes('pdf') ? 'PDF' : 'Image', m._localBlob ? ' · en attente' : '')),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => openTicket(m), title: 'Ouvrir le fichier (Drive ou copie locale)' }, 'Ouvrir'))) : h('span', { class: 'muted' }, 'Aucun billet joint.'),
        tickets.length ? h('div', { class: 'muted small' }, 'Touche un billet pour le présenter en plein écran (gardé sur le téléphone, utilisable sans réseau).') : null,
        uploadButton('Joindre un billet (PDF ou image)', 'application/pdf,image/*', { role: 'billet', bookingId: id, day: b.date || null }, true)),
      // les photos d'une réservation liée à un lieu sont rangées avec le lieu ; sinon (rendez-vous, hôtel sans lieu) avec la réservation
      h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Photos'),
        place ? [(ph => ph.length ? thumbs(ph) : h('span', { class: 'muted' }, 'Pas encore de photo.'))(mediaOf('placeId', place.id, 'photo')),
            uploadButton('Ajouter des photos', 'image/*', { role: 'photo', placeId: place.id, day: place.day || b.date || null }, true)]
          : [(ph => ph.length ? thumbs(ph) : h('span', { class: 'muted' }, 'Pas encore de photo.'))(mediaOf('bookingId', id, 'photo')),
            uploadButton('Ajouter des photos', 'image/*', { role: 'photo', bookingId: id, day: b.date || null }, true)]),
      h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Notes'), notesOf('bookingId', id).map(noteEl), noteForm({ bookingId: id })),
      h('div', { class: 'sec' }, h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: () => openBookingForm(b) }, 'Modifier'),
        !place && b.date ? h('button', { class: 'btn', type: 'button', onclick: () => placeFromBooking(b) }, 'Créer le lieu dans la journée') : null,
        confirmDel ? (place ? [h('button', { class: 'btn danger', type: 'button', onclick: () => del(true) }, 'Supprimer aussi le lieu'), h('button', { class: 'btn', type: 'button', onclick: () => del(false) }, 'Garder le lieu')]
            : h('button', { class: 'btn danger', type: 'button', onclick: () => del(false) }, 'Confirmer la suppression'))
          : h('button', { class: 'btn danger', type: 'button', onclick: () => { confirmDel = true; S.sheet.render(); } }, 'Supprimer'))),
      h('div', { style: 'height:8px' }));
  });
}
async function openTicket(m){
  if (m.fileId && S.online){ window.open('https://drive.google.com/file/d/' + m.fileId + '/view', '_blank', 'noopener'); return; }
  const u = await mediaUrl(m, true).catch(() => null);
  if (u) window.open(u, '_blank'); else toast('Billet indisponible hors ligne sur cet appareil.');
}
async function placeFromBooking(b){
  const id = uid();
  await save({ id, type: 'place', name: b.title, kind: BK[b.kind] ? b.kind : 'visite', day: b.date || null, time: b.time || null, city: b.city || null, address: b.address || null,
    lat: num(b.lat), lng: num(b.lng), coordSource: num(b.lat) != null ? 'estime' : null, order: nextOrder(b.date || null, b.time || null), status: 'planned', createdBy: meName(), createdAt: new Date().toISOString() });
  await save({ id: b.id, placeId: id }, 'Lieu créé');
}
function openBookingForm(b){
  b = b || {};
  openSheet(close => {
    const f = h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault(); const fd = new FormData(f);
      const data = { title: String(fd.get('title')).trim(), kind: fd.get('kind'), date: fd.get('date') || null, time: fd.get('time') || null, endDate: fd.get('endDate') || null, endTime: fd.get('endTime') || null,
        confirmation: String(fd.get('confirmation') || '').trim() || null, address: String(fd.get('address') || '').trim() || null, details: String(fd.get('details') || '').trim() || null,
        addressJa: String(fd.get('addressJa') || '').trim() || null, phone: String(fd.get('phone') || '').trim() || null, checkinUntil: fd.get('checkinUntil') || null,
        private: fd.get('private') === 'on' ? true : null };
      if (!data.title) return; document.activeElement && document.activeElement.blur();
      if (b.id) await save({ id: b.id, ...data }, 'Réservation enregistrée');
      else await save({ id: uid(), type: 'booking', ...data, source: 'manuel', createdBy: meName(), createdAt: new Date().toISOString() }, 'Réservation ajoutée');
      close();
    } },
      h('label', { class: 'f' }, 'Intitulé', h('input', { type: 'text', name: 'title', id: 'bf-title', required: true, value: b.title || '', placeholder: 'Ex. Ryokan Sumiya, Kyoto' })),
      h('div', { class: 'grid2' },
        h('label', { class: 'f' }, 'Type', h('select', { name: 'kind', id: 'bf-kind' }, Object.entries(BK).map(([v, l]) => h('option', { value: v, selected: v === b.kind ? true : null }, l)))),
        h('label', { class: 'f' }, 'N° de réservation', h('input', { type: 'text', name: 'confirmation', id: 'bf-conf', value: b.confirmation || '' }))),
      h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Date', h('input', { type: 'date', name: 'date', id: 'bf-date', value: b.date || '' })), h('label', { class: 'f' }, 'Heure', h('input', { type: 'time', name: 'time', id: 'bf-time', value: b.time || '' }))),
      h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Fin (départ, check-out)', h('input', { type: 'date', name: 'endDate', id: 'bf-edate', value: b.endDate || '' })), h('label', { class: 'f' }, 'Heure de fin', h('input', { type: 'time', name: 'endTime', id: 'bf-etime', value: b.endTime || '' }))),
      h('label', { class: 'f' }, 'Adresse', h('input', { type: 'text', name: 'address', id: 'bf-addr', value: b.address || '' })),
      h('label', { class: 'f' }, 'Adresse en japonais', h('input', { type: 'text', name: 'addressJa', id: 'bf-addrja', lang: 'ja', value: b.addressJa || '' })),
      h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Téléphone', h('input', { type: 'tel', name: 'phone', id: 'bf-phone', value: b.phone || '' })),
        h('label', { class: 'f' }, 'Arrivée au plus tard (hôtel)', h('input', { type: 'time', name: 'checkinUntil', id: 'bf-ciu', value: b.checkinUntil || '' }))),
      h('label', { class: 'f' }, 'Détails', h('textarea', { name: 'details', id: 'bf-details' }, b.details || '')),
      h('label', { class: 'row' }, h('input', { type: 'checkbox', name: 'private', id: 'bf-private', checked: !!b.private }), 'Privé : jamais imprimé (frise)'),
      h('div', null, h('button', { class: 'btn primary', type: 'submit' }, 'Enregistrer')));
    return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, sheetHead(b.id ? 'Modifier la réservation' : 'Nouvelle réservation', close), f);
  });
}

/* ---- Idées ---- */
function viewIdeas(){
  const ideas = placesOf(null);
  return [
    h('div', { class: 'spread' }, h('div', null, h('div', { class: 'eyebrow' }, ideas.length + ' idée' + (ideas.length > 1 ? 's' : '')), h('h2', null, 'Idées à caser')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openPlaceForm({ day: null }) }, 'Ajouter une idée')),
    h('div', { class: 'panel' }, ideas.length ? h('div', { class: 'stops' }, ideas.map(p => h('div', { class: 'stop' }, h('span'),
      h('div', { class: 'stamp', style: 'border-style:dotted' }, '＋'),
      h('div', { class: 'body', onclick: () => openPlace(p.id), role: 'button', tabindex: '0' }, h('div', { class: 'name' }, p.name),
        h('div', { class: 'meta' }, kindChip(p.kind), p.city ? h('span', { class: 'muted small' }, p.city) : null, p.note ? h('span', { class: 'muted small' }, rich(p.note)) : null)),
      h('select', { 'aria-label': 'Planifier ' + p.name, id: 'plan-' + p.id, style: 'width:auto;max-width:130px', onchange: async e => { const d = e.target.value; if (!d) return; e.target.blur(); await save({ id: p.id, day: d, order: nextOrder(d, p.time, p.id), addedDuring: duringTrip(d) }, 'Planifié le ' + fmtDay(d)); } },
        h('option', { value: '' }, 'Planifier…'), tripDays().map(d => h('option', { value: d }, fmtDay(d))))))) :
      h('div', { class: 'empty' }, h('h3', null, 'Pas encore d’idées'), h('span', null, 'Note ici ce qui te tente sans date précise. Sur la carte du jour, « Voir les idées » les affiche pour repérer ce qui est proche.'))),
  ];
}

/* ---- Souvenirs ---- */
function viewMemories(){
  const ds = tripDays(); const ps = places().filter(p => p.day); const visited = ps.filter(p => p.status === 'visited');
  const photos = all('media').filter(m => m.role === 'photo');
  const out = [
    h('div', { class: 'mem-head' }, h('div', null, h('div', { class: 'eyebrow' }, 'Le voyage tel qu’il s’est passé'), h('h2', null, 'Souvenirs')), h('span', { class: 'seal', 'aria-hidden': 'true' }, '旅')),
    h('div', { class: 'panel', style: 'padding:12px' }, h('div', { class: 'stats' },
      h('div', null, h('b', null, visited.length), 'lieux visités'), h('div', null, h('b', null, ps.length), 'prévus'),
      h('div', null, h('b', null, ps.filter(p => p.addedDuring).length), 'ajoutés en route'), h('div', null, h('b', null, ps.filter(p => p.status === 'skipped').length), 'pas faits'),
      h('div', null, h('b', null, photos.length), 'photos'), h('div', null, h('b', null, all('note').length), 'notes'))),
  ];
  const daysWith = ds.filter(d => ps.some(p => p.day === d && p.status === 'visited') || photos.some(m => m.day === d) || all('note').some(n => n.day === d));
  if (!daysWith.length) out.push(h('div', { class: 'panel empty' }, h('h3', null, 'Rien encore'), h('span', null, 'Chaque lieu tamponné, chaque photo et chaque note viendra s’inscrire ici, jour par jour, dans l’ordre réel de la visite.')));
  for (const d of daysWith){
    const v = ps.filter(p => p.day === d && p.status === 'visited').sort((a, b) => (a.visitedAt || '').localeCompare(b.visitedAt || ''));
    const dayPhotos = photos.filter(m => m.day === d && !m.placeId && !m.bookingId); const dayNotes = all('note').filter(n => n.day === d && !n.placeId && !n.bookingId);
    const bkPh = bookings().filter(b => mediaOf('bookingId', b.id, 'photo').some(m => (m.day || b.date) === d));
    out.push(h('div', { class: 'mem-day' },
      h('div', { class: 'spread' }, h('h3', null, fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })), h('span', { class: 'eyebrow' }, 'J' + (ds.indexOf(d) + 1))),
      h('div', { class: 'tl' }, v.map(p => { const ph = mediaOf('placeId', p.id, 'photo'), nt = notesOf('placeId', p.id);
        return h('div', { class: 'tl-item' + (p.addedDuring ? ' unplanned' : '') },
          h('div', { class: 'row' }, h('span', { class: 'mono muted' }, p.visitedAt ? fmtTime(p.visitedAt) : ''), h('strong', { style: 'cursor:pointer', onclick: () => openPlace(p.id) }, p.name), p.addedDuring ? h('span', { class: 'chip warn' }, 'improvisé') : null),
          nt.map(noteEl), ph.length ? h('div', { style: 'margin-top:6px' }, thumbs(ph)) : null); }),
        bkPh.map(b => h('div', { class: 'tl-item' },
          h('div', { class: 'row' }, h('span', { class: 'mono muted' }, b.time || ''), h('strong', { style: 'cursor:pointer', onclick: () => openBooking(b.id) }, b.title)),
          h('div', { style: 'margin-top:6px' }, thumbs(mediaOf('bookingId', b.id, 'photo')))))),
      dayNotes.map(noteEl), dayPhotos.length ? thumbs(dayPhotos) : null));
  }
  return out;
}

/* ---- Claude ---- */
function tripContext(){
  const t = trip(), d = currentDay();
  const lines = [`Voyage « ${t.name} » du ${t.start} au ${t.end}. Aujourd'hui : ${todayIso()}. Journée affichée : ${d || '—'}.`];
  if (d){ const { A, ps } = dayModel(d);
    if (A.start) lines.push(`Départ : ${A.start.name}.`);
    lines.push('Étapes : ' + (ps.map(p => `${p.time ? p.time + ' ' : ''}${p.name} [${p.status === 'visited' ? 'fait' : p.status === 'skipped' ? 'abandonné' : 'à faire'}]`).join(' ; ') || 'aucune'));
    if (A.end) lines.push(`Nuit : ${A.end.name}.`);
    const bk = bookingsOf(d).filter(b => b.kind !== 'hotel'); if (bk.length) lines.push('Réservations : ' + bk.map(b => `${b.time || ''} ${b.title}`).join(' ; '));
  }
  return lines.join('\n');
}
function askClaude(question){
  const prompt = `${question}\n\nContexte depuis l'appli Tabi :\n${tripContext()}\n\nLe détail complet est dans mon dossier Google Drive « Tabi - Japon » (lis d'abord README.md). Si tu proposes des lieux, ajoute-les comme suggestions dans data/ selon le format du README.`;
  const url = 'https://claude.ai/new?q=' + encodeURIComponent(prompt.slice(0, 1800));
  (navigator.clipboard ? navigator.clipboard.writeText(prompt).catch(() => {}) : Promise.resolve()).finally(() => {});
  window.open(url, '_blank', 'noopener');
  toast('Question copiée et ouverte dans Claude');
}
// v34 : boutons de décision d'une suggestion, communs à la liste des suggestions et à la fiche du lieu.
// v35 : « Ajouter au … » ne propose que le jour de la suggestion, jamais le jour affiché dans Journée ;
// un autre jour (ou un jour pour une suggestion sans date) se choisit dans la liste « Ajouter à un autre jour… ».
function suggActions(p, day, after){
  const go = async (upd, msg) => { await save(upd, msg); if (after) after(); };
  const addTo = d => go({ id: p.id, status: 'planned', day: d, order: nextOrder(d, p.time, p.id), addedDuring: duringTrip(d), decidedBy: meName() }, 'Ajouté au ' + fmtDay(d));
  if (mySugg(p)) return h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => go({ id: p.id, deleted: true }, 'Suggestion retirée') }, 'Retirer ma suggestion'));
  const others = tripDays().filter(d => d !== p.day);
  return h('div', { class: 'row' },
    p.day ? h('button', { class: 'btn primary', type: 'button', onclick: () => addTo(p.day) }, 'Ajouter au ' + fmtDay(p.day)) : null,
    others.length ? h('select', { class: 'btn', 'aria-label': p.day ? 'Ajouter à un autre jour' : 'Ajouter à un jour', onchange: e => { const d = e.target.value; if (d) addTo(d); } },
      h('option', { value: '', selected: true }, p.day ? 'Ajouter à un autre jour…' : 'Ajouter à un jour…'),
      others.map(d => h('option', { value: d }, fmtDay(d)))) : null,
    h('button', { class: 'btn', type: 'button', onclick: () => go({ id: p.id, status: 'planned', day: null, order: null, decidedBy: meName() }, 'Gardé en idée') }, 'Garder en idée'),
    h('button', { class: 'btn ghost', type: 'button', onclick: () => go({ id: p.id, deleted: true, decidedBy: meName() }, 'Suggestion ignorée') }, 'Ignorer'));
}
function viewClaude(){
  const sugg = all('place').filter(p => p.status === 'suggested').sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  const day = currentDay();
  const presets = ['Que faire près de mes prochains arrêts aujourd’hui ?', 'Propose un restaurant pour ce soir près de mon dernier lieu.', 'Il pleut : quelles alternatives couvertes pour ma journée ?', 'Ma journée est-elle trop chargée ? Propose un ordre plus logique.'];
  const box = h('textarea', { id: 'ask-in', rows: '2', placeholder: 'Pose ta question…', style: 'flex:1' });
  return [
    h('div', null, h('div', { class: 'eyebrow' }, 'Ouvre Claude avec le contexte de la journée'), h('h2', null, 'Demander à Claude')),
    h('div', { class: 'panel', style: 'padding:12px;display:flex;flex-direction:column;gap:10px' },
      h('div', { class: 'row' }, presets.map(p => h('button', { class: 'btn', type: 'button', onclick: () => askClaude(p) }, p))),
      h('div', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-end' }, box, h('button', { class: 'btn primary', type: 'button', onclick: () => { const q = box.value.trim(); if (q) askClaude(q); } }, 'Demander')),
      h('div', { class: 'muted small' }, 'La question s’ouvre dans claude.ai (elle est aussi copiée, au cas où elle ne serait pas pré-remplie). Claude lit le dossier Drive et dépose ses propositions ici.')),
    h('div', null, h('div', { class: 'eyebrow' }, (n => n ? n + ' suggestion' + (n > 1 ? 's' : '') + ' à décider' : 'Suggestions')(sugg.filter(p => !mySugg(p)).length)),
      h('div', { class: 'muted small' }, 'De Claude ou de l’un de vous. Pour en faire une : « Ajouter un lieu », puis « Le suggérer aux autres ».')),
    sugg.length ? h('div', { class: 'stops panel' }, [...sugg.filter(p => !mySugg(p)), ...sugg.filter(mySugg)].map(p => h('div', { class: 'sec sugg' + (mySugg(p) ? ' mine' : ''), style: 'margin:8px;padding:10px 12px' },
      h('div', { class: 'spread' }, h('button', { class: 'linkish', type: 'button', onclick: () => openPlace(p.id), title: 'Ouvrir la fiche' }, h('strong', null, p.name)), kindChip(p.kind)),
      h('div', { class: 'small' }, h('span', { class: 'chip' + (p.suggestedBy ? ' solid' : '') }, mySugg(p) ? 'Ta suggestion · en attente' : 'De ' + suggBy(p)),
        h('span', { class: 'muted' }, ' ' + [p.city, p.day ? 'pour le ' + fmtDay(p.day) : 'sans date'].filter(Boolean).join(' · '))),
      p.note ? h('div', { class: 'muted', style: 'font-size:13.5px' }, rich(p.note)) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => openPlace(p.id) }, 'Voir la fiche')),
      suggActions(p, day)))) :
      h('div', { class: 'panel empty' }, h('span', null, 'Aucune suggestion en attente.')),
    recapPanel(),
  ];
}
// Récap du voyage : éléments `recap` (décisions, idées retenues, points ouverts) déposés par Claude ou saisis ici.
const RECAP = { ouvert: 'Points ouverts', decision: 'Décisions', idee: 'Idées retenues' };
const RECAP1 = { ouvert: 'Point ouvert', decision: 'Décision', idee: 'Idée retenue' };
function recapPanel(){
  const items = all('recap').sort((a, b) => (b.at || b.updatedAt || '').localeCompare(a.at || a.updatedAt || ''));
  const sel = h('select', { name: 's', id: 'rc-s', style: 'width:auto' }, Object.entries(RECAP1).map(([v, l]) => h('option', { value: v }, l)));
  const f = h('form', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-end', onsubmit: async e => {
    e.preventDefault(); const fd = new FormData(f); const text = String(fd.get('t') || '').trim(); if (!text) return; document.activeElement && document.activeElement.blur(); f.reset();
    await save({ id: 'rc-' + uid(), type: 'recap', section: fd.get('s'), text, by: meName(), at: new Date().toISOString(), done: false }, 'Ajouté au récap'); } },
    sel, h('input', { type: 'text', name: 't', id: 'rc-t', placeholder: 'Ajouter au récap…', style: 'flex:1' }), h('button', { class: 'btn', type: 'submit' }, 'OK'));
  return h('div', { class: 'panel' },
    h('div', { class: 'sec', style: 'padding-bottom:2px' }, h('div', { class: 'eyebrow' }, 'Récap du voyage')),
    Object.entries(RECAP).map(([k, l]) => { const l2 = items.filter(x => (x.section || 'ouvert') === k && !(k === 'ouvert' && x.done));
      return l2.length ? h('div', { class: 'sec' }, h('h3', null, l),
        l2.map(x => h('div', { class: 'frow' },
          k === 'ouvert' ? h('input', { type: 'checkbox', 'aria-label': 'Réglé', onchange: () => save({ id: x.id, done: true, doneAt: new Date().toISOString(), doneBy: meName() }, 'Point réglé') }) : null,
          h('span', { class: 'grow' }, x.text, h('span', { class: 'muted small' }, ' · ' + (x.by || x.updatedBy || '') + (x.at ? ' ' + fmtDay(isoDay(new Date(x.at))) : ''))),
          h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Retirer', onclick: () => save({ id: x.id, deleted: true }, 'Retiré du récap') }, '×')))) : null; }),
    items.some(x => x.section === 'ouvert' && x.done) ? h('details', { class: 'sec' }, h('summary', { class: 'muted small', style: 'cursor:pointer' }, 'Points réglés'),
      items.filter(x => x.section === 'ouvert' && x.done).map(x => h('div', { class: 'muted small strike' }, x.text))) : null,
    !items.length ? h('div', { class: 'sec muted small' }, 'Les décisions et points ouverts que Claude note après vos échanges apparaîtront ici. L’ancien fichier Récap.md reste lisible dans le Drive.') : null,
    h('div', { class: 'sec' }, f));
}

/* ---- Voyage, réglages ---- */
function tripForm(first){
  const t = trip() || {};
  const f = h('form', { class: first ? 'panel form' : 'form', style: first ? '' : 'padding:0', onsubmit: async e => {
    e.preventDefault(); const fd = new FormData(f);
    const name = String(fd.get('name')).trim(), start = fd.get('start'), end = fd.get('end');
    if (!name || !start || !end) return; if (end < start){ toast('La fin doit suivre le début.'); return; }
    document.activeElement && document.activeElement.blur();
    await save({ id: 'trip', type: 'trip', name, start, end, walkMax: +fd.get('walkMax') || 20 }, first ? 'Voyage créé' : 'Voyage mis à jour');
  } },
    first ? h('div', null, h('div', { class: 'eyebrow' }, 'Premier voyage'), h('h2', null, 'Ouvrir le carnet')) : null,
    h('label', { class: 'f' }, 'Nom', h('input', { type: 'text', name: 'name', id: 'tf-name', required: true, value: t.name || 'Japon', placeholder: 'Japon, hiver 2026' })),
    h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Arrivée', h('input', { type: 'date', name: 'start', id: 'tf-start', required: true, value: t.start || '' })), h('label', { class: 'f' }, 'Départ', h('input', { type: 'date', name: 'end', id: 'tf-end', required: true, value: t.end || '' }))),
    h('label', { class: 'f' }, 'Marche maximale quand le trajet le plus rapide n’est pas encore calculé', h('select', { name: 'walkMax', id: 'tf-walk' }, [10, 15, 20, 25, 30, 40].map(m => h('option', { value: m, selected: m === (t.walkMax || 20) ? true : null }, m + ' min')))),
    h('div', null, h('button', { class: 'btn primary', type: 'submit' }, first ? 'Créer le voyage' : 'Enregistrer')));
  return f;
}
function openTripSheet(){
  openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Voyage et réglages' },
    sheetHead('Voyage et réglages', close),
    trip() ? h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Ce voyage'), tripForm(false)) : null,
    trip() ? h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Listes'),
      LI ? safe(() => LI.tripEntry(), 'listes') : h('span', { class: 'muted small' }, 'Listes indisponibles pour l’instant : recharge l’appli.')) : null,
    h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Carte Google intégrée'),
      (() => { const f = h('form', { class: 'row', style: 'flex-wrap:nowrap', onsubmit: async e => { e.preventDefault(); const v = f.querySelector('input').value.trim(); f.querySelector('input').blur();
          await save({ id: 'config', type: 'config', mapsEmbedKey: v || null }, v ? 'Clé enregistrée dans le Drive' : 'Clé retirée'); } },
        h('input', { type: 'text', id: 'cfg-gkey', value: gKey(), placeholder: 'Clé Maps Embed API (AIza…)', autocomplete: 'off', style: 'flex:1' }), h('button', { class: 'btn', type: 'submit' }, 'Enregistrer')); return f; })(),
      h('div', { class: 'muted small' }, 'La clé est rangée dans le dossier Drive du voyage, pas dans le code public. Restreinte au site Tabi et aux API Maps Embed, Maps JavaScript et Places (New).')),
    h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Prise en main'),
      h('div', { class: 'small' }, 'Les fonctions essentielles en dix fiches, avec un bouton pour te montrer où toucher.'),
      h('div', null, GD ? GD.button() : h('span', { class: 'muted small' }, 'Guide indisponible pour l’instant : recharge l’appli.'))),
    h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Consommation Google et NAVITIME'), ...usagePanel()),
    h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Carte hors ligne'),
      h('div', { class: 'small' }, 'Télécharge le fond de carte autour de tous les lieux du voyage, à faire en Wi-Fi avant le départ.'),
      h('div', null, h('button', { class: 'btn', type: 'button', onclick: openOfflinePrep }, 'Préparer la carte hors ligne'))),
    h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Compte et synchronisation'),
      h('div', { class: 'small' }, S.account ? 'Connecté : ' + (S.account.displayName || '') + ' · ' + S.account.emailAddress : 'Non connecté'),
      h('div', { class: 'small muted' }, (S.lastSync ? 'Dernière synchro : ' + fmtDay(isoDay(new Date(S.lastSync))) + ' ' + fmtTime(S.lastSync) : 'Jamais synchronisé') + (S.pendingCount ? ' · ' + S.pendingCount + ' envoi(s) en attente' : '')),
      S.syncErr ? h('div', { class: 'banner warn' }, S.syncErr) : null,
      h('div', { class: 'row' },
        S.account ? h('button', { class: 'btn', type: 'button', onclick: syncManual }, 'Synchroniser maintenant') : h('button', { class: 'btn primary', type: 'button', onclick: () => connect(false) }, 'Se connecter avec Google'),
        h('a', { class: 'btn', href: 'https://drive.google.com/drive/folders/' + CONFIG.rootFolderId, target: '_blank', rel: 'noopener' }, 'Dossier Drive'),
        S.account ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
          if (S.pendingCount && !confirmTwice()) return;
          clearToken(); S.account = null; await idb.del('meta', 'account'); for (const s of ['items', 'outbox', 'blobs']) await idb.clear(s); S.items.clear(); S.folders = null; await idb.del('meta', 'folders'); await resetSync(); close(); renderAll(); } }, 'Se déconnecter') : null)),
    h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Installer sur le téléphone'), installHelp()),
    h('div', { class: 'sec' }, h('div', { class: 'muted small mono', id: 'app-version' }, 'Tabi v' + CONFIG.version + ' · contrat de données v' + CONFIG.readmeVersion)),
    h('div', { style: 'height:8px' })));
}
let confirmArmed = 0;
function confirmTwice(){ if (Date.now() - confirmArmed < 4000) return true; confirmArmed = Date.now(); toast(S.pendingCount + ' modification(s) pas encore envoyée(s) seraient perdues. Touche encore pour confirmer.'); return false; }

/* ---- panneaux ---- */
// Panneaux du bas : entrée à ressort, fermeture animée (bouton, fond, Échap) ou d'un geste vers le bas sur l'en-tête.
function openSheet(builder, once){
  const root = $('#sheetRoot');
  let first = true, closing = false;
  const finish = () => { if (S.sheet === st) S.sheet = null; root.replaceChildren(); document.removeEventListener('keydown', esc); };
  const close = instant => {
    if (closing) return; closing = true; document.removeEventListener('keydown', esc);
    const scrim = root.querySelector('.scrim');
    if (instant === true || !scrim || reducedMotion()){ finish(); return; }
    if (S.sheet === st) S.sheet = null;
    scrim.classList.add('leaving'); setTimeout(() => { if (!S.sheet) root.replaceChildren(); }, 220);
  };
  const esc = e => { if (e.key === 'Escape') close(); };
  if (S.sheet) S.sheet.close(true);
  document.addEventListener('keydown', esc);
  const st = { close, render(){ if (closing) return; if (once && root.firstChild) return; if (typingIn(root)){ S.deferred = true; return; } const top = (root.querySelector('.sheet') || {}).scrollTop || 0; const c = builder(close); if (!c){ close(true); return; }
    root.replaceChildren(h('div', { class: 'scrim' + (first ? ' enter' : ''), onclick: e => { if (e.target === e.currentTarget) close(); } }, c)); first = false;
    const sh = root.querySelector('.sheet'); if (sh){ sh.scrollTop = top; dragToClose(sh, close); } } };
  S.sheet = st; st.render();
}
function dragToClose(sh, close){
  const head = sh.querySelector('.sheet-head'); if (!head) return;
  let y0 = null, dy = 0;
  head.addEventListener('pointerdown', e => { if (e.target.closest('button, a, input, select')) return; y0 = e.clientY; dy = 0; sh.style.transition = 'none'; head.setPointerCapture(e.pointerId); });
  head.addEventListener('pointermove', e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
  const end = () => { if (y0 == null) return; y0 = null; sh.style.transition = ''; if (dy > 90) close(); else sh.style.transform = ''; };
  head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
}
const sheetHead = (title, close) => h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'btn ghost', type: 'button', onclick: close, 'aria-label': 'Fermer' }, 'Fermer'));

/* ================= bibliothèque de lieux (lieux.js) ================= */
// Noms des lieux connus autour d'un point (Google si la clé le permet, sinon OpenStreetMap).
async function nearbyNames(at){
  const radius = Math.max(40, Math.min(150, Math.round((at.acc || 30) * 1.5)));
  if (gKey()){ try { bumpG('near'); const l = await googleNearby(gKey(), at, radius); if (l.length) return l; } catch (e){ console.warn('Tabi nearby', e); } }
  return osmNearby(at, radius);
}
const L = installLieux({ h, S, all, live, save, toast, uid, meName, num, dist, fmtDist, fmtDay, fmtTime, isoDay, todayIso, tripDays, currentDay, daySeq, hasPos,
  kindIcon, kindKey, KINDS, KIND_ICONS, kindChip, openSheet, sheetHead, mediaOf, thumbs, mediaUrl, uploadButton, addMediaFile, readExif, schedule, renderAll,
  M, markerEl, mapPanel, mapTools, startPlacing, nextOrder, duringTrip, dayAnchors, placeUrl, openPlace, openPlaceForm, refreshDayLegs, LS, CONFIG,
  nearbyNames, viewIdeas, placesOf, addrButton, openPhoto, parseCoords });
const FR = installFrise({ h, S, all, live, save, toast, fmtDay, todayIso, tripDays, trip, daySeq, bookings, bookingsOf, mediaOf, places, placesOf,
  openPlace, openBooking, openSheet, sheetHead, kindIcon, kindKey, KINDS, LS, renderAll });
// Recherche d'une adresse, pour les agences Yamato : Google si une clé est enregistrée, sinon (ou sans résultat) OpenStreetMap.
async function geoSearch(q){
  const session = uid() + uid(); let err = null;
  if (gKey()) try {
    const c = tripDays().includes(todayIso()) ? todayIso() : currentDay(); const b = (c ? daySeq(c).seq.find(hasPos) : null) || places().find(hasPos) || { lat: 35.68, lng: 139.76 };
    bumpG('ac'); const l = await googleAutocomplete(gKey(), q, { lat: b.lat, lng: b.lng }, session); if (l.length) return { session, list: l };
  } catch (e){ err = e; console.warn('Tabi adresse', e); }
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=jp&accept-language=fr,en,ja&q=' + encodeURIComponent(q));
  if (!r.ok) throw err || new Error('recherche ' + r.status);
  return { session, list: (await r.json()).map(x => ({ src: 'osm', name: x.name || x.display_name.split(',')[0], sub: x.display_name, lat: +x.lat, lng: +x.lon })) };
}
async function geoResolve(r, session){
  if (r.src !== 'g') return { lat: r.lat, lng: r.lng };
  bumpG('det'); const d = await googlePlace(gKey(), r.id, session); return { lat: d.lat, lng: d.lng };
}
const YM = installYamato({ h, S, all, live, save, toast, uid, meName, fmtDay, todayIso, bookings, places, openSheet, sheetHead, LS, schedule, num, dist, fmtDist, geoSearch, geoResolve, CONFIG });
// Le guide est chargé à part : s'il manque (mise à jour en cours, réseau), l'appli démarre quand même.
import('./guide.js').then(m => { GD = m.installGuide({ h, S, LS, openSheet, sheetHead, switchView, openTripSheet, toast, ICONS, trip }); renderAll(); })
  .catch(e => console.warn('Tabi guide', e));
import('./depart.js').then(m => { DP = m.installDepart({ outOf, into, S, live, bookings, hasPos, pkey, legSig, legInfo, daySeq, tripDays, currentDay, todayIso, addDays, save, setLeg, computeWalk, navKey, navUsage, navQuota, bumpNav, navitimeRoutes, navTranslate, trOf, dist, schedule }); renderAll(); })
  .catch(e => console.warn('Tabi départ', e));
import('./parcours.js').then(m => { PC = m.installParcours({ h, S, M, live, all, save, removeItem, toast, meName, walkRoute, shapeCoords, dist, fmtDist, markerEl, startPlacing, updateMap, renderAll, currentDay, schedule, openPlace, openSheet, sheetHead }); M.sig = ''; renderAll(); })
  .catch(e => console.warn('Tabi parcours', e));
import('./trajet.js').then(m => { TJ = m.installTrajet({ h, S, M, live, all, bookings, save, removeItem, toast, meName, markerEl, updateMap, renderAll, currentDay, todayIso, schedule, openPlace, openSheet, sheetHead, geoSearch, geoResolve, durTxt, navKey, navUsage, navQuota, bumpNav, navitimeRoutes }); M.sig = ''; renderAll(); })
  .catch(e => console.warn('Tabi trajet', e));
import('./listes.js').then(m => { LI = m.installListes({ h, S, all, live, save, toast, uid, meName, trip, todayIso, fmtDay, fmtTime, isoDay, openSheet, sheetHead, LS, syncNow }); renderAll(); })
  .catch(e => console.warn('Tabi listes', e));
import('./pratique.js').then(m => { PR = m.installPratique({ h, urlsIn, webLink, S, all, live, save, toast, meName, openSheet, sheetHead, addMediaFile, mediaUrl, fmtDay, fmtTime, isoDay }); renderAll(); })
  .catch(e => console.warn('Tabi pratique', e));
import('./appel.js').then(m => { AP = m.installAppel({ h, S, LS, live, save, toast, uid, meName, openSheet, sheetHead, fmtDay, todayIso, placeUrl,
  isJapan: (p, b) => { const a = safe(() => nearAnchor(p, b), 'appel'); return a ? a.ja : JA_RE.test([p, b].map(x => x ? (x.nameJa || '') + (x.name || x.title || '') : '').join('')) || /^(\+81|0\d{1,4}-)/.test((p && p.phone) || (b && b.phone) || ''); } }); renderAll(); })
  .catch(e => console.warn('Tabi appel', e));

/* ================= démarrage ================= */
(async function boot(){
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Tabi SW', e));
  try { await loadLocal(); } catch (e){ console.warn('Tabi cache', e); }
  renderAll();
})();

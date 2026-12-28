// Accès Google Drive depuis le navigateur : connexion (Google Identity Services) et appels à l'API Drive v3.
import { CONFIG } from './config.js';

const API = 'https://www.googleapis.com/drive/v3';
const UP = 'https://www.googleapis.com/upload/drive/v3';
const ALL = 'supportsAllDrives=true';

let token = null, tokenExp = 0, client = null, pending = null;

export class DriveError extends Error { constructor(code, msg, status){ super(msg || code); this.code = code; this.status = status; } }

const GIS = 'https://accounts.google.com/gsi/client';
const gisOk = () => !!(window.google && google.accounts && google.accounts.oauth2);
// Appli ouverte sans réseau : le script de connexion Google n'a pas pu se charger, on le redemande dès que possible.
let gisAsked = 0;
export function preloadGis(){
  if (gisOk() || Date.now() - gisAsked < 8000) return gisOk();
  if (performance.now() < 5000) return false; // la balise de index.html est encore en train de charger
  gisAsked = Date.now();
  const s = document.createElement('script'); s.src = GIS; s.async = true; s.onerror = () => { gisAsked = 0; s.remove(); }; document.head.append(s);
  return false;
}
function gisReady(){
  return new Promise((res, rej) => {
    let n = 0;
    (function wait(){ if (gisOk()) return res(); preloadGis();
      if (++n > 100) return rej(new DriveError('gis', 'le service de connexion Google ne répond pas. Réessaie dans un instant.'));
      setTimeout(wait, 100); })();
  });
}

// Reste moins de 10 min : à renouveler au prochain geste, avant que ça bloque la synchro.
export const tokenStale = () => !token || Date.now() > tokenExp - 10 * 60e3;
export function hasToken(){ return !!token && Date.now() < tokenExp - 60000; }
export function clearToken(){ if (token && window.google) try { google.accounts.oauth2.revoke(token); } catch {} token = null; tokenExp = 0; }

// Doit être appelé depuis un geste de l'utilisateur (clic) : le navigateur bloque sinon la fenêtre Google.
export async function signIn({ hint, silent } = {}){
  if (!CONFIG.clientId) throw new DriveError('config', 'ID client Google non configuré.');
  if (!gisOk()) await gisReady();
  // Une fenêtre Google fermée par le téléphone ne prévient pas toujours : au-delà de 3 s, un nouveau geste repart de zéro.
  if (pending && Date.now() - pending.at < 3000) return pending.p;
  const me = { at: Date.now() }; pending = me;
  me.p = new Promise((res, rej) => {
    const done = () => { clearTimeout(t); if (pending === me) pending = null; };
    const t = setTimeout(() => { done(); rej(new DriveError('closed')); }, 120e3);
    client = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.clientId, scope: CONFIG.scope, hint,
      callback: r => {
        done();
        if (r.error) return rej(new DriveError('denied', r.error_description || r.error));
        token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000; res(token);
      },
      error_callback: e => { done(); rej(new DriveError(e && e.type === 'popup_closed' ? 'closed' : 'popup', e && e.message)); },
    });
    client.requestAccessToken({ prompt: silent ? '' : 'select_account' });
  });
  return me.p;
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const inflight = new Set();
// Au retour dans l'appli, les requêtes parties avant la mise en veille sont mortes : on les coupe, elles repartent aussitôt.
export function resetNet(){ for (const c of inflight) c.abort(); }

// Un essai, avec délai maximal (lecture de la réponse comprise). `as` : 'auto' (JSON ou texte), 'text', 'blob', 'raw'.
async function once(url, opts, as, timeout){
  if (!hasToken()) throw new DriveError('auth', 'Connexion Google expirée.');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout); inflight.add(ctl);
  try {
    let r;
    try { r = await fetch(url, { ...opts, signal: ctl.signal, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } }); }
    catch { throw new DriveError('network', 'Pas de réseau.'); }
    if (r.status === 401){ token = null; throw new DriveError('auth', 'Connexion Google expirée.', 401); }
    if (!r.ok){
      let msg = r.statusText, why = ''; try { const j = await r.json(); msg = (j.error && j.error.message) || msg; why = (j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || ''; } catch {}
      const busy = r.status >= 500 || r.status === 429 || r.status === 408 || (r.status === 403 && /rateLimit/i.test(why)); // Google demande de ralentir : ce n'est pas un refus d'accès
      throw new DriveError(busy ? 'server' : r.status === 403 || r.status === 404 ? 'access' : 'http', msg, r.status);
    }
    if (as === 'raw') return r;
    try {
      if (as === 'blob') return await r.blob();
      const txt = await r.text();
      return as !== 'text' && (r.headers.get('content-type') || '').includes('json') ? JSON.parse(txt) : txt;
    } catch (e){ if (e instanceof SyntaxError) throw e; throw new DriveError('network', 'Pas de réseau.'); }
  } finally { clearTimeout(t); inflight.delete(ctl); }
}
// Lectures et mises à jour : deux nouveaux essais avant d'échouer (réseau qui bascule, Google occupé).
// Créations (POST) : un seul essai, pour ne pas créer deux fois le même fichier.
async function call(url, opts = {}, as = 'auto', timeout = 20e3){
  const tries = (opts.method || 'GET') === 'POST' ? 1 : 3;
  for (let i = 1; ; i++){
    try { return await once(url, opts, as, timeout); }
    catch (e){ if (i >= tries || !(e.code === 'network' || e.code === 'server')) throw e; await wait(i * 700 + Math.random() * 300); }
  }
}

export const drive = {
  me: () => call(`${API}/about?fields=user(displayName,emailAddress)`).then(j => j.user),
  get: (id, fields = 'id,name,mimeType,webViewLink') => call(`${API}/files/${id}?fields=${encodeURIComponent(fields)}&${ALL}`),
  async list(folderId, extraQ = ''){
    const out = []; let pageToken = '';
    const q = `'${folderId}' in parents and trashed=false${extraQ ? ' and ' + extraQ : ''}`;
    const fields = 'nextPageToken,files(id,name,mimeType,version,md5Checksum,modifiedTime)';
    do {
      const j = await call(`${API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&pageSize=1000&includeItemsFromAllDrives=true&${ALL}${pageToken ? '&pageToken=' + pageToken : ''}`);
      out.push(...(j.files || [])); pageToken = j.nextPageToken || '';
    } while (pageToken);
    return out;
  },
  async child(folderId, name, mimeType){
    const files = await drive.list(folderId, `name='${name.replace(/'/g, "\\'")}'` + (mimeType ? ` and mimeType='${mimeType}'` : ''));
    return files[0] || null;
  },
  createFolder: (parent, name) => call(`${API}/files?fields=id&${ALL}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }) }),
  readJson: id => call(`${API}/files/${id}?alt=media&${ALL}`, {}, 'text').then(t => JSON.parse(t)),
  async createJson(parent, name, obj){
    const b = 'tabi' + Math.random().toString(36).slice(2);
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: 'application/json' })}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(obj)}\r\n--${b}--`;
    return call(`${UP}/files?uploadType=multipart&fields=id,version,md5Checksum,modifiedTime&${ALL}`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  },
  updateJson: (id, obj) => call(`${UP}/files/${id}?uploadType=media&fields=id,version,md5Checksum,modifiedTime,parents&${ALL}`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) }),
  readText: id => call(`${API}/files/${id}?alt=media&${ALL}`, {}, 'text'),
  updateText: (id, text, mime = 'text/markdown') => call(`${UP}/files/${id}?uploadType=media&fields=id,version&${ALL}`,
    { method: 'PATCH', headers: { 'Content-Type': mime + '; charset=UTF-8' }, body: text }),
  async createText(parent, name, text, mime = 'text/markdown'){
    const b = 'tabi' + Math.random().toString(36).slice(2);
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: mime })}\r\n--${b}\r\nContent-Type: ${mime}; charset=UTF-8\r\n\r\n${text}\r\n--${b}--`;
    return call(`${UP}/files?uploadType=multipart&fields=id,version&${ALL}`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  },
  move: (id, to, from) => call(`${API}/files/${id}?addParents=${to}&removeParents=${from}&fields=id&${ALL}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  trash: id => call(`${API}/files/${id}?fields=id&${ALL}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }),
  // Envoi de fichier (photo, billet) en deux temps pour supporter les gros fichiers.
  async upload(parent, name, blob, mime, appProperties){
    const init = await call(`${UP}/files?uploadType=resumable&fields=id,webViewLink&${ALL}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime },
      body: JSON.stringify({ name, parents: [parent], mimeType: mime, appProperties }) }, 'raw');
    const loc = init.headers.get('Location'); if (!loc) throw new DriveError('http', 'Envoi refusé par Drive.');
    let r; try { r = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': mime }, body: blob, signal: AbortSignal.timeout ? AbortSignal.timeout(300e3) : undefined }); } catch { throw new DriveError('network', 'Pas de réseau.'); }
    if (!r.ok) throw new DriveError(r.status >= 500 || r.status === 429 ? 'server' : 'http', 'Envoi interrompu (' + r.status + ').', r.status);
    return r.json();
  },
  blob: id => call(`${API}/files/${id}?alt=media&${ALL}`, {}, 'blob', 120e3),
};

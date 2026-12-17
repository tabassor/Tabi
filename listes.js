// Tabi — listes de départ (« Maison » à faire avant de partir, « Valises »), rattachées au voyage du dossier Drive.
// Module à part, chargé séparément par app.js : s'il manque ou plante, l'itinéraire et le reste de l'appli continuent.
//
// Données (contrat Drive v8, voir drive-readme.md) : un fichier par élément, pour que deux personnes puissent
// cocher en même temps sans s'écraser.
//   checklist : { id, type: "checklist", name, kind: "depart", order, defaultAssignee }   (« tous » ou un prénom)
//   check     : { id, type: "check", listId, label, assignee, done, doneBy, doneAt, order, by, at }
//   travelers : { id: "voyageurs", type: "travelers", names: ["…"] }   (les personnes à qui on attribue)
// Retirer un élément = pierre tombale (`deleted: true`) : marche aussi sur un fichier Drive créé par quelqu'un d'autre.

export const ALL = 'tous';
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const same = (a, b) => !!a && !!b && norm(a) === norm(b);
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.at || '').localeCompare(String(b.at || ''));

// Éléments visibles par une personne (« Mes éléments ») : ce qui lui est attribué, puis ce qui est pour tous.
export function mine(items, who){
  return { own: items.filter(c => same(c.assignee, who)), shared: items.filter(c => !c.assignee || c.assignee === ALL) };
}
export function progress(items){ return { done: items.filter(c => c.done).length, total: items.length }; }

const CSS = `
.dp-card{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;width:100%;text-align:left;padding:12px 14px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);color:var(--ink)}
.dp-card .dp-ic{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:var(--stamp-soft);color:var(--stamp);font-family:var(--f-display);font-weight:700;font-size:17px}
.dp-card b{font-family:var(--f-display);font-size:15.5px}
.dp-card .dp-sum{display:flex;gap:10px;flex-wrap:wrap;margin-top:2px;font-size:13px;color:var(--muted)}
.dp-card .dp-sum span b{font-family:var(--f-mono);font-size:13px;color:var(--ink)}
.dp-card .dp-sum .ok b{color:var(--ok)}
.dp-bar{height:4px;border-radius:2px;background:var(--line);overflow:hidden;margin-top:6px}
.dp-bar i{display:block;height:100%;background:var(--ok);transition:width .3s}
.dp-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.dp-tabs button{border:1px solid var(--line);background:var(--surface);border-radius:10px;padding:8px 10px;text-align:left;font-weight:700}
.dp-tabs button span{display:block;font-family:var(--f-mono);font-size:12px;font-weight:600;color:var(--muted)}
.dp-tabs button[aria-pressed="true"]{background:var(--ink);color:var(--surface);border-color:var(--ink)}
.dp-tabs button[aria-pressed="true"] span{color:inherit;opacity:.8}
.dp-who{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
.dp-who button{flex:none;border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:4px 12px;font-size:13.5px;font-weight:600}
.dp-who button[aria-pressed="true"]{background:var(--stamp);border-color:var(--stamp);color:#fff}
.dp-list{display:flex;flex-direction:column}
.dp-item{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:6px;align-items:center;border-top:1px solid var(--line);padding:4px 0;min-height:52px}
.dp-item:first-child{border-top:0}
.dp-chk{width:44px;height:44px;display:grid;place-items:center;border:0;background:transparent;padding:0}
.dp-chk i{width:26px;height:26px;border-radius:7px;border:2px solid var(--muted);display:grid;place-items:center;font-style:normal;font-weight:700;color:#fff;transition:background-color .15s,border-color .15s}
.dp-item.done .dp-chk i{background:var(--ok);border-color:var(--ok)}
.dp-lab{min-width:0;border:0;background:transparent;text-align:left;padding:6px 0;font-size:15.5px;overflow-wrap:anywhere}
.dp-item.done .dp-lab{color:var(--muted);text-decoration:line-through}
.dp-by{display:block;font-size:12px;color:var(--muted);text-decoration:none}
.dp-as{max-width:7.5em;border:1px solid var(--line);border-radius:999px;background:var(--paper);font-size:12.5px;font-weight:600;padding:4px 6px;color:var(--ink)}
.dp-as.all{color:var(--muted)}
.dp-h{margin-top:6px}
.dp-edit{display:flex;gap:6px;flex-wrap:wrap;align-items:center;grid-column:2 / -1;padding:4px 0}
.dp-edit input{flex:1 1 160px;min-width:0}
.dp-add{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;align-items:center}
.dp-add input{min-width:0}
`;

export function installListes(X){
  const { h, S, all, live, save, toast, uid, meName, trip, todayIso, fmtDay, fmtTime, isoDay, openSheet, sheetHead, LS, syncNow } = X;
  if (!document.getElementById('dp-css')) document.head.append(h('style', { id: 'dp-css' }, CSS));

  const lists = () => all('checklist').sort(byOrder);
  const itemsOf = id => all('check').filter(c => c.listId === id).sort(byOrder);
  // Personnes : l'élément « voyageurs » s'il existe, sinon ceux qu'on voit dans les données (aucun prénom dans le code).
  function people(){
    const t = live('voyageurs');
    const out = [];
    const add = n => { n = String(n || '').trim(); if (n && n !== ALL && n !== 'Claude' && !out.some(x => same(x, n))) out.push(n); };
    (t && Array.isArray(t.names) ? t.names : []).forEach(add);
    if (!out.length){ add(meName()); all('check').forEach(c => add(c.assignee)); }
    else all('check').forEach(c => add(c.assignee));
    return out;
  }
  const meIn = () => people().find(p => same(p, meName())) || null;
  // Personne affichée dans « Mes éléments » : soi-même (prénom du compte Google) ; on peut regarder les éléments d'un autre
  // le temps du panneau (Lucie qui prépare la valise d'une fille). Si le compte n'est pas reconnu, le choix est retenu sur l'appareil.
  const ui = { list: LS.get('tabi.listes.liste') || null, mode: LS.get('tabi.listes.vue') || 'moi', edit: null, confirmDel: null, who: null };
  const known = n => n && people().find(p => same(p, n)) || null;
  const meOrSaved = () => meIn() || known(LS.get('tabi.listes.qui'));
  const who = () => known(ui.who) || meOrSaved();
  const pick = p => { ui.who = p; if (!meIn()) LS.set('tabi.listes.qui', p); };
  const curList = () => { const ls = lists(); return ls.find(l => l.id === ui.list) || ls[0] || null; };
  const label = a => !a || a === ALL ? 'Tous' : a;

  async function toggle(c){
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
    const done = !c.done;
    await save({ id: c.id, done, doneBy: done ? meName() : null, doneAt: done ? new Date().toISOString() : null });
  }
  const assign = (c, a) => save({ id: c.id, assignee: a || ALL }, 'Attribué à ' + label(a));
  async function add(list, text, assignee){
    const lines = text.split(/\n|;/).map(s => s.trim()).filter(Boolean); if (!lines.length) return;
    let o = Math.max(0, ...itemsOf(list.id).map(c => c.order ?? 0));
    for (const l of lines) await save({ id: 'chk-' + uid(), type: 'check', listId: list.id, label: l, assignee: assignee || ALL, done: false, order: ++o, by: meName(), at: new Date().toISOString() });
    toast(lines.length > 1 ? lines.length + ' éléments ajoutés' : 'Ajouté');
  }
  async function createLists(){
    const base = [['maison', 'Maison'], ['valises', 'Valises']];
    for (const [k, n] of base){ if (!lists().some(l => norm(l.name) === k)) await save({ id: 'liste-depart-' + k, type: 'checklist', name: n, kind: 'depart', order: base.findIndex(b => b[0] === k) + 1, defaultAssignee: ALL }); }
    toast('Listes créées');
  }

  function assignSelect(c){
    const ps = people(); const cur = c.assignee || ALL;
    const opts = [ALL, ...ps]; if (!opts.some(o => o === cur || same(o, cur))) opts.push(cur);
    return h('select', { class: 'dp-as' + (cur === ALL ? ' all' : ''), 'aria-label': 'Responsable de « ' + c.label + ' »', id: 'dp-as-' + c.id,
      onchange: e => { const v = e.target.value; e.target.blur(); assign(c, v); } },
      opts.map(o => h('option', { value: o, selected: (o === cur || (o !== ALL && same(o, cur))) ? true : null }, label(o))));
  }
  function row(c, showAssignee){
    const doneTxt = c.done ? '✓ ' + (c.doneBy || '?') + (c.doneAt ? ' · ' + fmtDay(isoDay(new Date(c.doneAt)), { day: 'numeric', month: 'short' }) + ' ' + fmtTime(c.doneAt) : '') : null;
    if (ui.edit === c.id){
      const inp = h('input', { type: 'text', id: 'dp-ed-' + c.id, value: c.label, 'aria-label': 'Libellé' });
      const ok = async () => { const v = inp.value.trim(); inp.blur(); ui.edit = null; if (v && v !== c.label) await save({ id: c.id, label: v }, 'Modifié'); else S.sheet && S.sheet.render(); };
      return h('div', { class: 'dp-item' + (c.done ? ' done' : '') },
        h('span'),
        h('div', { class: 'dp-edit' }, inp, h('button', { class: 'btn primary small', type: 'button', onclick: ok }, 'OK'),
          ui.confirmDel === c.id
            ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => { ui.edit = null; ui.confirmDel = null; await save({ id: c.id, deleted: true }, 'Retiré de la liste'); } }, 'Confirmer')
            : h('button', { class: 'btn danger small', type: 'button', onclick: () => { ui.confirmDel = c.id; S.sheet && S.sheet.render(); } }, 'Retirer'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => { ui.edit = null; ui.confirmDel = null; S.sheet && S.sheet.render(); } }, 'Annuler')));
    }
    return h('div', { class: 'dp-item' + (c.done ? ' done' : ''), 'data-id': c.id },
      h('button', { class: 'dp-chk', type: 'button', role: 'checkbox', 'aria-checked': String(!!c.done), 'aria-label': (c.done ? 'Décocher ' : 'Cocher ') + c.label, onclick: () => toggle(c) }, h('i', null, c.done ? '✓' : '')),
      h('button', { class: 'dp-lab', type: 'button', title: 'Modifier', onclick: () => { ui.edit = c.id; ui.confirmDel = null; S.sheet && S.sheet.render(); setTimeout(() => { const i = document.getElementById('dp-ed-' + c.id); if (i) i.focus(); }, 30); } },
        c.label, doneTxt ? h('span', { class: 'dp-by' }, doneTxt) : null, c._pending ? h('span', { class: 'dp-by' }, 'non synchronisé') : null),
      showAssignee ? assignSelect(c) : h('span'));
  }
  const sortDone = l => [...l.filter(c => !c.done), ...l.filter(c => c.done)];

  function addForm(list, defAssignee){
    const ps = people();
    const inp = h('input', { type: 'text', id: 'dp-new-' + list.id, placeholder: 'Ajouter un élément…', enterkeyhint: 'done', 'aria-label': 'Nouvel élément' });
    const sel = h('select', { class: 'dp-as', id: 'dp-new-as-' + list.id, 'aria-label': 'Responsable du nouvel élément' },
      [ALL, ...ps].map(o => h('option', { value: o, selected: (o === defAssignee || (o !== ALL && same(o, defAssignee))) ? true : null }, label(o))));
    const go = async e => { e && e.preventDefault(); const v = inp.value; if (!v.trim()) return; inp.value = ''; await add(list, v, sel.value); setTimeout(() => { const i = document.getElementById('dp-new-' + list.id); if (i) i.focus(); }, 60); };
    return h('form', { class: 'dp-add', onsubmit: go }, inp, sel, h('button', { class: 'btn primary', type: 'submit' }, 'Ajouter'));
  }

  function body(close){
    const ls = lists();
    if (!ls.length) return [h('div', { class: 'sec' },
      h('div', null, 'Aucune liste de départ pour ce voyage.'),
      h('div', null, h('button', { class: 'btn primary', type: 'button', onclick: createLists }, 'Créer les listes « Maison » et « Valises »')))];
    const L = curList(); ui.list = L.id;
    const items = itemsOf(L.id); const pr = progress(items);
    const w = who(); const ps = people();
    const out = [];
    out.push(h('div', { class: 'sec' },
      h('div', { class: 'dp-tabs', role: 'group', 'aria-label': 'Liste' }, ls.map(l => { const p = progress(itemsOf(l.id));
        return h('button', { type: 'button', 'aria-pressed': String(l.id === L.id), onclick: () => { ui.list = l.id; LS.set('tabi.listes.liste', l.id); ui.edit = null; S.sheet.render(); } },
          l.name, h('span', null, p.done + '/' + p.total + (p.total && p.done === p.total ? ' ✓' : ''))); })),
      h('div', { class: 'dp-bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + (pr.total ? Math.round(100 * pr.done / pr.total) : 0) + '%' })),
      h('div', { class: 'spread' },
        h('div', { class: 'seg-row', role: 'group', 'aria-label': 'Vue' },
          h('button', { type: 'button', class: 'seg' + (ui.mode === 'moi' ? ' on' : ''), 'aria-pressed': String(ui.mode === 'moi'), onclick: () => { ui.mode = 'moi'; LS.set('tabi.listes.vue', 'moi'); S.sheet.render(); } }, 'Mes éléments'),
          h('button', { type: 'button', class: 'seg' + (ui.mode === 'tout' ? ' on' : ''), 'aria-pressed': String(ui.mode === 'tout'), onclick: () => { ui.mode = 'tout'; LS.set('tabi.listes.vue', 'tout'); S.sheet.render(); } }, 'Tout')),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { syncNow && syncNow(); toast('Mise à jour…'); } }, '↻ Actualiser'))));

    if (ui.mode === 'moi'){
      out.push(h('div', { class: 'sec' },
        h('div', { class: 'dp-who', role: 'group', 'aria-label': 'Les éléments de' }, ps.map(p => h('button', { type: 'button', 'aria-pressed': String(same(p, w)), onclick: () => { pick(p); S.sheet.render(); } }, same(p, meName()) ? p + ' (moi)' : p))),
        !w ? h('div', { class: 'banner' }, 'Choisis ton prénom ci-dessus : tes éléments s’afficheront en premier.') : null));
      const { own, shared } = mine(items, w);
      const left = own.filter(c => !c.done).length + shared.filter(c => !c.done).length;
      out.push(h('div', { class: 'sec' },
        h('div', { class: 'eyebrow dp-h' }, (w ? 'À ' + w : 'Attribué') + ' · ' + own.filter(c => c.done).length + '/' + own.length),
        own.length ? h('div', { class: 'dp-list' }, sortDone(own).map(c => row(c, false))) : h('div', { class: 'muted small' }, w ? 'Rien d’attribué à ' + w + ' dans cette liste.' : '—'),
        h('div', { class: 'eyebrow dp-h' }, 'Pour tous · ' + shared.filter(c => c.done).length + '/' + shared.length),
        shared.length ? h('div', { class: 'dp-list' }, sortDone(shared).map(c => row(c, false))) : h('div', { class: 'muted small' }, 'Rien pour tous.'),
        left === 0 && (own.length + shared.length) ? h('div', { class: 'banner' }, 'Tout est coché de ton côté.') : null,
        addForm(L, w || L.defaultAssignee || ALL)));
    } else {
      out.push(h('div', { class: 'sec' },
        items.length ? h('div', { class: 'dp-list' }, items.map(c => row(c, true))) : h('div', { class: 'muted' }, 'Liste vide.'),
        addForm(L, L.defaultAssignee || ALL),
        h('div', { class: 'muted small' }, 'Touche un libellé pour le modifier ou le retirer. Plusieurs éléments d’un coup : sépare-les par « ; ».')));
    }
    out.push(h('div', { class: 'sec' }, h('details', null, h('summary', { class: 'eyebrow', style: 'cursor:pointer' }, 'Personnes'),
      peopleForm())));
    return out;
  }
  function peopleForm(){
    const t = live('voyageurs');
    const f = h('form', { class: 'row', style: 'flex-wrap:nowrap;margin-top:6px', onsubmit: async e => {
      e.preventDefault(); const v = f.querySelector('input').value; f.querySelector('input').blur();
      const names = [...new Set(v.split(/[,;]/).map(s => s.trim()).filter(Boolean))];
      await save({ id: 'voyageurs', type: 'travelers', names }, 'Personnes enregistrées'); } },
      h('input', { type: 'text', id: 'dp-people', value: (t && t.names ? t.names : people()).join(', '), style: 'flex:1', 'aria-label': 'Prénoms, séparés par des virgules' }),
      h('button', { class: 'btn', type: 'submit' }, 'OK'));
    return h('div', null, h('div', { class: 'muted small' }, 'Les prénoms à qui on peut attribuer un élément, séparés par des virgules. Le prénom doit être celui du compte Google pour que « Mes éléments » le reconnaisse.'), f);
  }

  function open(listId){
    if (listId){ ui.list = listId; }
    ui.edit = null; ui.confirmDel = null; ui.who = null;
    if (syncNow) setTimeout(() => syncNow(), 200);
    openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Listes de départ' },
      sheetHead('Listes de départ', close), ...body(close), h('div', { style: 'height:12px' })));
  }

  // Carte d'accueil (Journée et Itinéraire) : un geste pour ouvrir les listes.
  function homeCard(){
    const ls = lists(); if (!ls.length) return null;
    const t = trip(); const td = todayIso();
    if (t && t.end && td > t.end) return null;
    const per = ls.map(l => ({ l, ...progress(itemsOf(l.id)) }));
    const total = per.reduce((s, x) => s + x.total, 0), done = per.reduce((s, x) => s + x.done, 0);
    if (!total && t && t.start && td > t.start) return null;
    if (total && done === total && t && t.start && td > t.start) return null;
    const w = meOrSaved();
    const myLeft = w ? all('check').filter(c => !c.done && same(c.assignee, w) && ls.some(l => l.id === c.listId)).length : 0;
    return h('button', { class: 'dp-card', type: 'button', id: 'dp-home', onclick: () => open(), 'aria-label': 'Ouvrir les listes de départ' },
      h('span', { class: 'dp-ic', 'aria-hidden': 'true' }, '✓'),
      h('span', null,
        h('b', null, 'Listes de départ'),
        h('span', { class: 'dp-sum' }, per.map(x => h('span', { class: x.total && x.done === x.total ? 'ok' : '' }, x.l.name + ' ', h('b', null, x.done + '/' + x.total))),
          w && myLeft ? h('span', null, 'à ' + w + ' : ', h('b', null, String(myLeft))) : null),
        h('span', { class: 'dp-bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + (total ? Math.round(100 * done / total) : 0) + '%' }))),
      h('span', { class: 'leg-go', 'aria-hidden': 'true' }, '›'));
  }
  // Entrée dans « Voyage et réglages » (toujours disponible, même après le départ).
  function tripEntry(){
    const ls = lists();
    const txt = ls.length ? ls.map(l => { const p = progress(itemsOf(l.id)); return l.name + ' ' + p.done + '/' + p.total; }).join(' · ') : 'Aucune liste';
    return h('div', null, h('div', { class: 'small muted' }, txt), h('div', { style: 'margin-top:6px' }, h('button', { class: 'btn', type: 'button', onclick: () => open() }, 'Ouvrir les listes de départ')));
  }
  return { open, homeCard, tripEntry, lists, itemsOf, people };
}

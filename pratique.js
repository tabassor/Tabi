// Tabi — note pratique d'une étape : texte libre et photos (place de parking, numéro de chambre, code ou casier
// de consigne, casier aux bains…), affichée directement sur la carte de l'étape dans la journée.
// Module à part, chargé séparément par app.js : s'il manque ou plante, l'itinéraire s'affiche quand même.
//
// Données (contrat Drive v8) :
//   memo  : { id: "memo-<id de l'étape>", type: "memo", placeId | bookingId, text, by, at }   (une par étape)
//   media : role "pratique", rattachée par placeId ou bookingId (jamais dans les souvenirs ni dans les photos de l'étape)
// Retirer une photo = pierre tombale (`deleted: true`), le fichier reste dans le Drive.

const CSS = `
.pm-card{display:flex;gap:8px;align-items:flex-start;margin:6px 0 0;padding:6px 8px;border-radius:8px;background:color-mix(in srgb,#E8B931 16%,var(--surface));border:1px solid color-mix(in srgb,#E8B931 45%,var(--line));text-align:left;width:100%;color:var(--ink)}
.pm-card .pm-k{font-family:var(--f-display);font-weight:700;font-size:11px;color:#8A6A12;border:1.5px solid currentColor;border-radius:4px;padding:0 3px;line-height:1.35;flex:none;margin-top:2px}
.pm-card .pm-t{flex:1;min-width:0;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.pm-card .pm-ph{display:flex;gap:4px;flex:none}
.pm-card .pm-ph img{width:40px;height:40px;object-fit:cover;border-radius:6px;border:1px solid var(--line);display:block;background:var(--paper)}
.pm-card .pm-ph .more{width:40px;height:40px;border-radius:6px;display:grid;place-items:center;background:var(--paper);font-size:12px;font-weight:700;color:var(--muted)}
.pm-sec textarea{width:100%;min-height:64px}
.pm-big{display:flex;flex-direction:column;gap:8px}
.pm-big figure{margin:0;position:relative}
.pm-big img{width:100%;border-radius:10px;border:1px solid var(--line);display:block;background:var(--paper);min-height:80px}
.pm-big figcaption{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--muted);margin-top:2px}
.pm-thumbs{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:6px}
.pm-thumbs button{aspect-ratio:1;padding:0;border-radius:8px;overflow:hidden;border:1px solid var(--line);background:var(--paper);position:relative}
.pm-thumbs img{width:100%;height:100%;object-fit:cover;display:block}
.pm-thumbs .pend{position:absolute;right:3px;bottom:3px;background:var(--ink);color:var(--surface);font-size:10px;border-radius:4px;padding:0 4px}
`;

export const memoId = link => 'memo-' + (link.placeId || link.bookingId);

export function installPratique(X){
  const { h, S, all, live, save, toast, meName, openSheet, sheetHead, addMediaFile, mediaUrl, fmtDay, fmtTime, isoDay, urlsIn, webLink } = X;
  if (!document.getElementById('pm-css')) document.head.append(h('style', { id: 'pm-css' }, CSS));

  const key = link => link.placeId ? ['placeId', link.placeId] : ['bookingId', link.bookingId];
  const memoOf = link => { const m = live(memoId(link)); return m && m.type === 'memo' ? m : null; };
  const photosOf = link => { const [f, id] = key(link); return all('media').filter(m => m.role === 'pratique' && m[f] === id).sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))); };
  const nameOf = link => { const x = live(link.placeId || link.bookingId); return x ? (x.name || x.title || 'Étape') : 'Étape'; };
  const dayOf = link => { const x = live(link.placeId || link.bookingId); return x ? (x.day || x.date || null) : null; };

  async function setText(link, text){
    const t = String(text || '').trim(); const m = memoOf(link);
    if (!m && !t) return;
    if (m && (m.text || '') === t) return;
    await save({ id: memoId(link), type: 'memo', placeId: link.placeId || null, bookingId: link.bookingId || null, text: t, by: meName(), at: new Date().toISOString() }, t ? 'Note pratique enregistrée' : 'Note pratique effacée');
  }
  const img = (m, full) => { const i = h('img', { alt: m.caption || 'Photo de la note pratique', src: m.thumb || '' }); mediaUrl(m, !!full).then(u => { if (u) i.src = u; }).catch(() => {}); return i; };

  function photoInput(link, label){
    const inp = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
      const files = [...inp.files]; inp.value = ''; if (!files.length) return;
      btn.disabled = true; let n = 0;
      for (const f of files){ btn.textContent = 'Préparation ' + (++n) + '/' + files.length + '…';
        try { await addMediaFile(f, { role: 'pratique', placeId: link.placeId || null, bookingId: link.bookingId || null, day: dayOf(link) }); }
        catch (e){ console.warn(e); toast('Impossible de préparer ' + f.name + '.'); } }
      btn.disabled = false; btn.textContent = label; toast(files.length > 1 ? files.length + ' photos ajoutées' : 'Photo ajoutée');
      if (S.sheet) S.sheet.render();
    } });
    const btn = h('button', { class: 'btn', type: 'button', onclick: () => inp.click() }, label);
    return h('span', null, inp, btn);
  }

  // Bloc sur la carte de l'étape (journée) : seulement s'il y a quelque chose à montrer.
  function cardBlock(link){
    if (!(link.placeId || link.bookingId)) return null;
    const m = memoOf(link); const ph = photosOf(link);
    if (!(m && m.text) && !ph.length) return null;
    return h('button', { class: 'pm-card', type: 'button', 'aria-label': 'Note pratique : ' + ((m && m.text) || ph.length + ' photo(s)'),
      onclick: e => { e.stopPropagation(); open(link); } },
      h('span', { class: 'pm-k', 'aria-hidden': 'true' }, 'メモ'),
      h('span', { class: 'pm-t' }, (m && m.text) || (ph.length > 1 ? ph.length + ' photos' : 'Photo')),
      ph.length ? h('span', { class: 'pm-ph' }, ph.slice(0, 2).map(p => img(p, false)), ph.length > 2 ? h('span', { class: 'more' }, '+' + (ph.length - 2)) : null) : null);
  }

  function editor(link, big){
    const m = memoOf(link); const ph = photosOf(link);
    const ta = h('textarea', { id: 'pm-' + memoId(link), rows: '2', placeholder: 'Place de parking, numéro de chambre, code de consigne, casier…', value: (m && m.text) || '',
      onchange: e => setText(link, e.target.value) });
    return [
      h('form', { class: 'pm-sec', style: 'display:flex;flex-direction:column;gap:6px', onsubmit: async e => { e.preventDefault(); ta.blur(); await setText(link, ta.value); } },
        ta,
        // v50 : un champ de saisie ne rend pas les liens cliquables, ils sont repris dessous
        urlsIn && m ? urlsIn(m.text).map(u => h('div', { class: 'small' }, webLink(u))) : null,
        h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Enregistrer'), photoInput(link, ph.length ? 'Ajouter une photo' : 'Photo (casier, place…)'),
          m && m.by ? h('span', { class: 'muted small' }, m.by + (m.at ? ' · ' + fmtDay(isoDay(new Date(m.at)), { day: 'numeric', month: 'short' }) + ' ' + fmtTime(m.at) : '') + (m._pending ? ' · non synchronisé' : '')) : null)),
      ph.length ? (big
        ? h('div', { class: 'pm-big' }, ph.map(p => h('figure', null, img(p, true),
            h('figcaption', null, h('span', null, (p.by || '') + (p._localBlob ? ' · en attente d’envoi' : '')),
              h('button', { class: 'btn ghost small danger', type: 'button', onclick: () => save({ id: p.id, deleted: true }, 'Photo retirée de la note') }, 'Retirer')))))
        : h('div', { class: 'pm-thumbs' }, ph.map(p => h('button', { type: 'button', 'aria-label': 'Agrandir', onclick: () => open(link) }, img(p, false), p._localBlob ? h('span', { class: 'pend' }, 'en attente') : null))))
        : null,
    ];
  }
  // Section en tête de la fiche d'une étape (lieu ou réservation).
  function section(link){
    if (!(link.placeId || link.bookingId)) return null;
    return h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Note pratique'), ...editor(link, false));
  }
  // Fiche dédiée, ouverte depuis la carte de l'étape : photos en grand.
  function open(link){
    openSheet(close => h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Note pratique' },
      sheetHead('Note pratique · ' + nameOf(link), close),
      h('div', { class: 'sec' }, ...editor(link, true)),
      h('div', { style: 'height:12px' })));
  }
  return { cardBlock, section, open, memoOf, photosOf };
}

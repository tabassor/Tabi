// Tabi — « Appeler » : passer un coup de fil dans la langue du pays depuis une étape ou une réservation (v47).
// Module à part, chargé séparément par app.js : s'il manque ou plante, la fiche s'affiche sans lui.
//
// Pas de serveur ni de clé : Tabi prépare le script, le téléphone de la famille appelle.
//   1. on montre l'écran à l'accueil de l'hôtel, pour qu'il appelle à notre place (par défaut au Japon) ;
//   2. ou Tabi dit les phrases en japonais à voix haute, à côté d'un autre téléphone en haut-parleur ;
//   3. ou Claude mène l'échange en mode vocal, à côté d'un autre téléphone en haut-parleur (v49) : Tabi prépare la consigne.
// La traduction d'appel du téléphone (Pixel 10) n'est plus proposée au Japon. Essai réel du 29/12/2026 : trop lent, mal compris.
// Rien n'est composé ni confirmé tout seul : le lien tel: ouvre le composeur, c'est la personne qui lance l'appel.
//
// Données : aucun type nouveau. Le numéro saisi va dans `phone` (étape ou réservation), la réponse dans une `note`.

const CSS = `
.ap-line{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--line)}
.ap-line:first-child{border-top:0}
.ap-line .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ap-ja{font-family:var(--f-display);font-weight:700;font-size:18px;line-height:1.45}
.ap-en{font-size:16px;font-weight:600}
.ap-say{flex:none;min-width:48px;min-height:44px}
.ap-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}
.ap-row input{width:100%;min-width:0}
.ap-steps{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px}
.ap-show{font-family:var(--f-display);font-weight:700;font-size:23px;line-height:1.55;white-space:pre-line;overflow-wrap:anywhere}
`;

/* ---- fonctions pures (testées à part) ---- */
const DOW_JA = ['日', '月', '火', '水', '木', '金', '土'];
const parts = day => { const [y, m, d] = String(day).split('-').map(Number); return { m, d, w: new Date(y, m - 1, d).getDay(), date: new Date(y, m - 1, d) }; };
export const dayJa = day => { const x = parts(day); return `${x.m}月${x.d}日${DOW_JA[x.w]}曜日`; };
export const dayEn = day => parts(day).date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
export const timeJa = t => { const [h, m] = t.split(':').map(Number); return `${h}時${m ? m + '分' : ''}`; };
export const timeEn = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };

// Numéro au format international. Un numéro japonais écrit à la japonaise (0279-…) devient +81…, seul format
// composable avec une carte SIM étrangère. Hors du Japon, un numéro national est laissé tel quel.
export function telOf(raw, inJapan){
  let s = String(raw || '').normalize('NFKC').replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (s.startsWith('+')) return s.replace(/^\+810/, '+81');
  return inJapan && /^0\d{9,10}$/.test(s) ? '+81' + s.slice(1) : s;
}
// 0120, 0800 (gratuits) et 0570 (Navi Dial) : souvent injoignables depuis un numéro étranger.
export const specialJa = tel => /^\+81(120|800|570)/.test(tel);
export const findTel = text => { const m = String(text || '').normalize('NFKC').match(/(?:\+81[\s-]?|\b0)\d{1,4}[-\s]\d{1,4}[-\s]\d{3,4}\b/); return m ? m[0] : null; };

export const PURPOSES = [['open', 'Ouvert ?'], ['book', 'Réserver'], ['late', 'Retard'], ['cancel', 'Annuler'], ['other', 'Autre']];

// Script de l'appel : [{ fr, en, ja }]. Phrases courtes : l'interprète traduit mieux, et chacune se dit seule.
export function script(c){
  const out = [], add = (fr, en, ja) => out.push({ fr, en, ja });
  const day = c.day, t = c.time, name = (c.who || '').trim();
  const whenJa = [day ? dayJa(day) : '', t ? timeJa(t) : ''].filter(Boolean).join('の');
  const whenEn = [day ? 'on ' + dayEn(day) : '', t ? 'at ' + timeEn(t) : ''].filter(Boolean).join(' ');
  const total = (+c.adults || 0) + (+c.kids || 0);
  add('Bonjour, je suis un voyageur étranger, je parle avec une traduction.', 'Hello. I am a traveler from abroad, speaking through a translation.', 'お忙しいところ恐れ入ります。外国からの旅行者です。翻訳を使ってお話ししています。');
  if (c.purpose === 'open'){
    add('Êtes-vous ouvert à ce moment-là ?', `Are you open ${whenEn || 'today'}?`, `${whenJa || '本日'}${t ? 'ごろ' : ''}は、営業していますか。`);
    add('Quels sont les horaires ce jour-là ?', 'What are your opening hours that day?', '営業時間は、何時から何時までですか。');
    add('Faut-il réserver ?', 'Do we need a reservation?', '予約は必要ですか。');
  } else if (c.purpose === 'book'){
    add('Je voudrais réserver.', `I would like to make a reservation for ${total} ${total > 1 ? 'people' : 'person'}${whenEn ? ' ' + whenEn : ''}. Is that possible?`, `${whenJa ? whenJa + 'に、' : ''}${total}名で予約をお願いしたいのですが、空いていますか。`);
    if (+c.kids) add('Adultes et enfants.', `${c.adults} ${+c.adults > 1 ? 'adults' : 'adult'} and ${c.kids} ${+c.kids > 1 ? 'children' : 'child'}.`, `大人${c.adults}名、子ども${c.kids}名です。`);
    if (name) add('Le nom.', `The name is ${name}.`, `名前は、${name}です。`);
    add('Sinon, à quelle heure est-ce possible ?', 'If not, what time is available?', '難しい場合は、何時なら空いていますか。');
    add('Y a-t-il des frais d’annulation ?', 'Is there a cancellation fee?', 'キャンセル料はありますか。');
  } else if (c.purpose === 'late' || c.purpose === 'cancel'){
    add('J’ai une réservation chez vous.', `I have a reservation ${whenEn}${name ? ' under the name ' + name : ''}.`.replace(/ +/g, ' ').replace(' .', '.'), `${whenJa ? whenJa + 'に' : ''}予約をしている${name ? '、' + name + 'です' : '者です'}。`);
    if (c.purpose === 'late'){
      const n = +c.delay || 30;
      add(`Nous aurons environ ${n} minutes de retard.`, `I am sorry, we will be about ${n} minutes late.`, `申し訳ありませんが、到着が${n}分ほど遅れます。`);
      add('Est-ce que cela convient ?', 'Is that all right?', 'それでも大丈夫でしょうか。');
    } else {
      add('Y a-t-il des frais si j’annule ?', 'If I cancel now, is there a cancellation fee?', '今キャンセルすると、キャンセル料はかかりますか。');
      add('Je voudrais annuler. (Seulement si les frais te conviennent.)', 'I would like to cancel the reservation, please.', '申し訳ありませんが、予約のキャンセルをお願いします。');
    }
  } else if ((c.free || '').trim()) add('Ta question.', c.free.trim(), null);
  add('Merci, au revoir.', 'Thank you very much. Goodbye.', 'ありがとうございました。失礼いたします。');
  return out;
}
export const EXTRA = [
  { fr: 'Pouvez-vous répéter lentement ?', en: 'Could you repeat that slowly, please?', ja: 'もう一度、ゆっくりお願いします。' },
  { fr: 'Un instant, s’il vous plaît.', en: 'One moment, please.', ja: '少々お待ちください。' },
];
// Texte à montrer à l'accueil d'un hôtel. null pour une question libre (Tabi ne traduit pas).
export function deskText(c){
  if (c.purpose === 'other') return null;
  const body = script(c).slice(1, -1).map(l => l.ja);
  if (c.purpose === 'cancel') body[body.length - 1] = 'キャンセル料がかからない場合だけ、キャンセルをお願いします。かかる場合は、先に金額を教えてください。';
  return ['恐れ入ります。私たちの代わりに、お電話をしていただけませんか。', '', '電話先：' + (c.nameJa || c.name), c.phone ? '電話番号：' + c.phone : null, '', '聞いていただきたいこと：', ...body.map(x => '・' + x)].filter(x => x !== null).join('\n');
}

// Consigne pour le mode vocal de Claude : il parle au commerçant dans sa langue, et en français à la famille.
export function claudeBrief(c, jp){
  const lang = jp ? 'japonais' : 'la langue du pays', total = (+c.adults || 0) + (+c.kids || 0);
  const when = [c.day ? 'le ' + parts(c.day).date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '', c.time ? 'à ' + c.time.replace(':', ' h ').replace(' h 00', ' h') : ''].filter(Boolean).join(' ');
  const who = (c.who || '').trim(), name = who ? ', au nom de ' + who : '';
  const ask = { open: `savoir s'ils sont ouverts ${when || "aujourd'hui"}, leurs horaires ce jour-là et s'il faut réserver`,
    book: `réserver ${when} pour ${total} (${c.adults} adulte${+c.adults > 1 ? 's' : ''}${+c.kids ? ` et ${c.kids} enfant${+c.kids > 1 ? 's' : ''}` : ''})${name}`.replace(/ +/g, ' '),
    late: `prévenir que nous aurons environ ${+c.delay || 30} minutes de retard pour notre réservation ${when}${name}, et vérifier que cela convient`,
    cancel: `demander s'il y a des frais pour annuler notre réservation ${when}${name}. N'annule qu'après mon accord`,
    other: (c.free || '').trim() || '…' }[c.purpose];
  const lim = (c.limits || '').trim() || "aucune marge : demande-moi avant d'accepter autre chose";
  return [`Tu vas parler au téléphone, en haut-parleur, avec « ${c.nameJa || c.name} ».`,
    `À cette personne, parle seulement ${jp ? 'japonais' : 'dans ' + lang}, poliment, par phrases courtes. Commence par dire que tu es une IA et que tu appelles pour des voyageurs étrangers. À moi, parle seulement français.`,
    `Ma demande : ${ask}.`, `Mes limites : ${lim.replace(/[.]$/, '')}. N'accepte aucun acompte et ne donne aucun numéro de carte.`,
    `Si on te propose autre chose, ${jp ? 'dis « 少々お待ちください »' : 'demande un instant'}, pose-moi la question en français et attends ma réponse. N'accepte rien hors de mes limites.`,
    `Si une autre personne prend l'appel, réexplique tout. À la fin, résume-moi le résultat en français.`,
    `Réponds seulement « prêt », puis attends : je passe en mode vocal et je lance l'appel.`].join('\n');
}

export function installAppel(X){
  const { h, S, LS, live, save, toast, uid, meName, openSheet, sheetHead, fmtDay, todayIso, isJapan, placeUrl } = X;
  if (!document.getElementById('ap-css')) document.head.append(h('style', { id: 'ap-css' }, CSS));
  const mem = (() => { try { return JSON.parse(LS.get('tabi.appel') || '{}') || {}; } catch { return {}; } })();
  const keep = p => { Object.assign(mem, p); LS.set('tabi.appel', JSON.stringify(mem)); };

  let model = ''; // « Pixel 10 Pro XL », « SM-S928B »… (Chrome Android seulement)
  try { navigator.userAgentData && navigator.userAgentData.getHighEntropyValues(['model']).then(v => { model = v.model || ''; }).catch(() => {}); } catch {}
  const pixel = () => { const m = /^Pixel (\d+)(a?)/.exec(model); return !!m && +m[1] >= 10 && !m[2]; };

  /* ---- voix japonaise du téléphone ---- */
  const synth = () => 'speechSynthesis' in window ? window.speechSynthesis : null;
  function say(text, slow){
    const s = synth(); if (!s) return toast('Ce navigateur ne sait pas parler.');
    s.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'ja-JP'; u.rate = slow ? 0.75 : 0.95;
    const v = s.getVoices().find(x => /^ja/i.test(x.lang)); if (v) u.voice = v;
    u.onerror = e => { if (!/cancel|interrupt/.test(e.error || '')) toast('Voix japonaise absente : installe-la dans les réglages de synthèse vocale du téléphone.'); };
    s.speak(u);
  }

  function button(link){ return h('button', { class: 'btn', type: 'button', onclick: () => open(link) }, '📞 Appeler'); }

  function open(link){
    const p0 = link.placeId ? live(link.placeId) : null, b0 = link.bookingId ? live(link.bookingId) : null; if (!p0 && !b0) return;
    const x0 = p0 || b0, today = todayIso();
    const c = { purpose: 'open', day: x0.day || x0.date || today, time: x0.time || (b0 && b0.time) || '', adults: mem.adults || 2, kids: mem.kids ?? 0, who: mem.who || '', delay: 30, free: '', limits: '', name: x0.name || x0.title || '', nameJa: x0.nameJa || (b0 && b0.nameJa) || '' };
    if (b0 && !b0.cancelled) c.purpose = 'late';
    let mode = 'desk', answer = '', result = '';
    openSheet(close => {
      const p = link.placeId ? live(link.placeId) : null, b = link.bookingId ? live(link.bookingId) : null; const own = p || b; if (!own) return null;
      const jp = isJapan(p, b), stored = (p && p.phone) || (b && b.phone) || '';
      const hint = stored ? null : findTel(own.note || own.details);
      const tel = telOf(stored, jp); c.phone = stored;
      const redraw = () => S.sheet && S.sheet.render();
      const set = (k, m) => e => { c[k] = e.target.value; if (m) keep({ [k]: c[k] }); e.target.blur(); redraw(); };
      const f = (label, attrs) => h('label', { class: 'f' }, label, h('input', attrs));
      const seg = (list, cur, fn) => h('div', { class: 'seg-row', role: 'group' }, list.map(([k, l]) => h('button', { class: 'seg' + (k === cur ? ' on' : ''), type: 'button', 'aria-pressed': String(k === cur), onclick: () => { fn(k); redraw(); } }, l)));
      const savePhone = v => save({ id: own.id, phone: v }, 'Numéro enregistré');
      const lines = script(c), modes = jp ? [['desk', 'L’accueil appelle'], ['claude', 'Claude parle'], ['voice', 'Tabi parle']] : [['claude', 'Claude parle'], ['interp', 'Je parle']]; if (c.purpose === 'other' || !modes.some(m => m[0] === mode)) mode = 'claude';
      const callBtn = tel ? h('a', { class: 'btn primary', href: 'tel:' + tel }, '📞 Composer ' + tel) : null;

      const line = (l, voice) => h('div', { class: 'ap-line' },
        h('div', { class: 't' }, voice ? h('div', { class: 'ap-ja', lang: 'ja' }, l.ja) : h('div', { class: 'ap-en', lang: 'en' }, l.en), h('div', { class: 'muted small' }, l.fr)),
        voice && l.ja ? h('button', { class: 'btn ap-say', type: 'button', 'aria-label': 'Dire en japonais : ' + l.fr, onclick: () => say(l.ja) }, '🔊') : null);
      const brief = claudeBrief(c, jp), claudeUrl = 'https://claude.ai/new?q=' + encodeURIComponent(brief);
      const copy = async () => { try { await navigator.clipboard.writeText(brief); toast('Copié : colle-le dans une nouvelle conversation Claude'); } catch { toast('Copie impossible : sélectionne le texte.'); } };

      return h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Appeler' },
        sheetHead('Appeler · ' + c.name, close),
        !stored ? h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Numéro à trouver'),
          hint ? h('button', { class: 'btn primary', type: 'button', onclick: () => savePhone(hint) }, 'Utiliser ' + hint + ' (lu dans la note)') : null,
          h('form', { class: 'row', style: 'flex-wrap:nowrap', onsubmit: e => { e.preventDefault(); const i = e.target.elements.tel; const v = i.value.trim(); if (!v) return i.focus(); i.blur(); savePhone(v); } },
            h('input', { type: 'tel', name: 'tel', placeholder: jp ? '03-1234-5678' : '+33…', 'aria-label': 'Numéro de téléphone', style: 'flex:1;min-width:0' }), h('button', { class: 'btn', type: 'submit' }, 'Garder')),
          p ? h('a', { class: 'btn', href: placeUrl(p), target: '_blank', rel: 'noopener' }, 'Le chercher dans Google Maps') : null) : null,
        h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Pour quoi ?'), seg(PURPOSES, c.purpose, k => { c.purpose = k; if (k === 'other') mode = 'claude'; }),
          c.purpose === 'other'
            ? h('label', { class: 'f' }, 'Ta demande, en français', h('textarea', { rows: '2', value: c.free, placeholder: 'Demander s’ils ont une chaise haute', onchange: set('free') }))
            : h('div', { class: 'ap-row' },
                f('Jour', { type: 'date', value: c.day, onchange: set('day') }), f('Heure', { type: 'time', value: c.time, onchange: set('time') }),
                c.purpose === 'book' ? [f('Adultes', { type: 'number', min: '1', max: '20', inputmode: 'numeric', value: c.adults, onchange: set('adults', true) }), f('Enfants', { type: 'number', min: '0', max: '20', inputmode: 'numeric', value: c.kids, onchange: set('kids', true) })] : null,
                c.purpose === 'late' ? f('Retard (min)', { type: 'number', min: '5', max: '240', step: '5', inputmode: 'numeric', value: c.delay, onchange: set('delay') }) : null,
                c.purpose !== 'open' ? f('Nom', { type: 'text', value: c.who, placeholder: 'Nom de la réservation', onchange: set('who', true) }) : null)),
        h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'Comment ?'), c.purpose !== 'other' ? seg(modes, mode, k => { mode = k; }) : null,
          mode === 'claude' ? [
              h('label', { class: 'f' }, 'Ce que Claude peut accepter sans te demander', h('input', { type: 'text', value: c.limits, placeholder: 'Entre 18 h et 20 h, table ou comptoir', onchange: set('limits') })),
              h('ol', { class: 'ap-steps' },
                h('li', null, 'Sur ce téléphone : copie la consigne, colle-la dans Claude, puis passe en mode vocal.'),
                h('li', null, 'Avec un autre téléphone : appelle' + (stored ? ' le ' + stored : '') + ', en haut-parleur, posé à côté.'),
                h('li', null, 'Claude parle ' + (jp ? 'japonais' : 'la langue du pays') + ' au commerçant et te pose ses questions en français.')),
              h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: copy }, 'Copier la consigne'), h('a', { class: 'btn', href: claudeUrl, target: '_blank', rel: 'noopener', onclick: copy }, 'Copier et ouvrir Claude')),
              h('details', null, h('summary', { class: 'muted small' }, 'Voir la consigne'), h('div', { class: 'small ap-brief', style: 'white-space:pre-line;margin-top:6px' }, brief)),
              h('div', { class: 'muted small' }, 'Pas encore essayé sur un vrai appel : fais un essai entre vous avant.')]
          : mode === 'interp' ? [
              h('ol', { class: 'ap-steps' },
                pixel() ? [h('li', null, 'La première fois : appli Téléphone › Paramètres › Voice Translate (traduction vocale), active-la, choisis l’anglais et télécharge ' + (jp ? 'le japonais.' : 'la langue du pays.')),
                    h('li', null, 'Compose, puis touche « Assistance appel » (Call Assist) › Voice Translate' + (jp ? ' › japonais.' : '.'))]
                  : h('li', null, 'Compose, puis lance la traduction d’appel de ton téléphone, s’il en a une (Pixel 10, Galaxy récents). Sinon, prends « Claude parle ».'),
                h('li', null, 'Attends la fin de l’annonce, puis lis ces phrases en anglais, une à la fois.')), callBtn,
              h('div', null, lines.concat(EXTRA).map(l => line(l, false)))]
          : mode === 'voice' ? [
              h('ol', { class: 'ap-steps' }, h('li', null, 'Appelle depuis un autre téléphone, en haut-parleur.'), h('li', null, 'Tiens celui-ci à côté et touche 🔊 à chaque phrase.'), h('li', null, 'Pour comprendre la réponse, ouvre la conversation de Google Traduction sur ce téléphone.')),
              stored ? h('div', { class: 'ja-tel mono' }, stored) : null,
              h('div', null, lines.concat(EXTRA).map(l => line(l, true)))]
          : [h('div', { class: 'muted small' }, 'Montre cet écran à l’accueil : il demande d’appeler à ta place.'), h('div', { class: 'ap-show', lang: 'ja' }, deskText(c))],
          mode !== 'desk' && specialJa(tel) ? h('div', { class: 'banner warn small' }, 'Numéro spécial japonais (0120, 0800 ou 0570) : souvent injoignable depuis un numéro étranger. Demande plutôt à l’accueil.') : null,
          mode === 'interp' && tel ? h('div', { class: 'muted small' }, 'Appel facturé par ton opérateur, au tarif de l’étranger.') : null,
          !jp && /^\+/.test(tel) ? h('a', { class: 'btn', href: 'https://wa.me/' + tel.slice(1), target: '_blank', rel: 'noopener' }, 'Essayer WhatsApp') : null),
        h('div', { class: 'sec' }, h('div', { class: 'eyebrow' }, 'La réponse'),
          seg([['Confirmé', 'Confirmé'], ['Refusé ou fermé', 'Refusé / fermé'], ['Pas de réponse', 'Pas de réponse']], result, k => { result = result === k ? '' : k; }),
          h('textarea', { rows: '2', 'aria-label': 'Détail de la réponse', placeholder: 'Horaires, nom de la personne, conditions…', value: answer, onchange: e => { answer = e.target.value; } }),
          h('button', { class: 'btn primary', type: 'button', onclick: async e => {
            const ta = e.target.parentNode.querySelector('textarea'); answer = ta.value.trim(); if (!result && !answer) return toast('Choisis un résultat ou écris la réponse.');
            const what = PURPOSES.find(x => x[0] === c.purpose)[1].replace(' ?', '').toLowerCase();
            const text = '📞 Appel (' + what + (c.purpose !== 'other' && c.day ? ', ' + fmtDay(c.day) + (c.time ? ' ' + c.time : '') : '') + ') : ' + [result, answer].filter(Boolean).join('. ');
            await save({ id: uid(), type: 'note', text, placeId: p ? p.id : null, bookingId: p ? null : b.id, day: own.day || own.date || null, by: meName(), at: new Date().toISOString() }, 'Réponse notée dans l’étape');
            close();
          } }, 'Garder dans l’étape')),
        h('div', { style: 'height:12px' }));
    });
  }
  return { button, open };
}

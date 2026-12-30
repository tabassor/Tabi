// Premiers pas : guide pas à pas des fonctions essentielles de Tabi.
// S'ouvre une fois par appareil après la connexion, puis depuis « Voyage et réglages ».
// Chaque fiche peut « montrer » : elle ouvre le bon onglet et fait clignoter le bouton concerné.
export function installGuide(X){
  const { h, S, LS, openSheet, sheetHead, switchView, openTripSheet, toast, ICONS, trip } = X;
  const KEY = 'tabi.guide.v1';

  // show : { view, text } (bouton dont le texte contient `text`) ou { view, sel } (sélecteur CSS), ou { run }.
  const STEPS = [
    { icon: 'itin', title: 'Six onglets', lines: [
        ['Itinéraire', 'tout le voyage d’un coup d’œil, en liste ou en frise.'],
        ['Journée', 'la carte et les étapes du jour choisi en haut.'],
        ['Résas', 'réservations, billets et choses à faire.'],
        ['Lieux', 'les endroits repérés ou vécus, hors des journées.'],
        ['Souvenirs', 'le voyage tel qu’il s’est passé, avec les photos.'],
        ['Claude', 'poser une question, décider des suggestions.']],
      tip: 'Ce que tu ajoutes arrive chez les autres à la synchronisation suivante (bouton en haut à gauche).' },
    { icon: 'jour', title: 'Ajouter un lieu à une journée',
      text: 'Dans Journée, choisis le jour en haut, puis « Ajouter un lieu ». Tape le nom et touche « Chercher » : la position, la ville et le type se remplissent. « Déjà dans le voyage » reprend un hôtel, une gare ou une étape.',
      tip: 'Introuvable ? Colle le lien « Partager » de Google Maps, ou « Placer sur la carte ». « Idée (sans date) » le garde sous le coude. Coche « Le suggérer aux autres » pour leur laisser la décision.',
      show: { view: 'jour', text: 'Ajouter un lieu' } },
    { icon: 'jour', title: 'Tamponner une étape',
      text: 'Une fois sur place, touche le rond devant l’étape : un sceau 済 se pose avec l’heure. Les étapes tamponnées remplissent les Souvenirs. Tampon posé en retard ? Ouvre l’étape, puis « Modifier l’heure du tampon ».',
      tip: 'Pour changer l’ordre, fais glisser une étape par sa poignée ⋮⋮. Les étapes avec une heure restent rangées à leur heure.',
      show: { view: 'jour', sel: '.stops button.stamp:not(.trajet):not(.done)' } },
    { icon: 'souvenirs', title: 'Garder ses photos',
      text: 'Ouvre une étape et touche « Ajouter des photos ». Pour une photo sans lieu précis : « Note ou photos du jour ».',
      tip: 'Une photo prise à moins de 250 m d’une étape s’y range toute seule. Sinon, touche-la pour choisir son étape. Tout se retrouve dans Souvenirs, jour par jour.',
      show: { view: 'jour', text: 'Note ou photos du jour' } },
    { icon: 'lieux', title: 'Noter un endroit en route',
      text: '« 📍 Je suis ici » (Journée) enregistre l’endroit où tu es, avec la date et l’heure. Dans Lieux, « 📷 Capturer » prend la photo et la position en un seul geste.',
      tip: 'Pendant le voyage, une capture crée aussi l’étape du jour, déjà tamponnée.',
      show: { view: 'lieux', text: 'Capturer' } },
    { icon: 'resa', title: 'Billets et réservations',
      text: 'Dans Résas, « Ajouter » crée une réservation. Dedans, « Joindre un billet » accepte un PDF ou une image.',
      tip: 'Touche le billet pour l’afficher en plein écran, écran allumé, même sans réseau. Une capture du QR code en image s’affiche mieux qu’un PDF.',
      show: { view: 'resa', text: 'Ajouter' } },
    { icon: 'lieux', title: 'Montrer l’adresse au taxi',
      text: 'Dans la fiche d’un lieu ou d’une réservation, « 住所 Carte adresse » affiche l’adresse en japonais en grand, avec la phrase à montrer au chauffeur.' },
    { icon: 'lieux', title: 'Téléphoner en japonais',
      text: 'Dans la fiche d’un lieu ou d’une réservation, « 📞 Appeler » prépare les phrases : ouvert, réserver, retard, annuler. Montre l’écran à l’accueil de l’hôtel, qui appelle pour toi, ou laisse Claude parler en mode vocal à côté d’un autre téléphone.' },
    { icon: 'itin', title: 'Faire une liste',
      text: 'Cadeaux à rapporter, courses, choses à goûter : la carte « Listes », en haut de Journée et d’Itinéraire, puis « + Nouvelle liste ».',
      tip: 'Tout le monde voit la liste et peut cocher. Plusieurs éléments d’un coup : sépare-les par « ; ».',
      show: { view: 'jour', sel: '#dp-home' } },
    { icon: 'claude', title: 'Claude et les suggestions',
      text: 'Dans l’onglet Claude, choisis une question toute prête ou écris la tienne : Claude s’ouvre avec le contexte de la journée.',
      tip: 'Ses propositions arrivent ici, avec celles de la famille : « Ajouter », « Garder en idée » ou « Ignorer ». Une pastille sur l’onglet compte celles à décider.',
      show: { view: 'claude', text: 'Demander' } },
    { icon: 'itin', title: 'Sans réseau',
      text: 'Tabi marche hors ligne : ce que tu ajoutes part au Drive dès que le réseau revient.',
      tip: 'Avant le départ, en Wi-Fi : « Préparer la carte hors ligne » dans le menu du voyage (le nom du voyage, en haut à droite). Ce guide y reste aussi.',
      show: { run: () => openTripSheet() } },
  ];

  const icon = k => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[k] || ICONS.jour); svg.append(p);
    return h('span', { class: 'guide-ic' }, svg);
  };

  // Faire clignoter l'élément visé, une fois l'onglet affiché (les transitions prennent ~300 ms).
  function spot(show, tries = 0){
    const main = document.querySelector('#main');
    const el = show.sel ? main && main.querySelector(show.sel)
      : main && [...main.querySelectorAll('button, a.btn')].find(b => b.offsetParent && b.textContent.includes(show.text));
    if (!el){
      if (tries < 6) return setTimeout(() => spot(show, tries + 1), 250);
      toast(show.sel ? 'Choisis un jour avec des étapes pour voir les tampons.' : 'Bouton introuvable sur cet écran.');
      return;
    }
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('guide-spot'); void el.offsetWidth; el.classList.add('guide-spot');
    setTimeout(() => el.classList.remove('guide-spot'), 3200);
  }
  function showMe(st, close){
    LS.set(KEY, 'vu'); close(true);
    if (st.show.run) return st.show.run();
    if (S.view !== st.show.view) switchView(st.show.view);
    setTimeout(() => spot(st.show), 380);
  }

  function open(start = 0){
    let i = start;
    openSheet(close => {
      const st = STEPS[i]; const last = i === STEPS.length - 1;
      const done = () => { LS.set(KEY, 'vu'); close(); };
      return h('div', { class: 'sheet guide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Premiers pas' },
        sheetHead('Premiers pas', done),
        h('div', { class: 'sec guide-card', 'aria-live': 'polite' },
          h('div', { class: 'row', style: 'flex-wrap:nowrap;gap:12px' }, icon(st.icon),
            h('div', null, h('div', { class: 'eyebrow' }, (i + 1) + ' sur ' + STEPS.length), h('h3', { style: 'margin:2px 0 0' }, st.title))),
          st.lines ? h('dl', { class: 'guide-tabs' }, st.lines.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])) : null,
          st.text ? h('p', null, st.text) : null,
          st.tip ? h('p', { class: 'muted small guide-tip' }, st.tip) : null,
          st.show ? h('div', null, h('button', { class: 'btn', type: 'button', onclick: () => showMe(st, close) }, 'Me montrer')) : null),
        h('div', { class: 'sec guide-nav' },
          h('button', { class: 'btn ghost', type: 'button', disabled: i === 0 ? true : null, onclick: () => { i--; S.sheet.render(); } }, 'Précédent'),
          h('div', { class: 'guide-dots', role: 'tablist', 'aria-label': 'Fiches' }, STEPS.map((s, k) =>
            h('button', { type: 'button', class: k === i ? 'on' : '', 'aria-label': s.title, 'aria-current': String(k === i), onclick: () => { i = k; S.sheet.render(); } }))),
          last ? h('button', { class: 'btn primary', type: 'button', onclick: done }, 'C’est parti')
            : h('button', { class: 'btn primary', type: 'button', onclick: () => { i++; S.sheet.render(); } }, 'Suivant')));
    });
  }

  // Ouverture automatique : une fois par appareil, quand le voyage est chargé et qu'aucun panneau n'est ouvert.
  function maybeAuto(){
    if (LS.get(KEY) || !S.account || !trip() || S.sheet) return;
    LS.set(KEY, 'vu'); open(0);
  }
  const button = () => h('button', { class: 'btn', type: 'button', onclick: () => open(0) }, 'Premiers pas');
  return { open, maybeAuto, button };
}

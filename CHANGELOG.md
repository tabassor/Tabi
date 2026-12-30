# Historique de Tabi 旅

Versions de l'appli (`tabi-shell-vN` dans `sw.js`) et du contrat de données (`tabi-readme vN` dans `drive-readme.md`), la plus récente en haut. Reconstitué le 06/12/2026 à partir de l'historique Git et du README ; les numéros de version antérieurs à v24 ne sont pas tous rattachés à un commit.

## v52 · contrat v15 — 30/12/2026
- « Ajouter un lieu » : à côté de « Chercher », « Déjà dans le voyage » liste les hôtels, étapes, rendez-vous et gares du voyage, l'hôtel de la journée en premier, avec un filtre. Pratique pour un passage à l'hôtel. Fonctionne sans réseau.
- L'étape créée reprend position, adresse (japonaise comprise), téléphone et lien ; l'étape d'origine ne change pas. Données inchangées (contrat v15).

## v51 · contrat v15 — 30/12/2026
- Listes libres : « + Nouvelle liste » (cadeaux à rapporter, courses…), partagées et cochables comme « Maison » et « Valises ». Renommer ou supprimer une liste en bas du panneau.
- La carte « Listes » reste en haut de Journée et d'Itinéraire pendant tout le voyage ; une liste de départ finie la quitte.
- Corrigé : un élément ajouté avec la touche Entrée n'apparaissait qu'une fois la saisie quittée.
- Contrat v15 (ajout seul) : `kind: "voyage"` sur une `checklist`.

## v50 · contrat v14 — 30/12/2026
- Liens cliquables : le « Lien de réservation » d'une étape s'ouvre depuis sa fiche et depuis celle de la réservation liée (avant, il n'apparaissait qu'en frise détaillée). Bouton « Réserver ↗ », ou « Lien de réservation ↗ » une fois réservé.
- Les adresses web écrites dans une note, les détails d'une réservation, une suggestion ou une note pratique deviennent cliquables. Données inchangées.

## v49 · contrat v14 — 29/12/2026
- « Appeler » : « Claude parle » remplace « Je parle » au Japon. Tabi prépare une consigne (lieu, demande, limites) à coller dans Claude ; en mode vocal, à côté d'un autre téléphone en haut-parleur, Claude parle japonais au commerçant et demande en français quand il faut trancher.
- « Autre » : la demande s'écrit en français et passe par Claude. La traduction d'appel du téléphone n'est plus proposée qu'hors du Japon.
- Changer de motif ne fait plus changer de façon d'appeler.

## v48 · contrat v14 — 29/12/2026
- « Appeler » au Japon : « L'accueil appelle » passe en premier et par défaut. « Je parle » (traduction par le téléphone) passe en dernier avec un avertissement : essai réel trop lent et mal compris.

## v47 · contrat v14 — 28/12/2026
- « 📞 Appeler » dans la fiche d'une étape ou d'une réservation (`appel.js`) : script court pour demander si c'est ouvert, réserver, prévenir d'un retard, annuler, ou autre question.
- Trois façons : le téléphone interprète l'appel (Pixel 10 : Voice Translate, anglais ↔ japonais) ; Tabi dit les phrases en japonais ; l'accueil de l'hôtel appelle à notre place, d'après un écran en japonais.
- Numéros japonais convertis en +81 ; numéro repris de la note de l'étape s'il y figure ; avertissement pour les 0120, 0800 et 0570.
- La réponse est gardée dans les notes de l'étape. Rien de nouveau dans les données : contrat inchangé (v14).

## v46 · contrat v14 — 28/12/2026
- Synchronisation : « impossible pour le moment » s'affichait alors qu'une autre synchro tournait, au retour de la fenêtre Google. Une seule synchro à la fois, le bouton attend son vrai résultat.
- Réseau instable : délai maximal et nouveaux essais automatiques avant d'annoncer un échec. Requêtes mortes coupées au retour dans l'appli, connexion Google rechargée si l'appli a été ouverte sans réseau, fenêtre Google fermée sans réponse débloquée.
- Vitesse : les anciennes copies d'éléments (environ 375 fichiers sur 937) ne sont plus relues à chaque ouverture ; ensuite, seules les nouveautés sont demandées. Envois en parallèle, photos en arrière-plan.
- Supprimer un élément créé par quelqu'un d'autre fonctionne (pierre tombale au lieu de la corbeille, réservée par Drive au propriétaire du fichier).
- Archivage : les versions remplacées depuis plus d'un jour passent de `data/` à `archives/`. Déplacées, pas supprimées.
- Contrat v14 : dossier `archives/`, à ne pas lire ; format des éléments inchangé.

## v45 · contrat v13 — 25/12/2026
- Étape « transport » (train, bus…) : lieu et heure de départ et d'arrivée distincts, affichés dans la journée et sur la carte ; la ligne suivie est dessinée à la couleur de la journée (`trajet.js`).
- Le trajet précédent mène à la gare de départ, le suivant part de la gare d'arrivée, à l'heure d'arrivée. Une correspondance de moins de 10 min de marge est signalée.
- Fiche de l'étape : « Indiquer l'arrivée », modifier, retirer, voir le trajet, Google Maps pour chaque bout. Sans tracé déposé, l'appli le demande une fois à NAVITIME ; à défaut, trait direct pointillé.
- Contrat v13 (ajout seul) : type `trajet`, règle 12 pour Claude. Les données v12 restent lues sans changement.

## v44 · contrat v12 — 24/12/2026
- Fiche d'une étape tamponnée : bouton « Modifier l'heure du tampon » (date et heure). Une heure à venir est refusée ; l'heure prévue de l'étape et l'auteur du tampon ne changent pas.
- L'ordre des Souvenirs suit l'heure corrigée. La visite créée par le tampon dans la bibliothèque de lieux aussi, sauf si son heure a été changée à la main.
- Rien de nouveau dans les données : `visitedAt` existait déjà, contrat inchangé (v12).

## v43 · contrat v12 — 24/12/2026
- Carte de la journée : repères des étapes, trajets et parcours à la couleur de la journée. Avant, les repères et les trajets faits étaient à la couleur d'accent (sarcelle depuis le 31/10), les trajets à venir en gris.
- Trajet fait : trait plein plus épais ; à venir : plus léger ; pas encore calculé : pointillé. Les couleurs officielles des lignes de métro restent visibles en ouvrant un trajet.
- Rien de nouveau dans les données : contrat inchangé (v12).

## v42 · contrat v12 — 23/12/2026
- Bordereau Yamato, retrait en agence : carte et liste des agences les plus proches d'une adresse (étape ou réservation du voyage, adresse tapée, ma position). Toucher une agence remplit le code, le nom, le code postal et l'adresse (`agences.js`).
- Taper le code à 6 chiffres remplit aussi le reste. Agence absente du relevé : lien vers sa fiche officielle, et « Coller une fiche ».
- Horaires habituels du jour de retrait affichés, avec un avertissement si l'agence est fermée ce jour-là.
- Corrigé : en passant de « À une adresse » à « En agence », l'adresse du logement restait dans les cases de l'agence.
- Contrat v12 (ajout seul) : type `agences`, relevé gardé dans le Drive familial (jamais dans ce dépôt), utilisable hors ligne.

## v41 · contrat v11 — 23/12/2026
- Étape « parcours » : le départ et l'arrivée ont chacun leur balise Google Maps. Toucher un badge ouvre sa fiche (« Y aller », « Voir dans Google Maps ») ; les deux liens sont aussi dans la fiche de l'étape.
- Corrigé : le bouton « Google Maps » d'un parcours menait au milieu du tracé ; il mène maintenant au départ.
- Contrat v11 (ajout seul) : `googlePlaceId` facultatif sur les points d'un `parcours`.

## v40 · contrat v10 — 23/12/2026
- Étape « parcours » : le tracé et les badges « Départ » / « Arrivée » reprennent les couleurs de la journée (celles des trajets et des repères d'étape), au lieu de l'orange et du vert.
- Rien de nouveau dans les données : contrat inchangé (v10).

## v39 · contrat v10 — 23/12/2026
- Étape « parcours » : une rue, une promenade ou des illuminations sont dessinées en entier sur la carte de la journée (et de l'itinéraire), avec leur départ et leur arrivée (`parcours.js`).
- Le trajet précédent mène au départ du parcours, le suivant part de son arrivée : durées et heures de départ recalculées en conséquence. « Serré » s'affiche aussi quand le temps sur place est plus court que la marche du parcours.
- Dans la fiche de l'étape : dessiner au doigt, redessiner, inverser le sens, retirer, voir en entier, suivre dans Google Maps.
- Contrat v10 (ajout seul) : type `parcours`, règle 11 pour Claude. Les données v9 restent lues sans changement.

## v38 · contrat v9 — 22/12/2026
- Synchronisation seule dès qu'on modifie quelque chose (environ 1 s après). Corrigé : une coupure réseau d'un instant laissait l'appli « hors ligne » (nouvel essai après 10 s) ; une modification faite pendant une synchro attendait jusqu'à 45 s ; un fichier refusé bloquait tous les envois suivants.
- Connexion Google (une heure, limite de Google) : renouvelée au premier geste dès qu'il reste moins de 10 min, y compris par un glisser-déposer. Une fenêtre Google peut apparaître un instant.
- Bouton ↻ en haut : envoie ses modifications et reçoit celles des autres, avec un compte rendu (« 2 modifications reçues », « Tout est à jour »). Réception automatique toutes les 45 s quand l'appli est à l'écran, comme avant.
- En quittant l'appli, ce qui attend est envoyé tout de suite.
- Rien de nouveau dans les données : contrat inchangé (v9).

## v37 · contrat v9 — 22/12/2026
- Réarranger la journée recalcule tout de suite les trajets touchés, et seulement ceux-là (étapes, heure, jour ou position changés).
- Corrigé : le calcul était abandonné sans être relancé si une synchronisation était en cours ; il était bloqué quand la connexion Google avait expiré ; une erreur réseau le suspendait 15 min (30 s maintenant).
- Heure changée sans changer le trajet : « Partir à » se décale aussitôt avec la durée connue (aussi hors ligne), puis le calcul exact le remplace.
- Étape sans heure, retour à l'hôtel ou heure passée : la durée du trajet est calculée et affichée, sans heure de départ.
- Rien de nouveau dans les données : contrat inchangé (v9).

## v36 · contrat v9 — 22/12/2026
- « Partir à HH:MM » entre deux étapes, affiché d'office dans Journée : heure à laquelle quitter une étape pour être à l'heure à la suivante (`depart.js`). Trajet le plus rapide entre la marche et les transports en commun, jamais le taxi ; 5 min d'avance visées, 10 min avant un train ou un bus.
- Alertes : « Serré » (moins de 20 min sur place) et « Intenable » (il faudrait partir avant l'heure de l'étape). Bandeau « Prochain départ » pour la journée en cours. Détail et comparaison dans la fiche du trajet.
- Calcul en arrière-plan après synchronisation (NAVITIME par heure d'arrivée, durées moyennes), gardé hors ligne ; recalcul quand une heure, un jour ou une position change.
- Une étape marquée « pas faite » est sautée : le trajet va directement à la suivante.
- Contrat v9 (ajout seul) : type `depart` (horaires déposés par Claude, prioritaires), champ `go` des `leg`, règles 9 (géolocalisation) et 10 (trajets) pour Claude. Les données v8 restent lues sans changement.

## v35 · contrat v8 — 22/12/2026
- Suggestions : « Ajouter au … » ne propose plus que le jour de la suggestion. Avant, une suggestion sans date (et le bouton de la liste) prenait le jour affiché dans Journée : la date proposée changeait quand on changeait de jour (une idée de Tokyo pouvait être proposée pour un jour à la montagne).
- Pour un autre jour, ou pour une suggestion sans date : liste « Ajouter à un autre jour… » (ou « Ajouter à un jour… ») avec les jours du voyage.
- La liste des suggestions et la fiche indiquent « sans date » quand la suggestion n'a pas de jour.
- Rien de nouveau dans les données : contrat inchangé (v8).

## v34 · contrat v8 — 22/12/2026
- Suggestions : toucher le repère d'une suggestion sur la carte du jour ouvre directement sa fiche (avant, Tabi basculait sur la liste « Demander à Claude » sans dire laquelle c'était).
- La fiche d'une suggestion affiche en tête « Suggestion de … pour le … » avec les boutons de décision : « Ajouter au … », « Garder en idée », « Ignorer » (ou « Retirer ma suggestion »).
- Dans la liste des suggestions, le nom et le bouton « Voir la fiche » ouvrent la fiche détaillée (photos, notes, adresse japonaise, Google Maps, À proximité).
- Rien de nouveau dans les données : contrat inchangé (v8).

## v33 · contrat v8 — 20/12/2026
- Fiche d'une étape (et d'un lieu de la bibliothèque) : le menu « Modifier » reste déployé quand la fiche se redessine. Avant, toucher « Supprimer le lieu » repliait le menu et cachait la confirmation.
- Déplacer à la main une étape qui a une heure (glisser, flèches du clavier, « Monter » ou « Descendre ») : comme les étapes sont rangées par heure (v28), le déplacement ne tenait pas. Tabi ouvre maintenant « Déplacer l'étape » : il indique la plage qui garde la nouvelle place (entre les heures des étapes voisines), propose une heure (milieu de la plage, ou 30 min avant ou après), et on choisit « Confirmer » (l'heure change et l'étape reste à sa place) ou « Annuler » (rien ne change). Une heure hors de la plage demande un second toucher (« Confirmer quand même »), l'étape est alors rangée à son heure.
- Étape sans heure, ou heure qui colle déjà à la nouvelle place : déplacement direct, sans question. L'heure d'une réservation liée n'est pas modifiée.
- Rien de nouveau dans les données : contrat inchangé (v8).

## v32 · contrat v8 — 19/12/2026
- « 🔎 À proximité » sur la fiche d'une étape et d'une réservation : Konbini, Restaurant, Café, Pharmacie, Distributeur (ATM) ou recherche libre, ouverts dans Google Maps autour de l'étape (pas de la position du téléphone). Au Japon, termes japonais (コンビニ, レストラン, カフェ, 薬局, ATM).
- Android : intent officiel `geo:lat,lng?z=16&q=…` (appli Google Maps). iPhone et ordinateur : lien `google.com/maps/search/<terme>/@lat,lng,16z`, format non documenté par Google.
- Sans position précise : recherche « <terme> near <adresse> » (adresse japonaise d'abord) ; ni position ni adresse : pas de bouton.
- C'est un lien : rien n'est écrit dans les données. Contrat inchangé (v8).

## v31 · contrat v8 — 17/12/2026
- Listes de départ (`listes.js`) : « Maison » et « Valises », un responsable par élément (un prénom ou « tous »), cases à cocher partagées, vues « Mes éléments » et « Tout » (qui a coché quoi), compteur par liste, carte d'accès en tête de Journée et d'Itinéraire, entrée dans « Voyage et réglages ».
- Note pratique sur chaque étape (`pratique.js`) : texte et photos, visibles directement sur la carte de l'étape.
- Les deux modules sont chargés à part et chaque appel est protégé : une panne dans les listes ou les notes n'empêche pas l'itinéraire de s'afficher.
- Contrat v8 (ajout seul) : types `checklist`, `check`, `travelers`, `memo`, rôle `pratique` des `media`. Les données v7 restent lues sans changement ; la v30 ignore les nouveaux types.

## v30 · contrat v7 — 13/12/2026
- Correctif : écran blanc au premier lancement de la v29 sur le téléphone de Felipe. Cause probable : `guide.js` demandé pendant la publication GitHub Pages, introuvable, ce qui bloque tout le module principal (reproduit en local en simulant le fichier manquant). Le guide est maintenant chargé à part : s'il manque, l'appli démarre sans lui.
- Filet de sécurité dans `index.html` : si l'appli n'a pas démarré au bout de 12 s, elle affiche la cause (fichier introuvable ou erreur) et un bouton « Recharger proprement » qui vide le cache de l'appli sans toucher aux données.

## v29 · contrat v7 — 13/12/2026
- « Premiers pas » (`guide.js`) : neuf fiches sur l'essentiel (onglets, ajouter un lieu, tamponner, photos, Je suis ici et Capturer, billets, carte adresse, Claude, hors ligne), avec un bouton « Me montrer » qui ouvre le bon onglet et fait clignoter le bouton concerné. S'ouvre une fois par appareil après la connexion, puis depuis « Voyage et réglages » › Prise en main.
- Suggestions entre nous : dans « Ajouter un lieu », la case « Le suggérer aux autres » crée une suggestion au lieu d'une étape. Elle apparaît dans l'onglet Claude avec son auteur (« De Lucie », « De Claude »), à côté de celles de Claude : « Ajouter au … », « Garder en idée » ou « Ignorer ». La pastille de l'onglet ne compte que les suggestions des autres ; l'auteur voit la sienne « en attente » et peut la retirer. Ignorer ou retirer pose une pierre tombale (`deleted: true`), ce qui marche même pour un fichier Drive créé par quelqu'un d'autre.
- Contrat v7 : `suggestedBy`, `suggestedAt`, `decidedBy` sur les `place`. Absent = suggestion de Claude.
- `config.js` : version remise en phase avec le service worker (elle était restée à 27 en v28).

## v28 · contrat v6 — 12/12/2026
- Trajets : une étape de type transport s'affiche comme un billet (coins coupés, pointillés) au lieu du rond, nom en italique, avec son statut : « Réservé », « À réserver » ou « Sans réservation » (liste du jour et frise ; nouvelle pastille grise « trajet sans réservation » dans la légende de la frise). Décision du 07/12.
- Icône d'écran d'accueil : sceau 旅 vermillon (icônes 180, 192, 512, maskable, SVG). Pour la voir sur un téléphone, réinstaller l'appli sur l'écran d'accueil.
- Les étapes avec une heure sont toujours rangées dans l'ordre chronologique de la journée, quel que soit leur numéro d'ordre (corrige par ex. l'arrivée à l'Ocha House à 16 h affichée avant le bus de 11 h 35 le 30/12). Les étapes sans heure gardent leur place ; le glisser-déposer ne déplace plus une étape avec une heure : changer son heure.

## v27 · contrat v6 — 06/12/2026
- Bordereau Yamato 宅急便（発払い）: bouton « Envoyer des bagages (Yamato) » depuis une étape ou une réservation, fiche case par case (libellé japonais imprimé, traduction, valeur à écrire), mode « montrer au guichet », retrait en agence (センター受取), contrôles de date et konbini (`yamato.js`).
- Contrat v6 : champ facultatif `yamato` des réservations `kind: "bagages"`.
- Version de l'appli et du contrat affichée dans « Voyage et réglages ».

## v26 · contrat v5 — 22/11/2026
- Vue « Frise » de l'itinéraire : pastilles de réservation, compteur des réservations à faire, dossier à imprimer (`frise.js`).
- Contrat v5 : `booking`, `bookingUrl`, `bookingOpens`, `options`, `private`.

## v25 — 20/11/2026
- Une étape ajoutée se range à son heure dans la journée.

## v24 — 12/11/2026
- Carte postale : choix du format de tirage (L, 2L, 10 × 15, 13 × 18).

## v23 — 12/11/2026
- Lot 1 : bibliothèque de lieux, visites, cartes postales et QR codes (`lieux.js`).

## v21 — 31/10/2026
- Identité graphique « ligne de train » et « washi et hanko », icônes de catégorie.

## v20 — 31/10/2026
- « À suivre », carte adresse, billets en plein écran, photos par étape, récap, « Je suis ici », suivi de la consommation Google et NAVITIME.

## Première version — 30/10/2026
- Carte MapLibre, données dans le Drive, hors ligne ; trajets entre étapes (NAVITIME, marche), recherche de lieux Google Places et Tabelog, installation sur téléphone.

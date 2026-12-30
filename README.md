# Tabi 旅

Carnet de voyage partagé de Felipe et Lucie : journées sur une carte, lieux tamponnés, réservations et billets, photos, notes, suggestions de Claude.

- **Appli** : https://tabassor.github.io/Tabi/ (GitHub Pages, branche `main`, racine)
- **Données** : dossier Google Drive « Tabi - Japon » (`1PNvIMPKu0ciOo_QkDu8FmYB0UQ_MKcvG`), jamais dans ce dépôt
- **Carte** : MapLibre GL 4.7.1 (copie locale dans `vendor/`) + fond OpenFreeMap © OpenMapTiles © contributeurs OpenStreetMap
- **Connexion** : Google Identity Services, accès Drive. L'appli Google reste en mode « Test » (utilisateurs autorisés : Felipe, Lucie).

## Dossier Drive

```
Tabi - Japon/
  README.md        ← contrat de données pour Claude, recopié depuis drive-readme.md
  Récap.md         ← ancien récap (lecture seule) ; le récap vit dans data/recap_*.json
  data/            ← un fichier JSON par élément : <type>_<id>.json
  photos/          ← images envoyées depuis l'appli
  billets/         ← billets PDF ou images
```

**Le format des éléments et les règles pour Claude sont dans [`drive-readme.md`](drive-readme.md).** C'est la référence : à chaque synchronisation, l'appli compare sa version (`<!-- tabi-readme vN -->`, première ligne) à celle du `README.md` du Drive et le remplace si elle est plus récente. Pour changer le format, modifier `drive-readme.md` et incrémenter `vN`.

Champs techniques non décrits là-bas (gérés par l'appli uniquement) :

| type | champs |
|---|---|
| `secret` (id `navitime`) | `rapidApiKey` (clé RapidAPI de NAVITIME Route totalnavi), `monthlyQuota` |
| `usage` (id `navusage`) | `month` (AAAA-MM), `n` : requêtes NAVITIME du mois |
| `config` (id `config`) | `mapsEmbedKey` : clé Google (Maps Embed API et Maps JavaScript API, restreinte au site Tabi), lue après connexion ; jamais dans le code |
| `leg` (id `leg_<départ>_<arrivée>`, clé = id du lieu ou `h` + id de la réservation d'hôtel) | `from`, `to`, `mode` (walk, transit, taxi ; absent = auto), `style` (fonctionnel, promenade), `via`, `route`, `near`, `lastMile`, `nav`, `pick`, `pois`, `go` (heure de départ calculée : `sig`, `day`, `target`, `margin`, `transit`, `at`) |
| `place` | en plus : `googlePlaceId`, `pin` (point GPS brut de « Je suis ici » : `lat`, `lng`, `acc` en m, `at` ISO), `toIdentify`, `identifiedAt` |

### Règles de synchronisation

- **Déroulé (v46)** : envoi des modifications (quatre à la fois), réception, puis photos et billets en arrière-plan. La réception ne demande que les fichiers modifiés depuis la dernière fois ; liste complète à l'ouverture, au bouton et toutes les 5 min (elle seule voit un fichier mis à la corbeille dans Drive). Un fichier n'est relu que si son contenu (`md5Checksum`) a changé ; les doublons écartés sont retenus sur l'appareil (`meta/shadow`).
- **Archives (v46)** : une version remplacée depuis plus d'un jour est déplacée de `data/` vers `archives/`, que l'appli ne lit jamais. Un fichier que Drive refuse de déplacer reste en place, ignoré.
- **Réseau (v46)** : 20 s au plus par requête, trois essais pour les lectures et mises à jour, un seul pour les créations. Puis « Nouvel essai… » (3, 10, 30 s) ; « Réseau faible » ou « Hors ligne » seulement après deux échecs de suite.
- **Doublons d'un même élément** (même `id`, même `type`, deux fichiers) : l'appli garde le plus récent (`updatedAt`, puis date de modification Drive) et ignore l'autre, sans le relire tant qu'il ne change pas. C'est ce qui permet à Claude, qui ne peut ni modifier ni supprimer un fichier Drive, de corriger un élément en déposant une nouvelle version.
- **Pierre tombale** : un élément avec `deleted: true` est masqué partout. Dans l'appli, toute suppression utilise ce mécanisme (v46) : Drive ne laisse que le propriétaire d'un fichier le mettre à la corbeille, et une ancienne copie du même élément referait surface.
- **Même `id`, types différents** : le lieu garde l'id, l'autre élément est renommé `<type>-<id>`.
- **Billets** : téléchargés sur l'appareil après chaque synchronisation (IndexedDB, clé `c:<id>`), pour être présentés sans réseau.

**Heure de départ (v36, `depart.js`)** : pour chaque étape qui a une heure, Tabi calcule le trajet depuis l'étape précédente et affiche « Partir à HH:MM ». Le mode auto retient, entre la marche et les transports en commun, celui qui permet de partir le plus tard en arrivant 5 min avant (10 min avant un train ou un bus) ; à égalité, la marche ; jamais le taxi. Sources : éléments `depart` déposés par Claude (tableaux horaires de Google Maps), sinon NAVITIME (`goal_time`, durées moyennes et sans les bus dans le forfait RapidAPI), résultat gardé dans `leg.go`. Calcul en arrière-plan dès qu'il y a du réseau, sans dépendre de la connexion Google (journée affichée, puis jours suivants), pour les seuls trajets qui ont changé, 60 requêtes NAVITIME gardées pour les recherches à la main. Une étape « pas faite » est sautée. Tant que ce calcul n'est pas fait, l'ancien choix s'applique : la marche si le trajet à pied dure au plus `trip.walkMax` minutes (20 par défaut), sinon les transports. Les itinéraires en transports en commun viennent de NAVITIME (API « Route (totalnavi) » via RapidAPI, 500 requêtes par mois), avec une carte Google intégrée (Maps Embed) pour les voir ; les API d'itinéraire de Google ne les fournissent pas pour le Japon. Tracés à pied : Valhalla (FOSSGIS), OSRM en secours ; entrées de métro et lieux : Overpass (OpenStreetMap).

**Étape « parcours » (v39, `parcours.js`)** : une étape peut être un parcours (rue, promenade, illuminations). Il est dessiné en entier sur la carte, avec « Départ » et « Arrivée » ; le trajet d'avant mène au départ, celui d'après part de l'arrivée. Fiche de l'étape → Parcours → « Dessiner un parcours » : toucher la carte point par point, puis Terminer (ou Revenir au départ pour une boucle). Le tracé dans les rues est calculé par Valhalla (OSRM en secours) et gardé hors ligne ; en attendant, ou s'il est aberrant, la ligne dessinée est affichée. Chaque bout a sa propre balise Google Maps (toucher le badge). Données : type `parcours`, contrats v10 et v11.

**Étape « transport » (v45, `trajet.js`)** : départ et arrivée ont chacun leur lieu et leur heure, dans la journée et sur la carte, avec la ligne suivie. Le trajet d'avant mène au départ, celui d'après part de l'arrivée. Fiche de l'étape → Trajet → « Indiquer l'arrivée ». Tracé déposé par Claude (données ferroviaires publiques japonaises, OpenStreetMap pour les bus), sinon NAVITIME, sinon trait direct. Données : type `trajet`, contrat v13.

## Fonctions ajoutées (v20)

- **À suivre** (onglet Résas) : échéances, points en attente, sommes à régler sur place par jour, heures d'arrivée aux hôtels ; pastille sur l'onglet (tâches ouvertes + échéances à 14 jours). Rappel des sommes du jour dans la journée et l'itinéraire.
- **Carte adresse** : nom et adresse en japonais en grand, téléphone, phrase « この住所までお願いします。 », depuis un lieu ou une réservation.
- **Billet en plein écran** : image en grand sur fond blanc, numéro de réservation, écran maintenu allumé (Wake Lock), disponible hors ligne. Les PDF s'ouvrent dans le lecteur du téléphone.
- **Photos rattachées aux étapes** : à l'envoi, lecture de l'heure et de la position GPS (EXIF, avant réduction) ; une photo du journal prise à moins de 250 m d'une étape (position non estimée) y est rattachée d'office. Dans une photo : choix du jour et de l'étape, suggestion par position ou par l'heure du tampon. Rendez-vous et hôtels sans lieu acceptent aussi des photos.
- **Nouvel An** : du 29/12 au 3/01, les musées, jardins, boutiques, restaurants et activités non réservés portent une alerte « Nouvel An ».
- **Bagages** : type de réservation `bagages` (takkyūbin).
- **Récap** dans l'onglet Claude (éléments `recap`).

## Bibliothèque de lieux et cartes postales (v23)

Cahier des charges : [`docs/lieux-lot1.md`](docs/lieux-lot1.md). Code : `lieux.js`.

- **Onglet Lieux** (remplace Idées, qui y reste en second plan) : lieux repérés ou vécus, hors des journées, avec filtres (texte, ville, catégorie, statut, avis, saison, moment, étiquette, auteur, autour de moi ou de l'hôtel) et carte.
- **Lieu** (`lieu_TB-XXXXXX.json`) : code permanent, nom local et lecture, direction du regard, saisons et moments, étiquettes, « vaut le détour », accès, source (lien, texte, capture d'écran), lieu privé. **Visites** (`visite_*.json`) numérotées, avec date, saison, avis ◎ ○ △, petite phrase et photos.
- **Capturer** : photo et position (et boussole si disponible) en un geste ; crée le lieu, la visite et, pendant le voyage, l'étape tamponnée du jour. Doublon signalé à moins de 50 m ; fusion depuis la fiche.
- **Journée** : « À voir près de ta journée » (lieux repérés à moins de 800 m d'une étape) ; tamponner une étape liée crée la visite.
- **Carte postale** : JPEG à 300 dpi au format de tirage choisi (L ou 2L pour les konbini au Japon, 10 × 15 ou 13 × 18 cm en Europe), gabarits « Plein cadre » et « Carnet », mini-carte OpenStreetMap restylée, QR code `TB-XXXXXX/n`. Jamais pour un lieu privé.
- **Scanner** : lecture du QR code (détecteur du navigateur, sinon jsQR embarqué) ou saisie du code.

Bibliothèques embarquées : `vendor/qrcode.js` (Kazuhiko Arase, MIT), `vendor/jsQR.js` (Cosmo Wolfe, Apache 2.0, chargé seulement sans détecteur natif).

## Frise du voyage (v26)

Code : `frise.js`. Onglet Itinéraire, sélecteur « Liste | Frise ».

- **Frise** en lecture seule, construite à partir des étapes, réservations et hôtels : un repère par jour (date, quartier ou ville, « nuit à … »), une couleur par tronçon (nuits consécutives dans la même ville), nom du tronçon toujours écrit.
- **Résumé / Détail** : en résumé, 4 étapes marquantes par jour (réservées, puis activités, puis restaurants ; trajets exclus), les étapes à réserver ou en option toujours visibles ; dépliage jour par jour. Toucher une étape ouvre sa fiche.
- **Pastilles** : ✓ vert réservé, ! rouge à réserver (avec « ouvre le … » en heure du Japon), ? violet option à décider ; compteur « N réservations à faire » qui filtre la frise. Une nuit sans hôtel compte comme à réserver (sauf nuit en transport). Champs `booking`, `bookingUrl`, `bookingOpens`, `options`, `private` (contrat v5), réglables dans la fiche d'étape (« Modifier » › Réservation).
- **Téléphone** : verticale par défaut, horizontale avec le bouton ⇆ ou en tournant le téléphone ; horizontale par défaut sur grand écran. Le jour courant est centré à l'ouverture pendant le voyage.
- **Imprimer** : A4 ou A3 paysage, B4 paysage (format japonais 257 × 364 mm) ; une page de vue d'ensemble puis une page de détail par tronçon. Jamais imprimés : adresses, numéros de réservation, téléphones, liens, étapes et réservations privées, lieux privés. Fenêtre d'impression du navigateur, sans dépendance ; Safari sur iPhone ne respecte pas toujours le format du papier.

## Bordereau Yamato (v27)

Code : `yamato.js`. Bouton « Envoyer des bagages (Yamato) » dans la fiche d'une étape ou d'une réservation, pour remplir soi-même un bordereau 宅急便（発払い）en agence Yamato ou en konbini, quand le logement n'a pas de réception.

- **Fiche « bordereau »** : plan du bordereau, puis une carte par case dans l'ordre du formulaire imprimé (16 zones), chacune avec le libellé japonais imprimé, sa traduction et la valeur à écrire, ou « ne rien écrire », « à cocher », « déjà imprimé ». Adresses reprises des réservations et étapes (`addressJa`, sinon `address`), code postal extrait s'il y figure ; les cases vides sont signalées.
- **Montrer au guichet** : plein écran, japonais seulement, gros caractères, écran maintenu allumé.
- **Retrait en agence** (センター受取) : code d'agence à 6 chiffres, nom et adresse de l'agence ; la case 「宅急便センター受け取りサービス」 est cochée ; rappel du dernier jour de garde (7 jours) et des pièces à présenter.
- **Agences sur la carte** (v42, `agences.js`) : les plus proches d'une adresse, à toucher sur la carte ou dans la liste, ou retrouvées par leur code ; elles remplissent les quatre cases. Données : éléments `agences` du Drive (contrat v12), car la recherche officielle n'est pas lisible depuis un autre site et n'autorise que la copie privée. Hors du relevé : « Coller une fiche ».
- **Contrôles** : date souhaitée entre le lendemain du dépôt et 7 jours après ; pas de retrait en agence pour un dépôt en konbini.
- **Enregistrement** : réservation `kind: "bagages"` avec un objet `yamato` (contrat v6). Fonctionne hors ligne.

Sources (vérifiées le 06/12/2026) : FAQ Yamato [4072](https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/4072/) (bordereau à la main et image du formulaire, 品番901), [1700](https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1700/) (retrait en agence), [1420](https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1420/) (konbini), [1631](https://faq.kuronekoyamato.co.jp/app/answers/detail/a_id/1631/) (date souhaitée) et la page [営業所受け取りサービス](https://www.kuronekoyamato.co.jp/ytc/customer/send/services/tc-receive/).

La version de l'appli et du contrat de données est affichée en bas de « Voyage et réglages ».

## Premiers pas (v29)

Code : `guide.js`. Guide en dix fiches, une à la fois (Précédent, Suivant, points pour sauter), pour Lucie et les filles. « Me montrer » ferme le guide, ouvre l'onglet et fait clignoter le bouton visé (repéré par son texte ; mettre à jour `STEPS` si un libellé change). Ouverture automatique une seule fois par appareil (`localStorage` `tabi.guide.v1`), puis depuis « Voyage et réglages ».

## Suggestions entre nous (v29)

Une suggestion est un `place` en `status: "suggested"`. Claude en dépose (sans `suggestedBy`) ; chacun peut en faire depuis « Ajouter un lieu » › « Le suggérer aux autres » (`suggestedBy` = prénom du compte Google). Elles sont listées dans l'onglet Claude ; la pastille ne compte que celles des autres. Décider note `decidedBy` ; Ignorer et Retirer posent une pierre tombale plutôt que de supprimer le fichier, que seul son propriétaire Drive pourrait mettre à la corbeille.

## Listes (v31, listes libres v51)

Code : `listes.js`, chargé à part (comme `guide.js`) : s'il manque ou plante, l'appli démarre et l'itinéraire s'affiche sans lui ; chaque appel depuis `app.js` passe par `safe()`. Deux listes rattachées au voyage (« Maison », « Valises »), un fichier `check` par élément (contrat v8). Carte « Listes de départ » en tête de Journée et d'Itinéraire jusqu'au départ (puis tant qu'il reste quelque chose à cocher, jusqu'à la fin du voyage), entrée permanente dans « Voyage et réglages ». Vue « Mes éléments » (ce qui est attribué à la personne choisie, puis ce qui est pour tous ; le prénom du compte Google est reconnu sans tenir compte des accents) et vue « Tout » (responsable modifiable, qui a coché quoi et quand). Compteur par liste. Les prénoms viennent de l'élément `voyageurs` (modifiable en bas du panneau), jamais du code.

Listes libres (v51, contrat v15) : « + Nouvelle liste » dans le panneau, `kind: "voyage"`. Renommer et supprimer en bas du panneau, pour toutes les listes. Une fois parti, elles passent devant les listes de départ, et la carte « Listes » reste affichée jusqu'à la fin du voyage, même sans liste, pour pouvoir en créer une.

## Reprendre un lieu du voyage (v52)

« Ajouter un lieu » › « Déjà dans le voyage » (`tripSpots` dans `app.js`) : hôtel de la journée, étapes du jour, autres hôtels, puis le reste. Une nouvelle étape `place` est créée, sans lien avec l'originale : ni réservation, ni note, ni statut, ni photo recopiés. Les suggestions et les idées sans date ne sont pas listées.

## Note pratique (v31)

Code : `pratique.js`, chargé à part comme `listes.js`. Texte libre et photos sur n'importe quelle étape (lieu, rendez-vous, hôtel) : place de parking, numéro de chambre, code de consigne, casier aux bains. Affichée sur la carte de l'étape dans la journée (bloc jaune メモ, deux vignettes) ; un toucher ouvre la note avec les photos en grand. Saisie en tête de la fiche du lieu ou de la réservation. Données : `memo` + `media` `role: "pratique"` (contrat v8).

## Appeler (v47)

Code : `appel.js`, chargé à part comme `pratique.js`. Bouton « 📞 Appeler » dans la fiche d'une étape ou d'une réservation. Sans serveur ni clé. Au Japon : écran en japonais à montrer à l'accueil (par défaut) ; « Claude parle » (v49), consigne à coller dans Claude, dont le mode vocal mène l'échange à côté d'un autre téléphone en haut-parleur ; « Tabi parle », synthèse vocale `ja-JP` du navigateur. Hors du Japon : Claude, ou script en anglais. La traduction d'appel du Pixel 10 a été essayée le 29/12/2026 et retirée au Japon (trop lente, mal comprise). L'appel n'est jamais lancé sans un geste. Données : `phone` et `note`, déjà au contrat.

## Identité graphique (v21)

Base « ligne de train » (signalétique ferroviaire japonaise) et touche « washi et hanko » :

- **Journée** : les étapes sont les arrêts d'une ligne à la couleur du jour (numéros 01, 02…), les trajets en font partie ; le tampon de visite est un sceau vermillon 済 avec l'heure, posé avec une animation et une courte vibration (Android).
- **Navigation** : barre d'onglets flottante, pastille qui glisse sous l'onglet actif, compteurs rouges ; glissement latéral entre jours et fondu entre onglets (API View Transitions, sinon apparition en cascade).
- **Panneaux** : poignée, entrée à ressort, fermeture animée ou d'un geste vers le bas sur l'en-tête.
- **Souvenirs** : papier washi, titres en Shippori Mincho, sceau 旅.
- **Chargement** : silhouettes grisées. Toutes les animations sont coupées si le téléphone demande moins de mouvements.

Icônes de catégorie : tracés Tabler Icons (MIT) embarqués dans `icons.js`, ♨ pour les onsen, torii pour « Temple / sanctuaire » ; affichées dans les étiquettes de catégorie et sur les repères d'idées et de suggestions de la carte.

Jetons de couleur en tête de la couche « refonte v21 » de `style.css` (`--stamp` = accent sarcelle, `--hanko` = vermillon, `--washi`).

## Développement

Fichiers statiques, sans compilation. Tester en local : `python3 -m http.server 8000` puis http://localhost:8000 (origine autorisée dans Google Cloud).

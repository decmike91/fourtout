# FreeCAD Lite 1.13 — modeleur 3D paramétrique pour Android et Windows

Version allégée inspirée de [FreeCAD](https://www.freecad.org), pensée pour le téléphone (tactile, portrait ou paysage),
avec six ateliers : **Part**, **Part Design**, **Sketcher**, **Dessin** (dessin industriel façon AutoCAD,
atelier Draft), **Usinage** (FAO, G-code) et **Conception** (interface et souris à la manière de SolidCraft), et l'ouverture / modification de maillages **.obj** et **.glb**. Tout le calcul est fait sur l'appareil, sans connexion.

| Vue 3D (exemple « bride ») | Esquisse posée sur une face |
|---|---|
| ![Vue 3D](docs/capture-3d.png) | ![Sketcher](docs/capture-esquisse.png) |

| Atelier Dessin : mise en plan (Windows) | Atelier Usinage : parcours et simulation |
|---|---|
| ![Dessin](docs/capture-dessin.png) | ![Usinage](docs/capture-usinage.png) |

## Installation

- **Android (7 ou plus)** : téléchargez `FreeCAD-Lite-1.8.0.apk` (dans ce dossier, ou dans les
  [releases du dépôt](../../../releases) si elle est publiée), ouvrez-le sur le téléphone et autorisez
  l'installation depuis cette source si Android le demande.
- **Windows (portable, sans installateur)** : `FreeCAD_Lite-<version>-windows-x64.zip` dans les releases
  « FreeCAD Lite pour Windows » (tag `freecad-lite-win-v…`). Même philosophie que Mes Tâches : programme Electron
  officiel non modifié, mises à jour par `app.asar` seul, données à côté du programme. Voir
  [`windows/LISEZMOI.md`](windows/LISEZMOI.md).
- **Navigateur, hors ligne** : ouvrez `FreeCAD-Lite.html` (ce dossier) avec Chrome, Edge ou Firefox.

## Nouveautés 1.13 : congés, chanfreins, coques, tôlerie, outils d'esquisse, STEP

- **Congé, Chanfrein, Coque** (atelier Conception) : lancez la commande, cliquez les arêtes (ou les faces à ouvrir),
  réglez le rayon, la distance ou l'épaisseur (expressions acceptées).
  - **Version Windows : moteur exact OpenCascade** (fichier `occ/` livré avec le programme) — n'importe quelle arête
    ou face, y compris courbe ; le corps est reconstruit en parallèle et mis en cache.
  - Ailleurs (navigateur, Android) : calcul maillé exact pour les arêtes droites entre deux faces planes et les arêtes
    circulaires (bords de trous, fûts), coque approchée par érosion.
- **Tôlerie** (nouvel onglet) : plaque de base depuis une esquisse (épaisseur, rayon de pliage, coefficient K), bords
  tombés au clic sur une arête droite (longueur, angle, haut / bas), **mise à plat** avec lignes de pliage, export DXF
  et envoi au laser de CNC Studio.
- **Outils d'esquisse** : **Ajuster** (T), **Décaler** (O), **Projeter** (P, contour du solide), **congé** et
  **chanfrein de coin** — dans l'atelier Conception comme dans Sketcher et Part Design.
- **STEP** (Windows) : import d'un fichier `.step` / `.stp` (comme pièce utilisable dans les booléens, l'usinage, la
  mise en plan) et export STEP des corps et primitives.
- Le moteur exact est désactivable dans *Configuration*.

## Nouveautés 1.12 : atelier Conception (à la manière de SolidCraft)

![Atelier Conception](docs/capture-conception.png)

Un nouvel onglet d'atelier, **Conception**, reprend la façon de travailler de [SolidCraft](https://solidcraft.io)
(modeleur paramétrique libre) sur le moteur de FreeCAD Lite, et partage le **même document** que Part, Part Design,
Sketcher, Dessin et Usinage : on passe d'un atelier à l'autre sans rien convertir.

- **Interface** : thème sombre, ruban à onglets (*Modèle*, *Insérer*, *Inspecter*, *Fabriquer*, *Vue*, et *Esquisse*
  pendant l'édition), **navigateur** à gauche (Origine, Corps, Esquisses, Fonctions, Usinage, Paramètres),
  **historique** en bas, **panneau de fonction** à droite avec aperçu en direct, repère d'axes cliquable, barre de
  navigation, messages en bas à gauche.
- **Fonctions** : Nouvelle esquisse (plan de l'origine ou face cliquée), **Extrusion** (Joindre, Couper,
  Intersection, Nouveau corps ; un côté, symétrique, deux côtés, à travers tout), **Révolution**, **Perçage** sur la
  face cliquée (simple, passage de vis ISO 273, **taraudé avec vrai filet**, lamage ISO 4762, fraisure ISO 10642),
  Filetage, Combiner, Symétrie, Répétitions rectangulaire et circulaire, Déplacer / Copier, Plan décalé, Mesurer,
  Propriétés physiques (volume, surface, masse selon la matière, centre de gravité), Interférence, Vue en coupe,
  Apparence. L'onglet *Fabriquer* donne l'usinage, la simulation, le G-code, l'envoi vers CNC Studio, la mise en plan
  et les exports.
- **Paramètres et expressions** : « `largeur = 60` » tapé dans une cote ou un champ crée le paramètre ; ensuite
  « `largeur / 2 + 3 mm` », « `Extrusion.length` », `sin`, `max`, `if(…)`, unités mm, cm, in, deg… Tableau des
  paramètres (utilisateur et modèle) ; un changement reconstruit tout ce qui en dépend. Une esquisse posée sur le dessus
  d'une extrusion suit sa longueur.
- **Historique** : marqueur à glisser pour revenir en arrière (les nouvelles fonctions s'insèrent au marqueur),
  lecture pas à pas, double-clic = modifier, clic droit = désactiver / réactiver une étape.
- **Souris comme SolidCraft** : bouton droit glissé = **orbite**, bouton du milieu = déplacer (double-clic = vue
  d'accueil), molette = zoom vers le curseur, bouton gauche = sélection (glissé = cadre), nouveau clic au même endroit
  = objet suivant dessous, **appui long** = « Sélectionner un autre… », clic droit = menu contextuel.
- **Clavier** : `S` recherche de commandes, `E` extrusion, `H` perçage, `L` `R` `C` `D` `X` en esquisse (hors esquisse,
  L / R / C créent l'esquisse sur la face cliquée), `I` mesurer, `A` apparence, `V` afficher / masquer, `M` déplacer,
  `F2` renommer, `Ctrl+1…7` vues, `Ctrl+8` vue normale, `Origine` accueil, `F6` ajuster, flèches = tourner de 15°.
- Part Design reçoit aussi le bouton **Perçage**.

Le nom et le logo SolidCraft ne sont pas repris dans l'application (projet indépendant, non affilié).

## Nouveautés 1.11 : sélection multiple à la souris

- **Bouton droit glissé = cadre de sélection** (bouton gauche pour un gaucher), dans la vue 3D, l'esquisse et le
  dessin : vers la droite, cadre bleu = pièces **entièrement** dans le cadre ; vers la gauche, cadre vert en pointillés
  = pièces **touchées** (comme FreeCAD et AutoCAD). Un clic droit sans glisser ouvre toujours le menu contextuel.
- **Maj + clic** (ou Ctrl + clic) : ajoute ou retire une pièce ; Maj / Ctrl en relâchant le cadre : ajoute à la
  sélection. Arborescence : Ctrl + clic ajoute, Maj + clic sélectionne toute la plage.
- La sélection sert directement aux booléens, à l'alignement, au déplacement, à la suppression…
- Déplacer la vue : bouton du milieu, ou Maj + glisser. *Configuration → Bouton droit glissé → Déplacer la vue*
  rétablit l'ancien comportement.

## Nouveautés 1.10 : projet complet vers CNC Studio

*Envoyer vers CNC Studio…* propose en premier le **projet complet pour la fraiseuse** : la géométrie et les
opérations de l'atelier Usinage partent dans CNC Studio 2.1.2 (ou plus récent) sous forme d'opérations **modifiables**
(section *Programme complet* du poste Fraiseuse), et non plus seulement en G-code figé.

- Contournage extérieur → contour extérieur dehors et trous dedans (ponts sur l'extérieur) ; intérieur → l'inverse ;
  sur le trait → suivi sans compensation. Poche → poche avec îlots (surépaisseur = passe de finition). Perçage → les
  cercles du dessin (ou ceux trouvés sur le solide). Surfaçage → zone de la source.
- Outil de la bibliothèque de CNC Studio, profondeur, passes, avances, broche, ponts et débourrage sont repris ;
  CNC Studio régénère un seul G-code avec les changements d'outil. Le *Programme G-code* reste proposé.

## Nouveautés 1.9.1 (audit des échanges avec CNC Studio)

- *Dessin complet* vers CNC Studio : **choix des calques** envoyés (par défaut sans axes, cotes, traits cachés,
  hachures, cartouche ni textes) ; les traits blancs ou très clairs partent en **noir** (noir = découpe, autres
  couleurs = gravure dans CNC Studio 2.1.1) ; les textes non gravés sont signalés.
- *Profil de tour* proposé seulement pour une vraie demi-coupe (contour qui touche l'axe V ou H de l'esquisse).
- Message clair si CNC Studio est trop ancien (2.1 ou plus requis). Dans un navigateur, le **code PIN** est demandé
  même sur le même PC (sécurité de CNC Studio 2.1.1) ; FreeCAD Lite pour Windows et l'APK ne changent pas.
- Windows : bibliothèque d'outils de CNC Studio retrouvée même avant toute modification, avances calculées
  (vitesse × dents × avance par dent) quand l'outil n'en a pas, courses du tour alignées sur CNC Studio, bouton
  « Lancer CNC Studio » même quand ses données sont dans le profil Windows.

## Nouveautés 1.9 (Windows) : machines de CNC Studio dans l'atelier Usinage

- Atelier Usinage → **Machine** : machines (fraiseuse, laser, tour, profils) et bibliothèque d'outils lues dans le
  dossier de données de CNC Studio (`CNC_Studio_donnees`, trouvé automatiquement à côté de FreeCAD Lite).
- **Simulation** avec la course de la machine (boîte verte, rouge si le programme dépasse), les vitesses et
  accélérations des axes pour la durée, et les limites d'avance et de broche signalées ; le G-code limite S au
  maximum de la broche et indique la machine. Chaque opération peut prendre un **outil de CNC Studio**.
- Envoi vers CNC Studio : adresse lue dans les réglages de CNC Studio, bouton **Lancer CNC Studio** s'il est fermé.

## Nouveautés 1.8 : liaison avec CNC Studio

Menu ☰ → **Envoyer vers CNC Studio…** (aussi : bouton *Vers CNC Studio* d'un dessin, bouton *CNC Studio* de l'atelier
Usinage, et la fenêtre du G-code). Le contenu est chargé dans le poste choisi de CNC Studio 2.1 ou plus
(tour, fraiseuse, graveur laser — AlgoLaser compris, avec l'option rotative), prêt à vérifier : rien ne part vers
la machine sans votre action dans CNC Studio.

- **Dessin** : contours fermés, ou dessin complet avec les couleurs des calques (SVG en millimètres).
- **Esquisse** : ses contours, ou un **profil de tour** (demi-coupe autour de l'axe V ou H).
- **Solide** : contour **vu de dessus**, ou **coupe horizontale** à la hauteur Z choisie.
- **Révolution** : le **profil de tour** tiré de son esquisse (Z0 à la face avant, rayon mesuré depuis l'axe).
- **Opérations d'usinage** : le **programme G-code**.

Adresse : `127.0.0.1:8686` sans code sur le même PC (CNC Studio : *Réglages → Supervision et réception*, case
« Recevoir les envois de FreeCAD Lite »). Depuis le téléphone (Android) : activer aussi la supervision dans
CNC Studio, puis saisir l'adresse IP du PC et le code PIN affichés. La version navigateur ouverte depuis un site
en https ne peut pas joindre CNC Studio (http) : utiliser le fichier `FreeCAD-Lite.html` local, l'APK ou Windows.

## Nouveautés 1.7

- **Supprimer** des éléments d'un projet (bouton, touche Suppr, menu contextuel), avec le choix de garder ou de
  supprimer les objets qui en dépendent ; *Annuler* rétablit.
- **Reprise du dernier projet** à l'ouverture (même non enregistré, avec son fichier) et **sauvegarde à la
  fermeture** (Android : dès que l'application passe en arrière-plan ; Windows : la fermeture de la fenêtre propose
  d'enregistrer le fichier modifié). Réglable dans *Configuration*.
- **Menu contextuel** au clic droit (ou appui long au doigt) sur les pièces, l'arborescence, le fond de la vue et
  dans le dessin ; **droitier / gaucher** dans *Configuration* (boutons de la souris inversés).
- **Atelier Dessin** (voir plus bas) et **atelier Usinage**.

## Ateliers

**Part** — cube, cylindre, sphère, cône, tore (avec placement : position et rotation) ; extrusion et révolution
d'une esquisse ; symétrie par rapport à XY / XZ / YZ ; union, soustraction, intersection
(touchez la base, puis l'outil, puis l'opération).

**Part Design** — corps actif ; esquisses sur les plans XY / XZ / YZ (avec décalage) ou sur une face touchée
dans la vue 3D ; protrusion (dimension, symétrique, deux dimensions), cavité (dimension, à travers tout,
symétrique), révolution, rainure, primitives additives et soustractives, symétrie, répétitions linéaire et
circulaire ; « fonction résultante » réglable (comme le *Tip* de FreeCAD) ; aperçu en direct dans les
panneaux de tâche.

**Sketcher** — ligne continue (polyligne), rectangle, cercle, arc (centre → départ → fin, dans le sens du
glissé), point, géométrie de construction ; accrochage aux points, aux axes et à la grille ; auto-contraintes
horizontale / verticale. Contraintes : coïncidence, point sur objet, horizontale, verticale, parallèle,
perpendiculaire, tangente, égalité, symétrie, blocage, distance, distance X / Y, rayon, diamètre, angle.
Solveur Levenberg-Marquardt avec affichage des degrés de liberté ; l'esquisse passe au vert quand elle est
entièrement contrainte. Les cotes se modifient d'un double appui, les points se déplacent au doigt.
La silhouette de la pièce est affichée en fond dans le plan de l'esquisse.

**Dessin (Draft)** — dessin industriel 2D à la manière d'AutoCAD : ligne de commande (L, PL, REC, C, A, POL, T,
H, DLI, DAL, DRA, DDI, M, CO, RO, SC, MI, O, TR, EX, F, CHA, AR, X, J, E, PROPS, LA…, alias français et anglais),
saisie `x,y`, `@dx,dy`, `@d<angle` ou distance directe, Entrée pour répéter ; accrochages (extrémité, milieu,
centre, quadrant, intersection, perpendiculaire, proche), mode Ortho, grille ; poignées pour étirer ; calques
(couleur, type de ligne continu / caché / axe, épaisseur, visibilité, verrouillage) ; cotes linéaires, alignées,
rayon et diamètre ; hachures (lignes, quadrillé, plein, avec îlots) ; décaler, ajuster, prolonger, raccord,
chanfrein, réseau rectangulaire ou polaire, décomposer, joindre ; cadre et cartouche A4 à A1 ; **import et export
DXF** (AutoCAD R12) et export SVG. **Mise en plan** d'un solide : vues de face, dessus, gauche, droite, dessous,
arrière et isométrique en projection européenne, arêtes cachées en traits interrompus, cercles reconnus avec leurs
axes, échelle normalisée choisie automatiquement. Les contours fermés d'un dessin s'extrudent et se tournent
comme une esquisse.

**Usinage (CAM)** — opérations 2,5 axes sur une esquisse, un dessin, une forme 2D ou un solide : contournage
(extérieur, intérieur ou sur le trait, en avalant ou en opposition, pattes de maintien, surépaisseur), poche
(anneaux concentriques autour des îlots), perçage (centres des cercles, débourrage), surfaçage ; passes en
profondeur, hauteur de dégagement, avances et vitesse de broche ; parcours affichés en 3D, simulation de la
fraise, export **G-code** (.nc : G21/G90, M3/M5, pause M0 au changement d'outil, compatible GRBL et LinuxCNC).

**Maillages OBJ / GLB / glTF** — *Ouvrir* charge le fichier dans un nouveau document (le précédent reste
récupérable avec *Annuler*), *Importer* (menu ou bouton de l'atelier Part) l'ajoute au document courant ; un
objet par pièce du fichier (`o`/`g` en OBJ, nœuds en glTF, avec leurs transformations). Sur Android,
l'application apparaît aussi dans « Ouvrir avec » et « Partager ». Propriétés modifiables : axe vertical
(Y ou Z), échelle (les glTF sont en mètres : ×1000 par défaut, comme FreeCAD), origine (fichier, centrée,
posée sur XY), simplification et placement. Un maillage **fermé** devient un solide : on peut le percer,
le découper, l'assembler avec les primitives et esquisses (booléens, symétrie). Un maillage **ouvert** se
déplace, se met à l'échelle et se réexporte. Export **GLB** (glTF 2.0 validé, mètres, Y vers le haut) et
**OBJ** (millimètres, Y vers le haut). Non pris en charge : textures et couleurs, glTF compressé
(Draco / meshopt), .gltf avec fichier .bin séparé.

**Modifier des pièces** (premiers boutons de l'atelier Part) — *Décomposer* sépare un modèle d'un seul
tenant en pièces indépendantes (composantes connexes), chacune sélectionnable d'un appui ; *Multiple* permet de
sélectionner plusieurs pièces (dans la vue ou l'arborescence) puis de les *Fusionner*, *Soustraire* (la première
touchée sert de base) ou d'en garder l'*Intersection* ; *Déplacer*, *Tourner* et *Étirer* affichent une poignée
à tirer au doigt (étirement par axe, ou uniforme au centre) ; *Dupliquer* copie une pièce ; une primitive ajoutée
après avoir touché une face est posée sur cette face. Couleur par pièce (reprise des matériaux glTF et réexportée
en GLB). Les fichiers glTF sont découpés par matériau, les OBJ par `o` / `g` / `usemtl`. *Souder les sommets
proches* répare les maillages aux coutures ouvertes pour en faire des solides. Les placements gagnent un
étirement par axe (X, Y, Z), y compris sur les primitives et les résultats booléens.

**Booléens sur objets non solides** — union (additionner), soustraction, intersection et **différence
symétrique** (ce qui n'appartient qu'à un seul des objets) fonctionnent aussi avec :
les *surfaces ouvertes* (maillages non étanches : ponts, bordé…), qui reçoivent pour le calcul une fine
épaisseur réglable dans le booléen (1 mm par défaut ; une surface trop irrégulière est enveloppée par une coque
calculée par champ de distance) ; et les *esquisses* d'un même plan, combinées en 2D : le résultat est une
forme 2D affichée remplie, que l'on extrude ou fait tourner ensuite (boutons aussi dans l'atelier Sketcher).
Mélanger une esquisse et un volume est refusé avec un message clair.

**Aligner et uniformiser les épaisseurs** (ateliers Part et Part Design, et onglet Propriétés) — pour tous les
objets ayant une forme : primitives, maillages, booléens, extrusions, révolutions, symétries, corps Part Design
(qui ont désormais leur propre placement) et groupes. *Aligner* : minimum, centre ou maximum selon X, Y et/ou Z,
sur le premier objet, sur l'ensemble de la sélection ou sur une cote ; raccourcis *Poser sur le plan XY*, *Même
orientation que le premier*, *Répartir* (espaces égaux ou centres réguliers). *Épaisseur* : affiche l'épaisseur
de chaque objet et les met toutes à la même valeur — épaisseur réelle pour une surface ouverte, étirement selon
la dimension la plus fine (ou l'axe X, Y, Z propre à l'objet) pour les autres, centre ou côté minimum conservé.

**Tenon-mortaise** — entre deux pièces solides qui se touchent ou s'emboîtent (primitives, maillages importés,
résultats de booléens, pièces inclinées : l'orientation de la pièce est retrouvée par analyse de sa forme). Cotes
automatiques selon les règles d'atelier (épaisseur au tiers, largeur aux deux tiers de la section, longueur aux deux
tiers de la profondeur) ou imposées ; tenon traversant, jeu par côté, profondeur supplémentaire de mortaise,
décalages et cheville traversante. Le tenon et la mortaise restent paramétriques et liés.

**Filetage** — vis à tête hexagonale, tige filetée, écrou et trou taraudé (directement dans la face touchée d'une
pièce), M2 à M24 au pas ISO ou diamètre et pas libres, pas à droite ou à gauche, jeu de taraudage pour l'impression
3D, profil ISO 60° en hélice exacte avec chanfreins. Les pièces filetées coaxiales sont mises en phase
automatiquement : une vis et un écrou s'emboîtent sans interférence à n'importe quelle hauteur.

**Gros modèles** (testé sur un tronçon de l'Hermione : 236 pièces, 108 000 triangles) — jusqu'à 2000 pièces par
fichier, rangées en groupes repliables d'après le début de leur nom ; recherche dans l'arborescence ; un groupe
ou une sélection multiple se déplace, tourne et s'étire d'un seul geste ; faces mal orientées réparées
automatiquement ; *Épaisseur* transforme une surface ouverte (pont, bordé) en solide ; couleurs des sommets
(COLOR_0) reprises ; seules les pièces modifiées sont redessinées.

**Commun** — arborescence (visibilité, renommage, suppression), propriétés modifiables, annuler / rétablir,
enregistrement et ouverture de documents `.fcl` (JSON, maillages inclus), export **STL**, **OBJ** et **GLB**,
sauvegarde automatique sur l'appareil, deux exemples (bride Part Design, booléens Part), bouton retour
d'Android géré.

## Gestes

- Vue 3D : un doigt pour tourner, deux doigts pour zoomer / déplacer, appui court pour sélectionner.
- Esquisse : un doigt pour dessiner (le point est posé au relâchement, avec loupe de coordonnées),
  deux doigts pour zoomer / déplacer ; en mode *Sélection*, glisser dans le vide déplace la vue.

## Limites de la version légère

Solides maillés (moteur [Manifold](https://github.com/elalish/manifold)) au lieu du noyau B-rep
OpenCASCADE : pas de congés ni de chanfreins, pas d'import STEP / IGES / FCStd, pas d'arêtes de référence
(géométrie externe) dans les esquisses. Les esquisses sur face sont figées à leur création.

## Sources et compilation

```
web/        Application (JavaScript) : src/geom.js (noyau), src/solver.js (contraintes),
            src/profile.js (contours), src/model.js (document paramétrique), src/sketcher.js,
            src/viewer3d.js (Three.js), src/main.js (interface)
android/    Projet Android Studio / Gradle : WebView + ouverture / enregistrement de fichiers
windows/    Application Windows Electron (même interface) : fichiers Windows, raccourci, mise à jour
```

```bash
cd web
npm ci
npm test            # tests du noyau
npm run build       # dist/index.html : application complète en un seul fichier
npm run test:ui     # test de l'interface dans Chromium (format téléphone, captures)
npm run android     # copie l'application dans android/app/src/main/assets
cd ../android && ./gradlew assembleRelease
```

La compilation de l'APK est automatique (`.github/workflows/freecad-lite.yml`) : à chaque nouvelle version
poussée sur `main`, l'APK signé est ajouté à ce dossier. Pour publier une release : onglet *Actions* →
« FreeCAD Lite — APK Android » → *Run workflow* en cochant « Publier la release » (ou pousser un tag
`freecad-lite-v<version>`).

**Signature :** sans secret configuré, l'APK est signé avec `android/app/fourtout-lite.keystore`
(mot de passe `android`), une clé publique de dépôt comparable à une clé de débogage : pratique pour
installer les mises à jour par-dessus, mais n'importe qui pourrait signer avec. Pour une clé privée,
définissez les secrets GitHub `FCL_KEYSTORE_B64`, `FCL_KEYSTORE_PASSWORD`, `FCL_KEY_ALIAS` et
`FCL_KEY_PASSWORD`.

Projet indépendant, non affilié à l'équipe FreeCAD. Bibliothèques : Three.js (MIT), Manifold (Apache 2.0).

# SVG Studio 1.0 — éditeur de dessin vectoriel SVG pour Android

Lecture, modification et création de fichiers **.svg** sur le téléphone, dans l'esprit
d'[Inkscape](https://inkscape.org) : mêmes outils, mêmes menus (Fichier, Édition, Affichage, Objet,
Chemin, Texte, Calque), mêmes panneaux et mêmes raccourcis clavier, avec une interface pensée pour le
tactile. Les fichiers enregistrés restent compatibles avec Inkscape (calques, étiquettes, `sodipodi:namedview`).
Tout se passe sur l'appareil, sans connexion.

| Dessin d'exemple | Outil Nœuds | Dégradé (panneau Fond et contour) |
|---|---|---|
| ![Exemple](docs/capture-exemple.png) | ![Nœuds](docs/capture-noeuds.png) | ![Dégradé](docs/capture-degrade.png) |

## Installation

- **Android (7 ou plus)** : téléchargez `SVG-Studio-1.0.0.apk` (dans ce dossier, ou dans les
  [releases du dépôt](../../../releases), tag `svg-studio-v1.0.0`), ouvrez-le sur le téléphone et autorisez
  l'installation depuis cette source si Android le demande.
- **Navigateur, hors ligne** : ouvrez `SVG-Studio.html` (ce dossier) avec Chrome, Edge ou Firefox.

## Outils (barre de gauche)

| Outil | Touche | Ce qu'il fait |
|---|---|---|
| Sélecteur | S / F1 | Toucher pour sélectionner, glisser pour déplacer, cadre de sélection ; toucher à nouveau un objet sélectionné pour passer des poignées de dimension aux poignées de rotation et d'inclinaison (centre de rotation déplaçable). X, Y, L, H éditables, proportions verrouillables, miroirs, rotation 90°, ordre d'empilement, grouper, dupliquer. |
| Nœuds | N / F2 | Déplacer nœuds et poignées de Bézier, sélection par cadre, insérer (ou double-touche sur le tracé), supprimer, joindre deux extrémités, séparer, rendre angulaire / doux / symétrique, segments droits ou courbes. |
| Rectangle | R / F4 | Coins arrondis (Rx, Ry), carré avec Ctrl ou le verrou de proportions. |
| Ellipse | E / F5 | Cercle avec Ctrl. |
| Étoiles et polygones | * | Nombre de sommets, rapport des rayons, arrondi. |
| Spirale | I / F9 | Tours, divergence, rayon intérieur. |
| Crayon | P / F6 | Tracé à main levée lissé (réglable) ou en segments ; se ferme si l'on revient au départ. |
| Plume (Bézier) | B | Toucher = angle, glisser = courbe ; modes Bézier, droites, paraxial ; toucher le premier nœud pour fermer. |
| Texte | T / F8 | Texte sur plusieurs lignes, police, taille, gras, italique, alignement, interligne. |
| Pipette | D / F7 | Prélève le remplissage ou le contour d'un objet. |
| Mesure | M | Longueur, angle, Δx et Δy, avec magnétisme. |
| Zoom | Z / F3 | Toucher pour zoomer, glisser pour cadrer. |

Gestes : **deux doigts** pour zoomer et se déplacer, **appui long** pour le menu contextuel, **double-touche**
pour entrer dans un groupe, modifier un texte ou passer aux nœuds d'un chemin (double-touche dans le vide pour
sortir du groupe). Le bouton **retour** d'Android ferme d'abord les menus, panneaux et sélections.

## Menus et panneaux

- **Fichier** : nouveau (A4 ou modèles : A3, A5, lettre US, icônes, écrans…), ouvrir SVG / SVGZ, importer une
  image PNG / JPEG / WebP ou un SVG, enregistrer en *SVG Inkscape* ou en *SVG simple*, exporter en PNG / JPEG /
  WebP (page, dessin ou sélection, résolution et fond au choix), propriétés du document.
- **Édition** : annuler / rétablir (80 étapes), couper, copier, coller, coller sur place, coller le style,
  dupliquer, cloner et délier le clone, tout sélectionner (calque ou tous les calques), inverser la sélection,
  sélectionner même remplissage / même contour, éditeur XML.
- **Objet** : remplissage et contour, objets et calques, transformer, aligner et distribuer, grouper,
  dégrouper, ordre d'empilement, rotations, miroirs, découpe et masque (définir / retirer).
- **Chemin** : objet en chemin, union, différence, intersection, exclusion, division, combiner, séparer,
  simplifier, inverser le sens.
- **Calque** : ajouter, renommer, supprimer, monter, descendre, déplacer la sélection au calque voisin.

Panneaux (bouton ☰ à droite de la barre du haut, ou menus) :

- **Fond et contour** — aucun / uni / dégradé linéaire / dégradé radial / non défini ; sélecteur de couleur
  TSV avec transparence, champs hexadécimaux et RVB ; arrêts de dégradé, angle, centre, rayon, répétition ;
  règle de remplissage ; épaisseur (unités, px, mm, pt, in), pointillés, extrémités, jonctions, limite de
  raideur, ordre de peinture, marqueurs de début / milieu / fin ; flou, opacité, mode de fusion.
- **Transformer** — déplacer (relatif ou absolu), dimension (% ou unités, proportionnel), rotation,
  inclinaison, matrice ; option « chaque objet séparément ».
- **Aligner et distribuer** — relatif au premier, dernier, plus grand, plus petit objet, à la page, au dessin
  ou à la sélection ; alignement des bords et des centres, collage bord à bord ; distribution des centres,
  des bords ou des espacements, dispersion au hasard.
- **Calques et objets** — visibilité, verrouillage, renommage, arbre de tous les objets.
- **XML** — arbre du document, modification de tous les attributs, ajout d'éléments et de nœuds texte,
  déplacement, indentation, duplication, suppression.
- **Document** — format, unités, échelle (viewBox), ajustement de la page au dessin ou à la sélection,
  couleur de fond ou damier, grille, magnétisme (grille, boîtes, nœuds, page, angles de 15°), transformations
  optimisées, titre et description.
- **Export** — PNG, JPEG ou WebP.

La palette du bas colore le remplissage (« Fond ») ou le contour (« Trait ») ; un appui long sur une couleur
l'applique à l'autre. Le document est enregistré automatiquement dans l'application et rouvert au lancement.

## Raccourcis clavier (clavier physique)

Ceux d'Inkscape : Ctrl+Z / Ctrl+Maj+Z, Ctrl+C / X / V / D, Ctrl+G / Ctrl+Maj+G, Pg↑ / Pg↓ / Début / Fin,
H / V (miroirs), [ ] (rotation 15°), flèches, Ctrl++ / − / * / ^ / / (opérations booléennes),
Ctrl+K / Ctrl+Maj+K (combiner / séparer), Ctrl+L (simplifier), Ctrl+Maj+C (objet en chemin),
Ctrl+Maj+F / A / M / X / L / D / E (panneaux), 1 / 3 / 4 / 5 / + / − (zoom), # (grille), % (magnétisme).

## Limites connues

Pas de conversion du texte en chemin ni de « contour en chemin », pas d'effets de chemin (LPE) ni d'outil
Ajuster / Gomme / Aérographe / Pot de peinture. Les scripts contenus dans un SVG sont retirés à l'ouverture.

## Sources et compilation

```
web/         application (HTML + JavaScript, sans framework)
  src/geom.js     noyau géométrique : chemins SVG (arcs → Bézier), matrices, nœuds, couleurs
  src/app.js      document, vue, sélection, outils, menus, fichiers
  src/panels.js   panneaux (fond et contour, transformer, aligner, calques, XML, document, export)
  test/           tests du noyau (node --test) et test de l'interface dans Chrome
android/     application Android (WebView + sélecteur de documents), Gradle
```

```
cd web && npm ci && npm test && npm run build        # → web/dist/index.html
CHROME=/usr/bin/google-chrome npm run test:ui          # test de l'interface (format téléphone)
cp web/dist/index.html android/app/src/main/assets/
cd android && ./gradlew assembleRelease
```

GitHub Actions (`.github/workflows/svg-studio.yml`) fait tout cela à chaque modification du dossier, ajoute
l'APK au dépôt une fois par version et publie la release quand on pousse un tag `svg-studio-v<version>`.
Les opérations booléennes et la simplification utilisent [paper.js](http://paperjs.org) (licence MIT).
SVG Studio n'est pas affilié au projet Inkscape.

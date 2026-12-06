# FreeCAD Lite 1.0 — modeleur 3D paramétrique pour Android

Version allégée inspirée de [FreeCAD](https://www.freecad.org), pensée pour le téléphone (tactile, portrait ou paysage),
avec trois ateliers : **Part**, **Part Design** et **Sketcher**. Tout le calcul est fait sur l'appareil, sans connexion.

| Vue 3D (exemple « bride ») | Esquisse posée sur une face |
|---|---|
| ![Vue 3D](docs/capture-3d.png) | ![Sketcher](docs/capture-esquisse.png) |

## Installation

- **Android (7 ou plus)** : téléchargez `FreeCAD-Lite-1.0.0.apk` (dans ce dossier, ou dans les
  [releases du dépôt](../../../releases) si elle est publiée), ouvrez-le sur le téléphone et autorisez
  l'installation depuis cette source si Android le demande.
- **Navigateur, hors ligne** : ouvrez `FreeCAD-Lite.html` (ce dossier) avec Chrome, Edge ou Firefox.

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

**Commun** — arborescence (visibilité, renommage, suppression), propriétés modifiables, annuler / rétablir,
enregistrement et ouverture de documents `.fcl` (JSON), export **STL** et **OBJ** (impression 3D),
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

# Broderie Studio

Transforme un dessin **SVG, DXF, PNG ou JPEG** en fichier prêt à broder. Application Windows portable (Electron), pensée pour une personne qui n'est pas brodeuse de métier : tout est choisi automatiquement, tout reste modifiable.

| Étape | Ce que fait l'application |
|---|---|
| **Dessin** | Lecture du fichier, réduction des couleurs, fond enlevé, taille, rotation, miroir, position |
| **Tissu** | 17 profils (polo, sweat, bonnet, éponge, casquette, cuir…) : entoilage, film de dessus, aiguille, vitesse, façon de faire. Profils personnels |
| **Cadre** | Ronds, carrés, grand cadre, casquette 270°, cadres personnels. Marge de passage du pied |
| **Fils** | Regroupement, numéro d'aiguille, liste de vos bobines |
| **Points** | Tatami, satin, point droit, triple, zigzag, écho, point de croix, satin mousse 3D, appliqué ; densité, direction, sous-couche, compensation, bordure |
| **Prix** | Points, durée, longueur de fil, prix de revient et de vente, estimation en PDF |
| **Contrôle** | Dessin hors cadre, détails trop fins, zones trop épaisses, trop de couleurs… |

L'**ordre de broderie** est à gauche : automatique, ou modifié en glissant une couleur ou une forme. La barre du bas simule la broderie.

## Fichiers machine

- **DST** : format des brodeuses Maison Broderie (lecture par USB). Il ne contient pas les couleurs : l'application affiche la liste des aiguilles à régler, et l'imprime sur la fiche atelier.
- **PES** (Brother, Babylock) et **EXP** (Melco, Bernina).

## Compiler

Prérequis : Node.js 22.

```bash
cd web && npm ci && npm test          # moteur de points, lecture des dessins, formats
cd ../windows && npm ci && npm start  # lance l'application
npm run test:ui                       # essai complet de l'interface (Linux, Xvfb)
npm run build:win                     # dossier portable dans dist/win-unpacked
```

Le workflow `.github/workflows/broderie-studio.yml` compile et publie la release quand on pousse une étiquette `broderie-studio-win-vX.Y.Z` (ou, une fois sur `main`, par Actions › Run workflow › publier). La mise à jour intégrée lit ces releases.

## Structure

- `web/src/moteur/` : `tatami.js`, `satin.js` (ligne médiane des formes fines), `raster.js` (trajets cachés), `ordre.js`, `generer.js`, `formats.js`, `profils.js`, `prix.js`
- `web/src/import/` : `svg.js`, `dxf.js`, `image.js`, `trace.js`
- `web/src/` : interface (`main.js`, `vue.js`, `controle.js`, `fiche.js`)
- `windows/` : programme Electron, mise à jour par zip, essais

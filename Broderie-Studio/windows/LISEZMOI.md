# Broderie Studio pour Windows

Dessins SVG, DXF, PNG et JPEG transformés en fichiers prêts à broder. Programme portable : aucun installateur, aucun droit administrateur.

## Première installation

1. Décompressez `Broderie_Studio-X.Y.Z-windows-x64.zip` dans un dossier, par exemple `C:\Outils`.
2. Lancez `Broderie_Studio\Broderie_Studio.exe`.
3. **Réglages › Créer un raccourci sur le Bureau**.
4. **Réglages › Machine** : choisissez 12 ou 15 aiguilles.
5. **Cadre › Dimensions du cadre** : mesurez vos cadres et corrigez les tailles si besoin.
6. **Prix › Mes tarifs** : remplacez les montants d'exemple par vos vrais coûts.

## Première broderie

1. Ouvrez un dessin (ou glissez-le dans la fenêtre).
2. Choisissez le tissu, puis le cadre. Suivez « À préparer » et « Façon de faire ».
3. Regardez **Contrôle** : corrigez ce qui est en rouge.
4. **Créer le fichier** : enregistrez le DST sur une clé USB.
5. Sur la machine, donnez les aiguilles dans l'ordre affiché.
6. Faites toujours un essai sur une chute du même tissu.

## Raccourcis

| Touche | Action |
|---|---|
| Ctrl+O, Ctrl+S, Ctrl+E | Ouvrir, enregistrer le projet, créer le fichier |
| Ctrl+Z, Ctrl+Y | Annuler, rétablir |
| Espace | Simuler la broderie |
| Molette, F | Zoom, voir le dessin de près |
| Flèches (Maj : 10 mm) | Déplacer le dessin de 1 mm |
| Suppr | Ne pas broder la forme choisie |
| Alt+↑ ou ↓ dans la liste | Broder plus tôt ou plus tard |

## Limites

- Une photo donne rarement une bonne broderie : partez d'un dessin net, avec peu de couleurs.
- Les masques SVG sont ignorés ; un dégradé devient une couleur unie.
- Les textes DXF sont ignorés : convertissez-les en contours.
- Textes de moins de 5 mm de haut : peu lisibles.

## Norton et SmartScreen

`Broderie_Studio.exe` est l'`electron.exe` officiel d'Electron 45.6.0, **non modifié**, le même que FreeCAD Lite et STL Studio. Si SmartScreen affiche une fenêtre bleue : *Informations complémentaires* puis *Exécuter quand même*.

## Données

Réglages, bobines, profils et journal sont dans `Broderie_Studio_donnees`, à côté du programme. Pour changer d'ordinateur, copiez tout le dossier.

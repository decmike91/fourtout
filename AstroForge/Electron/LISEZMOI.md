# AstroForge 3.0.0 — application Electron pour Windows

AstroForge traite les images astronomiques : ciel profond, planétaire, solaire, astrométrie, finition. Depuis la version 3, il est **entièrement écrit en JavaScript dans Electron**, comme Vecto Plans : un seul programme `AstroForge.exe`, sans Python ni autre programme lancé à côté. Il est livré en **dossier portable zippé**, sans installateur, et se met à jour depuis l'application avec un **petit fichier .zip**.

Il est compilé et publié par GitHub Actions sur une machine Windows, dans le dépôt https://github.com/decmike91/fourtout (dossier `AstroForge/Electron`). Les versions se téléchargent dans les **Releases** dont le nom commence par « AstroForge » (tag `astroforge-vX.Y.Z`).

## Contenu du dossier `AstroForge`

| Élément | Rôle |
|---|---|
| `AstroForge.exe` | Le programme (Electron). **Il n'est jamais remplacé par une mise à jour.** |
| `resources\app.asar` | Tout le code d'AstroForge (interface et moteur de calcul) et le catalogue OpenNGC. Seul fichier remplacé par une mise à jour. |
| `AstroForge_donnees\` | Créé au premier lancement à côté du programme : réglages, profils d'instrument, catalogues Gaia téléchargés, fichiers temporaires d'empilement, journal. |

## Installation

1. Décompressez `AstroForge-<version>-windows-x64.zip` dans un dossier, par exemple `C:\Outils\AstroForge`. Aucun droit administrateur n'est nécessaire.
2. Lancez `AstroForge\AstroForge.exe`.

**Depuis une version 2.x** : supprimez l'ancien dossier `AstroForge` (ou renommez-le) et décompressez le nouveau zip. La mise à jour légère d'une 2.x vers la 3 est techniquement acceptée, mais elle laisserait le dossier `resources\python` inutile : préférez le zip complet. Les réglages de la 2.x ne sont pas repris.

SmartScreen : *Informations complémentaires* → *Exécuter quand même* (le programme n'est pas signé).

## Utilisation

- **Ciel profond** : « Importer une session (dossier) » trie lumières, darks, flats, darks de flat et offsets ; « Analyser les brutes » mesure chaque image ; « Empiler » calibre, aligne et combine. Le résultat s'ouvre comme une nouvelle image.
- **Planétaire** : ouvrez une vidéo SER, choisissez le pourcentage d'images retenues et l'alignement (global ou multipoint), empilez ; ensuite ondelettes, alignement R/V/B, nom WinJUPOS, GIF.
- **Finition** : 25 filtres avec aperçu en direct sur la zone visible, masques, géométrie, annuler/rétablir (Ctrl+Z / Ctrl+Y), export FITS/XISF/TIFF/PNG/JPEG.
- **Outils** : composition HOO/SHO/RVB/LRGB, mosaïque, comète, empilement en direct, astrométrie (catalogue CSV ou téléchargement Gaia DR3) et annotation OpenNGC, courbe de lumière, outils solaires, scripts JavaScript.
- **Configuration** : langue (français/anglais), profils d'instrument (focale, pixel, observateur).

## Mise à jour depuis l'application

Onglet **Mise à jour** :

- **Rechercher une mise à jour** sur GitHub (releases `astroforge-v…`) ou dans un dossier local ou réseau, puis **Télécharger et contrôler** (empreinte SHA-256 vérifiée).
- **Zip de mise à jour…** : `AstroForge-x.y.z-mise-a-jour.zip` (quelques Mo) ou le zip complet.
- **Installer et redémarrer** : un petit script remplace `resources\app.asar` en gardant l'ancien (`app.asar.bak`) puis relance `AstroForge.exe`. Si la nouvelle version ne démarre pas, l'ancienne est remise automatiquement.
- **Revenir à la version précédente** : restaure `app.asar.bak`.

Si une version change le moteur Electron, la mise à jour légère est refusée avec un message clair : téléchargez alors le zip complet.

Mise à jour à la main : quittez AstroForge, copiez `AstroForge\resources\app.asar` du zip de mise à jour dans le dossier `resources` de l'installation, relancez.

## Dépannage

- Vérification complète de l'installation : `AstroForge.exe --selftest` (résultat dans `AstroForge_donnees\journal.log`).
- Journal : menu Aide › Journal.
- « Le moteur de calcul s'est arrêté » : mémoire insuffisante pour les images ouvertes ; fermez des images ou réduisez le nombre d'images empilées à la fois.

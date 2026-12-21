# AstroForge 3.4.1 — application Electron pour Windows

AstroForge traite les images astronomiques : ciel profond, planétaire, solaire, astrométrie, finition. Depuis la version 3, il est **entièrement écrit en JavaScript dans Electron**, comme Vecto Plans : un seul programme `AstroForge.exe`, sans Python ni autre programme lancé à côté. Il est livré en **dossier portable zippé**, sans installateur, et se met à jour depuis l'application avec un **petit fichier .zip**.

Il est compilé et publié par GitHub Actions sur une machine Windows, dans le dépôt https://github.com/decmike91/fourtout (dossier `AstroForge/Electron`). Les versions se téléchargent dans les **Releases** dont le nom commence par « AstroForge » (tag `astroforge-vX.Y.Z`).

## Contenu du dossier `AstroForge`

| Élément | Rôle |
|---|---|
| `AstroForge.exe` | Le programme (Electron). **Il n'est jamais remplacé par une mise à jour.** |
| `resources\app.asar` | Tout le code d'AstroForge (interface, moteur de calcul, décodeur RAW LibRaw en WebAssembly, calcul WebGPU) et le catalogue OpenNGC. Seul fichier remplacé par une mise à jour. |
| `AstroForge_donnees\` | Créé au premier lancement à côté du programme : réglages, profils d'instrument, catalogues Gaia téléchargés, fichiers temporaires d'empilement, journal. |

## Installation

1. Décompressez `AstroForge-<version>-windows-x64.zip` dans un dossier, par exemple `C:\Outils\AstroForge`. Aucun droit administrateur n'est nécessaire.
2. Lancez `AstroForge\AstroForge.exe`.

**Depuis une version 2.x** : supprimez l'ancien dossier `AstroForge` (ou renommez-le) et décompressez le nouveau zip. La mise à jour légère d'une 2.x vers la 3 est techniquement acceptée, mais elle laisserait le dossier `resources\python` inutile : préférez le zip complet. Les réglages de la 2.x ne sont pas repris.

**Antivirus** : `AstroForge.exe` est l'`electron.exe` officiel d'Electron 45.6.0, **non modifié** (ni icône, ni version, ni fusibles) — le même fichier que SPRE_Terrain, CNC Studio et FreeCAD Lite, identique d'une version à l'autre : la réputation Norton (« Unproven.Insight ») et une exclusion déjà faite restent valables. L'icône est dans `AstroForge.ico` ; *Configuration → Créer un raccourci sur le Bureau* crée le raccourci avec cette icône. Seul `resources\app.asar` change aux mises à jour.
SmartScreen : *Informations complémentaires* → *Exécuter quand même* (le programme n'est pas signé).

## Utilisation

**Aide complète** : onglet **Aide** (ou F1, qui ouvre la page de l'onglet actif) et fichier **AstroForge.chm** fourni avec chaque version (bouton « Ouvrir l'aide Windows (.chm) » de l'onglet Aide). Elle décrit chaque onglet et chaque filtre, avec 14 tutoriels et 12 exemples de traitement complets. Les pages sources sont dans `docs/aide/src` ; `node docs/construire_aide.js` régénère les pages, la recherche et le `.chm` (compilateur `chmcmd`, paquet fp-utils) ; `node test/captures_aide.js` refait les captures d'écran.

- **Ciel profond** : « Importer une session (dossier) » trie lumières, darks, flats, darks de flat et offsets ; « Analyser les brutes » mesure chaque image ; « Empiler » calibre, aligne et combine. Le résultat s'ouvre comme une nouvelle image.
- **Fichiers RAW** d'appareils photo (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF…) : décodés par LibRaw (inclus, en WebAssembly). Pour les capteurs à matrice de Bayer, ce sont les données brutes du capteur (non dématricées) : calibration puis dématriçage comme pour les FITS de caméras couleur. Pose, ISO, date et appareil sont repris dans l'en-tête.
- **Planétaire** : ouvrez une vidéo SER, AVI (non compressée, Y800, Bayer, YUY2, MJPEG ; H.264) ou MP4/MOV (décodée par Electron puis convertie en SER temporaire), choisissez le pourcentage d'images retenues et l'alignement (global ou multipoint), empilez ; option « Dérotation des trames » pour les longues captures. Ensuite ondelettes, alignement R/V/B, nom WinJUPOS, GIF.
- **Calibration des vidéos** (Planétaire → « Calibration darks / flats ») : masters créés en moyennant une vidéo (ou des images) de darks, de flats et de darks de flat, enregistrés en FITS 32 bits ; appliqués aux images brutes avant dématriçage (flat normalisé par couleur de la matrice de Bayer), y compris pour l'analyse de qualité et les lots.
- **Seconde passe de référence** (Planétaire → Empilement) : après un premier empilement, l'alignement (global et multipoint) est refait sur ce résultat, plus net et moins bruité que n'importe quelle image seule.
- **Solaire** :
  - empilement des vidéos solaires dans l'onglet Planétaire, sujet « Soleil ou Lune (champ entier) » : graphique de qualité avec exclusion d'un passage (nuage) par glisser, points d'alignement multiples, haute résolution ×2, taille « Agrandir » (rien de perdu si le Soleil dérive) ou « Recadrer » ;
  - limbe détecté même sur un simple arc de bord ; date UT et éphémérides P, B0, L0, rotation de Carrington, demi-diamètre ; orientation (nord céleste en haut, assistant automatique d'après les régions NOAA, image en miroir), redressement, rotation fine, recadrage carré sur le disque ;
  - traitements : protubérances (avec retrait du halo), filaments, disque noir, HDR solaire et mappage de tons, composition disque + protubérances, fusion d'expositions, aplatissement du limbe, palettes (Hα, Ca-K, Ca-H, lumière blanche, continuum, scientifiques, couleur personnalisée), tonalité, clarté, texture ; préréglages enregistrables pour chaque filtre ;
  - annotations : grille de Stonyhurst, régions actives NOAA (rapports SRS depuis 1996, téléchargés ou ouverts depuis un fichier ; numéro, classe McIntosh, classe magnétique), nombre de Wolf, taches détectées, Terre à l'échelle, barre d'échelle, légende (date, observateur, lieu, instrument, longueur d'onde, conditions) ;
  - éclipses : le limbe du Soleil (bord sombre → clair vers l'intérieur) et celui de la Lune (contraste inverse) sont distingués ; la Lune est tracée en pointillés avec la magnitude et l'obscuration, le type (partielle, annulaire, totale) est indiqué et les traitements utilisent le seul disque solaire ;
  - outil filament : deux clics aux extrémités et un sur le bord donnent la longueur le long du filament sur la sphère (degrés, km, Terres, escorzo corrigé), la longueur apparente, la largeur et l'allongement ; l'ellipse est tracée ;
  - mesures : distances (km, Terres, degrés héliographiques), surfaces en MSH avec correction de l'escorzo, hauteur des protubérances, position héliographique ;
  - export annoté (×1 à ×4, avec et sans annotations, couleur et gris, nom AAAAMMJJ_HHMM), tableau des régions en CSV/JSON, timelapse MP4, mosaïque solaire (recalage sur la chromosphère), traitement par lots avec une recette (reprise possible), sessions `.afsession` pour reprendre sans la vidéo.
- **Dérotation d'images** (onglet Planétaire, façon WinJUPOS) : plusieurs empilements, ou des couches R, V, B prises l'une après l'autre, ramenés au même instant (Jupiter systèmes I/II/III, Saturne, Mars, période libre). Les instants viennent de l'empilement, de DATE-OBS ou du nom WinJUPOS et se corrigent à la main. Le disque, le rayon et l'angle du pôle sont mesurés automatiquement (ou saisis).
- **Finition** : 25 filtres avec aperçu en direct sur la zone visible, masques, géométrie, annuler/rétablir (Ctrl+Z / Ctrl+Y), export FITS/XISF/TIFF/PNG/JPEG.
- **Outils** : composition HOO/SHO/RVB/LRGB, mosaïque, comète, empilement en direct, astrométrie (catalogue CSV ou téléchargement Gaia DR3) et annotation OpenNGC, courbe de lumière, outils solaires, scripts JavaScript.
- **Configuration** : langue (français/anglais), profils d'instrument (focale, pixel, observateur), carte graphique.
- **Carte graphique (WebGPU)** : déconvolution, ondelettes, masque flou, débruitages médian et bilatéral et rééchantillonnage des images pendant l'empilement sont calculés sur la carte graphique quand elle est disponible (mêmes résultats que le processeur, contrôlés par l'auto-test ; repli automatique sur le processeur). « Test de vitesse » compare les deux.

## Mise à jour depuis l'application

Onglet **Mise à jour** :

- **Rechercher une mise à jour** sur GitHub (releases `astroforge-v…`) ou dans un dossier local ou réseau, puis **Télécharger et contrôler** (empreinte SHA-256 vérifiée).
- **Zip de mise à jour…** : `AstroForge-x.y.z-mise-a-jour.zip` (quelques Mo) ou le zip complet.
- **Installer et redémarrer** : un petit script remplace `resources\app.asar` en gardant l'ancien (`app.asar.bak`) puis relance `AstroForge.exe`. Si la nouvelle version ne démarre pas, l'ancienne est remise automatiquement.
- **Revenir à la version précédente** : restaure `app.asar.bak`.

Si une version change le moteur Electron, la mise à jour légère est refusée avec un message clair : téléchargez alors le zip complet.

Mise à jour à la main : quittez AstroForge, copiez `AstroForge\resources\app.asar` du zip de mise à jour dans le dossier `resources` de l'installation, relancez.

## Composants tiers

- LibRaw (LGPL 2.1 / CDDL 1.0) compilé en WebAssembly (libraw-wasm, ISC) : `src/vendor/libraw`.
- mp4box.js (BSD-3, GPAC) pour lire les MP4/MOV ; jpeg-js (BSD-3) pour le MJPEG des AVI.
- Catalogue OpenNGC (CC-BY-SA 4.0).

## Dépannage

- Vérification complète de l'installation : `AstroForge.exe --selftest` (résultat dans `AstroForge_donnees\journal.log`).
- Journal : menu Aide › Journal.
- « Le moteur de calcul s'est arrêté » : mémoire insuffisante pour les images ouvertes ; fermez des images ou réduisez le nombre d'images empilées à la fois.

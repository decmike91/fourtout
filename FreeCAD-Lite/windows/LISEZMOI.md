# FreeCAD Lite 1.13.0 pour Windows

Application de bureau portable (sans installateur) : modeleur 3D paramétrique léger inspiré de FreeCAD, avec les
ateliers **Part**, **Part Design**, **Sketcher**, **Dessin** (façon AutoCAD, DXF) et **Usinage** (G-code), l'ouverture et la modification de fichiers **.obj / .glb / .gltf**,
les booléens (y compris sur surfaces ouvertes et esquisses), l'alignement et l'uniformisation des épaisseurs, les
assemblages **tenon-mortaise** et un générateur de **filetages** ISO. C'est la même application que la version
Android (même code, mêmes fichiers `.fcl`), adaptée au clavier, à la souris et aux fichiers de Windows.

## Moteur exact, congés, tôlerie, STEP (1.13)

Le dossier `resources` contient maintenant le **moteur exact OpenCascade** (via replicad, licences LGPL 2.1 et MIT,
voir `occ/LICENCE.txt` dans l'application) : congés, chanfreins et coques sur n'importe quelle arête ou face, et
**import / export STEP** (menu ☰). Il se charge en arrière-plan au démarrage (désactivable dans Configuration).
Nouvel onglet **Tôlerie** (plaque, bords tombés, mise à plat en DXF ou vers le laser de CNC Studio) et outils
d'esquisse **Ajuster**, **Décaler**, **Projeter**, congé et chanfrein de coin. La mise à jour par zip reste possible
(le zip est plus gros, environ 8 Mo).

## Atelier Conception (1.12)

Nouvel atelier **Conception** (liste des ateliers en haut) : interface et souris à la manière de SolidCraft
(ruban à onglets, navigateur, historique en bas, panneau de fonction à droite, recherche de commandes avec `S`),
sur le même document que les autres ateliers. Extrusion `E`, Perçage `H` (passage de vis, taraudé, lamage,
fraisure), Révolution, Combiner, répétitions, Plan décalé, Mesurer, Vue en coupe, paramètres nommés et expressions
(« `ep = 8` » dans un champ), retour arrière dans l'historique. Souris : bouton droit glissé = orbite, bouton du
milieu = déplacer, gauche = sélection et cadre, appui long = sélectionner l'objet caché dessous.

## Envoi vers CNC Studio (1.8)

Depuis 1.10 : *Projet complet pour la fraiseuse* (dessin + opérations de l'atelier Usinage, modifiables dans CNC Studio 2.1.2).

Menu ☰ → **Envoyer vers CNC Studio…** : dessins, contours, coupes de solides, profils de tour et G-code partent
directement dans CNC Studio 2.1 (même PC : adresse `127.0.0.1:8686`, sans code). La requête passe par le
programme Windows (réseau local, http, adresses `/api/info` et `/api/import` seulement).

## Machines de CNC Studio dans l'atelier Usinage (1.9)

- **Atelier Usinage → Machine** : FreeCAD Lite lit les machines (fraiseuse, laser, tour, profils enregistrés) et
  la bibliothèque d'outils de CNC Studio dans `CNC_Studio_donnees`. Il le trouve tout seul quand CNC Studio est
  installé à côté (par exemple `C:\Outils\CNC_Studio` et `C:\Outils\FreeCAD_Lite`) ; sinon menu ☰ →
  Configuration → CNC Studio → *Dossier de CNC Studio…*. Les fichiers de CNC Studio sont seulement lus.
- La **simulation** utilise alors la course de la machine (boîte verte, rouge si le programme dépasse), les
  vitesses et accélérations des axes pour la durée, et signale l'avance ou la vitesse de broche hors limites ;
  le G-code limite S au maximum de la broche. Chaque opération peut prendre un **outil de CNC Studio**
  (diamètre, avance, plongée, vitesse, profondeur de passe).
- Dans la fenêtre d'envoi, l'adresse est lue dans les réglages de CNC Studio, et **Lancer CNC Studio** le démarre
  s'il est fermé.

## Souris et fermeture

- **Clic droit** : menu contextuel sur une pièce, une ligne de l'arborescence, le fond de la vue ou dans le dessin
  (bouton droit maintenu : déplacer la vue). Menu ☰ → **Configuration** → *Gaucher* inverse les deux boutons.
- **Fermeture** : le travail en cours est toujours sauvegardé et rouvert au lancement suivant ; si le document a
  été modifié depuis son dernier enregistrement, FreeCAD Lite propose de l'enregistrer (réglable dans Configuration :
  demander, enregistrer automatiquement dans son fichier, ou ne rien demander).

## Même philosophie que Mes Tâches, SPRE Terrain et Vecto Plans

- `FreeCAD_Lite.exe` est **le programme Electron officiel, non modifié** (ni icône, ni numéro de version, ni
  fusibles intégrés) : un fichier très répandu, connu des antivirus, et **identique d'une version à l'autre**. Une fois
  autorisé (par exemple par Norton, qui bloque les programmes inconnus non signés : « Unproven.Insight »), il le reste.
- Seul `resources\app.asar` (le code de l'application, environ 1,7 Mo) change à chaque version : les mises à jour ne
  remplacent que ce fichier, sans nouveau programme à analyser.
- Les données sont rangées **à côté du programme**, dans `FreeCAD_Lite_donnees` (réglages, journal, sauvegarde
  automatique du document). Si le dossier du programme n'est pas modifiable, elles vont dans le profil Windows.
- L'icône du raccourci vient de `FreeCAD_Lite.ico`.

## Installation (version portable, sans installateur)

FreeCAD Lite pour Windows est compilé et publié par GitHub Actions sur une machine Windows, dans le dépôt
https://github.com/decmike91/fourtout (dossier `FreeCAD-Lite/windows/`). Les versions se téléchargent dans les
**Releases** « FreeCAD Lite pour Windows » (tag `freecad-lite-win-vX.Y.Z`).

1. Créez un dossier, par exemple `C:\Outils\FreeCAD_Lite`, et **excluez-le de l'antivirus avant d'y mettre le zip**
   (Norton → Paramètres → Antivirus → Analyses et risques → Exclusions / Faibles risques → « Éléments à exclure de la
   détection Auto-Protect, … SONAR et Download Intelligence » → Ajouter des dossiers).
2. Téléchargez `FreeCAD_Lite-<version>-windows-x64.zip` dans ce dossier et décompressez-le sur place. Aucun droit
   administrateur n'est nécessaire. L'empreinte SHA-256 du zip est publiée à côté (`.sha256`), et celle de
   `FreeCAD_Lite.exe` dans la release.
3. Lancez `FreeCAD_Lite\FreeCAD_Lite.exe`, puis menu ☰ → **Créer un raccourci sur le Bureau**.

Si le fichier est déjà en quarantaine : Norton → Sécurité → Historique → Quarantaine → *Restaurer et exclure ce
fichier*. SmartScreen : *Informations complémentaires* → *Exécuter quand même*.

## Mise à jour depuis l'application

Menu ☰ → **Mise à jour…** :

- **Installer depuis un fichier .zip…** : choisissez `FreeCAD_Lite-x.y.z-mise-a-jour.zip` (ou le zip complet
  `-windows-x64.zip`). Si le fichier `.sha256` publié est à côté du zip, l'empreinte est vérifiée. L'application
  contrôle que le zip contient bien FreeCAD Lite pour Windows, son numéro de version et le même moteur Electron.
- **Rechercher une mise à jour** : sur GitHub (releases `freecad-lite-win-v…`) ou dans un **dossier réseau** contenant
  les zips de mise à jour, puis **Télécharger**. Le dépôt étant privé, la recherche sur GitHub sans connexion échoue :
  utilisez alors le fichier .zip ou un dossier réseau. La recherche se fait aussi au démarrage (désactivable).
- **Installer et redémarrer** : l'application se ferme, un petit script remplace `resources\app.asar` en gardant
  l'ancien (`app.asar.bak`) puis relance `FreeCAD_Lite.exe`. Si la nouvelle version ne démarre pas dans les
  2 minutes, l'ancienne est remise automatiquement.
- **Revenir à la version précédente** : restaure `app.asar.bak`.

Mise à jour à la main : quittez l'application, copiez `FreeCAD_Lite\resources\app.asar` du zip de mise à jour dans le
dossier `resources` de l'installation, relancez. Vos documents, la sauvegarde automatique et l'exclusion de
l'antivirus ne changent pas.

## Utilisation sur ordinateur

- **Souris** : bouton gauche pour tourner, bouton droit (ou milieu) pour déplacer, molette pour zoomer ; clic pour
  sélectionner. Dans une esquisse : clic pour dessiner, glisser dans le vide pour déplacer la vue, molette pour zoomer.
- **Clavier** : `Ctrl+O` ouvrir, `Ctrl+S` enregistrer (au même endroit), `Ctrl+Maj+S` enregistrer sous, `Ctrl+Z` /
  `Ctrl+Y` annuler / rétablir, `Suppr` supprimer dans une esquisse, `Échap` revenir en arrière, `F11` plein écran.
- **Fichiers** : boîtes de dialogue de Windows ; glisser-déposer un fichier `.fcl`, `.obj`, `.glb` ou `.gltf` sur la
  fenêtre pour l'ouvrir (`Maj` enfoncée : l'importer dans le document courant) ; « Ouvrir avec → FreeCAD Lite » ou
  glisser le fichier sur le raccourci.
- **Exports** : STL (impression 3D), OBJ et GLB, enregistrés où vous le choisissez.
- **Sans carte graphique** (bureau à distance, machine virtuelle) : la 3D passe par le rendu logiciel de Chromium.
- L'aide complète des ateliers est dans le menu ☰ → **Aide**, et dans `FreeCAD-Lite/README.md` du dépôt.

## Développement

```
cd FreeCAD-Lite/windows
npm install
npm start            # construit l'application web (../web) et lance Electron
npm test             # mise à jour par zip ; script d'installation (sous Windows)
npm run test:ui      # test de bout en bout (Electron sous Xvfb)
npm run build:win    # dossier portable dist/win-unpacked (electron-builder)
```

- `../web/` : l'application commune (Android, navigateur, Windows), construite en un seul fichier HTML copié dans
  `src/renderer/index.html` par `scripts/prepare-web.js`. `../web/src/desktop.js` y branche les fonctions Windows.
- `src/main/main.js` : fenêtre, fichiers (dialogues, « Ouvrir avec », instance unique), raccourci, données à côté du
  programme, mise à jour.
- `src/main/updater.js` : mise à jour par `app.asar` (repris de Vecto Plans / SPRE Terrain).
- `src/main/preload.js` : pont `window.fcDesktop` vers l'interface.

## Publier une nouvelle version

1. Changez `version` dans `FreeCAD-Lite/windows/package.json` **et** `FreeCAD-Lite/web/package.json` (identiques).
2. Lancez le workflow **FreeCAD Lite Windows — build et release** (Actions → Run workflow) avec le tag
   `freecad-lite-win-vX.Y.Z`, ou poussez ce tag.

Le workflow lance les tests de l'application (noyau, maillages, booléens, arrangement, assemblages), le test de mise à
jour et le test de bout en bout sous Electron, puis le test réel du script d'installation sous Windows. Il compile
ensuite sous Windows, remplace le programme par l'`electron.exe` officiel téléchargé et contrôlé (empreinte publiée par
Electron), vérifie que les fichiers du moteur sont identiques à l'officiel, et publie
`FreeCAD_Lite-x.y.z-windows-x64.zip`, `FreeCAD_Lite-x.y.z-mise-a-jour.zip` et leurs `.sha256`.

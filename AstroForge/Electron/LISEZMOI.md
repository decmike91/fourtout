# AstroForge 2.1.1 — version Electron pour Windows

AstroForge (traitement d'images astronomiques : ciel profond, planétaire, solaire, astrométrie, finition, IA locale) est livré comme les autres applications Electron du projet (Vecto Plans, SPRE Terrain) : **dossier portable zippé**, sans installateur, mis à jour depuis l'application par un **petit fichier .zip**.

Il est compilé et publié par GitHub Actions sur une machine Windows, dans le dépôt https://github.com/decmike91/fourtout (dossiers `AstroForge/Electron` et `AstroForge/Sources`). Les versions se téléchargent dans les **Releases** dont le nom commence par « AstroForge » (tag `astroforge-vX.Y.Z`).

## Contenu du dossier `AstroForge`

| Élément | Rôle |
|---|---|
| `AstroForge.exe` | Programme Electron (lanceur). **Il n'est jamais remplacé par une mise à jour.** |
| `resources\app.asar` | Le lanceur et tout le code d'AstroForge. C'est le seul fichier remplacé par une mise à jour. |
| `resources\python\` | Python 3.12 **officiel** (python.org, programmes signés par la Python Software Foundation) et ses bibliothèques (numpy, scipy, OpenCV, astropy, Qt…). Ne change qu'avec un zip complet. |
| `AstroForge_donnees\` | Créé au premier lancement : réglages, profils d'équipement, bibliothèque de masters, modèles IA, journal. |
| `astroforge-cli.cmd` | Créé au premier lancement : ligne de commande d'AstroForge (`astroforge-cli.cmd --help`). |

## Installation (version portable, sans installateur)

1. Créez un dossier **court**, par exemple `C:\Outils\AstroForge` (110 caractères au plus : limite de longueur des chemins de Windows), et **excluez-le de l'antivirus avant d'y mettre le zip** (Norton → Paramètres → Antivirus → Analyses et risques → Exclusions / Faibles risques → « Éléments à exclure de la détection Auto-Protect, … SONAR et Download Intelligence » → Ajouter des dossiers).
2. Téléchargez `AstroForge-<version>-windows-x64.zip` dans ce dossier et décompressez-le sur place. Aucun droit administrateur n'est nécessaire.
3. Lancez `AstroForge\AstroForge.exe`. Une petite fenêtre « Démarrage d'AstroForge… » s'affiche, puis la fenêtre d'AstroForge. La première ouverture d'une version prépare le code Python : jusqu'à une minute.
4. Dans la petite fenêtre (ou plus tard) : **Raccourci sur le Bureau**.

Seuls trois programmes sont livrés : `AstroForge.exe` (Electron, comme Vecto Plans), `python.exe` et `pythonw.exe` (signés par la Python Software Foundation). Si Norton signale encore un fichier, notez son nom exact (Sécurité → Historique).

Si le fichier est déjà en quarantaine : Norton → Sécurité → Historique → Quarantaine → *Restaurer et exclure ce fichier*. SmartScreen : *Informations complémentaires* → *Exécuter quand même*. Les programmes ne sont pas signés.

## Mise à jour depuis l'application (fichier .zip)

Dans AstroForge : **Aide › Mise à jour d'AstroForge…** (la fenêtre du lanceur s'ouvre sur l'onglet Mise à jour) :

- **Rechercher une mise à jour** : sur GitHub (releases `astroforge-v…`) ou dans un **dossier réseau** contenant les zips, puis **Télécharger**. La recherche se fait aussi automatiquement au démarrage (désactivable).
- **Installer depuis un fichier .zip…** : `AstroForge-x.y.z-mise-a-jour.zip` (quelques Mo) ou le zip complet. Si le `.sha256` publié est à côté, l'empreinte est vérifiée. Le lanceur contrôle qu'il s'agit bien d'AstroForge, sa version, le même moteur Electron et le même Python embarqué.
- **Installer et redémarrer** : enregistrez votre travail et fermez AstroForge (ou **Fermer AstroForge et installer**). Un petit script remplace `resources\app.asar` en gardant l'ancien (`app.asar.bak`) puis relance `AstroForge.exe`. Si la nouvelle version ne démarre pas dans les 3 minutes, l'ancienne est remise automatiquement.
- **Revenir à la version précédente** : restaure `app.asar.bak`.

Si une version change le moteur Electron ou le Python embarqué, la mise à jour légère est refusée avec un message clair : téléchargez alors le zip complet et remplacez le dossier `AstroForge`, en gardant `AstroForge_donnees`.

Mise à jour à la main : quittez AstroForge, copiez `AstroForge\resources\app.asar` du zip de mise à jour dans le dossier `resources` de l'installation, relancez.

## Ligne de commande

`astroforge-cli.cmd` (créé à côté d'`AstroForge.exe` au premier lancement) donne accès à toutes les commandes : `astroforge-cli.cmd stack --session D:\M31 --weights Mixte -o M31.fits`, `astroforge-cli.cmd info`… Vérification complète de l'installation : `AstroForge.exe --selftest` (résultat dans `AstroForge_donnees\lanceur\selftest.log`).

## Dépannage

- **AstroForge ne démarre pas** : la petite fenêtre affiche la cause et les dernières lignes d'erreur ; **Voir le journal** ouvre `AstroForge_donnees\lanceur\sortie_astroforge.log`.
- **« Python embarqué introuvable »** : le dossier `resources\python` manque (antivirus, extraction incomplète) : décompressez à nouveau le zip complet.
- **« noms de fichiers trop longs »** à l'extraction : choisissez un dossier plus court (par exemple `C:\Outils\AstroForge`).

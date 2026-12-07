# AstroForge pour Android

Version Android d'AstroForge : **le même moteur de calcul que la version Windows** (dossier `../Electron/src`),
emballé avec [Capacitor](https://capacitorjs.com) dans une application Android (Android 7 ou plus récent).

## Installation

1. Sur le téléphone ou la tablette, téléchargez `AstroForge-<version>-android.apk` depuis les releases
   « AstroForge … pour Android » (tag `astroforge-android-vX.Y.Z`) de https://github.com/decmike91/fourtout/releases.
2. Ouvrez le fichier ; si Android le demande, autorisez l'installation d'applications depuis le navigateur ou le
   gestionnaire de fichiers utilisé.
3. Les versions suivantes s'installent par-dessus (onglet Mise à jour → « Rechercher une mise à jour »), réglages conservés.

## Utilisation sur Android

- **Ouvrir** : sélecteur de fichiers d'Android (FITS, XISF, TIFF, PNG, JPEG, RAW d'appareils photo, vidéos SER/AVI/MP4).
  Les fichiers sont lus à la demande, sans copie. « Importer une session » : choisissez toutes les images de la séance
  (lumières, darks, flats…) d'un coup ; elles sont triées comme sur Windows.
- **Enregistrer** : les résultats vont dans **Documents/AstroForge** ; le GIF et les fichiers exportés peuvent être partagés.
- **Visionneuse** : zoom à deux doigts, glisser pour se déplacer, appui court = valeur du pixel, double appui = ajuster.
- **☰** (barre de la visionneuse) : images ouvertes, histogramme, informations, journal.
- Bouton **retour** d'Android : ferme la fenêtre ou le tiroir ouvert.

Différences avec la version Windows : pas d'empilement en direct (surveillance d'un dossier), mémoire plus limitée
(les fichiers créés pendant un empilement restent en mémoire : préférez des séries de quelques dizaines d'images),
calcul sur carte graphique seulement si la WebView de l'appareil propose WebGPU.

## Construction

Faite par GitHub Actions (`.github/workflows/astroforge-android.yml`) :

1. `node build.mjs` : regroupe le moteur dans un Web Worker (esbuild) avec des équivalents navigateur de `fs`, `zlib`,
   `Buffer`… et copie l'interface commune avec Windows dans `www/` ;
2. test de l'application dans Chromium au format téléphone (`test/web_smoke.js`) ;
3. `npx cap sync android` puis `./gradlew assembleRelease` ;
4. installation dans un émulateur Android 14 et auto-test (`astroforge://selftest`) ;
5. publication de l'APK (release lancée à la main avec le tag `astroforge-android-vX.Y.Z`).

### Clé de signature

Android n'accepte une mise à jour que si elle est signée avec la même clé. La clé de publication est stockée dans
les secrets du dépôt :

| Secret | Contenu |
|---|---|
| `ANDROID_KEYSTORE_B64` | fichier `astroforge-android.jks` encodé en base64 |
| `ANDROID_KEYSTORE_PASSWORD` | mot de passe du fichier (et de la clé, alias `astroforge`) |

Le workflow vérifie l'empreinte SHA-256 du certificat. Sans ces secrets, il produit un APK d'essai (clé temporaire),
publié en préversion sous le tag `astroforge-android-essai-vX.Y.Z` ; passer ensuite à la version signée demande de
désinstaller l'essai une fois.

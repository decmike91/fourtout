'use strict';
/* Traduction de l'interface : les textes sont écrits en français, l'anglais est obtenu par ce dictionnaire. */
const EN = {
  'Ciel profond': 'Deep sky', 'Planétaire': 'Planetary', 'Finition': 'Finishing', 'Outils': 'Tools', 'Configuration': 'Settings',
  'Mise à jour': 'Update', 'Aide': 'Help', 'Ouvrir…': 'Open…', 'Enregistrer…': 'Save…', 'Ajuster': 'Fit', "Étirement d'affichage": 'Display stretch',
  'Annotations': 'Annotations', 'Images ouvertes': 'Open images', 'Dupliquer': 'Duplicate', 'Fermer': 'Close', 'Histogramme': 'Histogram',
  'Informations': 'Information', 'Journal': 'Log', 'Effacer': 'Clear', 'Prêt.': 'Ready.', 'Annuler': 'Cancel',
  "Ouvrez une image (Ctrl+O), glissez des fichiers ici, ou lancez un empilement depuis l'onglet Ciel profond ou Planétaire.":
    'Open an image (Ctrl+O), drop files here, or start a stack from the Deep sky or Planetary tab.',
  'Images de lumière (brutes)': 'Light frames', 'Darks': 'Darks', 'Flats': 'Flats', 'Darks de flat': 'Flat darks', 'Offsets (bias)': 'Bias',
  'Ajouter…': 'Add…', 'Vider': 'Clear', 'Importer une session (dossier)…': 'Import a session (folder)…', 'Groupe': 'Group',
  'Options': 'Options', 'Matrice de Bayer': 'Bayer matrix', 'Sortie': 'Output', 'Alignement': 'Alignment', 'Méthode': 'Method',
  'Kappa (σ)': 'Kappa (σ)', 'Normalisation': 'Normalization', 'Pondération': 'Weighting', 'Rejeter les images aberrantes': 'Reject outlier frames',
  'Drizzle': 'Drizzle', 'Aucun': 'None', 'Échelle du dark': 'Dark scaling', 'Analyser les brutes': 'Analyze frames', 'Empiler': 'Stack',
  'Interpolation': 'Interpolation', 'Résultats du dernier empilement': 'Last stack results', 'aucune image': 'no image',
  'Vidéo ou images': 'Video or frames', 'Ouvrir une vidéo SER ou des images…': 'Open a SER video or frames…', 'Image': 'Frame',
  'Images retenues (%)': 'Frames kept (%)', "Taille des points d'alignement (px)": 'Alignment point size (px)', 'Empilement': 'Stacking',
  'Après empilement': 'After stacking', 'Ondelettes…': 'Wavelets…', 'Aligner R/V/B': 'Align R/G/B', 'Nom WinJUPOS': 'WinJUPOS name',
  'Observateur': 'Observer', 'Filtre': 'Filter', 'Enregistrer au nom WinJUPOS…': 'Save with WinJUPOS name…', 'Animation GIF': 'GIF animation',
  'Images ouvertes ou fichiers': 'Open images or files', 'Créer le GIF…': 'Create GIF…', 'Délai (1/100 s)': 'Delay (1/100 s)', 'Taille max (px)': 'Max size (px)',
  'Filtres': 'Filters', 'Aperçu en direct': 'Live preview', 'Appliquer': 'Apply', 'Valeurs par défaut': 'Defaults', 'Masque': 'Mask',
  'Flou du masque': 'Mask blur', 'Bas': 'Low', 'Haut': 'High', 'Inverser': 'Invert', 'Géométrie': 'Geometry', 'Recadrer…': 'Crop…',
  'Rotation (°)': 'Rotation (°)', 'Tourner': 'Rotate', 'Redimensionner ×': 'Resize ×', 'Binning 2×2': 'Bin 2×2', 'Niveaux de gris': 'Grayscale',
  'Dématricer': 'Debayer', 'Historique': 'History', 'Statistiques': 'Statistics', 'Étoiles (FWHM)': 'Stars (FWHM)', 'Exporter': 'Export',
  'Format': 'Format', 'Composition couleur': 'Color composition', 'Palette': 'Palette', 'Aligner les couches': 'Align channels',
  'Égaliser les niveaux': 'Equalize levels', 'Composer': 'Compose', 'Saturation': 'Saturation', 'Mosaïque': 'Mosaic', 'Fondu (px)': 'Feather (px)',
  'Assembler': 'Assemble', 'Comète': 'Comet', 'Noyau (première image)': 'Nucleus (first image)', 'Noyau (dernière image)': 'Nucleus (last image)',
  'Pointer': 'Pick', 'Empiler sur le noyau': 'Stack on nucleus', 'Empilement en direct': 'Live stacking', 'Dossier surveillé': 'Watched folder',
  'Choisir…': 'Choose…', 'Inclure les images déjà présentes': 'Include existing frames', 'Démarrer': 'Start', 'Arrêter': 'Stop',
  'Astrométrie': 'Plate solving', 'Centre AD (°)': 'Center RA (°)', 'Centre Déc (°)': 'Center Dec (°)', 'Rayon de recherche (°)': 'Search radius (°)',
  'Échelle ("/px)': 'Scale ("/px)', "Lire l'en-tête": 'Read header', 'Catalogue (CSV)': 'Catalog (CSV)', 'Télécharger Gaia': 'Download Gaia',
  'Résoudre': 'Solve', 'Annoter (OpenNGC)': 'Annotate (OpenNGC)', 'Magnitude max': 'Max magnitude', 'Courbe de lumière': 'Light curve',
  'Cible': 'Target', 'Comparaisons': 'Comparison stars', 'Ajouter une comparaison': 'Add comparison', 'Rayon (px)': 'Radius (px)',
  'Mesurer': 'Measure', 'Solaire': 'Solar', 'Aplatir le limbe': 'Flatten limb', 'Protubérances': 'Prominences', 'Force': 'Strength', 'Gain': 'Gain',
  'Inverser le disque': 'Invert disc', 'Script JavaScript': 'JavaScript script', 'Exécuter': 'Run', 'Charger…': 'Load…',
  'Langue': 'Language', 'Profils d\'instrument': 'Instrument profiles', 'Nom': 'Name', 'Focale (mm)': 'Focal length (mm)',
  'Pixel (µm)': 'Pixel (µm)', 'Nouveau': 'New', 'Supprimer': 'Delete', 'Profil actif': 'Active profile', 'Dossier des données': 'Data folder',
  'Ouvrir le dossier': 'Open folder', 'Version installée': 'Installed version', 'Rechercher une mise à jour': 'Check for updates',
  'Télécharger et contrôler': 'Download and verify', 'Installer et redémarrer': 'Install and restart', 'Zip de mise à jour…': 'Update zip…',
  'Revenir à la version précédente': 'Revert to previous version', 'Source': 'Source', 'GitHub (releases)': 'GitHub (releases)',
  'Dossier local ou réseau': 'Local or network folder', 'Rechercher automatiquement': 'Check automatically', 'Fermer la fenêtre': 'Close',
  'Calcul…': 'Computing…', 'Terminé.': 'Done.', 'Annulé.': 'Cancelled.', 'Erreur': 'Error', 'Fichier': 'File', 'Étoiles': 'Stars',
  'Fond': 'Background', 'Bruit': 'Noise', 'Rejet': 'Reject', 'Qualité': 'Quality', 'Échelle': 'Scale', 'Rotation': 'Rotation',
  'Échantillonnage': 'Sampling', 'Profil': 'Profile', 'Taille': 'Size', 'Canaux': 'Channels', 'Ouvrir': 'Open',
  'Choisir le dossier…': 'Choose folder…', 'Choisir le zip…': 'Choose zip…', 'Appliquer à l\'image': 'Apply to image',
  'Darks (facultatif)': 'Darks (optional)', 'Flats (facultatif)': 'Flats (optional)', 'Multipoint': 'Multi-point',
  'Taille de la zone (0 = auto)': 'Work area size (0 = auto)', 'Empiler la vidéo': 'Stack video',
  'Dérotation des trames': 'Frame derotation', 'Aucune': 'None', "Dérotation d'images (WinJUPOS)": 'Image derotation (WinJUPOS)', 'Images ou fichiers': 'Images or files',
  'Lire les instants': 'Read times', 'Planète': 'Planet', 'Période personnalisée': 'Custom period', 'Période (h)': 'Period (h)',
  'Latitude du centre De (°)': 'Central latitude De (°)', 'Angle du pôle P (°)': 'Pole angle P (°)', 'Compensation du limbe': 'Limb compensation',
  'Instant de référence (UT)': 'Reference time (UT)', 'Résultat': 'Result', 'Images séparées': 'Separate images', 'Images en miroir (est à droite)': 'Mirrored images (east on the right)',
  'Dérotater': 'Derotate', 'Carte graphique (WebGPU)': 'Graphics card (WebGPU)', 'Utilisation': 'Use', 'Test de vitesse': 'Speed test'
};
let LANG = 'fr';
function T(s) { return LANG === 'en' && EN[s] ? EN[s] : s; }
function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    if (!el.dataset.fr) el.dataset.fr = el.textContent.trim();
    el.textContent = T(el.dataset.fr);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = T(el.dataset.i18nTitle);
}

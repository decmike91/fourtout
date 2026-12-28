// Machines, cadres, tissus, types de points et couleurs. Tout est un point de départ : l'utilisateur peut tout modifier.

export const MACHINES = [
  { id: 'mb12', nom: 'Maison Broderie 12 aiguilles', aiguilles: 12, l: 500, h: 350, vmax: 1200, format: 'dst' },
  { id: 'mb15', nom: 'Maison Broderie 15 aiguilles', aiguilles: 15, l: 500, h: 400, vmax: 1200, format: 'dst' },
  { id: 'dst', nom: 'Autre machine qui lit le DST', aiguilles: 15, l: 500, h: 400, vmax: 1000, format: 'dst' },
  { id: 'pes', nom: 'Brother ou Babylock (PES)', aiguilles: 6, l: 300, h: 200, vmax: 1000, format: 'pes' },
];

// « marge » : distance à garder entre la broderie et le bord du cadre (passage du pied).
export const CADRES = [
  { id: 'r90', nom: 'Rond 9 cm', forme: 'rond', l: 90, h: 90, marge: 10, usage: 'cœur, poignet, petit logo' },
  { id: 'r120', nom: 'Rond 12 cm', forme: 'rond', l: 120, h: 120, marge: 10, usage: 'logo poitrine' },
  { id: 'r150', nom: 'Rond 15 cm', forme: 'rond', l: 150, h: 150, marge: 10, usage: 'logo poitrine large, manche' },
  { id: 'r190', nom: 'Rond 19 cm', forme: 'rond', l: 190, h: 190, marge: 10, usage: 'devant de vêtement' },
  { id: 'c300', nom: 'Carré 30 × 30 cm', forme: 'rect', l: 300, h: 300, marge: 15, usage: 'dos, sac, coussin' },
  { id: 'g500', nom: 'Grand cadre 50 × 35 cm', forme: 'rect', l: 500, h: 350, marge: 15, usage: 'dos de veste, linge de maison' },
  { id: 'casq', nom: 'Casquette (cadre 270°)', forme: 'casquette', l: 360, h: 75, marge: 5, usage: 'devant et côtés de casquette', conseilL: 130, conseilH: 55 },
  { id: 'chau', nom: 'Chaussure ou poche', forme: 'rect', l: 90, h: 60, marge: 8, usage: 'chaussure, poche, bonnet' },
];

export const TYPES = {
  auto: { nom: 'Automatique', aide: 'Satin si la forme est fine, tatami si elle est large.' },
  tatami: { nom: 'Tatami (remplissage)', aide: 'Rangs de points droits décalés. Pour toutes les grandes surfaces.' },
  satin: { nom: 'Satin (plumetis)', aide: 'Points serrés d’un bord à l’autre, brillants. Pour les lettres et bordures de 1 à 7 mm.' },
  droit: { nom: 'Point droit', aide: 'Une simple ligne sur le contour. Pour les détails fins.' },
  triple: { nom: 'Point triple', aide: 'Chaque point est passé trois fois : ligne plus épaisse et visible.' },
  zigzag: { nom: 'Zigzag ouvert', aide: 'Zigzag espacé le long du contour, effet couture.' },
  echo: { nom: 'Écho (contours)', aide: 'Lignes qui suivent la forme, du bord vers le centre.' },
  croix: { nom: 'Point de croix', aide: 'Quadrillage de croix, aspect broderie à la main.' },
  mousse: { nom: 'Satin mousse 3D', aide: 'Satin très serré, sans sous-couche, à broder sur une mousse posée au moment de l’arrêt.' },
  applique: { nom: 'Appliqué', aide: 'Tracé de placement, arrêt pour poser le tissu, fixation, arrêt pour découper, puis satin de bordure.' },
  aucun: { nom: 'Ne pas broder', aide: 'La forme reste dans le projet mais n’est pas brodée.' },
};

// ecartT : écart entre rangs de tatami ; ecartS : écart d'un satin, du même côté ; comp : compensation d'étirement par côté.
// bord / tatami / zigzag : sous-couches. vitesse : points par minute.
const D = { ecartT: 0.27, longueur: 4, ecartS: 0.4, comp: 0.14, bord: true, sousTatami: 1, zigzag: false, vitesse: 800, aiguille: '75/11 pointe standard', mini: 1, dessous: '', dessus: '', couches: 1, prixEnvers: 1.2, fond: '#e9e6df' };
export const TISSUS = [
  { id: 'coton', nom: 'Coton tissé, popeline, chemise', famille: 'Stables', ...D, ecartT: 0.28, comp: 0.12, vitesse: 800, aiguille: '70/10 ou 75/11, pointe universelle', dessous: 'Entoilage déchirable 50 g/m²', dessus: '', fond: '#dfe7ee',
    facon: ['Repasser le tissu avant de le cadrer.', 'Cadrer le tissu et l’entoilage ensemble, tendus comme un tambour, sans déformer le droit fil.', 'Tissu très fin : prendre une deuxième couche posée à 90° ou un découpable 60 g/m².', 'Déchirer l’entoilage en soutenant les points avec le pouce.'], attention: 'Un dessin trop dense fronce une chemise : rester léger.' },
  { id: 'jean', nom: 'Jean, denim, sergé épais', famille: 'Stables', ...D, ecartT: 0.27, comp: 0.12, vitesse: 800, aiguille: '80/12 ou 90/14, pointe aiguë', dessous: 'Entoilage déchirable 60 à 80 g/m²', fond: '#3d5470',
    facon: ['Éviter de cadrer une couture épaisse : le cadre serre mal et l’aiguille peut casser.', 'Cadrer le tissu et l’entoilage ensemble.', 'Ralentir vers 600 pts/min au passage d’une couture.', 'Déchirer l’entoilage.'], attention: 'Vérifier que l’aiguille ne tape pas sur un rivet ou une surpiqûre.' },
  { id: 'toile', nom: 'Toile, tablier, tote bag', famille: 'Stables', ...D, ecartT: 0.27, comp: 0.12, vitesse: 850, aiguille: '80/12, pointe universelle', dessous: 'Entoilage déchirable 60 g/m²', fond: '#e4d9c2',
    facon: ['Cadrer le tissu et l’entoilage ensemble.', 'Sac : retourner ou dégager l’autre face, pour ne pas broder les deux épaisseurs.', 'Déchirer l’entoilage.'], attention: 'La toile enduite garde les trous d’aiguille : faire un essai.' },
  { id: 'feutrine', nom: 'Feutrine, écusson', famille: 'Stables', ...D, ecartT: 0.27, comp: 0.14, vitesse: 800, aiguille: '75/11, pointe universelle', dessous: 'Entoilage déchirable 60 g/m² ou film hydrosoluble épais', fond: '#6b2f3a',
    facon: ['Écusson : cadrer un film hydrosoluble épais (80 microns) seul, poser la feutrine dessus.', 'Finir par une bordure satin de 3 à 4 mm.', 'Découper au ras puis dissoudre le reste de film à l’eau tiède.'], attention: '' },
  { id: 'tshirt', nom: 'T-shirt, jersey fin', famille: 'Extensibles', ...D, ecartT: 0.3, comp: 0.21, vitesse: 700, aiguille: '70/10 ou 75/11, pointe bille (SES)', dessous: 'Entoilage à découper 60 à 75 g/m²', dessus: 'Film hydrosoluble fin (20 microns) si le dessin a de petits détails', fond: '#f2f2f0',
    facon: ['Fixer l’entoilage au dos avec une colle temporaire en bombe, ou prendre un entoilage thermocollant.', 'Cadrer sans étirer le jersey : à plat, juste tendu.', 'Garder un dessin léger : pas de grande surface pleine de plus de 8 cm.', 'Découper l’entoilage à 5 mm du motif, avec des ciseaux à bouts ronds.'], attention: 'Ne pas utiliser de déchirable seul : le motif se déforme au lavage.' },
  { id: 'polo', nom: 'Polo, piqué', famille: 'Extensibles', ...D, ecartT: 0.27, comp: 0.22, vitesse: 750, sousTatami: 1, zigzag: true, aiguille: '75/11, pointe bille (SES)', dessous: 'Entoilage à découper 60 à 75 g/m²', dessus: 'Film hydrosoluble fin (20 microns)', fond: '#27405e',
    facon: ['Repérer l’emplacement : logo poitrine centré à environ 18 à 20 cm sous la couture d’épaule.', 'Cadrer sans étirer, avec l’entoilage.', 'Poser le film hydrosoluble sur le dessus : il empêche les points de s’enfoncer dans les alvéoles du piqué.', 'Découper l’entoilage, arracher le film, puis enlever le reste avec un chiffon humide.'], attention: 'Texte de moins de 5 mm de haut : illisible sur du piqué.' },
  { id: 'sweat', nom: 'Sweat, molleton', famille: 'Extensibles', ...D, ecartT: 0.26, comp: 0.24, vitesse: 750, sousTatami: 2, zigzag: true, aiguille: '75/11 ou 80/12, pointe bille (SES)', dessous: 'Entoilage à découper 75 à 80 g/m²', dessus: 'Film hydrosoluble fin (20 microns)', fond: '#5b6068',
    facon: ['Cadrer sans écraser ni étirer. Un cadre magnétique évite les marques.', 'Poser le film hydrosoluble dessus si le molleton est poilu ou le dessin fin.', 'Découper l’entoilage au dos, à 5 mm du motif.'], attention: 'Éviter la couture de la poche kangourou.' },
  { id: 'sport', nom: 'Maillot de sport, lycra, élasthanne', famille: 'Extensibles', ...D, ecartT: 0.32, longueur: 3.5, ecartS: 0.42, comp: 0.27, vitesse: 600, aiguille: '70/10, pointe bille (SES)', dessous: 'Entoilage maille « no-show » 50 g/m², en 2 couches croisées', dessus: 'Film hydrosoluble fin (20 microns)', couches: 2, fond: '#c8443c',
    facon: ['Coller l’entoilage sur l’envers avant de cadrer (bombe temporaire ou thermocollant basse température).', 'Cadrer sans aucune tension sur le tissu.', 'Broder lentement, avec un dessin léger.', 'Ne pas repasser chaud : le polyester brille.'], attention: 'Pas de grande surface pleine : le tissu plisse autour.' },
  { id: 'bonnet', nom: 'Bonnet, tricot, laine', famille: 'Extensibles', ...D, ecartT: 0.25, longueur: 4.5, ecartS: 0.38, comp: 0.32, vitesse: 600, sousTatami: 2, zigzag: true, mini: 1.5, aiguille: '75/11 ou 80/12, pointe bille (SES)', dessous: 'Entoilage à découper 75 g/m²', dessus: 'Film hydrosoluble épais (35 à 40 microns)', fond: '#2f5148',
    facon: ['Bonnet : broder avec le petit cadre, bord retourné si le logo est sur le revers.', 'Ne pas étirer la maille en cadrant.', 'Film hydrosoluble dessus obligatoire : sinon les points disparaissent dans la laine.', 'Garder des traits de 1,5 mm minimum.'], attention: 'Revers de bonnet : le motif doit être brodé la tête en bas.' },
  { id: 'eponge', nom: 'Éponge, serviette, peignoir', famille: 'À poils', ...D, ecartT: 0.25, longueur: 4.5, ecartS: 0.38, comp: 0.28, vitesse: 700, sousTatami: 2, zigzag: true, mini: 1.5, aiguille: '80/12, pointe universelle', dessous: 'Entoilage déchirable 60 g/m² (ou hydrosoluble si l’envers se voit)', dessus: 'Film hydrosoluble épais (35 à 40 microns)', fond: '#d9c7b0',
    facon: ['Cadrer l’entoilage seul et poser la serviette dessus avec une colle temporaire, pour ne pas marquer les boucles.', 'Poser le film hydrosoluble sur le dessus : il couche les bouclettes.', 'Préférer des formes larges et du satin épais.', 'Arracher le film puis passer un coup d’eau.'], attention: 'Pas de texte fin ni de point droit : ils disparaissent dans les boucles.' },
  { id: 'polaire', nom: 'Polaire', famille: 'À poils', ...D, ecartT: 0.27, longueur: 4.5, comp: 0.27, vitesse: 700, sousTatami: 2, zigzag: true, mini: 1.3, aiguille: '75/11 ou 80/12, pointe bille (SES)', dessous: 'Entoilage à découper 60 à 75 g/m²', dessus: 'Film hydrosoluble (20 à 35 microns)', fond: '#39465a',
    facon: ['Cadrer l’entoilage et coller la polaire dessus, ou utiliser un cadre magnétique.', 'Film hydrosoluble sur le dessus.', 'Découper l’entoilage au dos.'], attention: 'Un cadre trop serré laisse une marque définitive.' },
  { id: 'velours', nom: 'Velours', famille: 'À poils', ...D, ecartT: 0.26, comp: 0.24, vitesse: 650, sousTatami: 2, zigzag: true, mini: 1.3, aiguille: '75/11, pointe universelle', dessous: 'Entoilage à découper 60 g/m²', dessus: 'Film hydrosoluble (20 à 35 microns)', fond: '#4a2440',
    facon: ['Ne pas cadrer le velours : cadrer l’entoilage et coller le velours dessus.', 'Film hydrosoluble sur le dessus.', 'Vapeur sans contact pour relever le poil.'], attention: 'Les marques de cadre ne partent pas.' },
  { id: 'casqR', nom: 'Casquette rigide (structurée)', famille: 'Casquettes', ...D, ecartT: 0.27, comp: 0.17, vitesse: 650, casquette: true, aiguille: '80/12, pointe aiguë', dessous: 'Entoilage déchirable spécial casquette 80 à 100 g/m²', fond: '#22262d',
    facon: ['Relever la bande intérieure (basane) et la passer sous la sangle du cadre.', 'Tendre fermement : la casquette ne doit pas flotter sur le cylindre.', 'Broder du centre vers les bords et du bas vers le haut (réglé automatiquement).', 'Garder le dessin à 15 mm de la visière et à 55 mm de haut maximum.', 'Vitesse réduite : 600 à 700 pts/min.'], attention: 'La couture centrale dévie l’aiguille : éviter un petit texte juste dessus.' },
  { id: 'casqS', nom: 'Casquette souple (non structurée)', famille: 'Casquettes', ...D, ecartT: 0.28, comp: 0.21, vitesse: 600, casquette: true, aiguille: '75/11, pointe aiguë', dessous: 'Entoilage déchirable casquette 80 g/m², en 2 couches', couches: 2, fond: '#8a7a5f',
    facon: ['Mettre deux couches d’entoilage : la casquette n’a pas de renfort.', 'Relever la basane et tendre avec la sangle.', 'Broder du centre vers les bords et du bas vers le haut.', 'Rester sous 50 mm de haut.'], attention: 'Vérifier l’absence de plis avant de lancer.' },
  { id: 'nylon', nom: 'Softshell, nylon, coupe-vent', famille: 'Techniques', ...D, ecartT: 0.3, comp: 0.14, vitesse: 650, aiguille: '70/10 ou 75/11, pointe aiguë', dessous: 'Entoilage à découper 60 g/m² (softshell) ou déchirable 50 g/m² (nylon)', fond: '#1f3a45',
    facon: ['Coller l’entoilage au dos : ces tissus glissent dans le cadre.', 'Dessin léger, le plus petit nombre de points possible.', 'Doublure : la dégager ou broder par l’ouverture prévue.'], attention: 'Chaque trou d’aiguille laisse passer l’eau. Prévenir le client.' },
  { id: 'cuir', nom: 'Cuir, simili', famille: 'Techniques', ...D, ecartT: 0.36, longueur: 4.5, ecartS: 0.5, comp: 0.07, vitesse: 550, sousTatami: 0, mini: 1.5, aiguille: '80/12, pointe tranchante (cuir)', dessous: 'Entoilage à découper 60 g/m²', fond: '#7a4a2b',
    facon: ['Ne pas cadrer le cuir : cadrer l’entoilage et fixer la pièce dessus (adhésif double face).', 'Densité faible et points longs.', 'Aucune reprise possible : les trous restent. Faire un essai sur une chute.'], attention: 'Un satin trop serré découpe le cuir comme un timbre.' },
  { id: 'soie', nom: 'Satin, soie, voile', famille: 'Techniques', ...D, ecartT: 0.32, longueur: 3.5, ecartS: 0.42, comp: 0.14, vitesse: 600, sousTatami: 1, aiguille: '65/9 ou 70/10, pointe fine', dessous: 'Entoilage maille fine 40 à 50 g/m² ou hydrosoluble', fond: '#c9b3c4',
    facon: ['Protéger le tissu des marques du cadre avec un papier de soie.', 'Choisir un dessin léger et aéré.', 'Voile transparent : utiliser un entoilage hydrosoluble, rien ne reste visible.'], attention: 'Le tissu file facilement : aiguille neuve.' },
];

// Couleurs de départ pour nommer les fils. L'utilisateur saisit ses propres bobines (marque, référence).
export const COULEURS = [['Noir', '#15161a'], ['Blanc', '#fbfbf8'], ['Écru', '#efe6d0'], ['Gris clair', '#c3c7ca'], ['Gris', '#858a90'], ['Gris anthracite', '#44484f'], ['Rouge', '#c8202f'], ['Rouge foncé', '#8c1420'], ['Bordeaux', '#5e1626'], ['Corail', '#ee6a56'], ['Orange', '#ee7a1a'], ['Abricot', '#f6b277'], ['Jaune', '#f7d117'], ['Jaune pâle', '#f8e88b'], ['Or', '#c99a2e'], ['Vert anis', '#a9c937'], ['Vert', '#2b9348'], ['Vert foncé', '#14532d'], ['Kaki', '#6b6a3a'], ['Menthe', '#9ddcc0'], ['Turquoise', '#1ba8a8'], ['Bleu ciel', '#8cc7ea'], ['Bleu', '#1f6fc4'], ['Bleu roi', '#1b3fa6'], ['Bleu marine', '#14213f'], ['Lavande', '#b3a5dc'], ['Violet', '#6a35a3'], ['Prune', '#4a1b4e'], ['Rose pâle', '#f6cdd6'], ['Rose', '#ef7fa7'], ['Fuchsia', '#d21f7c'], ['Beige', '#d3b88c'], ['Chair', '#f2c9a8'], ['Caramel', '#b0703a'], ['Marron', '#6b4226'], ['Chocolat', '#3b2318']];

export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export function lab(r, g, b) {
  const f = (v) => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; }, R = f(r), G = f(g), B = f(b), t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const x = t((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = t(0.2126 * R + 0.7152 * G + 0.0722 * B), z = t((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883); return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export const ecartCouleur = (a, b) => { const p = lab(...rgb(a)), q = lab(...rgb(b)); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
export const nomCouleur = (h) => COULEURS.reduce((m, c) => { const d = ecartCouleur(h, c[1]); return d < m[0] ? [d, c[0]] : m; }, [1e9, ''])[1];

// Calcul du prix de revient et du prix de vente.
export const PRIX_DEFAUT = { mode: 'temps', tauxMachine: 25, prixMille: 1.2, tauxMain: 20, mainMin: 4, preparation: 10, creation: 15, quantite: 1, tetes: 1, bobine: 6.5, bobineM: 5000, canetteP: 0.35, envers: 1.8, dessus: 1.2, vetement: 0, marge: 30, tva: 0, mini: 8, casse: 3 };

/** s : statistiques ; surface : cadre en m² ; o : réglages. Montants en euros. */
export function calculerPrix(s, surface, o, { film = false, couches = 1 } = {}) {
  const q = Math.max(1, Math.round(o.quantite) || 1), h = s.secondes / 3600, fil = s.fil * (o.bobine / o.bobineM), canette = (s.canette / 100) * o.canetteP, envers = surface * 1.15 * couches * o.envers, dessus = film ? surface * o.dessus : 0;
  const broderie = o.mode === 'temps' ? h * o.tauxMachine : (s.points / 1000) * o.prixMille, main = (o.mainMin / 60) * o.tauxMain, vet = +o.vetement || 0, piece = (broderie + main + fil + canette + envers + dessus + vet) * (1 + (o.casse || 0) / 100);
  const fixes = (o.preparation / 60) * o.tauxMain + (+o.creation || 0), revient = piece + fixes / q, avantMini = revient * (1 + o.marge / 100), ht = Math.max(avantMini, (o.mini || 0) + vet), ttc = ht * (1 + (o.tva || 0) / 100);
  const lots = Math.ceil(q / Math.max(1, o.tetes));
  return { detail: [['Machine', broderie], ['Main-d’œuvre par pièce', main], ['Fil', fil], ['Canette', canette], ['Entoilage', envers], ['Film de dessus', dessus], ['Vêtement', vet], ['Préparation et création, par pièce', fixes / q]], piece, fixes, revient, ht, ttc, totalHT: ht * q, totalTTC: ttc * q, benefice: (ht - revient) * q, mini: ht > avantMini + 0.001, duree: lots * s.secondes + q * o.mainMin * 60 + o.preparation * 60, quantite: q };
}

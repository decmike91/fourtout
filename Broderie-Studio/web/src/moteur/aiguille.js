// L'aiguille : enregistre les points au fur et à mesure (trajets, nœuds d'arrêt, coupes).
import { dist, echantillonner, longueur } from './geo.js';
export const POINT = 0, SAUT = 1, COUPE = 2, COULEUR = 3, STOP = 4;

export class Aiguille {
  constructor({ depart = null, seuilCoupe = 3, trajet = 2.2, noeud = 0.7 } = {}) { this.v = []; this.pos = depart; this.seuil = seuilCoupe; this.trajet = trajet; this.noeud = noeud; this.arrime = false; this.prec = null; }
  _mettre(p, c) { this.v.push(p[0], p[1], c); if (c === POINT) this.prec = this.pos; this.pos = [p[0], p[1]]; }
  /** Pique en p. Le premier point d'une série est précédé d'un nœud d'arrêt. */
  point(p) {
    if (!this.pos) { this._mettre(p, SAUT); return; }
    const d = dist(this.pos, p); if (d < 0.25) return;
    if (!this.arrime) { this.arrime = true; const o = this.pos, k = Math.min(this.noeud, d) / d, q = [o[0] + (p[0] - o[0]) * k, o[1] + (p[1] - o[1]) * k]; this._mettre(o, POINT); this._mettre(q, POINT); this._mettre(o, POINT); if (d > this.noeud * 1.6) this._mettre(q, POINT); }
    this._mettre(p, POINT);
  }
  /** Ligne de points droits de longueur donnée. */
  ligne(pts, pas = this.trajet, coins = true) { for (const p of echantillonner(pts, pas, { coins })) this.point(p); }
  nouer() {
    if (!this.arrime || !this.prec) return; const o = this.pos, a = this.prec, d = dist(o, a);
    if (d > 0.05) { const k = Math.min(this.noeud, d) / d, q = [o[0] + (a[0] - o[0]) * k, o[1] + (a[1] - o[1]) * k]; this._mettre(q, POINT); this._mettre(o, POINT); this._mettre(q, POINT); }
    this.arrime = false;
  }
  couper() { if (this.arrime) { this.nouer(); this.v.push(this.pos[0], this.pos[1], COUPE); } }
  stop() { this.couper(); this.v.push(this.pos[0], this.pos[1], STOP); }
  sauter(p) {
    if (!this.pos) return this._mettre(p, SAUT); const d = dist(this.pos, p); if (d < 0.25) return;
    if (this.arrime && d <= this.seuil) { this._mettre(p, SAUT); return; } this.couper(); this._mettre(p, SAUT);
  }
  /** Rejoint p en se cachant dans la surface quand c'est possible, sinon coupe le fil. */
  aller(p, T) {
    if (!this.pos || !this.arrime) return this.sauter(p); const d = dist(this.pos, p); if (d < 0.25) return; if (d < 1) return this.point(p);
    const c = T && T.aller(this.pos, p); if (c && longueur(c) < Math.max(30, d * 4) && T.visible(c) < 4) this.ligne(c, this.trajet, false); else this.sauter(p);
  }
}

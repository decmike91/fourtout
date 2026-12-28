// Liaison avec le programme Windows ; dans un navigateur, repli sur les fonctions du navigateur.
const S = window.studio;
export const bureau = !!S;
export async function appel(m, ...a) { if (!S) { if (REPLI[m]) return REPLI[m](...a); throw new Error('Disponible seulement dans le programme Windows'); } const r = await S.appel(m, a); if (r && r.__erreur) throw new Error(r.__erreur); return r; }
export const surEvenement = (f) => S?.surEvenement(f);
const lire = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, ecrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* plein */ } return true; };
const REPLI = {
  infos: () => ({ version: 'navigateur' }), pret: () => ({}), journal: () => true, lireReglages: () => lire('reglages') || {}, garderReglages: (r) => ecrire('reglages', r), lireRecuperation: () => null, garderRecuperation: () => true,
  ouvrirDialogue: (ext) => new Promise((r) => { const i = document.createElement('input'); i.type = 'file'; i.accept = ext.map((e) => '.' + e).join(); i.onchange = async () => r(await Promise.all([...i.files].map(async (f) => ({ nom: f.name, data: new Uint8Array(await f.arrayBuffer()) })))); i.oncancel = () => r([]); i.click(); }),
  enregistrer: (nom, u8) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u8])); a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return { nom }; },
  pdf: (nom, html) => { const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:200vw'; f.srcdoc = html; f.onload = () => { f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }; document.body.append(f); return { nom }; },
};

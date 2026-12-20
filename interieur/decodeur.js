// Decode un EXR (la lumiere cuite, le reflet) hors du fil principal : rend des demi-flottants RVBA, la premiere ligne en bas.
import { EXRLoader } from './lib/addons/loaders/EXRLoader.js';
const chargeur = new EXRLoader();
self.onmessage = (e) => {
  const { id, tampon } = e.data;
  try { const t = chargeur.parse(tampon); self.postMessage({ id, l: t.width, h: t.height, donnees: t.data }, [t.data.buffer]); }
  catch (err) { self.postMessage({ id, erreur: String(err) }); }
};

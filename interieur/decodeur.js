// Decode un EXR (la lumiere cuite, le reflet) hors du fil principal : rend des demi-flottants RVBA, la premiere ligne en bas.
import { EXRLoader } from './lib/addons/loaders/EXRLoader.js';
import { DataUtils } from './lib/three.module.js';
// La variante legere (telephones) : la carte de lumiere a demi-taille, moyenne de 2 x 2 texels faite ici, hors du fil principal.
let table = null;
function moitie(d, l, h) {
  if (!table) { table = new Float32Array(65536); for (let i = 0; i < 65536; i++) table[i] = DataUtils.fromHalfFloat(i); }
  const L = l >> 1, H = h >> 1, s = new Uint16Array(L * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < L; x++) { const a = (2 * y * l + 2 * x) * 4, b = a + 4, c = a + l * 4, e = c + 4, o = (y * L + x) * 4;
    for (let k = 0; k < 4; k++) s[o + k] = DataUtils.toHalfFloat(Math.min(65000, (table[d[a + k]] + table[d[b + k]] + table[d[c + k]] + table[d[e + k]]) / 4)); }
  return { l: L, h: H, donnees: s };
}
const chargeur = new EXRLoader();
self.onmessage = (e) => {
  const { id, tampon, demi } = e.data;
  try { const t = chargeur.parse(tampon); let r = { l: t.width, h: t.height, donnees: t.data };
    for (let k = 0; k < (demi === true ? 1 : Number(demi) || 0); k++) if (r.l > 64 && r.h > 64 && r.donnees instanceof Uint16Array) r = moitie(r.donnees, r.l, r.h);          // demi : le nombre de reductions de moitie (1 : la moitie, 2 : le quart)
    self.postMessage({ id, l: r.l, h: r.h, donnees: r.donnees }, [r.donnees.buffer]); }
  catch (err) { self.postMessage({ id, erreur: String(err) }); }
};

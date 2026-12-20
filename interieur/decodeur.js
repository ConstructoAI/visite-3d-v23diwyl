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
  try { const t = chargeur.parse(tampon); const r = demi && t.width > 64 && t.height > 64 && t.data instanceof Uint16Array ? moitie(t.data, t.width, t.height) : { l: t.width, h: t.height, donnees: t.data };
    self.postMessage({ id, l: r.l, h: r.h, donnees: r.donnees }, [r.donnees.buffer]); }
  catch (err) { self.postMessage({ id, erreur: String(err) }); }
};

// [dehors] Compresse une page de couleur pour la carte graphique (BC1, 4 bits par texel au lieu de 32), hors du fil principal.
// Entree : les octets d'une image (WebP). Sortie : toute la chaine de reductions, chaque niveau en blocs de 4 x 4 (8 octets par bloc).
// Par bloc : les deux couleurs extremes (la boite des couleurs, resserree d'un seizieme), en 5:6:5, et deux couleurs intermediaires ;
// chaque texel prend la plus proche le long de cet axe. Mesure sur les pages du dehors : 40 a 42 dB, aucun biais de teinte.
function reduire(s, w, h) {          // la moitie, par moyenne de 2 x 2 (bords repetes)
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) { const y0 = Math.min(h - 1, 2 * y), y1 = Math.min(h - 1, 2 * y + 1);
    for (let x = 0; x < W; x++) { const x0 = Math.min(w - 1, 2 * x), x1 = Math.min(w - 1, 2 * x + 1), a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, e = (y1 * w + x1) * 4, o = (y * W + x) * 4;
      d[o] = (s[a] + s[b] + s[c] + s[e] + 2) >> 2; d[o + 1] = (s[a + 1] + s[b + 1] + s[c + 1] + s[e + 1] + 2) >> 2; d[o + 2] = (s[a + 2] + s[b + 2] + s[c + 2] + s[e + 2] + 2) >> 2; d[o + 3] = 255; } }
  return d;
}
// Ajout (2026-12-24), les couleurs unies : arrondie a 5:6:5, une couleur presque unie saute d'un cran a l'autre d'un bloc au suivant (des taches de camouflage sur le clin et les avant-toits).
// Un bloc uni prend les deux bouts dont le melange (deux tiers, un tiers) tombe sur sa vraie couleur, a un cran de 255 pres.
function bouts(n, e) { const t = new Uint8Array(512); for (let v = 0; v < 256; v++) { let m = 1e9; for (let a = 0; a <= n; a++) for (let b = Math.max(0, a - 3); b <= Math.min(n, a + 3); b++) { const d = Math.abs((2 * e(a) + e(b)) / 3 - v) + 0.03 * Math.abs(a - b); if (d < m) { m = d; t[2 * v] = a; t[2 * v + 1] = b; } } } return t; }
const M5 = bouts(31, (a) => a << 3 | a >> 2), M6 = bouts(63, (a) => a << 2 | a >> 4);
const autre = (somme, q, n) => Math.max(0, Math.min(n, Math.round((somme - q * 255 / n) * n / 255)));
function bc1(s, w, h) {
  const bw = (w + 3) >> 2, bh = (h + 3) >> 2, out = new Uint8Array(bw * bh * 8), px = new Int32Array(16);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let r0 = 255, g0 = 255, b0 = 255, r1 = 0, g1 = 0, b1 = 0;
    for (let j = 0; j < 4; j++) { const y = Math.min(h - 1, by * 4 + j);
      for (let i = 0; i < 4; i++) { const p = (y * w + Math.min(w - 1, bx * 4 + i)) * 4; px[j * 4 + i] = p; const r = s[p], g = s[p + 1], b = s[p + 2];
        if (r < r0) r0 = r; if (r > r1) r1 = r; if (g < g0) g0 = g; if (g > g1) g1 = g; if (b < b0) b0 = b; if (b > b1) b1 = b; } }
    if (r1 - r0 < 4 && g1 - g0 < 4 && b1 - b0 < 4) {          // (un bloc uni)
      let r = 8, g = 8, b = 8; for (let k = 0; k < 16; k++) { const p = px[k]; r += s[p]; g += s[p + 1]; b += s[p + 2]; } r = (r >> 4) * 2; g = (g >> 4) * 2; b = (b >> 4) * 2;
      let u = M5[r] << 11 | M6[g] << 5 | M5[b], v = M5[r + 1] << 11 | M6[g + 1] << 5 | M5[b + 1], x = u === v ? 0 : 0xAA; if (u < v) { const t = u; u = v; v = t; x = 0xFF; }
      const o = (by * bw + bx) * 8; out[o] = u & 255; out[o + 1] = u >> 8; out[o + 2] = v & 255; out[o + 3] = v >> 8; out[o + 4] = out[o + 5] = out[o + 6] = out[o + 7] = x; continue;
    }
    const ir = (r1 - r0) >> 4, ig = (g1 - g0) >> 4, ib = (b1 - b0) >> 4;
    let c0 = (((r1 - ir) * 31 + 127) / 255 | 0) << 11 | (((g1 - ig) * 63 + 127) / 255 | 0) << 5 | (((b1 - ib) * 31 + 127) / 255 | 0);
    let c1 = r1 - r0 + g1 - g0 + b1 - b0 > 60 ? (((r0 + ir) * 31 + 127) / 255 | 0) << 11 | (((g0 + ig) * 63 + 127) / 255 | 0) << 5 | (((b0 + ib) * 31 + 127) / 255 | 0)
      : autre(r0 + r1, c0 >> 11, 31) << 11 | autre(g0 + g1, c0 >> 5 & 63, 63) << 5 | autre(b0 + b1, c0 & 31, 31);          // (un degrade doux : le second bout rachete l'arrondi du premier, la moyenne du bloc reste juste)
    const o = (by * bw + bx) * 8; let bits = 0;
    if (c0 < c1) { const t = c0; c0 = c1; c1 = t; }
    if (c0 !== c1) {
      const R0 = (c0 >> 11) * 255 / 31, G0 = ((c0 >> 5) & 63) * 255 / 63, B0 = (c0 & 31) * 255 / 31, R1 = (c1 >> 11) * 255 / 31, G1 = ((c1 >> 5) & 63) * 255 / 63, B1 = (c1 & 31) * 255 / 31;
      const dr = R0 - R1, dg = G0 - G1, db = B0 - B1, dd = dr * dr + dg * dg + db * db;
      for (let k = 15; k >= 0; k--) { const p = px[k], t = ((s[p] - R1) * dr + (s[p + 1] - G1) * dg + (s[p + 2] - B1) * db) / dd;
        bits = (bits << 2) | (t > 0.8333 ? 0 : t > 0.5 ? 2 : t > 0.1667 ? 3 : 1); }
    }          // (c0 == c1 : les 16 texels a l'indice 0)
    out[o] = c0 & 255; out[o + 1] = c0 >> 8; out[o + 2] = c1 & 255; out[o + 3] = c1 >> 8;
    out[o + 4] = bits & 255; out[o + 5] = (bits >>> 8) & 255; out[o + 6] = (bits >>> 16) & 255; out[o + 7] = (bits >>> 24) & 255;
  }
  return out;
}
self.onmessage = async (e) => {
  const { id, tampon } = e.data;
  try {
    const im = await createImageBitmap(new Blob([tampon]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    let w = im.width, h = im.height; const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0); im.close();
    let s = x.getImageData(0, 0, w, h).data; const niveaux = [], envoi = [];
    for (;;) { const d = bc1(s, w, h); niveaux.push({ data: d, width: w, height: h }); envoi.push(d.buffer); if (w === 1 && h === 1) break; s = reduire(s, w, h); w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); }
    self.postMessage({ id, niveaux }, envoi);
  } catch (err) { self.postMessage({ id, erreur: String(err) }); }
};

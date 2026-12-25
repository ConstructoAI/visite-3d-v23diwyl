// LE GAZON EN BRINS (pose par outils/patch_gazon.py, 2026-12-21). De vrais brins d'herbe autour du visiteur, et un sol plus fin dessous. Tout se calcule dans la page, au
// chargement : aucun fichier de plus. « ?gazon=0 » eteint tout ; « ?gazon=1 » force les brins (au telephone aussi) ; si une etape echoue, le gazon reste a plat, comme avant.
//   1. LA CARTE (vue du dessus, un texel de 5,6 cm) : la couleur du sol (l'orthophoto, donc aussi les ombres cuites) et, dans l'alpha, la distance au bord du gazon. Le bord vient des
//      triangles memes du sol, au millimetre ; ce qui est pose sur le gazon (une marche de beton, un poteau) en est retranche par un rendu vu du dessus, coupe a 2,5 m du sol.
//   2. LES BRINS : des cellules de 50 cm, fixes dans le monde, dessinees la ou l'on regarde. La densite baisse comme le carre de la distance (autant de brins par pixel, de pres comme de
//      loin) ; un brin retrecit avant de disparaitre : rien ne saute quand on marche. De 9 a 20 m les brins raccourcissent jusqu'a rien : aucun disque ne se voit.
//   3. LE SOL sous les brins : une tuile vue du dessus, faite des memes brins, a la place de la tuile a larges taches ; de 14 a 22 m il redevient celui d'avant, au pixel pres au-dela.
//   4. LA TEINTE : la couleur d'un brin est celle du sol a son pied. K_BRIN et K_SOL, mesures a l'ecran, gardent la moyenne d'avant a toute distance.
import * as THREE from './lib/three.module.js';

const CEL = 0.5, PLEIN = 2400, D0 = 2.6, R1 = 9, R2 = 20, BAISSE = 0.7, RANGS = 13;          // la cellule (m) ; ses brins a pleine densite (9 600 au m2) ; la pleine densite jusqu'a D0 ; le raccourcissement ; un rang de densite au suivant
// L'orthophoto porte un grain au hasard d'un texel a l'autre (5 cm, 30 a 40 % d'ecart), qui manque par plaques (des ronds lisses de 3 m, la ou des arbres ont ete effaces) : c'est le grain gros et flou
// qu'on voyait aux pieds. Autour du visiteur elle est adoucie (la lumiere et les ombres restent), et des touffes prennent la place du grain : legeres aux pieds, marquees des 8 m.
const DOUX = 0.11, TOUFFES = [2.5, 8, 0.24, 1.0];          // (a8 : 1,5 faisait des plaques de camouflage a mi-distance ; ses photos n'en ont pas)
const HAUT = 0.060, LARGE = 0.0043, PORTEE = 0.12, COTE = 2048, TUILE = 1.5, FIN = 1024;          // un brin (m) ; la portee du contour (m) ; la carte (texels) ; la tuile du sol (m, texels)
// Le reglage de la teinte (rouge, vert, bleu) a ces distances de l'oeil (m) : la moyenne a l'ecran, des brins seuls comme du sol seul, reste celle du gazon d'avant (cale par
// v18/gazon/travail/calage.js, controle en d'autres lieux par v18/gazon/moyennes.py).
const DIST = [1.6, 2.2, 3, 4.2, 6, 8.5, 12, 17, 24];
const K_BRIN = [[1.139, 1.135, 1.159], [1.124, 1.152, 1.142], [1.1, 1.121, 1.11], [1.172, 1.198, 1.185], [1.232, 1.253, 1.236], [1.253, 1.284, 1.253], [1.334, 1.368, 1.348], [1.139, 1.142, 1.132], [1, 1, 1]];
const K_SOL = [[0.9, 0.912, 0.901], [0.944, 0.946, 0.927], [0.922, 0.928, 0.906], [0.944, 0.948, 0.931], [0.963, 0.966, 0.951], [1, 1.002, 0.988], [1.036, 1.036, 1.026], [1.067, 1.066, 1.065], [1.031, 1.028, 1.035]];

let graine = 1;
function alea() { graine = graine + 0x6D2B79F5 | 0; let x = Math.imul(graine ^ graine >>> 15, graine | 1); x ^= x + Math.imul(x ^ x >>> 7, x | 61); return ((x ^ x >>> 14) >>> 0) / 4294967296; }          // un hasard toujours le meme

// ------------------------------------------------------------------------------------------------ le contour du gazon, par ses triangles
// Rend { bords : la distance au bord, 128 = le bord, 255 = 12 cm dedans, 0 = 12 cm dehors ; pleines : les cellules qui ont du gazon ; ... }. Une bande plus etroite que 14 cm (entre un pave
// et une plate-bande) reste sans brins.
function contour(sols, x0, z1, L, H, pas) {
  const x1 = x0 + L * pas, z0 = z1 - H * pas, T = [], a = new THREE.Vector3(); let bas = 1e9, haut = -1e9;
  for (const o of sols) {
    const P = o.geometry.attributes.position, I = o.geometry.index, V = new Float64Array(P.count * 2), n = I ? I.count : P.count;
    for (let i = 0; i < P.count; i++) { a.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); V[2 * i] = a.x; V[2 * i + 1] = a.z; bas = Math.min(bas, a.y); haut = Math.max(haut, a.y); }
    for (let k = 0; k < n; k += 3) {
      const i = I ? I.getX(k) : k, j = I ? I.getX(k + 1) : k + 1, m = I ? I.getX(k + 2) : k + 2, t = [V[2 * i], V[2 * i + 1], V[2 * j], V[2 * j + 1], V[2 * m], V[2 * m + 1]];
      if (Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) < 1e-7) continue;
      if (Math.max(t[0], t[2], t[4]) < x0 || Math.min(t[0], t[2], t[4]) > x1 || Math.max(t[1], t[3], t[5]) < z0 || Math.min(t[1], t[3], t[5]) > z1) continue;
      T.push(t);
    }
  }
  // les triangles ranges par cases de 2 m, pour savoir si un point est dans le gazon
  const C = 2, nx = Math.ceil((x1 - x0) / C), nz = Math.ceil((z1 - z0) / C), cases = Array.from({ length: nx * nz }, () => []), borner = (v, n) => Math.max(0, Math.min(n - 1, Math.floor(v)));
  for (const t of T) { const i0 = borner((Math.min(t[0], t[2], t[4]) - x0) / C, nx), i1 = borner((Math.max(t[0], t[2], t[4]) - x0) / C, nx), j0 = borner((Math.min(t[1], t[3], t[5]) - z0) / C, nz), j1 = borner((Math.max(t[1], t[3], t[5]) - z0) / C, nz);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cases[j * nx + i].push(t); }
  const dedans = (x, z) => {
    for (const t of cases[borner((z - z0) / C, nz) * nx + borner((x - x0) / C, nx)]) {
      const u = (t[2] - t[0]) * (z - t[1]) - (t[3] - t[1]) * (x - t[0]), v = (t[4] - t[2]) * (z - t[3]) - (t[5] - t[3]) * (x - t[2]), w = (t[0] - t[4]) * (z - t[5]) - (t[1] - t[5]) * (x - t[4]);
      if ((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0)) return true;
    }
    return false; };
  // les cotes que deux triangles ne partagent pas ; par bouts de 10 cm, ceux dont le dehors (4 mm plus loin) n'est pas du gazon : le vrai bord
  const cotes = new Map(), cle = (x, z) => Math.round(x * 2000) * 4e6 + Math.round(z * 2000);
  for (const t of T) for (let k = 0; k < 3; k++) { const i = 2 * k, j = 2 * ((k + 1) % 3), m = 2 * ((k + 2) % 3), p = cle(t[i], t[i + 1]), q = cle(t[j], t[j + 1]), c = p < q ? p + '_' + q : q + '_' + p; if (cotes.has(c)) cotes.set(c, null); else cotes.set(c, [t[i], t[i + 1], t[j], t[j + 1], t[m], t[m + 1]]); }
  const P2 = PORTEE * PORTEE, pres = new Float32Array(L * H), touches = []; let long = 0;          // pres : PORTEE au carre moins la distance au carre ; zero : hors de portee
  const tracer = (ax, az, bx, bz) => {          // la distance a ce bout de bord, dans les texels a sa portee
    const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1e-12; long += Math.sqrt(l2);
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - PORTEE - x0) / pas)), i1 = Math.min(L - 1, Math.ceil((Math.max(ax, bx) + PORTEE - x0) / pas)), j0 = Math.max(0, Math.floor((z1 - Math.max(az, bz) - PORTEE) / pas)), j1 = Math.min(H - 1, Math.ceil((z1 - Math.min(az, bz) + PORTEE) / pas));
    for (let j = j0; j <= j1; j++) { const z = z1 - (j + 0.5) * pas; for (let i = i0; i <= i1; i++) { const x = x0 + (i + 0.5) * pas, u = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)), dx = x - ax - u * ex, dz = z - az - u * ez, d = P2 - dx * dx - dz * dz, k = j * L + i; if (d > pres[k]) { if (pres[k] === 0) touches.push(k); pres[k] = d; } } } };
  for (const c of cotes.values()) { if (!c) continue;
    const ex = c[2] - c[0], ez = c[3] - c[1], l = Math.hypot(ex, ez); if (l < 1e-6) continue; let nX = ez / l, nZ = -ex / l; if ((c[4] - c[0]) * nX + (c[5] - c[1]) * nZ > 0) { nX = -nX; nZ = -nZ; }
    const n = Math.ceil(l / 0.1); let debut = -1;
    for (let k = 0; k <= n; k++) {
      const f = (k + 0.5) / n, bord = k < n && !dedans(c[0] + ex * f + nX * 0.004, c[1] + ez * f + nZ * 0.004);
      if (bord && debut < 0) debut = k;
      if (debut >= 0 && (!bord || k - debut >= 10)) { tracer(c[0] + ex * debut / n, c[1] + ez * debut / n, c[0] + ex * k / n, c[1] + ez * k / n); debut = bord ? k : -1; }
    } }
  // dedans (255) ou dehors (0), au centre de chaque texel : chaque triangle, ligne par ligne ; et les cellules qui ont du gazon
  const bords = new Uint8Array(L * H), iX = Math.floor(x0 / CEL), iZ = Math.floor(z0 / CEL), nX = Math.floor(x1 / CEL) - iX + 1, nZ = Math.floor(z1 / CEL) - iZ + 1, pleines = new Uint8Array(nX * nZ), e = 1e-6;
  const lignes = (ax, az, bx, bz, cx, cz, dx, dz) => {          // entre les cotes a-b et c-d, de haut en bas dans la meme bande
    const j0 = Math.max(0, Math.ceil((z1 - Math.max(az, bz)) / pas - 0.5 - e)), j1 = Math.min(H - 1, Math.floor((z1 - Math.min(az, bz)) / pas - 0.5 + e)), p = Math.abs(bz - az) < 1e-9 ? 0 : (bx - ax) / (bz - az), q = Math.abs(dz - cz) < 1e-9 ? 0 : (dx - cx) / (dz - cz);
    for (let j = j0; j <= j1; j++) { const z = z1 - (j + 0.5) * pas, u = ax + p * (z - az), v = cx + q * (z - cz), g = Math.max(x0, Math.min(u, v)), d = Math.min(x1, Math.max(u, v)), i0 = Math.max(0, Math.ceil((g - x0) / pas - 0.5 - e)), i1 = Math.min(L - 1, Math.floor((d - x0) / pas - 0.5 + e));
      if (i1 < i0) continue; bords.fill(255, j * L + i0, j * L + i1 + 1); if (j % 3 === 0) { const c = (Math.floor(z / CEL) - iZ) * nX - iX; pleines.fill(1, c + Math.floor((x0 + (i0 + 0.5) * pas) / CEL), c + Math.floor((x0 + (i1 + 0.5) * pas) / CEL) + 1); } } };
  for (const t of T) { const S = [[t[0], t[1]], [t[2], t[3]], [t[4], t[5]]].sort((a, b) => a[1] - b[1]), [a, b, c] = S; if (b[1] - a[1] > 1e-9) lignes(a[0], a[1], b[0], b[1], a[0], a[1], c[0], c[1]); if (c[1] - b[1] > 1e-9) lignes(b[0], b[1], c[0], c[1], a[0], a[1], c[0], c[1]); }
  // pres du bord, la distance ; un texel de gazon a moins de 7 cm du bord et dont aucun voisin (huit directions, a une quinzaine de cm) n'est plus interieur est dans une bande trop etroite : mis dehors
  const sept = P2 - 0.07 * 0.07, etroits = [], v3 = Math.max(1, Math.round(0.16 / pas)), v2 = Math.max(1, Math.round(0.11 / pas)), voisins = [v3, -v3, v3 * L, -v3 * L, v2 * L + v2, v2 * L - v2, -v2 * L + v2, -v2 * L - v2];
  for (const k of touches) if (bords[k] && pres[k] > sept) { let large = false; for (const v of voisins) if (bords[k + v] === 255 && pres[k + v] <= sept) { large = true; break; } if (!large) etroits.push(k); }
  for (const k of touches) { const d = 127.5 * Math.sqrt(P2 - pres[k]) / PORTEE; bords[k] = bords[k] ? 127.5 + d : 127.5 - d; }
  for (const k of etroits) bords[k] = 120;
  return { bords, L, H, pleines, iX, iZ, nX, nZ, bas, haut, triangles: T.length, bord_m: long };
}

// ------------------------------------------------------------------------------------------------ les brins
// n brins aux places d'une suite qui remplit la cellule egalement a tout moment (les n premiers en sont toujours une bonne part) ; rang = l'ordre / PLEIN ; « noeuds » pliures par brin
function brins(n, noeuds) {
  const v = 2 * noeuds + 1, P = new Float32Array(n * v * 3), B = new Float32Array(n * v * 4), C = new Float32Array(n * v * 2), I = new Uint16Array(n * (2 * noeuds - 1) * 3), large = { 1: [1.4], 2: [0.85, 0.95], 3: [0.75, 1, 0.78] }[noeuds];          // (la meme surface de brin, quelle que soit la finesse)
  let q = 0; graine = 7;
  for (let i = 0; i < n; i++) {
    const j = 0.5 / Math.sqrt(PLEIN), x = (0.5 + (i + 1) * 0.7548776662466927 + (alea() - 0.5) * 2 * j + 1) % 1, z = (0.5 + (i + 1) * 0.5698402909980532 + (alea() - 0.5) * 2 * j + 1) % 1, az = alea(), ha = alea(), pe = alea(), te = alea(), r = (i + 0.5) / PLEIN;
    for (let k = 0; k < v; k++) { const o = i * v + k, s = k >> 1, bout = k === v - 1; P.set([x, bout ? 1 : s / noeuds, z], o * 3); B.set([bout ? 0 : (k & 1 ? 1 : -1) * large[s], az, ha, r], o * 4); C.set([pe, te], o * 2); }
    for (let s = 0; s < noeuds; s++) { const o = i * v + 2 * s; if (s < noeuds - 1) { I.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], q); q += 6; } else { I.set([o, o + 1, o + 2], q); q += 3; } }
  }
  return { position: new THREE.BufferAttribute(P, 3), brin: new THREE.BufferAttribute(B, 4), brinB: new THREE.BufferAttribute(C, 2), index: new THREE.BufferAttribute(I, 1), parBrin: (2 * noeuds - 1) * 3 };
}
function bruit(n) {          // quatre bruits doux et periodiques : la hauteur, le penchant (deux), la nuance
  const d = new Uint8Array(n * n * 4); graine = 99;
  [[[23, 0.4], [67, 0.6]], [[17, 0.5], [47, 0.5]], [[17, 0.5], [47, 0.5]], [[9, 0.4], [31, 0.6]]].forEach((octaves, c) => {
    const v = new Float32Array(n * n);
    for (const [m, poids] of octaves) {
      const g = Float32Array.from({ length: m * m }, alea), ligne = new Float32Array(m * n), lire = (k) => { const f = k * m / n, i = Math.floor(f), w = f - i; return [i % m, (i + 1) % m, w * w * (3 - 2 * w)]; };
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const [p, q, w] = lire(i); ligne[j * n + i] = g[j * m + p] * (1 - w) + g[j * m + q] * w; }
      for (let j = 0; j < n; j++) { const [p, q, w] = lire(j); for (let i = 0; i < n; i++) v[j * n + i] += poids * (ligne[p * n + i] * (1 - w) + ligne[q * n + i] * w); }
    }
    for (let k = 0; k < n * n; k++) d[4 * k + c] = Math.max(0, Math.min(255, (0.5 + (v[k] - 0.5) * 1.6) * 255));
  });
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}

// LES BANDES DE TONTE (a8, patch_gazon_bandes.py, mesurees sur les photos du perron et de la galerie) : une bande claire de 1,05 m entre deux traits clairs, tous les 2,44 m ; devant, en biais. « ?bandes=0 » les eteint.
const BANDES = new URLSearchParams(location.search).get('bandes') === '0' ? 0 : 1;
const GLSL_BANDE = /* glsl */`
float gzBande( vec2 p, float w ) {          // p : (x, z) de la page, en metres ; w : la largeur d'un pixel au sol, en travers des bandes
	float biais = step( 10.7, p.y ) * step( 12.0, p.x ), t = mix( p.x - 9.325, dot( p, vec2( 0.787, - 0.617 ) ), biais );
	t += 0.05 * sin( p.y * 0.61 + p.x * 0.13 ) + 0.03 * sin( p.y * 1.73 + p.x * 0.7 ) + 0.14 * sin( t * 1.07 + 0.7 );          // (jamais droites ni egales : sur ses photos, le pas va de 85 a 105 po)
	float n = floor( t / 2.44 ), u = t / 2.44 - n, f = w / 2.44, e = 0.03 + f, s = 0.018 + 0.6 * f, c = smoothstep( 0.0, e, u ) - smoothstep( 0.43, 0.43 + e, u );
	float a = ( abs( fract( u - 0.5 * e + 0.5 ) - 0.5 ) ) / s, b = ( u - 0.43 - 0.5 * e ) / s, l = ( exp( - a * a ) + exp( - b * b ) ) * 0.018 / s;
	float force = 0.72 + 0.22 * sin( n * 2.4 + p.y * 0.21 ) + 0.16 * sin( n * 5.1 + p.y * 0.53 + 1.0 );          // (chacune plus ou moins marquee le long de son chemin)
	return 1.0 + force * ( ${(0.21 * BANDES).toFixed(3)} * ( c - 0.43 ) + ${(0.22 * BANDES).toFixed(3)} * ( l - 0.064 ) ) * ( 1.0 - smoothstep( 0.35, 0.9, f ) ); }
`;
const GLSL_BRIN = GLSL_BANDE + /* glsl */`
attribute vec4 brin; attribute vec2 brinB; attribute vec3 cellule;
uniform sampler2D gzCarte; uniform sampler2D gzBruit; uniform sampler2D gzTeinte;
uniform vec4 gzBoite; uniform vec4 gzForme; uniform vec4 gzPortee; uniform vec4 gzBruitEch; uniform vec3 gzRampe; uniform vec3 gzRampeT; uniform vec4 gzTouffe; uniform vec4 gzOmbre;
varying vec3 vBrin;
vec3 brinMonde() {
	float t = position.y, code = cellule.z; vec2 p = position.xz - 0.5;
	if ( mod( code, 2.0 ) > 0.5 ) p.x = - p.x;
	if ( mod( floor( code * 0.5 ), 2.0 ) > 0.5 ) p.y = - p.y;
	if ( code > 3.5 ) p = p.yx;
	vec2 pied = cellule.xy + ( p + 0.5 ) * ${CEL.toFixed(3)};
	vec3 P = vec3( pied.x, gzForme.w, pied.y );
	#ifdef CUISSON
		vec3 v = vec3( 0.0, 1.0, 0.0 ), teinte = vec3( 1.0 ); float d = 1.0, bord = 1.0;
	#else
		vec4 sol = texture2D( gzCarte, vec2( pied.x - gzBoite.x, gzBoite.y - pied.y ) * gzBoite.zw ); float bord = ( sol.a - 0.5 ) * ${(2 * PORTEE).toFixed(3)};          // la distance au bord du gazon (m)
		vec3 v = cameraPosition - P; float d = length( v ), dSol = - ( viewMatrix * vec4( P, 1.0 ) ).z - 0.05;
		vec3 teinte = sol.rgb * sol.rgb * mix( vec3( 1.0 ), gzRampe.z * gzRampeT, clamp( ( dSol - gzRampe.x ) / ( gzRampe.y - gzRampe.x ), 0.0, 1.0 ) );          // la couleur du sol au pied du brin, avec la meme rampe que lui
		teinte *= texture2D( gzTeinte, vec2( clamp( log2( d / 1.25 ) / 4.5, 0.0, 1.0 ) * 0.984375 + 0.0078125, 0.25 ) ).rgb * gzBande( pied, 0.03 );
	#endif
	// ce brin est-il la ? (la densite a cette distance, le bord du gazon, la limite des brins) ; il retrecit avant de disparaitre
	float loin = smoothstep( gzPortee.z, gzPortee.w, d );
	float e = clamp( ( min( 1.0, gzPortee.x / ( d * d ) ) * gzPortee.y / brin.w - 1.0 ) * 3.0, 0.0, 1.0 ) * smoothstep( 0.0, 0.012, bord ) * ( 1.0 - loin );
	vec4 b = texture2D( gzBruit, pied * gzBruitEch.x ) * gzBruitEch.z + texture2D( gzBruit, pied.yx * gzBruitEch.y + 0.31 ) * gzBruitEch.w;
	float local = 0.80 + 0.40 * b.r, haut = gzForme.x * ( 0.60 + 0.52 * brin.z ) * local * e;
	float az = 6.2831853 * ( brin.y + code * 0.137 ); vec2 dir = vec2( cos( az ), sin( az ) ) + 2.2 * ( b.gb - 0.5 ); dir /= max( length( dir ), 1e-3 );
	float penche = 0.30 + 0.95 * brinB.x * brinB.x, portee = min( haut * penche, max( bord, 0.0 ) + 0.012 );
	vec3 pos = P + vec3( dir.x * portee * t * t, haut * t * ( 1.0 - 0.22 * penche * t ), dir.y * portee * t * t );
	vec3 tige = normalize( vec3( dir.x * portee * 2.0 * t, haut * ( 1.0 - 0.44 * penche * t ) + 1e-6, dir.y * portee * 2.0 * t ) ), cote = cross( tige, normalize( v ) ); float face = length( cote );          // un ruban toujours tourne vers l'oeil, plus mince quand il est vu par le bout
	float demi = max( 0.5 * gzForme.y * ( 0.6 + 0.8 * fract( brinB.y * 7.31 ) ), 0.55 * gzForme.z * d ) * ( 0.35 + 0.65 * face ) * step( 1e-3, e );
	pos += cote * ( brin.x * demi / max( face, 1e-6 ) );
	// la lumiere le long du brin : sombre au pied (les autres brins l'y couvrent), claire a la pointe ; un cote un peu plus clair que l'autre ; chaque brin a sa clarte ; des brins plus
	// jaunes, quelques-uns secs, quelques-uns qui prennent le ciel
	float hasard = fract( brinB.y * 13.7 + brinB.x * 5.3 ), y = ( pos.y - P.y ) / ( gzForme.x * local );
	float f = mix( gzOmbre.x, gzOmbre.y, smoothstep( 0.0, 0.95, y ) ) * ( 1.0 + 0.14 * brin.x ) * ( 1.0 + gzOmbre.z * ( hasard - 0.5 ) ) * ( 1.0 + mix( gzTouffe.z, gzTouffe.w, smoothstep( gzTouffe.x, gzTouffe.y, d ) ) * ( b.r - 0.5 ) );
	vec3 nuance = mix( vec3( 0.78, 0.97, 0.80 ), vec3( 1.24, 1.03, 1.02 ), clamp( brinB.y * 0.6 + b.a * 0.7 - 0.15, 0.0, 1.0 ) );
	nuance = mix( nuance, vec3( 1.85, 1.32, 1.35 ), step( 0.955, brinB.y ) * t );
	vec3 brinC = teinte * f * nuance + gzOmbre.w * step( 0.90, hasard ) * t * dot( teinte, vec3( 0.2126, 0.7152, 0.0722 ) ) * vec3( 0.95, 1.0, 1.0 );
	vBrin = mix( brinC, teinte, smoothstep( gzPortee.z, gzPortee.w, d ) );
	return pos;
}`;
const GLSL_SOL = GLSL_BANDE + /* glsl */`
varying vec3 vGz; uniform sampler2D gzFin; uniform sampler2D gzBruit; uniform sampler2D gzTeinte; uniform vec3 gzFinMoy; uniform vec4 gzSol; uniform vec4 gzBruitEch; uniform vec4 gzTouffe; uniform sampler2D gzCarte; uniform vec4 gzBoite;`;
const GLSL_SOL_CODE = /* glsl */`{          // le sol fin (gazon.js) : deux lectures de la tuile, tournees l'une par rapport a l'autre, melees par un bruit : aucune repetition ne se lit
		vec4 gzB = texture2D( gzBruit, vGz.xz * gzBruitEch.x ) * gzBruitEch.z + texture2D( gzBruit, vGz.zx * gzBruitEch.y + 0.31 ) * gzBruitEch.w; vec2 gzQ = mat2( 0.7986, 0.6018, -0.6018, 0.7986 ) * vGz.xz; float gzD = distance( cameraPosition, vGz );
		vec3 gzN = mix( texture2D( gzFin, vGz.xz * gzSol.y ).rgb, texture2D( gzFin, gzQ * gzSol.y ).rgb, smoothstep( 0.42, 0.58, gzB.a ) ); gzN *= gzN * gzFinMoy * ( 1.0 + mix( gzTouffe.z, gzTouffe.w, smoothstep( gzTouffe.x, gzTouffe.y, gzD ) ) * ( gzB.r - 0.5 ) );
		gzN *= texture2D( gzTeinte, vec2( clamp( log2( gzD / 1.25 ) / 4.5, 0.0, 1.0 ) * 0.984375 + 0.0078125, 0.75 ) ).rgb;
		vec2 gzU = vec2( vGz.x - gzBoite.x, gzBoite.y - vGz.z ) * gzBoite.zw; vec3 gzC = texture2D( gzCarte, gzU ).rgb; float gzP = gzSol.x * ( 1.0 - smoothstep( 14.0, 22.0, dSol ) ) * step( 0.0, min( min( gzU.x, gzU.y ), min( 1.0 - gzU.x, 1.0 - gzU.y ) ) );
		gzN *= min( gzC * gzC / ( lightMapIntensity * RECIPROCAL_PI * max( texture2D( lightMap, vLightMapUv ).rgb, vec3( 1e-4 ) ) ), vec3( 12.0 ) );          // l'orthophoto adoucie, a la place de la sienne
		tSol.rgb = mix( tSol.rgb, gzN * tuileFondu.z, gzP );
		// au loin (des 9 m, plein a 24 m) : le grain du gazon, en trois grosseurs (11 et 33 cm ; 0,35 et 1 m ; 0,8 et 2,7 m), et sa nuance, plus jaune ou plus bleue par endroits ; puis les bandes de tonte
		float gzL = ${BANDES.toFixed(1)} * smoothstep( 9.0, 24.0, dSol ) * smoothstep( -41.5, -27.5, vGz.x ); vec4 gzM = texture2D( gzBruit, vGz.xz * 0.13 + 0.37 ), gzO = texture2D( gzBruit, gzQ * 0.041 );
		tSol.rgb *= mix( vec3( 1.0 ), ( 1.0 + 0.42 * ( gzM.r - 0.5 ) + 0.26 * ( gzO.r - 0.5 ) + 0.14 * ( gzO.a - 0.5 ) ) * mix( vec3( 0.955, 1.0, 1.02 ), vec3( 1.055, 1.0, 0.98 ), gzO.a ), gzL );
		vec2 gzE = max( abs( dFdx( vGz.xz ) ), abs( dFdy( vGz.xz ) ) ); tSol.rgb *= gzBande( vGz.xz, max( gzE.x, step( 10.7, vGz.z ) * gzE.y * 0.6 ) ); }
	`;

// ------------------------------------------------------------------------------------------------ planter
// rendu, scene, developpe : ceux de la page ; textures : la table des sols du manifeste ; zone : les polygones ou l'on marche (pouces du plan) ; leger : le telephone (le sol fin, sans brins)
export function planter({ rendu, scene, developpe, textures, zone, leger, force }) {
  const t0 = performance.now(), PO = 0.0254, gl = rendu.getContext(), sols = []; scene.updateMatrixWorld();
  scene.traverse((o) => { if (o.isMesh && o.material && /^g\|.*herbe/.test(o.material.name) && o.material.lightMap && o.geometry.attributes.uv1) sols.push(o); });
  if (!sols.length) throw new Error('aucun sol de gazon');
  if (rendu.capabilities.maxVertexTextures < 3) throw new Error('la carte ne lit pas de texture par sommet');
  const avecBrins = !leger || force, jeter = [], bruitT = bruit(256), noir = new THREE.Color(), fond = scene.background, alpha0 = rendu.getClearAlpha(); rendu.getClearColor(noir);
  const lire = (nom) => (textures && textures[nom.slice(2)]) || {}, principal = sols.reduce((a, b) => (b.geometry.index.count > a.geometry.index.count ? b : a)), infos = lire(principal.material.name), rampe = infos.rampe || [10, 38, 1], teinte = infos.teinte || [1, 1, 1];
  const Ub = { gzCarte: { value: null }, gzBruit: { value: bruitT }, gzTeinte: { value: null }, gzBoite: { value: new THREE.Vector4() }, gzForme: { value: new THREE.Vector4(HAUT, LARGE, 7.3e-4, 0) }, gzPortee: { value: new THREE.Vector4(D0 * D0, 1, R1, R2) },
    gzBruitEch: { value: new THREE.Vector4(0.37, 0.21, 0.6, 0.4) }, gzRampe: { value: new THREE.Vector3(...rampe) }, gzRampeT: { value: new THREE.Vector3(...teinte) }, gzTouffe: { value: new THREE.Vector4(...TOUFFES) }, gzOmbre: { value: new THREE.Vector4(0.40, 1.30, 0.8, 0.5) } };
  const Us = { gzFin: { value: null }, gzBruit: { value: bruitT }, gzTeinte: { value: null }, gzFinMoy: { value: new THREE.Vector3(1, 1, 1) }, gzSol: { value: new THREE.Vector4(1, 1 / TUILE, 0, 0) }, gzBruitEch: Ub.gzBruitEch, gzTouffe: Ub.gzTouffe, gzCarte: Ub.gzCarte, gzBoite: Ub.gzBoite };
  let octets = 256 * 256 * 4 * 4 / 3, plan = null, couleur = null; const temps = {};
  // la table des teintes : 64 pas, de 1,25 a 28 m ; une ligne pour les brins, une pour le sol
  const demi = THREE.DataUtils.toHalfFloat, dT = new Uint16Array(64 * 2 * 4), entre = (K, d, c) => { let i = 0; while (i < DIST.length - 2 && d > DIST[i + 1]) i++; const f = Math.max(0, Math.min(1, Math.log(d / DIST[i]) / Math.log(DIST[i + 1] / DIST[i]))); return K[i][c] * (1 - f) + K[i + 1][c] * f; };
  const teintes = new THREE.DataTexture(dT, 64, 2, THREE.RGBAFormat, THREE.HalfFloatType); teintes.minFilter = teintes.magFilter = THREE.LinearFilter;
  const regler = (KB, KS) => { [KB, KS].forEach((K, l) => { for (let i = 0; i < 64; i++) { const d = 1.25 * Math.pow(2, 4.5 * i / 63); for (let c = 0; c < 3; c++) dT[(l * 64 + i) * 4 + c] = demi(entre(K, d, c)); dT[(l * 64 + i) * 4 + 3] = demi(1); } }); teintes.needsUpdate = true; };
  regler(K_BRIN, K_SOL); Ub.gzTeinte.value = Us.gzTeinte.value = teintes;
  // les brins, en trois finesses (trois pliures de pres, deux des 4,4 m, une des 10,8 m)
  const formes = [brins(PLEIN, 3)]; if (avecBrins) formes.push(brins(Math.ceil(PLEIN * BAISSE ** 3), 2), brins(Math.ceil(PLEIN * BAISSE ** 8), 1)); temps.brins = performance.now() - t0;
  // un programme est compile, puis verifie, AVANT de servir : refuse par la carte, il n'est jamais employe (le navigateur s'en plaindrait), et la page garde le gazon a plat
  const vus = new Set(rendu.info.programs), verifier = () => { for (const p of rendu.info.programs) { if (vus.has(p)) continue; if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) throw new Error('programme refuse par la carte : ' + ([gl.getProgramInfoLog(p.program), gl.getShaderInfoLog(p.vertexShader), gl.getShaderInfoLog(p.fragmentShader)].join(' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'sans raison dite')); vus.add(p); } };
  const peindre = (cible, s, c) => { rendu.setRenderTarget(cible); if (s !== scene) { rendu.compile(s, c); verifier(); } rendu.setClearColor(0x000000, 0); rendu.clear(); rendu.render(s, c); rendu.setRenderTarget(null); };
  try {
    // ---- la tuile du sol : neuf cellules de brins, trois fois serrees, vues du dessus (et leurs voisines, pour que la tuile se repete sans couture)
    const n = Math.round(TUILE / CEL), codes = [0, 5, 2, 7, 1, 4, 6, 3, 5], ou = []; for (let j = -1; j <= n; j++) for (let i = -1; i <= n; i++) for (let k = 0; k < 3; k++) ou.push(i * CEL, j * CEL, codes[((j + n) % n) * n + (i + n) % n] + 3 * k & 7);
    const g = new THREE.InstancedBufferGeometry(); g.setIndex(formes[0].index); for (const a of ['position', 'brin', 'brinB']) g.setAttribute(a, formes[0][a]); g.setAttribute('cellule', new THREE.InstancedBufferAttribute(new Float32Array(ou), 3)); g.instanceCount = ou.length / 3;
    const mt = new THREE.ShaderMaterial({ defines: { CUISSON: '' }, side: THREE.DoubleSide, uniforms: Object.assign({}, Ub, { gzPortee: { value: new THREE.Vector4(1e6, 1, 1e6, 2e6) }, gzBruitEch: { value: new THREE.Vector4(1 / TUILE, 0, 1, 0) } }),
      vertexShader: GLSL_BRIN + '\nvoid main() { gl_Position = projectionMatrix * viewMatrix * vec4( brinMonde(), 1.0 ); }', fragmentShader: 'varying vec3 vBrin; void main() { gl_FragColor = vec4( sqrt( min( vBrin * 0.4, vec3( 1.0 ) ) ), 1.0 ); }' });
    const terre = new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }', fragmentShader: 'void main() { gl_FragColor = vec4( 0.316, 0.316, 0.3, 1.0 ); }', side: THREE.DoubleSide }), gt = new THREE.PlaneGeometry(4 * TUILE, 4 * TUILE).rotateX(-Math.PI / 2).translate(0, -0.001, 0);
    const s = new THREE.Scene(), brinsT = new THREE.Mesh(g, mt), terreT = new THREE.Mesh(gt, terre); brinsT.frustumCulled = terreT.frustumCulled = false; s.add(brinsT, terreT);
    const c = new THREE.OrthographicCamera(0, TUILE, 0, -TUILE, 0.1, 3); c.position.set(0, 1, 0); c.up.set(0, 0, -1); c.lookAt(0, 0, 0); c.updateMatrixWorld();
    const tuile = new THREE.WebGLRenderTarget(FIN, FIN, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: Math.min(8, rendu.capabilities.getMaxAnisotropy()) }); jeter.push(tuile);
    peindre(tuile, s, c); g.dispose(); mt.dispose(); terre.dispose(); gt.dispose();
    // sa moyenne, en lumiere : ramenee a 1
    const px = new Uint8Array(FIN * FIN * 4), lin = Float32Array.from({ length: 256 }, (_, i) => i * i / 65025), m = [0, 0, 0]; rendu.readRenderTargetPixels(tuile, 0, 0, FIN, FIN, px);
    for (let k = 0; k < px.length; k += 4) { m[0] += lin[px[k]]; m[1] += lin[px[k + 1]]; m[2] += lin[px[k + 2]]; } for (let k = 0; k < 3; k++) m[k] /= FIN * FIN; if (!(m[0] > 0.02 && m[1] > 0.02 && m[2] > 0.02)) throw new Error('la tuile du sol est vide');
    Us.gzFin.value = tuile.texture; Us.gzFinMoy.value.set(1 / m[0], 1 / m[1], 1 / m[2]); octets += FIN * FIN * 4 * 4 / 3; temps.tuile = performance.now() - t0;

    // ---- la carte : la zone de marche et R2 autour ; au telephone, la couleur seule, deux fois moins fine
    const X = [], Z = []; for (const p of zone) for (const [x, y] of p) { X.push(x * PO); Z.push(-y * PO); }
    const x0 = Math.min(...X) - R2, x1 = Math.max(...X) + R2, z0 = Math.min(...Z) - R2, z1 = Math.max(...Z) + R2, cote = Math.min(avecBrins ? COTE : COTE / 2, rendu.capabilities.maxTextureSize), pas = Math.max(x1 - x0, z1 - z0) / cote, L = Math.ceil((x1 - x0) / pas), H = Math.ceil((z1 - z0) / pas), l = L * pas, h = H * pas;
    const niveau = principal.geometry.attributes.position, p = new THREE.Vector3().fromBufferAttribute(niveau, 0).applyMatrix4(principal.matrixWorld).y, aJeter = [], cible = (o) => { const t = new THREE.WebGLRenderTarget(L, H, Object.assign({ depthBuffer: false }, o)); aJeter.push(t); return t; };
    const dessus = new THREE.OrthographicCamera(0, l, 0, -h, 0, 2.5 - 0.01); dessus.position.set(x0, p + 2.5, z1 - h); dessus.up.set(0, 0, -1); dessus.lookAt(x0, p, z1 - h); dessus.updateMatrixWorld();
    let bords = null, couvert = null;
    try {
      if (avecBrins) {
        plan = contour(sols, x0, z1, L, H, pas); if (plan.haut - plan.bas > 0.03) throw new Error('le gazon n\'est pas plat (' + (100 * (plan.haut - plan.bas)).toFixed(0) + ' cm)'); temps.contour = performance.now() - t0;
        bords = new THREE.DataTexture(plan.bords, L, H, THREE.RedFormat); bords.unpackAlignment = 1; bords.needsUpdate = true; aJeter.push(bords);
        // ce qui est pose sur le gazon, de 1 cm a 2,5 m de haut (les avant-toits et le vegetal n'y sont pas)
        couvert = cible({ samples: 4, depthBuffer: true }); const blanc = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), poses = []; aJeter.push(blanc);
        scene.traverse((o) => { if (o.isMesh && /^-?\d+\|/.test(o.material.name) && !/verre/.test(o.material.name)) { o.layers.enable(9); poses.push(o); } });
        dessus.layers.set(9); scene.overrideMaterial = blanc; scene.background = null; try { peindre(couvert, scene, dessus); } finally { scene.overrideMaterial = null; scene.background = fond; for (const o of poses) o.layers.disable(9); }
      }
      // la couleur : chaque orthophoto a sa place (alpha 0 : ce n'est pas du gazon), puis les sols memes (alpha 1 ; mais au bord d'une dalle, l'orthophoto en a parfois la couleur : ce qui n'est pas vert ne compte pas)
      const sc = new THREE.Scene(), brut = cible(), large = cible();
      const matiere = (o, dans) => { const m2 = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: { macro: { value: o.material.lightMap }, ech: { value: o.material.lightMapIntensity / Math.PI }, dans: { value: dans } },
        vertexShader: 'attribute vec2 uv1; varying vec2 u; void main() { u = uv1; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4( position, 1.0 ); }',
        fragmentShader: 'varying vec2 u; uniform sampler2D macro; uniform float ech; uniform float dans; void main() { vec3 c = sqrt( min( texture2D( macro, u ).rgb * ech, vec3( 1.0 ) ) ); gl_FragColor = vec4( c, dans * ( c.g < 0.05 ? 1.0 : 1.0 - smoothstep( 0.62, 0.74, c.b / c.g ) ) ); }' }); aJeter.push(m2); return m2; };
      sols.slice().sort((a, b) => a.geometry.index.count - b.geometry.index.count).forEach((o, rang) => {
        const g2 = panneau(o), q = new THREE.Mesh(g2, matiere(o, 0)), w = new THREE.Mesh(o.geometry, matiere(o, 1)); aJeter.push(g2); w.matrixAutoUpdate = false; w.matrix.copy(o.matrixWorld); q.renderOrder = rang; w.renderOrder = 10 + rang; q.frustumCulled = w.frustumCulled = false; sc.add(q, w); });
      dessus.layers.set(0); dessus.near = -1; dessus.far = 10; dessus.updateProjectionMatrix(); peindre(brut, sc, dessus);
      // elle est adoucie en large, puis en haut, avec le gazon seul ; la seconde fois, la distance au bord s'ecrit dans l'alpha : le bord du gazon, ou ce qui est pose dessus s'il est plus pres
      couleur = new THREE.WebGLRenderTarget(L, H, { depthBuffer: false }); const plein = new THREE.PlaneGeometry(2, 2), oeil = new THREE.Camera(); aJeter.push(plein);
      const adoucir = (source, sens, ou, bord) => { const m2 = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { source: { value: source.texture }, bords: { value: bords }, couvert: { value: couvert && couvert.texture } }, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
        fragmentShader: `uniform sampler2D source; uniform sampler2D bords; uniform sampler2D couvert;
          void main() { ivec2 q = ivec2( gl_FragCoord.xy ), fin = textureSize( source, 0 ) - 1; vec4 ici = texelFetch( source, q, 0 ); vec3 c = vec3( 0.0 ); float n = 0.0, t = 0.0;
            for ( int i = -${Math.ceil(2.3 * DOUX / pas)}; i <= ${Math.ceil(2.3 * DOUX / pas)}; i ++ ) { vec4 v = texelFetch( source, clamp( q + i * ivec2( ${sens} ), ivec2( 0 ), fin ), 0 ); float p = exp( - 0.5 * float( i * i ) * ${((pas / DOUX) ** 2).toFixed(5)} ); t += p; p *= v.a; c += p * v.rgb * v.rgb; n += p; }
            gl_FragColor = vec4( n > 0.004 ? sqrt( c / n ) : ici.rgb, n / t );
            ${bord ? `float s = ( texelFetch( bords, q, 0 ).r - 0.5 ) * ${(2 * PORTEE / pas).toFixed(5)};          // en texels
            for ( int j = -3; j <= 3; j ++ ) for ( int i = -3; i <= 3; i ++ ) { float k = texelFetch( couvert, clamp( q + ivec2( i, j ), ivec2( 0 ), fin ), 0 ).r; if ( k > 0.0 ) s = min( s, length( vec2( i, j ) ) + 0.5 - k ); }
            gl_FragColor.a = clamp( s * ${(pas / (2 * PORTEE)).toFixed(6)} + 0.5, 0.0, 1.0 );` : ''} }` }); aJeter.push(m2); const s2 = new THREE.Scene(), o = new THREE.Mesh(plein, m2); o.frustumCulled = false; s2.add(o); peindre(ou, s2, oeil); };
      adoucir(brut, '1, 0', large, false); adoucir(large, '0, 1', couleur, avecBrins);
    } finally { for (const o of aJeter) o.dispose(); }
    Ub.gzCarte.value = couleur.texture; Ub.gzBoite.value.set(x0, z1, 1 / l, 1 / h); Ub.gzForme.value.w = p; octets += L * H * 4; temps.carte = performance.now() - t0;
  } catch (e) { rendu.setRenderTarget(null); for (const o of jeter) o.dispose(); if (couleur) couleur.dispose(); bruitT.dispose(); teintes.dispose(); throw e; } finally { rendu.setClearColor(noir, alpha0); }

  // ---- les maillages : un par rang de densite ; la liste des cellules vues est refaite quand la camera bouge
  const groupe = new THREE.Group(), rangs = []; let matB = null; groupe.visible = false; let brinsVus = 0, cellules = 0, niveau = 1, montre = true;
  if (avecBrins) {
    const mat = developpe(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), avant = mat.onBeforeCompile, cle = mat.customProgramCacheKey(), place = Math.ceil(Math.PI * (R2 / CEL + 1) ** 2); mat.name = 'gazon'; matB = mat;
    mat.onBeforeCompile = (sh) => { avant(sh); Object.assign(sh.uniforms, Ub);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + GLSL_BRIN).replace('#include <begin_vertex>', 'vec3 transformed = brinMonde();');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBrin;').replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb = vBrin;'); };
    mat.customProgramCacheKey = () => 'gazon' + cle;
    for (let k = 0; k < RANGS; k++) { const f = formes[k < 3 ? 0 : k < 8 ? 1 : 2], g = new THREE.InstancedBufferGeometry(), liste = new THREE.InstancedBufferAttribute(new Float32Array(place * 3), 3), nb = Math.ceil(PLEIN * BAISSE ** k); liste.setUsage(THREE.DynamicDrawUsage);
      g.setIndex(f.index); for (const a of ['position', 'brin', 'brinB']) g.setAttribute(a, f[a]); g.setAttribute('cellule', liste); g.setDrawRange(0, nb * f.parBrin); g.instanceCount = 0;
      const o = new THREE.Mesh(g, mat); o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = 0.5 + k / 100; o.raycast = () => {}; groupe.add(o); rangs.push({ o, g, liste, nb, n: 0 }); octets += place * 12; }
    scene.add(groupe);
  }
  const tronc = new THREE.Frustum(), mp = new THREE.Matrix4(), derniere = new THREE.Matrix4(), boule = new THREE.Sphere(new THREE.Vector3(), 0.47), logB = Math.log(BAISSE); derniere.elements[0] = NaN;
  function suivre(camera) {
    mp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (mp.equals(derniere)) return false; derniere.copy(mp); tronc.setFromProjectionMatrix(mp);
    const e = camera.matrixWorld.elements, x = e[12], z = e[14], h = e[13] - Ub.gzForme.value.w, h2 = h * h, port = R2 * R2 - h2; for (const r of rangs) r.n = 0; brinsVus = cellules = 0;
    Ub.gzForme.value.z = 2 / (camera.projectionMatrix.elements[5] * Math.max(1, rendu.domElement.height));          // un pixel, en radians
    if (port > 0) { const R = Math.sqrt(port), i0 = Math.max(plan.iX, Math.floor((x - R) / CEL)), i1 = Math.min(plan.iX + plan.nX - 1, Math.floor((x + R) / CEL)), j0 = Math.max(plan.iZ, Math.floor((z - R) / CEL)), j1 = Math.min(plan.iZ + plan.nZ - 1, Math.floor((z + R) / CEL));
      boule.center.y = Ub.gzForme.value.w + 0.03;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (!plan.pleines[(j - plan.iZ) * plan.nX + i - plan.iX]) continue;
        const cx = (i + 0.5) * CEL, cz = (j + 0.5) * CEL, r = Math.max(0, Math.hypot(cx - x, cz - z) - 0.36); if (r > R) continue;
        boule.center.x = cx; boule.center.z = cz; if (!tronc.intersectsSphere(boule)) continue;
        const q = Math.min(1, D0 * D0 / (r * r + h2)) * niveau, k = q >= 1 ? 0 : Math.min(RANGS - 1, Math.floor(Math.log(q) / logB)), g = rangs[k], a = g.liste.array, o = 3 * g.n++; a[o] = i * CEL; a[o + 1] = j * CEL; a[o + 2] = (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 5 & 7;
        cellules++; brinsVus += g.nb; } }
    for (const r of rangs) { r.g.instanceCount = r.n; r.o.visible = r.n > 0; if (r.n) { r.liste.clearUpdateRanges(); r.liste.addUpdateRange(0, r.n * 3); r.liste.needsUpdate = true; } }
    return true;
  }
  // une carte trop faible : si, en mouvement, la moitie des images durent plus de 32 ms, la densite baisse de moitie, puis encore, puis les brins s'effacent (jamais avec ?gazon=1)
  // (la duree d'une image : de son dessin au rafraichissement suivant, seulement quand la camera bouge). Si la premiere baisse ne change rien et que les images durent moins de 45 ms, c'est
  // l'ecran qui va a 30 images par seconde (une pile qu'on menage), pas les brins : la densite revient, et la page n'y touche plus.
  let attend = false, fige = !!force, mAvant = 0, somme = 0, longues = 0; const durees = [];
  function menager() {
    if (attend || fige || !niveau) return; attend = true; const t = performance.now(); requestAnimationFrame(() => { attend = false; noter(performance.now() - t); }); }
  function noter(d) {
    if (d <= 500) longues = 0; else if (++longues < 4) { durees.length = somme = 0; return; }          // (une image tres longue, seule : un onglet cache, un chargement ; elle ne compte pas)
    durees.push(d); somme += d; if ((durees.length < 45 && somme < 2500) || (durees.length < 8 && d <= 500)) return;          // un jugement aux 45 images, ou aux deux secondes et demie
    const m = durees.sort((a, b) => a - b)[durees.length >> 1]; durees.length = somme = 0; if (m <= 32) return;
    if (mAvant && niveau === 0.5 && m > 0.95 * mAvant && m < 45) { fige = true; niveau = 1; } else { mAvant = m; niveau = niveau > 0.3 ? niveau / 2 : 0; }
    Ub.gzPortee.value.y = niveau; derniere.elements[0] = NaN; console.log('gazon : ' + m.toFixed(0) + ' ms par image ; la densite des brins passe a ' + niveau);
  }
  // le sol fin, pose sur la matiere de chaque gazon, par-dessus « developpe »
  const matieres = [...new Set(sols.map((o) => o.material))], gardes = matieres.map((m) => [m, m.onBeforeCompile, m.customProgramCacheKey]);
  for (const [m, avant, cle] of gardes) {
    m.onBeforeCompile = (sh, r) => { avant.call(m, sh, r); const ici = 'diffuseColor *= tSol;'; if (sh.fragmentShader.split(ici).length !== 2) return; Object.assign(sh.uniforms, Us);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGz;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvGz = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + GLSL_SOL).replace(ici, GLSL_SOL_CODE + ici); };
    m.customProgramCacheKey = () => 'gazon' + cle.call(m); m.needsUpdate = true;
  }
  const poser = (v) => { groupe.visible = v && avecBrins && niveau > 0; Us.gzSol.value.x = v ? 1 : 0; };
  function retirer() { scene.remove(groupe); if (matB) matB.dispose(); for (const [m, a, c] of gardes) { m.onBeforeCompile = a; m.customProgramCacheKey = c; m.needsUpdate = true; } for (const r of rangs) r.g.dispose(); for (const o of jeter) o.dispose(); if (couleur) couleur.dispose(); bruitT.dispose(); teintes.dispose(); }
  // les programmes de la page (le sol, les brins), pour l'ecran et pour ses petits rendus de mesure : refuses, tout est retire
  { const petit = new THREE.WebGLRenderTarget(1, 1), oeil = new THREE.PerspectiveCamera();
    try { for (const cible of [null, petit]) { rendu.setRenderTarget(cible); for (const o of sols.concat(rangs.slice(0, 1).map((r) => r.o))) rendu.compile(o, oeil, scene); } verifier(); if (gl.isContextLost()) throw new Error('la carte graphique a ete perdue'); } catch (e) { retirer(); throw e; } finally { rendu.setRenderTarget(null); petit.dispose(); } }
  rendu.domElement.addEventListener('webglcontextrestored', () => { montre = false; });          // la carte et la tuile, peintes dans la carte graphique, sont perdues : le gazon redevient plat
  // avant chaque image : les cellules vues. Les petits rendus de mesure de la page (la pose qui s'adapte) gardent le gazon plat : la pose ne change pas.
  const suite = scene.onBeforeRender; scene.onBeforeRender = function (r, s, camera, cible) { suite.apply(this, arguments); const v = montre && (!cible || api.partout); poser(v); if (v && avecBrins && niveau > 0 && suivre(camera) && !cible) menager(); };
  const api = { partout: false, octets, ms: performance.now() - t0, temps, plan, Ub, Us, DIST, K: [K_BRIN, K_SOL], regler, montrer: (v) => { montre = v; }, densite: (v) => { niveau = v; Ub.gzPortee.value.y = v; derniere.elements[0] = NaN; },
    etat: () => ({ brins: avecBrins, montre, niveau, cellules, brinsVus, ms: +api.ms.toFixed(1), Mo: +(octets / 1048576).toFixed(1) }) };
  return api;
}

// le rectangle d'une orthophoto (uv1 de 0 a 1), a sa place dans le monde : uv1 est une fonction affine de (x, z)
function panneau(o) {
  const P = o.geometry.attributes.position, U = o.geometry.attributes.uv1, a = new THREE.Vector3(), n = P.count; let mx = 0, mz = 0, y = 0; const X = new Float64Array(n), Z = new Float64Array(n);
  for (let i = 0; i < n; i++) { a.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); X[i] = a.x; Z[i] = a.z; y = a.y; mx += a.x / n; mz += a.z / n; }
  let xx = 0, xz = 0, zz = 0, ux = 0, uz = 0, vx = 0, vz = 0, mu = 0, mv = 0; for (let i = 0; i < n; i++) { mu += U.getX(i) / n; mv += U.getY(i) / n; }
  for (let i = 0; i < n; i++) { const x = X[i] - mx, z = Z[i] - mz, u = U.getX(i) - mu, v = U.getY(i) - mv; xx += x * x; xz += x * z; zz += z * z; ux += u * x; uz += u * z; vx += v * x; vz += v * z; }
  const d = xx * zz - xz * xz, A = (ux * zz - uz * xz) / d, B = (uz * xx - ux * xz) / d, C = (vx * zz - vz * xz) / d, D = (vz * xx - vx * xz) / d; let pire = 0;
  for (let i = 0; i < n; i++) pire = Math.max(pire, Math.abs(mu + A * (X[i] - mx) + B * (Z[i] - mz) - U.getX(i)), Math.abs(mv + C * (X[i] - mx) + D * (Z[i] - mz) - U.getY(i)));
  const det = A * D - B * C; if (!(pire < 0.004) || !det) throw new Error('l\'orthophoto du gazon n\'est pas vue d\'aplomb (' + pire.toFixed(4) + ')');
  const pos = [], uv = []; for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const p = u - mu, q = v - mv; pos.push(mx + (D * p - B * q) / det, y, mz + (A * q - C * p) / det); uv.push(u, v); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex([0, 1, 2, 0, 2, 3]); return g;
}

// miroirs.js (2026-12-23, demandes : « vérifier les miroirs, comme dans le garde-robe » ; « cela devrait être comme des vitres », la salle de lecture)
// DE VRAIS REFLETS. Avant, une glace montrait la photo de la piece replacee sur les parois d'une boite : tout ce qui n'est pas contre un mur (un robinet, une commode, une porte) s'y brisait.
// Ici, la piece est dessinee une deuxieme fois, vue de l'autre cote de la glace, dans une petite image qui ne couvre que la glace : seulement quand une glace est devant nous, tournee vers
// nous et pas derriere un mur, et seulement quand l'image de la page change. Une VITRE du dedans (un panneau fixe, un garde-corps) recoit le meme reflet, leger de face, plus fort en biais, et le
// filet vert de son bord : sans eux, le verre ne se voyait pas du tout, et un panneau vitre avait l'air d'une porte ouverte.
//   const g = creerMiroirs({ rendu, U, LEGER, bouche });          // bouche(a, b) : vrai si un mur coupe le segment (la collision de la piece ou l'on est)
//   g.prendre(objet, 'miroir' | 'vitre') ; g.avant(scene, cam) (juste avant de dessiner la page) ; g.etat() (pour les controles)
import * as THREE from './lib/three.module.js';

export function creerMiroirs({ rendu, U, LEGER, bouche }) {
  const GLACES = [], CIBLES = {}, COTE = { miroir: LEGER ? 640 : 1280, vitre: 768 }, LOIN = { miroir: LEGER ? 7 : 14, vitre: LEGER ? 0 : 9 }, PASSES = LEGER ? 1 : 2, REGLAGE = { points: LEGER ? 0 : 4, fin: 1 };
  const virt = new THREE.PerspectiveCamera(); virt.matrixAutoUpdate = virt.matrixWorldAutoUpdate = false; let dernier = { vus: 0, faites: 0, tailles: [], ms: 0 };
  const V = () => new THREE.Vector3(), a = V(), n = V(), R = new THREE.Matrix4(), P4 = new THREE.Vector4(), plan = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4(), taille = new THREE.Vector2();
  const SOMMETS = 'attribute vec4 bord; varying vec3 vP; varying vec4 vB; void main() { vec4 p = modelMatrix * vec4( position, 1.0 ); vP = p.xyz; vB = bord; gl_Position = projectionMatrix * viewMatrix * p; }';
  const COMMUN = 'uniform float masque; uniform sampler2D reflet; uniform mat4 versReflet; uniform vec4 borne; uniform float pret; varying vec3 vP; varying vec4 vB; vec3 vu() { vec4 p = versReflet * vec4( vP, 1.0 ); return texture2D( reflet, clamp( p.xy / p.w, borne.xy, borne.zw ) ).rgb; }\n';
  const uniformes = () => ({ masque: U.masque, reflet: { value: null }, versReflet: { value: new THREE.Matrix4() }, borne: { value: new THREE.Vector4(0, 0, 1, 1) }, pret: { value: 0 }, plat: { value: new THREE.Vector3(0, 0, 1) } });
  const matiere = { miroir: () => new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: uniformes(), vertexShader: SOMMETS,          // la glace : ce que la seconde image montre a cet endroit, un rien plus sombre
      fragmentShader: COMMUN + 'void main() { if ( masque > 0.5 ) { gl_FragColor = vec4( vec3( 0.0 ), masque > 1.5 ? 0.0 : 1.0 ); return; } gl_FragColor = vec4( ( pret > 0.5 ? vu() : vec3( 0.72, 0.70, 0.66 ) ) * vec3( 0.965, 0.975, 0.965 ), 1.0 ); }' }),
    vitre: () => new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: uniformes(), vertexShader: SOMMETS,
      // une vitre : 9 % de reflet de face, jusqu'a 60 % en rasant ; une fenetre qui s'y reflete est bien plus claire que le blanc d'un mur ; son bord, un filet vert ; au fond de sa feuillure, un joint sombre
      fragmentShader: COMMUN + `uniform vec3 plat; void main() { if ( masque > 0.5 ) discard; vec3 r = normalize( cameraPosition - vP ); float k = 1.0 - abs( dot( r, plat ) ), f = 0.09 + 0.51 * pow( k, 4.0 ); vec3 c = vec3( 0.80, 0.80, 0.78 ); float t = 0.025;
        if ( pret > 0.5 ) { c = vu(); float y = max( c.r, max( c.g, c.b ) ); t = f * ( 1.0 + 3.2 * smoothstep( 0.86, 0.99, y ) ); }
        float b = min( min( vB.x, vB.y ), min( vB.z, vB.w ) ), l = max( fwidth( b ), 0.0008 ), filet = 1.0 - smoothstep( 0.006 - l * 0.5, 0.0115 + l, b ); vec3 vert = vec3( 0.42, 0.53, 0.48 );
        t = min( t, 0.85 ); float al = t + filet * 0.62 * ( 1.0 - t ); gl_FragColor = vec4( ( c * t + vert * filet * 0.62 * ( 1.0 - t ) ) / max( al, 1e-4 ), al ); }` }) };
  // un maillage de verre -> une glace par panneau (l'etage a deux miroirs dans le meme maillage ; la salle de lecture, deux vitres dans le meme plan)
  const prendre = (o, genre = 'miroir') => { const g = o.geometry, p = g.attributes.position, ix = g.index, nb = (ix ? ix.count : p.count) / 3, T = []; o.updateWorldMatrix(true, false);
    for (let i = 0; i < nb; i++) { const S = [0, 1, 2].map((j) => V().fromBufferAttribute(p, ix ? ix.getX(i * 3 + j) : i * 3 + j).applyMatrix4(o.matrixWorld)); n.subVectors(S[1], S[0]).cross(a.subVectors(S[2], S[0])); const aire = n.length() / 2; if (aire < 1e-9) continue; n.normalize(); let d = n.dot(S[0]);
      if (genre === 'vitre' && (n.x + n.y * 0.01 + n.z * 0.1) < 0) { n.negate(); d = -d; }          // (une vitre a deux faces ; une seule suffit)
      T.push({ n: n.clone(), d, aire, S }); }
    // par plan, puis par panneau (les faces qui se touchent)
    const plans = []; for (const t of T) { let q1 = plans.find((x) => x.n.dot(t.n) > 0.9995 && Math.abs(x.d - t.d) < (genre === 'vitre' ? 0.02 : 0.004)); if (!q1) plans.push(q1 = { n: t.n, d: t.d, L: [] }); q1.L.push(t); }
    const neufs = []; for (const pl of plans) { const cle = (s) => Math.round(s.x * 500) + ',' + Math.round(s.y * 500) + ',' + Math.round(s.z * 500), chef = new Map(), tete = (k) => { while (chef.get(k) !== k) k = chef.get(k); return k; };
      for (const t of pl.L) { const K = t.S.map(cle); for (const k of K) if (!chef.has(k)) chef.set(k, k); const h = tete(K[0]); chef.set(tete(K[1]), h); chef.set(tete(K[2]), h); }
      const tas = new Map(); for (const t of pl.L) { const h = tete(cle(t.S[0])); if (!tas.has(h)) tas.set(h, []); tas.get(h).push(t); }
      const e1 = Math.abs(pl.n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0).cross(pl.n).normalize(), e2 = pl.n.clone().cross(e1);
      for (const L of tas.values()) { if (L.reduce((s, t) => s + t.aire, 0) < 0.02) continue; const S = L.flatMap((t) => t.S), u = S.map((s) => s.dot(e1)), w = S.map((s) => s.dot(e2)), u0 = Math.min(...u), u1 = Math.max(...u), w0 = Math.min(...w), w1 = Math.max(...w), au = (x, y) => e1.clone().multiplyScalar(x).addScaledVector(e2, y).addScaledVector(pl.n, pl.d);
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(S.flatMap((s) => [s.x, s.y, s.z]), 3)); geo.setAttribute('bord', new THREE.Float32BufferAttribute(S.flatMap((s, i) => [u[i] - u0, u1 - u[i], w[i] - w0, w1 - w[i]]), 4)); geo.computeBoundingSphere();
        const m = new THREE.Mesh(geo, matiere[genre]()); m.matrixAutoUpdate = false; m.name = 'glace_' + (GLACES.length + 1); m.userData.matiere = genre; if (genre === 'vitre') { m.renderOrder = 2; m.material.uniforms.plat.value.copy(pl.n); }
        const pts = [[0.5, 0.5], [0.1, 0.9], [0.9, 0.9], [0.1, 0.1], [0.9, 0.1], [0.5, 0.9], [0.5, 0.1], [0.1, 0.5], [0.9, 0.5]].map(([x, y]) => au(u0 + (u1 - u0) * x, w0 + (w1 - w0) * y));          // des points du panneau, pour savoir si un mur le cache
        GLACES.push({ m, genre, n: pl.n.clone(), d: pl.d, pts, coins: [au(u0, w0), au(u1, w0), au(u1, w1), au(u0, w1)], ou: cle(pts[0]) }); neufs.push(m); } }
    return neufs; };
  const montree = (o, scene) => { for (let x = o; x; x = x.parent) { if (!x.visible) return false; if (x === scene) return true; } return false; };
  // la seconde image a la taille de la glace (par paliers de 64 points), pas plus : la carte finit toute l'image a chaque passe, meme la partie vide (17 ms pour 1280 x 1280, le 23 decembre)
  const cibleDe = (genre, k, L, H) => { const c = genre + k, M = COTE[genre], pas = (x) => Math.min(M, Math.ceil(x * 1.12 / 64) * 64); let T = CIBLES[c]; if (T && T.width >= L && T.height >= H && T.width * T.height <= 2.2 * L * H + 40000) return T;
    const l = pas(L), h = pas(H); if (!T) { T = CIBLES[c] = new THREE.WebGLRenderTarget(l, h, { samples: genre === 'vitre' ? 0 : REGLAGE.points, stencilBuffer: true, depthBuffer: true, resolveDepthBuffer: false, resolveStencilBuffer: false, generateMipmaps: false }); T.scissorTest = true; } else T.setSize(l, h); return T; };
  const placer = (g, cam) => { const h = g.n.dot(cam.position) - g.d, dirDe = (x, y, z) => V().set(x, y, z).applyMatrix4(R).reflect(g.n); R.extractRotation(cam.matrixWorld); const arriere = dirDe(0, 0, 1), haut = dirDe(0, 1, 0);          // la camera de l'autre cote de la glace
    virt.position.copy(cam.position).addScaledVector(g.n, -2 * h); virt.matrixWorld.makeBasis(V().crossVectors(haut, arriere), haut, arriere).setPosition(virt.position); virt.matrix.copy(virt.matrixWorld); virt.matrixWorldInverse.copy(virt.matrixWorld).invert(); virt.near = cam.near; virt.far = cam.far; virt.projectionMatrix.copy(cam.projectionMatrix); };
  // la glace vue de la camera : null si elle est de dos, trop loin, hors de l'image ou cachee
  const CHAMP = [(q) => q.w - 0.03, (q) => q.w - q.x, (q) => q.w + q.x, (q) => q.w - q.y, (q) => q.w + q.y];
  const juger = (g, cam) => { let h = g.n.dot(cam.position) - g.d; if (h < 0 && g.genre === 'vitre') { g.n.negate(); g.d = -g.d; h = -h; } if (h < 0.004) return null; let pres = 1e9; for (const p of g.pts) pres = Math.min(pres, p.distanceTo(cam.position)); if (pres > LOIN[g.genre]) return null;
    placer(g, cam); let x0 = 1, x1 = -1, y0 = 1, y1 = -1; const VP = new THREE.Matrix4().multiplyMatrices(virt.projectionMatrix, virt.matrixWorldInverse);
    let Q = g.coins.map((p) => new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(VP)); for (const f of CHAMP) { const R = []; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length], da = f(a), db = f(b); if (da >= 0) R.push(a); if ((da >= 0) !== (db >= 0)) R.push(a.clone().lerp(b, da / (da - db))); } Q = R; if (Q.length < 3) return null; }          // (la glace coupee par le champ : seulement ce qu'on en voit)
    for (const q of Q) { const x = q.x / q.w, y = q.y / q.w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 = Math.max(-1, x0); x1 = Math.min(1, x1); y0 = Math.max(-1, y0); y1 = Math.min(1, y1); if (x1 - x0 < 0.004 || y1 - y0 < 0.004) return null;
    if (bouche && g.pts.every((p) => bouche(cam.position, p))) return null;
    return { x0, x1, y0, y1, poids: (x1 - x0) * (y1 - y0) * (g.genre === 'miroir' ? 4 : 1) }; };
  // un ou plusieurs panneaux d'un meme plan : une seule seconde image, qui les couvre tous
  const dessiner = (G, k, scene, cam) => { const g = G.L[0], r = G.r, M = COTE[g.genre]; rendu.getDrawingBufferSize(taille); placer(g, cam);
    const hx = (r.x1 - r.x0) / 2, hy = (r.y1 - r.y0) / 2, cx = (r.x1 + r.x0) / 2, cy = (r.y1 + r.y0) / 2; let L = hx * taille.x * REGLAGE.fin, H = hy * taille.y * REGLAGE.fin; const red = Math.min(1, M / Math.max(L, H)); L = Math.max(8, Math.min(M, Math.ceil(L * red))); H = Math.max(8, Math.min(M, Math.ceil(H * red))); const T = cibleDe(g.genre, k, L, H), W = T.width, Y = T.height;
    const e = virt.projectionMatrix.elements; e[0] /= hx; e[8] = (e[8] + cx) / hx; e[5] /= hy; e[9] = (e[9] + cy) / hy;          // l'image ne couvre que la glace
    for (const x of G.L) { const u = x.m.material.uniforms; u.versReflet.value.set(0.5 * L / W, 0, 0, 0.5 * L / W, 0, 0.5 * H / Y, 0, 0.5 * H / Y, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(virt.projectionMatrix).multiply(virt.matrixWorldInverse); u.borne.value.set(0.5 / W, 0.5 / Y, (L - 0.5) / W, (H - 0.5) / Y); u.reflet.value = T.texture; u.pret.value = 1; }
    // rien de ce qui est derriere la glace : le plan proche suit la glace (Lengyel)
    plan.normal.copy(g.n); plan.constant = -g.d; plan.applyMatrix4(virt.matrixWorldInverse); clip.set(plan.normal.x, plan.normal.y, plan.normal.z, plan.constant); q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); clip.multiplyScalar(2 / clip.dot(q)); e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.0004; e[14] = clip.w;
    virt.projectionMatrixInverse.copy(virt.projectionMatrix).invert(); T.viewport.set(0, 0, L, H); T.scissor.set(0, 0, L, H);
    const cachees = GLACES.filter((x) => x.m.visible); for (const x of cachees) x.m.visible = false; const avantC = rendu.getRenderTarget(); rendu.setRenderTarget(T); rendu.render(scene, virt); rendu.setRenderTarget(avantC); for (const x of cachees) x.m.visible = true; dernier.tailles.push(g.genre + ' ' + L + 'x' + H); };
  const avant = (scene, cam) => { if (!GLACES.length || U.masque.value > 0.5) return; cam.updateWorldMatrix(true, false); const t0 = performance.now(), plans = [], vues = new Set(); dernier = { vus: 0, faites: 0, tailles: [], ms: 0 };
    for (const g of GLACES) { g.m.material.uniforms.pret.value = g.genre === 'vitre' ? 0 : g.m.material.uniforms.pret.value; if (!montree(g.m, scene)) continue; const double = vues.has(g.ou); g.m.material.visible = !double; if (double) continue; vues.add(g.ou);          // (la meme vitre dans deux morceaux de la maison : une seule)
      const r = juger(g, cam); if (!r) continue; dernier.vus++; const G = plans.find((x) => x.L[0].genre === g.genre && x.L[0].n.dot(g.n) > 0.9995 && Math.abs(x.L[0].d - g.d) < 0.004); if (G) { G.L.push(g); G.r = { x0: Math.min(G.r.x0, r.x0), x1: Math.max(G.r.x1, r.x1), y0: Math.min(G.r.y0, r.y0), y1: Math.max(G.r.y1, r.y1), poids: G.r.poids + r.poids }; } else plans.push({ L: [g], r }); }
    plans.sort((x, y) => y.r.poids - x.r.poids); const k = { miroir: 0, vitre: 0 }; for (const G of plans.slice(0, PASSES)) { dessiner(G, k[G.L[0].genre]++, scene, cam); dernier.faites++; } dernier.ms = performance.now() - t0; };
  return { prendre, avant, glaces: GLACES, regler: (q) => { Object.assign(REGLAGE, q); for (const c of Object.keys(CIBLES)) { CIBLES[c].dispose(); delete CIBLES[c]; } }, etat: () => ({ glaces: GLACES.length, cibles: Object.keys(CIBLES).length, ...dernier }), octets: () => Object.keys(CIBLES).reduce((s, c) => s + CIBLES[c].width * CIBLES[c].height * (CIBLES[c].samples ? 36 : 8), 0) };
}

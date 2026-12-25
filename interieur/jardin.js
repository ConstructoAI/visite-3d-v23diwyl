// jardin.js (2026-12-23, demande : « que la vue extérieur de l'intérieur ne soit pas déformé »)
// LE VRAI TERRAIN DERRIERE LES FENETRES. Jusqu'ici, chaque piece montrait une image peinte, prise d'un seul point et tendue sur un cylindre de 32 m : juste pour le sol, tordue pour tout
// ce qui est debout et proche (la rampe du perron, les haies, les arbres) des que l'on marche. Ici, le terrain, les arbres, les haies et l'horizon de la visite du dehors sont poses a leur
// vraie place, une seule fois pour toutes les pieces ; les fichiers sont ceux de cette visite (deja pris par qui en vient).
//   const j = await creerJardin({ U, VERSION, rendu, COMP, aniso, part });          // rien n'est encore montre : la page place j.groupe dans la scene quand elle veut
//   j.groupe ; j.octets (la memoire des images) ; j.suivre(espace) (ce qui, de la maison vue du dehors, manque a cette piece)
import * as THREE from './lib/three.module.js';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './lib/addons/libs/meshopt_decoder.module.js';

const PO = 0.0254, BASE = '../dehors/donnees/';
// la maison, vue d'en haut (pouces du plan) : le terrain passe dessous d'un seul tenant ; au sous-sol, on le verrait au milieu de la piece
const MAISON = [[0, -432, 336, -144], [336, -432, 612, -96], [366, -468, 468, -432], [612, -384, 816, -96], [648, -96, 792, 0], [816, -360, 917, -264]];

// ------------------------------------------------------------------------------------------------ la couleur : le dehors tel que le montrent les fenetres des photos de reference
// (mesure du 23 dec. sur douze de ses fenetres : les feuilles vont de 130 a 240, leur milieu a 200, le gazon a 232 ; leur vert reste celui de la feuille). Une courbe par matiere, par trois reperes
// (ses sombres, son milieu, ses clairs) ; chaque arbre a les siens (« tons » de maison_dehors.json) : un arbre photographie a l'ombre n'est plus une tache sombre a cote des autres.
const V3 = (a) => new THREE.Vector3(a[0] / 255, a[1] / 255, a[2] / 255), V4 = (a) => new THREE.Vector4(a[0] / 255, a[1] / 255, a[2] / 255, a[3] / 255);
const TON = { feuille: { repere: [45, 90, 130], cible: [70, 132, 195, 234], teneur: 1, vire: [0, 0, 0] }, proche: { repere: [45, 90, 130], cible: [60, 114, 178, 228], teneur: 1, vire: [0, 0, 0] }, gazon: { repere: [60, 123, 174], cible: [105, 172, 213, 230], teneur: 0.64, vire: [-3.8, 1.1, 0] },
  dur: { repere: [40, 100, 160], cible: [70, 106, 163, 208], teneur: 0.8, vire: [0, 0, 0] }, maison: { repere: [40, 100, 160], cible: [50, 82, 134, 190], teneur: 1, vire: [0, 0, 0] }, ciel: { repere: [60, 140, 205], cible: [70, 126, 195, 243], teneur: 0.8, vire: [0, 0, 0] }, horizon: { repere: [45, 82, 112], cible: [70, 132, 193, 232], teneur: 1, vire: [-6, 1.8, 0] }, pre: { repere: [45, 70, 96], cible: [110, 206, 226, 235], teneur: 0.6, vire: [-3, 0.9, 0] } };          // (pre : le gazon du lointain, au-dela du terrain)
const TETE = /* glsl */`
uniform float masque;
vec3 ecranDe( vec3 c ) { c = clamp( c, 0.0, 1.0 ); return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
vec3 parLaFenetre( vec3 I, vec3 r, vec4 c, float t, vec3 vire ) {          // I : la couleur a l'ecran, dehors
  float y = dot( I, vec3( 0.2126, 0.7152, 0.0722 ) ), z = y < r.x ? mix( c.x, c.y, y / r.x ) : y < r.y ? mix( c.y, c.z, ( y - r.x ) / ( r.y - r.x ) ) : y < r.z ? mix( c.z, c.w, ( y - r.y ) / ( r.z - r.y ) ) : mix( c.w, 0.993, ( y - r.z ) / ( 1.0 - r.z ) );
  return clamp( z + ( ( I - y ) * t * ( 1.0 + clamp( 1.0 - y / r.y, 0.0, 1.0 ) ) + vire ) * clamp( ( 0.992 - z ) / 0.13, 0.0, 1.0 ), 0.0, 1.0 ); }
`;

// LE SOLEIL (soleil/sol/poser.sh, 2026-12-24) : 22 juillet, 11 h 30, a la vraie orientation. L'ombre au sol est dans les images d'ensemble du sol, le ciel dans le panorama ; ici, ce que la page doit savoir : « ?soleil=0 » (les images d'avant, « gris » des manifestes),
// la lumiere a chaque sommet des arbustes (_SOLEIL), et celle des arbres (une boule), des haies taillees et des rangees (« soleil » de chaque image du manifeste) : ciel + soleil, sans bord dur. La meme regle dans dehors/visite.js et interieur/jardin.js.
const SOLEIL = new URLSearchParams(location.search).get('soleil') !== '0';
const selonSoleil = (X) => { const g = X.gris; if (SOLEIL || !g) return X; X.fichiers = { ...X.fichiers, ...g.fichiers }; if (g.dehors) Object.assign(X.dehors, g.dehors); if (g.reflet) X.reflet = g.reflet; for (const [n, t] of Object.entries(g.textures || {})) if (X.textures[n]) Object.assign(X.textures[n], t); return X; };
const prendreSoleil = (g, S) => { const a = g.attributes.color, s = g.attributes._soleil; if (!s) return; if (SOLEIL && a && S) { const n = a.count, k = a.itemSize, c = new Float32Array(k * n), p = S.plein || 1; for (let i = 0; i < n; i++) { c[k * i] = a.getX(i) * s.getX(i) * p; c[k * i + 1] = a.getY(i) * s.getY(i) * p; c[k * i + 2] = a.getZ(i) * s.getZ(i) * p; if (k > 3) c[k * i + 3] = a.getW(i); } g.setAttribute('color', new THREE.BufferAttribute(c, k)); } g.deleteAttribute('_soleil'); };
// LES BANDES DE TONTE (a8, patch_gazon_bandes.py) : le meme calcul que dehors/gazon.js
const BANDE = `
float gzBande( vec2 p, float w ) {          // p : (x, z) de la page, en metres ; w : la largeur d'un pixel au sol, en travers des bandes
	float biais = step( 10.7, p.y ) * step( 12.0, p.x ), t = mix( p.x - 9.325, dot( p, vec2( 0.787, - 0.617 ) ), biais );
	t += 0.05 * sin( p.y * 0.61 + p.x * 0.13 ) + 0.03 * sin( p.y * 1.73 + p.x * 0.7 ) + 0.14 * sin( t * 1.07 + 0.7 );          // (jamais droites ni egales : sur ses photos, le pas va de 85 a 105 po)
	float n = floor( t / 2.44 ), u = t / 2.44 - n, f = w / 2.44, e = 0.03 + f, s = 0.018 + 0.6 * f, c = smoothstep( 0.0, e, u ) - smoothstep( 0.43, 0.43 + e, u );
	float a = ( abs( fract( u - 0.5 * e + 0.5 ) - 0.5 ) ) / s, b = ( u - 0.43 - 0.5 * e ) / s, l = ( exp( - a * a ) + exp( - b * b ) ) * 0.018 / s;
	float force = 0.72 + 0.22 * sin( n * 2.4 + p.y * 0.21 ) + 0.16 * sin( n * 5.1 + p.y * 0.53 + 1.0 );          // (chacune plus ou moins marquee le long de son chemin)
	return 1.0 + force * ( 0.210 * ( c - 0.43 ) + 0.220 * ( l - 0.064 ) ) * ( 1.0 - smoothstep( 0.35, 0.9, f ) ); }
`;
const ensoleiller = (sh, S, f) => {          // S : le soleil du manifeste ; f : la forme (g : 0 une boule, 1 une haie taillee, 2 une rangee ; c : son centre ; r : ses rayons, ou son bas et son haut), en pouces du plan
  Object.assign(sh.uniforms, { solVers: { value: new THREE.Vector3(S.vers[0], S.vers[2], -S.vers[1]) }, solCiel: { value: new THREE.Vector3(...S.ciel).multiplyScalar(f.leve || 1) /* (a8, arbres_ton.py) un grand arbre tout pres : son cote a l'ombre moins noir */ }, solSoleil: { value: new THREE.Vector3(...S.soleil) }, solC: { value: f.c ? new THREE.Vector4(f.c[0] * 0.0254, f.c[2] * 0.0254, -f.c[1] * 0.0254, f.g) : new THREE.Vector4(0, 0, 0, f.g) }, solR: { value: new THREE.Vector2(f.r[0] * 0.0254, f.r[1] * 0.0254) } });
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMondeS;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvMondeS = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vMondeS; uniform vec3 solVers; uniform vec3 solCiel; uniform vec3 solSoleil; uniform vec4 solC; uniform vec2 solR;').replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
	{ vec3 vS = normalize( cameraPosition - vMondeS ), nS; float creuxS = 1.0;
		if ( solC.w < 0.5 ) { vec3 qS = vec3( ( vMondeS.x - solC.x ) / solR.x, ( vMondeS.y - solC.y ) / solR.y, ( vMondeS.z - solC.z ) / solR.x ); float hS = qS.y; qS -= vS * dot( qS, vS ); nS = normalize( qS + vS * sqrt( 1.0 - min( dot( qS, qS ), 1.0 ) ) + vec3( 0.0, 1e-4, 0.0 ) ); creuxS = 0.74 + 0.26 * smoothstep( -1.0, 0.1, hS ); }
		else { float hS = ( vMondeS.y - solR.x ) / ( solR.y - solR.x );
			if ( solC.w < 1.5 ) { nS = normalize( cross( dFdx( vMondeS ), dFdy( vMondeS ) ) + vec3( 0.0, 1e-9, 0.0 ) ); nS *= dot( nS, vS ) < 0.0 ? -1.0 : 1.0; nS = normalize( nS + vec3( 0.0, 0.9, 0.0 ) * smoothstep( 0.55, 1.0, hS ) ); creuxS = 0.62 + 0.38 * smoothstep( 0.0, 0.6, hS ); }
			else { nS = normalize( vec3( vS.x, 0.25 * vS.y + 1.5 * ( hS - 0.42 ), vS.z ) ); creuxS = 0.70 + 0.30 * smoothstep( 0.0, 0.5, hS ); } }
		float ySol = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), pS = clamp( 0.30 + 0.70 * dot( nS, solVers ), 0.0, 1.0 ) * ( 0.45 + 0.55 * smoothstep( 0.0, 0.16, ySol ) ), tS = clamp( - dot( vS, solVers ), 0.0, 1.0 );          // (tS : a contre-jour, les feuilles laissent passer un peu de soleil, d'un vert plus jaune)
		diffuseColor.rgb *= creuxS * ( solCiel * ( 0.92 + 0.16 * nS.y ) + solSoleil * ( pS + 0.30 * tS * tS * ( 1.0 - pS ) * vec3( 1.0, 1.08, 0.5 ) ) ); }`); };

export async function creerJardin({ U, VERSION, rendu, COMP, aniso, proche = false }) {
  const lire = async (nom, base = BASE) => { const r = await fetch(base + nom + '.json' + VERSION); if (!r.ok) throw new Error(nom + ' : ' + r.status); const X = selonSoleil(await r.json()); X.base = base; return X; };
  const [MD, MS, MV, MM] = await Promise.all([lire('dehors'), lire('dehors_sol'), lire('dehors_vegetal'), lire('maison_dehors', 'donnees/')]);
  const chercher = async (X, f) => { for (let essai = 0; ; essai++) try { const r = await fetch(X.base + f + (X.fichiers[f] ? '?t=' + X.fichiers[f] + (X.empreintes && X.empreintes[f] ? '&e=' + X.empreintes[f] : '') : ''), X.empreintes && X.empreintes[f] ? { cache: essai ? 'reload' : 'force-cache' } : {}); if (!r.ok) throw new Error(f + ' : ' + r.status); return await r.arrayBuffer(); } catch (e) { if (essai) throw e; await new Promise((f2) => setTimeout(f2, 900)); } };
  const maison = { value: MAISON.map((b) => new THREE.Vector4(b[0] * PO, -b[3] * PO, b[2] * PO, -b[1] * PO)) }; let octets = 0;
  // une image : reduite de moitie si elle est loin de la maison (« moitie » de maison_dehors.json), compressee dans la carte si la carte sait
  const image = async (X, f, { srgb = true, repete = false, mips = true, div = 1, nette = false } = {}) => {
    const b = new Blob([await chercher(X, f)]), o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }; let im = await createImageBitmap(b, o);
    const d = im.width > 512 && im.height > 256 ? div : 1; if (d > 1 || (COMP && (im.width % 4 || im.height % 4))) { const g = im, q = (n) => Math.max(4, Math.round(n / d / 4) * 4);          // (la carte compresse par carres de quatre)
      im = await createImageBitmap(g, { ...o, resizeWidth: q(g.width), resizeHeight: q(g.height), resizeQuality: 'high' }); g.close(); }
    let t = COMP && !nette ? await COMP.couleurDouce(im, { srgb, mips, anisotropie: aniso, repeteX: repete }).catch(() => null) : null;
    if (t) { octets += im.width * im.height * (mips ? 4 / 3 : 1); im.close(); }
    else { t = new THREE.Texture(im); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.generateMipmaps = mips; t.needsUpdate = true; octets += im.width * im.height * 4 * (mips ? 4 / 3 : 1); }
    if (repete) { const p = rendu.properties.get(t), gl = rendu.getContext(); if (p.__webglTexture) { rendu.state.bindTexture(gl.TEXTURE_2D, p.__webglTexture); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT); rendu.state.unbindTexture(); } t.wrapS = t.wrapT = THREE.RepeatWrapping; }          // (une image compressee est deja dans la carte : sa repetition se regle la)
    return t; };

  // le ton d'une feuille : pour moitie les reperes de sa propre image
  const tonDe = (n) => { const a = n === 'feuillage' ? TON.proche : TON.feuille, p = (MM.tons || {})[n]; return p ? { ...a, repere: a.repere.map((v, k) => v + (p[k] - v) * 0.5) } : a; }, moitie = new Set(MM.moitie || []), nettes = new Set(MM.nettes || []);

  // ---- les matieres : celles de la page du dehors (g_ : un sol, sa tuile et son orthophoto ; f_, fa_ : une photo ; s_ : la couleur aux sommets), puis la couleur du paysage des fenetres
  const vetir = (m, o) => {
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { masque: U.masque, repere: { value: V3(o.ton.repere) }, cible: { value: V4(o.ton.cible) }, teneur: { value: o.ton.teneur }, vire: { value: V3(o.ton.vire) } });
      let f = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 repere; uniform vec4 cible; uniform float teneur; uniform vec3 vire;\n' + TETE), v = sh.vertexShader;
      f = f.replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = parLaFenetre( ecranDe( gl_FragColor.rgb ), repere, cible, teneur, vire );\n\tif ( masque > 0.5 ) gl_FragColor = masque > 1.5 ? vec4( 0.0 ) : vec4( 1.0 );');
      if (o.sol) { Object.assign(sh.uniforms, { maison, herbe: { value: o.herbe }, herbeTeinte: { value: o.teinte }, tuileFondu: { value: o.fondu }, adouci: { value: o.adouci || 0 } });
        v = v.replace('#include <common>', '#include <common>\nvarying vec3 vMondeJ;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvMondeJ = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
        f = f.replace('#include <common>', '#include <common>\nvarying vec3 vMondeJ; uniform vec4 maison[ ' + MAISON.length + ' ]; uniform vec3 herbe; uniform vec3 herbeTeinte; uniform vec3 tuileFondu; uniform float adouci;')
          .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tfor ( int i = 0; i < ' + MAISON.length + '; i ++ ) if ( vMondeJ.x > maison[ i ].x && vMondeJ.x < maison[ i ].z && vMondeJ.z > maison[ i ].y && vMondeJ.z < maison[ i ].w ) discard;')
          .replace('#include <map_fragment>', '\tfloat dSol = gl_FragCoord.z / gl_FragCoord.w; vec4 tSol = texture2D( map, vMapUv ); tSol.rgb = mix( tSol.rgb, vec3( tuileFondu.z ), max( adouci, smoothstep( tuileFondu.x, tuileFondu.y, dSol ) ) ); diffuseColor *= tSol;\n\tfloat tHerbe = clamp( ( dSol - herbe.x ) / ( herbe.y - herbe.x ), 0.0, 1.0 ); diffuseColor.rgb *= mix( vec3( 1.0 ), herbe.z * herbeTeinte, tHerbe );' + (o.bandes ? '\n\tdiffuseColor.rgb *= gzBande( vMondeJ.xz, max( fwidth( vMondeJ.x ), step( 10.7, vMondeJ.z ) * fwidth( vMondeJ.z ) * 0.6 ) );' : ''));
        if (o.bandes) f = f.replace('#include <common>', '#include <common>' + BANDE); }
      if (o.tranche) { Object.assign(sh.uniforms, { trancheN: { value: o.tranche }, trancheC: { value: o.centre || new THREE.Vector2(1e9, 1e9) }, /* rangees : ou commence et finit chaque arbre ; le meme calcul que la page du dehors */ rangM: { value: o.rang ? o.rang.m.flat() : new Array(32).fill(0) }, rangT: { value: new THREE.Vector2(o.rang ? o.rang.t[0] * PO : 0, o.rang ? -o.rang.t[1] * PO : 0) } });
        v = v.replace('#include <common>', '#include <common>\nvarying vec3 vMondeT;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvMondeT = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
        f = f.replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n\tif ( trancheC.x > 1e8 ) { float coteT = abs( dot( normalize( vMondeT.xz - cameraPosition.xz ), trancheN ) ), hautT = vMondeT.y / 0.0254 + trancheN.x * 61.0; vec3 hT = hautT / vec3( 52.0, 19.0, 7.0 ), kT = floor( hT ), uT = hT - kT; uT *= uT * ( 3.0 - 2.0 * uT ); vec3 gT = mix( fract( sin( kT * 12.9898 ) * 437.585 ), fract( sin( ( kT + 1.0 ) * 12.9898 ) * 437.585 ), uT ) * 2.0 - 1.0; vec2 fT = vec2( dot( vMondeT.xz, vec2( trancheN.y, - trancheN.x ) ), vMondeT.y ) / 0.0254; float couT = clamp( ( vMondeT.y / 0.0254 - 150.0 ) / 200.0, -1.0, 1.0 ), resT = 1.0; for ( int i = 0; i < 8; i ++ ) { vec4 mT = rangM[ i ]; if ( vMapUv.x >= mT.x && vMapUv.x < mT.y ) { vec2 pT = vMondeT.xz - cameraPosition.xz; resT = smoothstep( 0.355, 0.365, max( abs( dot( normalize( pT + ( mT.z - vMapUv.x ) * rangT ), trancheN ) ), abs( dot( normalize( pT + ( mT.w - vMapUv.x ) * rangT ), trancheN ) ) ) ); } } diffuseColor.a = min( diffuseColor.a, 1.0 ) * resT * smoothstep( -0.0014, 0.0014, coteT - 0.36 - 0.13 * couT * couT - dot( gT, vec3( 0.009, 0.007, 0.003 ) ) - 0.017 * ( feuT( fT / vec2( 22.0, 8.0 ) ) - 0.5 ) - 0.012 * ( feuT( fT / vec2( 10.0, 3.6 ) + 7.3 ) - 0.5 ) ); if ( diffuseColor.a < 0.05 ) discard; }').replace('#include <common>', '#include <common>\nuniform vec2 trancheN; uniform vec2 trancheC; uniform vec4 rangM[ 8 ]; uniform vec2 rangT; float haT( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); } float feuT( vec2 p ) { vec2 i = floor( p ), w = p - i; w *= w * ( 3.0 - 2.0 * w ); return mix( mix( haT( i ), haT( i + vec2( 1.0, 0.0 ) ), w.x ), mix( haT( i + vec2( 0.0, 1.0 ) ), haT( i + 1.0 ), w.x ), w.y ); } varying vec3 vMondeT;').replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.a *= trancheC.x > 1e8 ? 1.0 : smoothstep( 0.66, 0.75, abs( dot( normalize( trancheC - cameraPosition.xz ), trancheN ) ) );'); }
      if (o.feuille) { Object.assign(sh.uniforms, { maison });          // (patch_feuilles.py) une feuille d'un arbuste plante contre la maison ne traverse plus le mur : coupee a la meme empreinte que le terrain
        v = v.replace('#include <common>', '#include <common>\nvarying vec3 vMondeF;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvMondeF = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
        f = f.replace('#include <common>', '#include <common>\nvarying vec3 vMondeF; uniform vec4 maison[ ' + MAISON.length + ' ];')
          .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tfor ( int i = 0; i < ' + MAISON.length + '; i ++ ) if ( vMondeF.x > maison[ i ].x && vMondeF.x < maison[ i ].z && vMondeF.z > maison[ i ].y && vMondeF.z < maison[ i ].w ) discard;'); }
      if (o.sous) { v = v.replace('#include <common>', '#include <common>\nvarying float hautS;').replace('#include <project_vertex>', '#include <project_vertex>\n\thautS = ( modelMatrix * vec4( transformed, 1.0 ) ).y;'); f = f.replace('#include <common>', '#include <common>\nvarying float hautS;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tif ( hautS < ' + (SOUS * PO).toFixed(5) + ' ) discard;'); }
      sh.vertexShader = v; sh.fragmentShader = f; if (o.sol2) ensoleiller(sh, o.sol2.S, o.sol2.f); };
    m.customProgramCacheKey = () => (o.sol2 ? 'sol' : '') + 'jardin' + (o.feuille ? 'f' : '') + (o.sol ? 's' : '') + (o.bandes ? 'n' : '') + (o.tranche ? 't' : '') + (o.sous ? 'b' : ''); m.dithering = true; m.toneMapped = false; return m; };

  const groupe = new THREE.Group(), PROCHE = []; groupe.name = 'jardin'; let faces = 0;
  const SOUS = -53, auFond = (o) => { const g = o.geometry, p = g.attributes.position, i = g.index, w = new THREE.Vector3(), l = []; if (!i) return; for (let k = 0; k < i.count; k += 3) if (w.fromBufferAttribute(p, i.getX(k)).applyMatrix4(o.matrixWorld).z < 0) l.push(i.getX(k), i.getX(k + 1), i.getX(k + 2)); g.setIndex(l); };          // (tel3) au telephone : ce qui descend sous le sol de l'image (« terrain », po) se coupe ; des roches, celles de la cour seulement
  const poser = async (X, passe) => {
    const T = X.textures || {}, prises = new Map(), tex = {}, noms = Object.keys(T).filter((n) => !passe || !passe.test(n)); let k = 0;
    const prendre = (f, o, Y) => { if (!prises.has(f)) prises.set(f, image(Y, f, o)); return prises.get(f); };          // (« chez » : l'image est dans le dossier du dehors)
    const pGlb = chercher(X, X.glb), un = async () => { while (k < noms.length) { const n = noms[k++], t = T[n]; tex[n] = await prendre(t.fichier, { repete: !!t.repete, div: (moitie.has(n) ? 2 : 1) * (proche ? 2 / (t.part || 1) : 1), nette: nettes.has(n) }, t.chez === 'dehors' ? MV : X); } };
    await Promise.all([un(), un(), un()]);          // (trois images a la fois : la page reste fluide)
    const gltf = await new Promise((oui, non) => pGlb.then((b) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(b, '', oui, non), non)), mats = new Map(), garder = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => { if (!o.isMesh) return; let d = null; for (let n = o; n && !d; n = n.parent) d = /^(f[ab]?|g|s)_(.+)$/.exec(n.name); if (!d || (passe && passe.test(d[2]))) return;
      if (proche && d[2] === 'roches') auFond(o); prendreSoleil(o.geometry, X.soleil); const q0 = T[d[2]] ? d[2] : d[2].replace(/__.*$/, ''), cle = d[1] + '|' + q0; let m = mats.get(cle);          // (« maison__jeux » : l'image « maison », pour les fenetres de la salle de jeux)
      if (!m) { const t = T[q0] || {};
        if (d[1] === 's') m = vetir(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), { ton: TON.dur, sous: proche });
        else if (d[1] === 'g') { const lm = tex[t.macro]; lm.channel = 1; const r = t.rampe || MD.herbe || [10, 38, 1], q = t.teinte || [1, 1, 1];
          m = vetir(new THREE.MeshBasicMaterial({ map: tex[q0], lightMap: lm, lightMapIntensity: Math.PI * (t.echelle || 1) }), { ton: /herbe/.test(q0) ? TON.gazon : TON.dur, adouci: /herbe/.test(q0) ? 0.6 : 0, bandes: /herbe/.test(q0) && new URLSearchParams(location.search).get('bandes') !== '0', sol: true, herbe: new THREE.Vector3(...r), teinte: new THREE.Vector3(...q), fondu: new THREE.Vector3(...(t.fondu || [1e4, 2e4]), 1 / (t.gain || 1)) }); }
        else { m = vetir(new THREE.MeshBasicMaterial({ map: tex[q0], vertexColors: !!o.geometry.attributes.color, side: THREE.DoubleSide }), { ton: X === MM ? TON.maison : d[1] === 'f' ? TON.dur : tonDe(q0), sous: proche && X === MM, feuille: d[1] === 'fa' && /^feuillage/.test(q0), ...(SOLEIL && X.soleil && t.soleil ? { sol2: { S: X.soleil, f: t.soleil } } : {}), ...(t.normale ? { tranche: new THREE.Vector2(t.normale[0], -t.normale[1]), centre: t.centre ? new THREE.Vector2(t.centre[0] * PO, -t.centre[1] * PO) : null, rang: t.rang || null } : {}) });
          if (d[1] === 'fa') { m.alphaTest = 0.5; m.alphaToCoverage = true; } if (d[1] === 'fb') { m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; } }
          if (t.recule) { m.polygonOffset = true; m.polygonOffsetFactor = 0; m.polygonOffsetUnits = t.recule; }          // (un arbre derriere un rang : tout entier derriere)
        if (X === MM) { m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 6; }          // (un mur que la piece porte deja : le sien passe devant)
        if (t.gain) m.color.setScalar(t.gain); if (t.couleur) m.color.setRGB(...t.couleur.map((v) => v * (t.gain || 1))); m.name = 'jardin_' + cle; mats.set(cle, m); }
      o.material = m; garder.push(o); faces += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    for (const o of garder) { const m = new THREE.Mesh(o.geometry, o.material); m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.name = 'dehors_lointain'; m.renderOrder = 1; const pour = proche && /\|roches$/.test(o.material.name) ? [0, 'roches'] : X.montre && /__([a-z_0-9]+?)(?:__\d+)*$/.exec(o.name || (o.parent && o.parent.name) || ''); if (pour) PROCHE.push([m, pour[1]]); groupe.add(m); }          // (« dehors_lointain » : la page sait deja ne pas y marcher ni y cliquer ; ordre 1 : apres la piece, ce que les murs cachent ne se calcule pas)
  };

  // ---- l'horizon : le panorama de la visite du dehors, sur son cylindre de 62 m
  const lointain = async () => {
    const [t, b] = await Promise.all([image(MD, MD.dehors.a, { srgb: false, mips: false }), image(MD, MD.dehors.bande_a, { srgb: false, mips: false, repete: true })]), c = new THREE.Vector3(MD.dehors.centre[0] * PO, MD.dehors.centre[2] * PO, -MD.dehors.centre[1] * PO), H = 60;
    t.minFilter = b.minFilter = THREE.LinearFilter; const hz = MM.horizon || Array(8).fill(TON.horizon.repere), dz = new Uint8Array(4 * hz.length); hz.forEach((q, k) => dz.set(q, 4 * k));          // (les arbres du lointain, direction par direction : les uns sont a l'ombre, les autres au soleil)
    const direc = new THREE.DataTexture(dz, hz.length, 1); direc.wrapS = THREE.RepeatWrapping; direc.magFilter = direc.minFilter = THREE.LinearFilter; direc.needsUpdate = true; const pre = TON.pre, g = new THREE.CylinderGeometry(MD.dehors.rayon, MD.dehors.rayon, H, 96, 1, false); g.translate(0, MD.dehors.terrain * PO + H / 2 - c.y, 0);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { carte: { value: t }, carte2: { value: b }, lats: { value: new THREE.Vector2(...MD.dehors.bande.map((v) => v * Math.PI / 180)) }, masque: U.masque, rC: { value: V3(TON.ciel.repere) }, cC: { value: V4(TON.ciel.cible) }, direc: { value: direc }, rF: { value: V3(TON.horizon.repere) }, cF: { value: V4(TON.horizon.cible) }, vF: { value: V3(TON.horizon.vire) }, rP: { value: V3(pre.repere) }, cP: { value: V4(pre.cible) }, vP: { value: V3(pre.vire) }, tP: { value: pre.teneur } },
      vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: 'varying vec3 d; uniform sampler2D carte; uniform sampler2D carte2; uniform vec2 lats; uniform vec3 rC; uniform vec4 cC; uniform sampler2D direc; uniform vec3 rF; uniform vec4 cF; uniform vec3 vF; uniform vec3 rP; uniform vec4 cP; uniform vec3 vP; uniform float tP;\n' + TETE + `
        void main() { vec3 n = normalize( d ); float lon = atan( n.x, -n.z ), lat = asin( clamp( n.y, -1.0, 1.0 ) ); vec2 uv = vec2( lon / 6.28318530718 + 0.5, 0.5 - lat / 3.14159265359 );
          vec2 gx = dFdx( uv ), gy = dFdy( uv ); if ( abs( gx.x ) > 0.5 ) gx.x = 0.0; if ( abs( gy.x ) > 0.5 ) gy.x = 0.0; vec3 c = textureGrad( carte, uv, gx, gy ).rgb;
          if ( lat > lats.x && lat < lats.y ) { float v = ( lat - lats.x ) / ( lats.y - lats.x ), k = smoothstep( 0.0, 0.04, v ) * smoothstep( 1.0, 0.96, v ); c = mix( c, textureLod( carte2, vec2( uv.x, 1.0 - v ), 0.0 ).rgb, k ); }
          float vert = clamp( ( c.g - c.b ) / max( 0.12 * c.g, 0.02 ), 0.0, 1.0 ) * clamp( ( c.g * 1.06 - c.r + 0.012 ) * 42.0, 0.0, 1.0 ); vec3 rD = mix( rF, texture2D( direc, vec2( uv.x, 0.5 ) ).rgb, 0.8 ), ici = mix( parLaFenetre( c, rP, cP, tP, vP ), parLaFenetre( c, rD, cF, 1.0, vF ), smoothstep( -1.42, -1.12, degrees( lat ) ) ); c = mix( parLaFenetre( c, rC, cC, 0.8, vec3( 0.0 ) ), ici, vert ); gl_FragColor = masque > 1.5 ? vec4( 0.0 ) : vec4( masque > 0.5 ? vec3( 1.0 ) : c, 1.0 ); }` }));
    m.position.copy(c); m.renderOrder = -1; m.name = 'dehors_lointain'; groupe.add(m); };

  // (les poteaux et les plafonds de cedre, les lanternes : le perron et la galerie des pieces les ont deja a leur facon)
  await Promise.all(proche ? [poser(MM), poser(MV, /^(?!feuillage|roches)/)] : [poser(MS), poser(MV, /^(bois_|lanterne)/), poser(MM), lointain()]);
  return { groupe, faces, octets, suivre(espace) { const l = (proche && (MM.montre_tel || {})[espace]) || (MM.montre || {})[espace] || []; for (const [m, pour] of PROCHE) m.visible = l.includes(pour); } };          // (ce que CETTE piece montre de la maison par ses fenetres : le reste, elle le porte deja)
}

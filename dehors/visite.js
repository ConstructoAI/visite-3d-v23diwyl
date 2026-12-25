// Visite de la maison : la page. Tout est charge depuis ce dossier (aucune requete ailleurs).
// La lumiere est cuite d'avance (Cycles) et reste lineaire ; la page fait le produit lumiere x couleur, ajoute le reflet
// d'ambiance, puis developpe l'image par la table 3D tiree de Blender (pose, blanc, AgX) : le meme developpement que les images fixes.
// Adresse : ?pos=x,y,z&cible=x,y,z&f=20&nu=1 (pouces du plan, comme vues_int.py) ; ?parcours=1 ; ?dev=b ; ?pose=0.25 ; ?espace=cuisine
import * as THREE from './lib/three.module.js';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './lib/addons/libs/meshopt_decoder.module.js';
import { MeshBVH } from './lib/three-mesh-bvh.module.js';

const Q = new URLSearchParams(location.search);
const PO = 0.0254, YEUX = 1.60, PAS = 1.4, RAYON = 0.22;
const nombres = (s) => s.split(',').map(Number);
const versPage = (x, y, z) => new THREE.Vector3(x * PO, z * PO, -y * PO);          // (x, y, z) du plan, en pouces -> metres, Y en haut
const $ = (id) => document.getElementById(id);
const DON = 'donnees/', VERSION = new URL(import.meta.url).search;          // Ajout local du relecteur (outils/poser_empreintes.py) : « ?v=... », pose par index.html : le code ne lit que les manifestes de sa version
const T0 = performance.now();
if (Q.get('nu')) document.body.classList.add('nu');

// ------------------------------------------------------------------------------------------------ le chargement
const etat = { recu: 0, total: 1 };
function avance(n) { etat.recu += n; if (!$('barre')) return; $('barre').firstElementChild.style.width = Math.min(100, 100 * etat.recu / etat.total).toFixed(1) + '%'; }
// Ajout local du relecteur (outils/poser_empreintes.py) : l'adresse porte la taille et l'empreinte du contenu (cles « fichiers » et « empreintes » du manifeste). Ce qui est
// deja au cache sous cette adresse est donc le bon fichier : il est repris sans rien demander (l'hebergeur change l'etiquette de TOUS ses fichiers a chaque mise en ligne).
// Une reponse d'erreur (un 404 garde du moment d'une mise en ligne), elle, n'est jamais reprise du cache : le fichier est redemande une fois a l'hebergeur.
const TAILLES = {}, EMPREINTES = {};
async function octets(nom) {
  const adr = DON + nom + (TAILLES[nom] ? '?t=' + TAILLES[nom] + (EMPREINTES[nom] ? '&e=' + EMPREINTES[nom] : '') : ''); let r = await fetch(adr, EMPREINTES[nom] ? { cache: 'force-cache' } : {});
  if (!r.ok && EMPREINTES[nom]) r = await fetch(adr, { cache: 'reload' }); if (!r.ok) throw new Error(nom + ' : ' + r.status);
  const lecteur = r.body.getReader(); const morceaux = []; let n = 0;
  for (;;) { const { done, value } = await lecteur.read(); if (done) break; morceaux.push(value); n += value.length; avance(value.length); }
  const t = new Uint8Array(n); let o = 0; for (const m of morceaux) { t.set(m, o); o += m.length; }
  return t.buffer;
}
// (programme) un fichier qui ne vient pas (un rate du reseau) est redemande quatre fois, de plus en plus tard, et la page le dit
const RATEES = new Set(), PAUSES = [700, 1500, 3000, 6000];
function hesite(nom, oui) { if (oui) RATEES.add(nom); else RATEES.delete(nom); const z = $('etat'); if (z && z.textContent.indexOf('Chargement') === 0) z.textContent = RATEES.size ? 'Chargement… La connexion hésite : la page réessaie.' : 'Chargement…'; }
const auRetour = (ms) => (navigator.onLine === false ? Promise.race([new Promise((f) => window.addEventListener('online', f, { once: true })), new Promise((f) => setTimeout(f, 30000))]) : new Promise((f) => setTimeout(f, ms)));
async function recevoir(nom) { for (let essai = 0; ; essai++) try { const b = await octets(nom); if (essai) hesite(nom, false); return b; } catch (e) { if (essai >= (/ : 4\d\d$/.test(e && e.message) ? 1 : PAUSES.length)) { hesite(nom, false); throw e; } if (essai) hesite(nom, true); await auRetour(PAUSES[essai]); } }
// les EXR (la lumiere, le reflet) sont decodes hors du fil principal
const NB = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2)));
const ouvriers = []; const attente = new Map(); let tour = 0, numero = 0;
for (let i = 0; i < NB; i++) {
  const w = new Worker('decodeur.js' + VERSION, { type: 'module' });
  w.onmessage = (e) => { const a = attente.get(e.data.id); attente.delete(e.data.id); e.data.erreur ? a.non(new Error(e.data.erreur)) : a.oui(e.data); };
  w.onerror = (e) => { console.error('decodeur : ' + e.message); };
  ouvriers.push(w);
}
function exr(tampon) { return new Promise((oui, non) => { const id = ++numero; attente.set(id, { oui, non }); ouvriers[tour++ % NB].postMessage({ id, tampon }, [tampon]); }); }
function textureExr(d) {
  const t = new THREE.DataTexture(d.donnees, d.l, d.h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.colorSpace = THREE.LinearSRGBColorSpace; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true; return t;
}
// [dehors] Les pages de couleur compressees pour la carte (BC1) au chargement, par des fils de calcul : huit fois moins de memoire.
// Seulement si le manifeste le demande (`compresser`) et si la carte le permet ; sinon l'image ordinaire.
let BC1 = false; const comp = []; const attenteC = new Map(); let tourC = 0;
function preparerBC1() {
  BC1 = !Q.has('sansbc1') && !!rendu.extensions.get('WEBGL_compressed_texture_s3tc_srgb');
  if (!BC1) return;
  for (let i = 0; i < NB; i++) { const w = new Worker('compresseur.js' + VERSION);
    w.onmessage = (e) => { const a = attenteC.get(e.data.id); attenteC.delete(e.data.id); e.data.erreur ? a.non(new Error(e.data.erreur)) : a.oui(e.data.niveaux); };
    w.onerror = (e) => { console.error('compresseur : ' + e.message); }; comp.push(w); }
}
async function imageBC1(nom) {
  const tampon = await recevoir(nom);
  const niveaux = await new Promise((oui, non) => { const id = ++numero; attenteC.set(id, { oui, non }); comp[tourC++ % NB].postMessage({ id, tampon }, [tampon]); });
  const t = new THREE.CompressedTexture(niveaux, niveaux[0].width, niveaux[0].height, THREE.RGB_S3TC_DXT1_Format, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; t.userData.bc1 = true; return t;
}
// [dehors] LA VARIANTE LEGERE (le telephone : moins de 250 Mo de textures dans la carte au lieu de 475). Choisie d'elle-meme sur un
// appareil tactile (un pointeur grossier), ou par ?leger=1 ; ?leger=0 force la version lourde. Aucun fichier de plus : chaque image
// est reduite a son chargement (une part de son cote). La lumiere, le vegetal, les orthophotos, le panorama : la moitie du cote ;
// la couleur de la maison : entiere si la carte prend BC1 (un demi-octet par texel), sinon 35 % du cote (la plupart des telephones
// n'ont pas BC1 : entiere, elle pesait 660 Mo a elle seule).
const LEGER = Q.get('leger') === '1' || (Q.get('leger') !== '0' && navigator.maxTouchPoints > 0 && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const PART = (genre) => !LEGER ? 1 : genre === 'couleur' ? 0.35 : 0.5;
async function image(nom, srgb, part) {
  const b = await recevoir(nom); let im = await createImageBitmap(new Blob([b]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  if (part && part < 1 && im.width > 64) { const r = await createImageBitmap(im, { resizeWidth: Math.max(4, Math.round(im.width * part)), resizeHeight: Math.max(4, Math.round(im.height * part)), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); im.close(); im = r; }
  const t = new THREE.Texture(im); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; return t;
}

// ------------------------------------------------------------------------------------------------ le developpement
const U = { regard: { value: new THREE.Vector2(0, -1) }, teinteDehors: { value: new THREE.Vector3(1.0, 1.02, 1.02) }, herbe: { value: new THREE.Vector3(10, 38, 1) }, masque: { value: 0 }, boiteMin: { value: new THREE.Vector3(-1e3, -1e3, -1e3) }, boiteMax: { value: new THREE.Vector3(1e3, 1e3, 1e3) }, sonde: { value: new THREE.Vector3() }, refletRef: { value: 0.5 }, tableDev: { value: null }, poseDev: { value: 1.0 }, poseDehors: { value: 0.297 } };          // la vitre retient le dehors pour la camera (vues_int.ATTENUATION_VITRE)
const DEV_TABLE = /* glsl */`
uniform highp sampler3D tableDev; uniform float poseDev; uniform float masque; uniform vec3 teinteDehors;
vec3 developper( vec3 c, float pose ) {
  c = max( c * pose, vec3( 1e-7 ) );
  vec3 t = clamp( ( log2( c ) + 12.0 ) / 18.0, 0.0, 1.0 );
  return texture( tableDev, ( t * 47.0 + 0.5 ) / 48.0 ).rgb;
}`;
// [dehors] le developpement « Standard » des images du dehors : la courbe sRGB, exacte, sans table
const DEV_STANDARD = /* glsl */`
uniform float poseDev; uniform float masque; uniform vec3 teinteDehors;
vec3 developper( vec3 c, float pose ) {
  c = clamp( c * pose, 0.0, 1.0 );
  return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
}`;
let STANDARD = false;
// LE SOLEIL (soleil/sol/poser.sh, 2026-12-24) : 22 juillet, 11 h 30, a la vraie orientation. L'ombre au sol est dans les images d'ensemble du sol, le ciel dans le panorama ; ici, ce que la page doit savoir : « ?soleil=0 » (les images d'avant, « gris » des manifestes),
// la lumiere a chaque sommet des arbustes (_SOLEIL), et celle des arbres (une boule), des haies taillees et des rangees (« soleil » de chaque image du manifeste) : ciel + soleil, sans bord dur. La meme regle dans dehors/visite.js et interieur/jardin.js.
const SOLEIL = new URLSearchParams(location.search).get('soleil') !== '0';
const selonSoleil = (X) => { const g = X.gris; if (SOLEIL || !g) return X; X.fichiers = { ...X.fichiers, ...g.fichiers }; if (g.dehors) Object.assign(X.dehors, g.dehors); if (g.reflet) X.reflet = g.reflet; for (const [n, t] of Object.entries(g.textures || {})) if (X.textures[n]) Object.assign(X.textures[n], t); return X; };
const prendreSoleil = (g, S) => { const a = g.attributes.color, s = g.attributes._soleil; if (!s) return; if (SOLEIL && a && S) { const n = a.count, k = a.itemSize, c = new Float32Array(k * n), p = S.plein || 1; for (let i = 0; i < n; i++) { c[k * i] = a.getX(i) * s.getX(i) * p; c[k * i + 1] = a.getY(i) * s.getY(i) * p; c[k * i + 2] = a.getZ(i) * s.getZ(i) * p; if (k > 3) c[k * i + 3] = a.getW(i); } g.setAttribute('color', new THREE.BufferAttribute(c, k)); } g.deleteAttribute('_soleil'); };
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
function developpe(mat, o = {}, sol = null) {
  mat.onBeforeCompile = (sh) => {
    if (!STANDARD) sh.uniforms.tableDev = U.tableDev;
    sh.uniforms.poseDev = o.dehors ? U.poseDehors : U.poseDev; sh.uniforms.masque = U.masque; sh.uniforms.teinteDehors = U.teinteDehors;
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + (STANDARD ? DEV_STANDARD : DEV_TABLE))
      .replace('#include <tonemapping_fragment>', `
        ` + (o.dehors ? 'gl_FragColor.rgb = developper( gl_FragColor.rgb * teinteDehors, poseDev );' : 'gl_FragColor.rgb = developper( gl_FragColor.rgb, poseDev );')
        + ' if ( masque > 0.5 ) gl_FragColor.rgb = vec3( ' + (o.dehors ? '1.0' : '0.0') + ` );
        #if defined( ABAT_JOUR )
          // le dedans d'un abat-jour de metal noir (une face vue de dos) : eclaire par son ampoule dans les images fixes
          if ( ! gl_FrontFacing && masque < 0.5 ) gl_FragColor.rgb = vec3( 0.93, 0.90, 0.85 );
        #endif
        #if defined( JOINT )
          // Le fond d'un joint (entre deux lames, deux carreaux) est plus fin qu'un pixel des qu'on s'eloigne : il sortait en pointilles
          // noirs. Quand le pixel devient plus large que le joint (2,5 mm), le fond tend vers une teinte moyenne (celle de la plaque
          // posee sous le plancher) : le joint reste lisible, sans pointilles durs.
          else gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.47, 0.41, 0.33 ), 0.75 * clamp( 1.0 - 0.0025 / max( length( fwidth( vViewPosition ) ), 1e-6 ), 0.0, 1.0 ) );
        #endif
        `)          // le masque du dehors, pour la pose qui s'adapte
      .replace('#include <colorspace_fragment>', '');
    // la lumiere diffuse vient de la cuisson seule : le panorama d'ambiance ne donne que le reflet
    f = f.replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', ''));
    // Dans Cycles, le reflet d'une matiere prend sa part a la lumiere diffuse, de plus en plus quand le regard devient rasant. La cuisson
    // est faite le regard d'aplomb : la lumiere diffuse est donc corrigee du rapport entre les deux (regard reel / regard d'aplomb).
    f = f.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      'reflectedLight.indirectDiffuse += diffuse * cosineWeightedIrradiance;',
      `reflectedLight.indirectDiffuse += diffuse * cosineWeightedIrradiance;
	vec3 ssA = vec3( 0.0 ), msA = vec3( 0.0 );
	computeMultiscattering( geometryNormal, geometryNormal, material.specularColor, material.specularF90, material.roughness, ssA, msA );
	vec3 tsA = ssA + msA;
	reflectedLight.indirectDiffuse *= ( 1.0 - max( max( totalScattering.r, totalScattering.g ), totalScattering.b ) ) / ( 1.0 - max( max( tsA.r, tsA.g ), tsA.b ) );`));
    // Le reflet d'ambiance vient d'un seul panorama, rendu au centre de l'espace. Deux corrections le rapprochent du reflet de Cycles :
    // (1) il est replace sur les parois de la piece (une boite : murs, plancher, plafond) au lieu d'etre a l'infini : la fenetre se
    //     reflete dans le comptoir la ou elle est ; (2) il est remis a l'echelle de la lumiere cuite : le cote d'un meuble a l'ombre reflete surtout de l'ombre, un plancher
    //     au soleil reflete plus de jour que le centre de la piece n'en voit.
    sh.uniforms.boiteMin = U.boiteMin; sh.uniforms.boiteMax = U.boiteMax; sh.uniforms.sonde = U.sonde; sh.uniforms.refletRef = U.refletRef;
    f = f.replace('#include <envmap_physical_pars_fragment>', 'uniform vec3 boiteMin; uniform vec3 boiteMax; uniform vec3 sonde; uniform float refletRef;\n' + THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
      'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );\n\t\t\tvec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );',
      `reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
			vec3 pm = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
			if ( all( greaterThan( pm, boiteMin - 0.05 ) ) && all( lessThan( pm, boiteMax + 0.05 ) ) ) {
				vec3 inv = 1.0 / ( reflectVec + vec3( 1e-6 ) * sign( reflectVec + vec3( 1e-9 ) ) );
				vec3 tm = max( ( boiteMax - pm ) * inv, ( boiteMin - pm ) * inv );
				float t = max( min( min( tm.x, tm.y ), tm.z ), 0.0 );
				reflectVec = normalize( pm + reflectVec * t - sonde );
			}
			vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );`));
    f = f.replace('radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );', `
		#ifdef BROSSE
			// l'acier brosse (stries horizontales, anisotropie 0,5 dans la scene) : le reflet s'etire de haut en bas. La normale est pliee
			// autour de l'axe des stries, comme three.js le fait pour une matiere anisotrope ; sans cela l'inox se lisait comme une porte peinte.
			vec3 hautV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ), tv = hautV - geometryNormal * dot( hautV, geometryNormal );
			vec3 nPlie = geometryNormal;
			if ( dot( tv, tv ) > 1e-4 ) {
				vec3 strie = normalize( cross( geometryNormal, normalize( tv ) ) );
				nPlie = normalize( cross( cross( strie, geometryViewDir ), strie ) );
				nPlie = normalize( mix( nPlie, geometryNormal, pow2( pow2( 1.0 - 0.5 * ( 1.0 - material.roughness ) ) ) ) );
			}
			radiance += getIBLRadiance( geometryViewDir, nPlie, material.roughness ) * 0.9;
		#else
			radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
		#endif
		#ifdef USE_LIGHTMAP
			// le panorama est remis a l'echelle de la lumiere cuite a cet endroit : (lumiere recue ici) / (lumiere que le panorama donnerait a cette face)
			float lumIci = dot( lightMapTexel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) * lightMapIntensity * RECIPROCAL_PI /* [dehors] l'echelle de la page de lumiere */, lumSonde = dot( getIBLIrradiance( geometryNormal ), vec3( 0.2126, 0.7152, 0.0722 ) ) * RECIPROCAL_PI;
			radiance *= clamp( refletRef * lumIci / max( lumSonde, 1e-3 ), 0.0, 2.0 );
		#endif`);
    // Les UV sont interpoles au centre de la partie couverte du pixel (centroid) : au bord d'un triangle vu de biais, l'interpolation
    // ordinaire sort du triangle et va lire le texel d'une autre ile de l'atlas (des points sombres le long des aretes).
    const centre = (c) => c.replace(/varying vec2 v(Map|LightMap)Uv;/g, 'centroid varying vec2 v$1Uv;');
    f = f.replace('#include <uv_pars_fragment>', centre(THREE.ShaderChunk.uv_pars_fragment));
    sh.vertexShader = sh.vertexShader.replace('#include <uv_pars_vertex>', centre(THREE.ShaderChunk.uv_pars_vertex));
    if (o.herbe) { sh.uniforms.herbe = { value: o.herbe }; sh.uniforms.herbeTeinte = { value: o.teinte }; sh.uniforms.tuileFondu = { value: o.fondu };          // [dehors] chaque sol a sa rampe (distance) et sa teinte au loin ; sa tuile de detail se fond dans sa moyenne au loin (sinon un grain en stries, deux fois celui de l'image)
      f = f.replace('#include <common>', '#include <common>\nuniform vec3 herbe; uniform vec3 herbeTeinte; uniform vec3 tuileFondu;').replace('#include <map_fragment>',
        '\tfloat dSol = gl_FragCoord.z / gl_FragCoord.w; vec4 tSol = texture2D( map, vMapUv ); tSol.rgb = mix( tSol.rgb, vec3( tuileFondu.z ), smoothstep( tuileFondu.x, tuileFondu.y, dSol ) ); diffuseColor *= tSol;\n\tfloat tHerbe = clamp( ( dSol - herbe.x ) / ( herbe.y - herbe.x ), 0.0, 1.0 ); diffuseColor.rgb *= mix( vec3( 1.0 ), herbe.z * herbeTeinte, tHerbe );'); }
    if (o.tranche) {          // [dehors] un arbre en tranches : deux jeux de panneaux paralleles, l'un le long de x, l'autre le long de y ; vus tous deux a la fois ils doublent le feuillage : chaque jeu s'efface quand le regard lui devient parallele
      // (20 dec. 18 h 35 : l'effacement suit la direction de CHAQUE POINT vu de l'oeil, pas celle du regard : un arbre au bord du cadre,
      //  a 30 degres du regard, gardait son panneau vu par la tranche, comprime en une bande sombre dans le houppier — mot 13, d)
      sh.uniforms.trancheN = { value: o.tranche };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMondeT;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvMondeT = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      // (mot 27, point 6 : deux panneaux croises n'ont pas la meme lumiere ; montres ensemble ils font une couture verticale dans la couronne.
      //  Quand le manifeste donne le centre de l'arbre, UN SEUL panneau est montre : celui qui fait le plus face a l'oeil, d'apres la
      //  direction de l'arbre entier, la meme pour tous ses points ; le passage de l'un a l'autre se fait autour de 45 degres.)
      sh.uniforms.trancheC = { value: o.centre || new THREE.Vector2(1e9, 1e9) }; sh.uniforms.rangM = { value: o.rang ? o.rang.m.flat() : new Array(32).fill(0) }; sh.uniforms.rangT = { value: new THREE.Vector2(o.rang ? o.rang.t[0] * PO : 0, o.rang ? -o.rang.t[1] * PO : 0) };          // (rangees : ou commence et finit chaque arbre, et les deux points qui disent s'il se voit assez)
      f = f.replace('#include <common>', '#include <common>\nuniform vec2 trancheN; uniform vec2 trancheC; varying vec3 vMondeT;').replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.a *= trancheC.x > 1e8 ? 1.0 : smoothstep( 0.66, 0.75, abs( dot( normalize( trancheC - cameraPosition.xz ), trancheN ) ) );').replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n\tif ( trancheC.x > 1e8 ) { float coteT = abs( dot( normalize( vMondeT.xz - cameraPosition.xz ), trancheN ) ), hautT = vMondeT.y / 0.0254 + trancheN.x * 61.0; vec3 hT = hautT / vec3( 52.0, 19.0, 7.0 ), kT = floor( hT ), uT = hT - kT; uT *= uT * ( 3.0 - 2.0 * uT ); vec3 gT = mix( fract( sin( kT * 12.9898 ) * 437.585 ), fract( sin( ( kT + 1.0 ) * 12.9898 ) * 437.585 ), uT ) * 2.0 - 1.0; vec2 fT = vec2( dot( vMondeT.xz, vec2( trancheN.y, - trancheN.x ) ), vMondeT.y ) / 0.0254; float couT = clamp( ( vMondeT.y / 0.0254 - 150.0 ) / 200.0, -1.0, 1.0 ), resT = 1.0; for ( int i = 0; i < 8; i ++ ) { vec4 mT = rangM[ i ]; if ( vMapUv.x >= mT.x && vMapUv.x < mT.y ) { vec2 pT = vMondeT.xz - cameraPosition.xz; resT = smoothstep( 0.355, 0.365, max( abs( dot( normalize( pT + ( mT.z - vMapUv.x ) * rangT ), trancheN ) ), abs( dot( normalize( pT + ( mT.w - vMapUv.x ) * rangT ), trancheN ) ) ) ); } } diffuseColor.a = min( diffuseColor.a, 1.0 ) * resT * smoothstep( -0.0014, 0.0014, coteT - 0.36 - 0.13 * couT * couT - dot( gT, vec3( 0.009, 0.007, 0.003 ) ) - 0.017 * ( feuT( fT / vec2( 22.0, 8.0 ) ) - 0.5 ) - 0.012 * ( feuT( fT / vec2( 10.0, 3.6 ) + 7.3 ) - 0.5 ) ); if ( diffuseColor.a < 0.05 ) discard; }').replace('uniform vec2 trancheN;', 'uniform vec2 trancheN; uniform vec4 rangM[ 8 ]; uniform vec2 rangT; float haT( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); } float feuT( vec2 p ) { vec2 i = floor( p ), w = p - i; w *= w * ( 3.0 - 2.0 * w ); return mix( mix( haT( i ), haT( i + vec2( 1.0, 0.0 ) ), w.x ), mix( haT( i + vec2( 0.0, 1.0 ) ), haT( i + 1.0 ), w.x ), w.y ); }');
    }
    if (o.grain) {          // [dehors] le grain fin de pres : a 50 cm, un texel de 4 mm couvre 9 pixels ; un bruit de 0,5 mm, fondu entre 0,7 et 1,8 m, rend le grain que la texture ne porte pas
      sh.uniforms.grainFin = { value: o.grain };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGrainPos;').replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvGrainPos = position;');
      f = f.replace('#include <common>', `#include <common>
varying vec3 vGrainPos; uniform float grainFin;
float hGrain( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float bruitGrain( vec3 x ) { vec3 i = floor( x ), w = fract( x ); w = w * w * ( 3.0 - 2.0 * w );
  return mix( mix( mix( hGrain( i ), hGrain( i + vec3( 1, 0, 0 ) ), w.x ), mix( hGrain( i + vec3( 0, 1, 0 ) ), hGrain( i + vec3( 1, 1, 0 ) ), w.x ), w.y ),
              mix( mix( hGrain( i + vec3( 0, 0, 1 ) ), hGrain( i + vec3( 1, 0, 1 ) ), w.x ), mix( hGrain( i + vec3( 0, 1, 1 ) ), hGrain( i + vec3( 1, 1, 1 ) ), w.x ), w.y ), w.z ); }`)
        .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb *= 1.0 + grainFin * ( bruitGrain( vGrainPos * 2000.0 ) - 0.5 ) * ( 1.0 - smoothstep( 0.7, 1.8, gl_FragCoord.z / gl_FragCoord.w ) );');
    }
    if (o.detail) {          // [dehors] de pres, le feuillage de la meme image, plus fin, se pose sur une haie ou un arbre (sa clarte seulement, autour de sa moyenne) et en decoupe le bord
      sh.uniforms.detailPres = { value: o.detail };
      f = f.replace('#include <common>', '#include <common>\nuniform vec2 detailPres;').replace('#include <map_fragment>', `#include <map_fragment>
	float presD = 1.0 - smoothstep( 2.5, 7.0, gl_FragCoord.z / gl_FragCoord.w );${LEGER || Q.get('haies') === '0' ? '' : ' { vec2 tD = vec2( textureSize( map, 0 ) ); presD = max( presD, 1.0 - smoothstep( 0.45, 1.10, max( length( dFdx( vMapUv ) * tD ), length( dFdy( vMapUv ) * tD ) ) ) ); }'} vec2 qD = vMapUv * vec2( detailPres.x, detailPres.x * 1.25 ), gx = dFdx( qD ), gy = dFdy( qD ); gx.y *= 0.8; gy.y *= 0.8;
	if ( presD > 0.0 ) { vec2 wD = vec2( fract( qD.x + 0.37 ), 0.42 + 0.40 * abs( fract( qD.y ) * 2.0 - 1.0 ) );
		vec4 fD = textureGrad( map, wD, gx, gy ), mD = textureLod( map, wD, 5.0 ); float rD = dot( fD.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) / max( dot( mD.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.015 );
		diffuseColor.rgb *= mix( 1.0, clamp( rD, 0.35, 2.0 ), detailPres.y * presD ); diffuseColor.a += ( clamp( rD, 0.4, 1.6 ) - 1.0 ) * 1.6 * diffuseColor.a * ( 1.0 - diffuseColor.a ) * presD;
		float presE = 1.0 - smoothstep( 0.5, 1.7, gl_FragCoord.z / gl_FragCoord.w );          // (de tout pres : une seconde couche, plus fine, sans miroir : deux lectures decalees, l'une dans l'autre)
		if ( presE > 0.0 ) { vec3 kE = vec3( 0.2126, 0.7152, 0.0722 ); vec2 qE = qD * 8.2 + vec2( 0.21, 0.13 ), hE = gx * vec2( 8.2, 4.1 ), iE = gy * vec2( 8.2, 4.1 ); float yE = fract( qE.y ), zE = fract( qE.y + 0.5 );
			vec2 aE = vec2( fract( qE.x + 0.31 * floor( qE.y ) ), 0.42 + 0.40 * yE ), bE = vec2( fract( qE.x + 0.47 + 0.31 * floor( qE.y + 0.5 ) ), 0.42 + 0.40 * zE );
			float rA = dot( textureGrad( map, aE, hE, iE ).rgb, kE ) / max( dot( textureLod( map, aE, 5.0 ).rgb, kE ), 0.015 ), rB = dot( textureGrad( map, bE, hE, iE ).rgb, kE ) / max( dot( textureLod( map, bE, 5.0 ).rgb, kE ), 0.015 );
			float bordE = min( min( bE.x, 1.0 - bE.x ), min( zE, 1.0 - zE ) ) - min( min( aE.x, 1.0 - aE.x ), min( yE, 1.0 - yE ) ) + 0.05 * ( rB - rA );          // (loin des bords de l'image, dans les deux sens)
			diffuseColor.rgb *= mix( 1.0, clamp( mix( rA, rB, smoothstep( -0.10, 0.10, bordE ) ), 0.4, 1.8 ), detailPres.y * presE ); } }`);
    }
    sh.fragmentShader = f; if (sol) ensoleiller(sh, sol.S, sol.f);
  };
  mat.customProgramCacheKey = () => (sol ? 'sol' : '') + (o.dehors ? 'devd' : o.herbe ? 'devh' : 'dev') + (STANDARD ? 's' : 't') + (o.grain ? 'g' : '') + (o.tranche ? 'c' : '') + (o.detail ? 'h' : '');
  mat.dithering = true;
  return mat;
}

// ------------------------------------------------------------------------------------------------ la scene
const toile = $('vue');
const rendu = new THREE.WebGLRenderer({ canvas: toile, antialias: Q.get('aa') !== '0', stencil: true, powerPreference: 'high-performance' });
rendu.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
rendu.outputColorSpace = THREE.LinearSRGBColorSpace; rendu.toneMapping = THREE.NoToneMapping;      // la table 3D rend deja la couleur affichee
const scene = new THREE.Scene();          // le fond, vu par les jeux entre deux facades : un brun tres sombre, jamais du noir pur (?fond=ff00ff pour chercher une fente)
scene.background = Q.has('fond') ? new THREE.Color(parseInt(Q.get('fond'), 16)) : new THREE.Color().setRGB(22 / 255, 19 / 255, 16 / 255, THREE.LinearSRGBColorSpace);
const cam = new THREE.PerspectiveCamera(43, 16 / 9, 0.05, 600);
// (patch_image.py) >>> LA PASSE FINALE : a la souris, l'image dessinee est relue dans la carte et repassee une fois (nettete legere, relief des matieres, ombres plus profondes) ; au doigt, la meme droite sans relecture. ?image=0 l'eteint
const IMG = Q.get('image') === '0' ? null : { biais: 0, aniso: 16, lieux: [[417, -495, -1, 1.10, -0.010, 0.2, 0.45, 0.15], [530, 40, 0, 1.08, -0.015, 0.35, 0.45, 0.3]], affine: Q.get('affine') === '0' ? 0 : 16, passe: !LEGER, allume: true, force: Q.has('image'), mince: Q.get('image') === 'mince' };          // (?image=mince : la passe sans le relief, la version legere)
if (IMG) {
  (Q.get('image') || '').split(',').forEach((x, i, L) => { const k = ['net', 'relief', 'pente', 'decalage', 'biais', 'aniso', 'blanc'][i]; if (L.length > 1 && k && x !== '' && isFinite(x)) { IMG[k] = Number(x); IMG.fixe = true; } });
  if (IMG.fixe) IMG.lieux = [[0, 0, 0, IMG.pente === undefined ? 1 : IMG.pente, IMG.decalage || 0, IMG.net || 0, IMG.relief || 0, IMG.blanc || 0]];
  // le reglage du lieu : melange des lieux connus selon la distance (un etage compte six fois) ; continu partout, aucun saut en passant une porte
  const reglerI = () => { const x = cam.position.x / 0.0254, y = - cam.position.z / 0.0254, z = cam.position.y / 0.0254 - 63, r = [0, 0, 0, 0, 0]; let s = 0;
    for (const L of IMG.lieux) { const h = 6 * (z - L[2]), d = (x - L[0]) ** 2 + (y - L[1]) ** 2 + h * h + 3600, w = 1 / (d * d); s += w; for (let k = 0; k < 5; k++) r[k] += w * L[k + 3]; } return IMG.dit = r.map((v) => v / s); };
  IMG.niveau = { value: IMG.biais }; window.__image = IMG;
  const oeilI = new THREE.Camera(), plein = new THREE.PlaneGeometry(2, 2), base = { depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'varying vec2 vU; void main() { vU = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }' };
  const planDe = (S, m) => { const o = new THREE.Mesh(plein, new THREE.ShaderMaterial(Object.assign(m, base))); o.frustumCulled = false; o.renderOrder = S.children.length; S.add(o); };
  // la droite seule (y = pente x + decalage), sans relire l'image : la carte ote un gris, puis ajoute une part de ce qui est deja la
  const sceneD = new THREE.Scene(), ote = { value: 0 }, ajoute = { value: 0 }, voileD = (v, eq, src) => planDe(sceneD, { uniforms: { v }, fragmentShader: 'uniform float v; void main() { gl_FragColor = vec4( vec3( v ), 1.0 ); }', transparent: true, blending: THREE.CustomBlending, blendEquation: eq, blendSrc: src, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  voileD(ote, THREE.ReverseSubtractEquation, THREE.OneFactor); voileD(ajoute, THREE.AddEquation, THREE.DstColorFactor);
  // la passe entiere
  const sceneP = new THREE.Scene(), u = { vue: { value: null }, pas: { value: new THREE.Vector2() }, reg: { value: new THREE.Vector4() }, blanc: { value: 0 } }; let tex = null, neuve = false;
  if (IMG.passe) planDe(sceneP, { uniforms: u, fragmentShader: `
    uniform sampler2D vue; uniform vec2 pas; uniform vec4 reg; uniform float blanc; varying vec2 vU; const vec3 LU = vec3( 0.2126, 0.7152, 0.0722 );
    void main() {
      vec3 c = textureLod( vue, vU, 0.0 ).rgb, n = textureLod( vue, vU + vec2( 0.0, pas.y ), 0.0 ).rgb, s = textureLod( vue, vU - vec2( 0.0, pas.y ), 0.0 ).rgb, e = textureLod( vue, vU + vec2( pas.x, 0.0 ), 0.0 ).rgb, o = textureLod( vue, vU - vec2( pas.x, 0.0 ), 0.0 ).rgb;
      vec3 mn = min( c, min( min( n, s ), min( e, o ) ) ), mx = max( c, max( max( n, s ), max( e, o ) ) );
      vec3 p = - sqrt( clamp( min( mn, 1.0 - mx ) / max( mx, vec3( 1e-4 ) ), 0.0, 1.0 ) ) * reg.x, f = ( c + p * ( n + s + e + o ) ) / ( 1.0 + 4.0 * p );          // (la nettete : moins forte la ou le contraste est deja grand)
      if ( reg.y > 0.0 ) { vec2 d = pas * 2.0; vec3 b = 0.25 * ( textureLod( vue, vU + d, 2.0 ).rgb + textureLod( vue, vU - d, 2.0 ).rgb + textureLod( vue, vU + vec2( d.x, - d.y ), 2.0 ).rgb + textureLod( vue, vU + vec2( - d.x, d.y ), 2.0 ).rgb );
      float r = dot( c - b, LU ); f += r * reg.y * smoothstep( 0.004, 0.016, abs( r ) ) / ( 1.0 + 100.0 * r * r ); }          // (le relief : l'ecart avec les alentours ; rien sur un mur uni, peu sur une arete franche)
      f = clamp( f, 0.0, 1.0 ) * reg.z + reg.w; f = 0.5 * ( f + sqrt( f * f - 0.06 * reg.w ) ); vec3 w = 1.0 - f; f = 1.0 - 0.5 * ( w + sqrt( w * w + 0.02 * max( reg.z + reg.w - 1.0, 0.0 ) ) );          // (la droite ; son pied et son epaule sont adoucis : ni les noirs ni les blancs ne perdent leurs details)
      float y = dot( f, LU ), k = max( f.r, max( f.g, f.b ) ) - min( f.r, min( f.g, f.b ) ); f = mix( f, vec3( y ), blanc * smoothstep( 0.70, 0.95, y ) * ( 1.0 - smoothstep( 0.08, 0.22, k ) ) * smoothstep( -0.03, 0.0, f.r - f.g ) );          // (les blancs : un mur ou un plafond tres clair perd une part de son jaune, comme sur les photos ; la pelouse, un abat-jour et le ciel pale gardent leur couleur)
      gl_FragColor = vec4( clamp( f, 0.0, 1.0 ), 1.0 ); }` });
  // AU REPOS, L'IMAGE S'AFFINE (?affine=0 l'eteint) : des que rien ne bouge depuis un tiers de seconde, seize images decalees d'une fraction de point se moyennent : les bords, les feuillages, les barreaux
  // et les petits dessins deviennent lisses comme sur une photo. Au moindre geste, la page reprend son dessin ordinaire. Ensuite, plus rien ne se dessine : la carte se repose
  { const g = rendu.getContext(); if (!g.getExtension('EXT_color_buffer_float') && !g.getExtension('EXT_color_buffer_half_float')) IMG.affine = 0; }
  const sceneM = new THREE.Scene(), uM = { vue: { value: null }, part: { value: 1 } }; let somme = null, rang = 0, dernier = 0, enAffinage = false;
  if (IMG.passe) planDe(sceneM, { uniforms: uM, fragmentShader: 'uniform sampler2D vue; uniform float part; varying vec2 vU; void main() { gl_FragColor = vec4( textureLod( vue, vU, 0.0 ).rgb, part ); }', transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const moyenner = (r, part) => { uM.part.value = part; uM.vue.value = tex; r.setRenderTarget(somme); r.render(sceneM, oeilI); r.setRenderTarget(null); };
  const halton = (i, b) => { let f = 1, v = 0; while (i > 0) { f /= b; v += f * (i % b); i = Math.floor(i / b); } return 2 * v - 1; };
  const tourI = () => { requestAnimationFrame(tourI); if (!IMG.affine || !IMG.passe || !IMG.allume || !dernier || rang >= IMG.affine || performance.now() - dernier < 300 || toile.width * toile.height > 5e6) return;          // (un tres grand ecran a deja des points assez fins)
    const P = cam.projectionMatrix, I = cam.projectionMatrixInverse, e8 = P.elements[8], e9 = P.elements[9], inv = I.clone(), avantDessin = scene.onBeforeRender; avantDessin.call(scene, rendu, scene, cam, null); scene.onBeforeRender = () => {};          // (le gazon : ses cellules restent celles du regard, et ces images ne comptent pas dans sa mesure de vitesse)
    P.elements[8] += halton(rang + 1, 2) / toile.width; P.elements[9] += halton(rang + 1, 3) / toile.height; I.copy(P).invert(); enAffinage = true; IMG.niveau.value = IMG.biais - 0.5;
    try { rendu.render(scene, cam); IMG.rang = ++rang; } finally { scene.onBeforeRender = avantDessin; enAffinage = false; IMG.niveau.value = IMG.biais; P.elements[8] = e8; P.elements[9] = e9; I.copy(inv); } };
  if (IMG.passe && IMG.affine) requestAnimationFrame(tourI);
  IMG.repos = () => IMG.passe && IMG.affine > 0 && window.__complet !== false && performance.now() > 20000;          // (la mesure de lumiere de la page, quatre fois par seconde, ne redessine plus une image ou rien n'a change)
  // la page complete sous 38 images par seconde pendant 120 images de suite : la passe s'eteint, la droite reste (aucun saut de ton)
  let nI = 0, sI = 0, attendI = false; const juger = () => { if (attendI || IMG.force || window.__complet === false) return; attendI = true; const t = performance.now(); requestAnimationFrame(() => { attendI = false; const d = performance.now() - t; if (d > 400) return; nI++; sI += d; if (nI < 120) return;
    if (sI / nI > 26) { IMG.passe = false; IMG.niveau.value = 0; console.log('image : ' + (sI / nI).toFixed(0) + ' ms par image ; la passe finale est eteinte'); } nI = sI = 0; }); };
  const suite = scene.onAfterRender; scene.onAfterRender = function (r) {
    suite.apply(this, arguments); if (!IMG.allume || r.getRenderTarget()) return; const auto = r.autoClear;          // (l'ecran seulement : ni les miroirs, ni les petits rendus de mesure)
    try { const q = reglerI(); u.reg.value.set(q[2] * 0.2, IMG.mince ? 0 : q[3], q[0], q[1]); u.blanc.value = q[4];
    { let p = q[0], b = q[1]; if (b < -0.045) { p = 1 + (p - 1) * 0.045 / - b; b = -0.045; } p = Math.min(p, 1.035 - b); ote.value = - b / p; ajoute.value = p - 1; }          // (sans pied ni epaule, la droite seule reste plus prudente)
    if (IMG.passe) { const L = toile.width, H = toile.height; if (!L || !H) return;
      if (!tex || tex.image.width !== L || tex.image.height !== H) { if (tex) tex.dispose(); neuve = true; tex = new THREE.FramebufferTexture(L, H); tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; u.pas.value.set(1 / L, 1 / H); if (somme) somme.dispose(); somme = null; enAffinage = false; }
      if (enAffinage) { if (!somme) somme = new THREE.WebGLRenderTarget(L, H, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true });
        const a = r.autoClear; r.autoClear = false; if (!rang) moyenner(r, 1); r.copyFramebufferToTexture(tex); moyenner(r, 1 / (rang + 2)); r.autoClear = a; u.vue.value = somme.texture; }          // (la premiere : l'image ordinaire, encore dans « tex »)
      else { juger(); IMG.rang = rang = 0; dernier = performance.now(); const g = r.getContext(); if (neuve) for (let k = 0; k < 4 && g.getError(); k++); r.copyFramebufferToTexture(tex); if (!IMG.mince) { r.state.bindTexture(g.TEXTURE_2D, r.properties.get(tex).__webglTexture); g.generateMipmap(g.TEXTURE_2D); r.state.unbindTexture(); } u.vue.value = tex;
        if (neuve && g.getError()) { IMG.passe = false; IMG.niveau.value = 0; } neuve = false; } }          // (un navigateur qui refuse la copie garde son image ordinaire, avec la droite seule)
    const i = r.info, n = i.render.calls, t = i.render.triangles, a = r.autoClear; r.autoClear = false; r.render(IMG.passe ? sceneP : sceneD, oeilI); r.autoClear = a; i.render.calls = n; i.render.triangles = t;          // (le compte de la page reste celui de la maison)
    } catch (e) { IMG.allume = false; IMG.niveau.value = 0; r.setRenderTarget(null); r.autoClear = auto; console.warn('image : la passe est arretee', e); } };          // (une faute ici n'arrete jamais la page : l'image ordinaire reste)
}
// (patch_image.py) <<<
const vue = { pos: new THREE.Vector3(), cap: 0, site: 0, focale: null, decentre: 0 };          // cap : 0 = vers +y du plan ; site : vers le haut
let M = null, bvh = null, solY = 0, pret = false, sale = true, refletNet = null;

function cadrer() {
  const l = toile.clientWidth, h = toile.clientHeight; if (!l || !h) return;
  rendu.setSize(l, h, false); const a = l / h; cam.aspect = a;
  if (vue.focale) cam.fov = 2 * Math.atan(18 / vue.focale / Math.max(a, 1)) * 180 / Math.PI;          // la focale d'une image fixe (capteur de 36 mm de large)
  else cam.fov = 2 * Math.atan(Math.tan(35 * Math.PI / 180) / Math.max(a, 1.2)) * 180 / Math.PI;       // 70 degres a l'horizontale
  cam.updateProjectionMatrix();
  if (vue.decentre) cam.projectionMatrix.elements[9] = 2 * vue.decentre * a;                          // le decentrement vertical des images fixes (verticales droites)
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  sale = true;
}
function poser() { U.regard.value.set(Math.sin(vue.cap), -Math.cos(vue.cap)); cam.position.copy(vue.pos); cam.rotation.set(vue.site, -vue.cap, 0, 'YXZ'); cam.updateMatrixWorld(); sale = true; }
function viser(pos, cible, focale) {          // pos, cible : pouces du plan
  vue.pos.copy(versPage(pos[0], pos[1], pos[2])); const dx = cible[0] - pos[0], dy = cible[1] - pos[1], dz = cible[2] - pos[2], dh = Math.hypot(dx, dy);
  vue.cap = Math.atan2(dx, dy);
  if (focale) { vue.focale = focale; vue.site = 0; vue.decentre = dz / dh * focale / 36; }           // comme vues_int.camera : la camera d'aplomb, le cadre decentre
  else { vue.focale = null; vue.decentre = 0; vue.site = Math.atan2(dz, dh); }
  cadrer(); poser();
}

function sphere(tex, bas, bande, pre = [0, 0, 0]) {          // un panorama equirectangulaire de Blender, vu de son centre ; bas : la premiere ligne de la texture est le bas de l'image
  // bande : { tex, lat0, lat1 } : la bande de l'horizon, plus fine (un texel par pixel a l'ecran), par-dessus le panorama entier
  return new THREE.ShaderMaterial({
    uniforms: { carte: { value: tex }, pre: { value: new THREE.Vector3(...pre) }, masque: U.masque, carte2: { value: bande ? bande.tex : tex }, lats: { value: bande ? new THREE.Vector2(bande.lat0, bande.lat1) : new THREE.Vector2(9, 9) } }, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec3 d; uniform sampler2D carte; uniform sampler2D carte2; uniform vec2 lats; uniform float masque; uniform vec3 pre;
      void main() { vec3 n = normalize( d ); float lon = atan( n.x, -n.z ), lat = asin( clamp( n.y, -1.0, 1.0 ) );
        vec2 uv = vec2( lon / 6.28318530718 + 0.5, lat / 3.14159265359 + 0.5 ); ${bas ? '' : 'uv.y = 1.0 - uv.y;'}
        vec3 c = texture2D( carte, uv ).rgb;
        if ( lat > lats.x && lat < lats.y ) { float v = ( lat - lats.x ) / ( lats.y - lats.x ); float m = smoothstep( 0.0, 0.04, v ) * smoothstep( 1.0, 0.96, v );
          c = mix( c, texture2D( carte2, vec2( uv.x, 1.0 - v ) ).rgb, m ); }
        c += pre * ( 1.0 - smoothstep( -1.42, -1.12, degrees( lat ) ) );          // [dehors] la pelouse au-dela du terrain : gardee sombre dans l'image, pour les fenetres de l'interieur
        gl_FragColor = vec4( masque > 0.5 ? vec3( 1.0 ) : c, 1.0 ); }`,
  });
}

// [dehors] La vitre vue du dehors, comme le verre de Cycles (materiaux.verre) : la part reflechie vaut plancher + (1 - plancher) x Fresnel
// (indice 1,75), et le reflet est le panorama des reflets lu directement dans la direction reflechie : net, il garde le vert des arbres.
function vitreNette(avecReleve) {
  const v = M.vitre, sh = new THREE.ShaderMaterial({
    uniforms: { carte: { value: refletNet }, poseDev: U.poseDev, masque: U.masque, teinteDehors: U.teinteDehors, plancher: { value: v.plancher }, indice: { value: v.indice }, gain: { value: v.gain || 1 }, fond: { value: new THREE.Vector3(...(v.fond || [0, 0, 0])) },
      teinte: { value: new THREE.Vector3(...(v.teinte || [1, 1, 1])) }, releve: { value: avecReleve ? (v.releve || 0) : 0 }, renfort: { value: new THREE.Vector2(...(avecReleve && v.renfort ? v.renfort : [0, 0])) } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, vertexColors: !!avecReleve,
    // le releve du reflet de chaque carreau (enveloppe.py, attribut « axe », composante y) arrive dans la couleur du sommet : (y + 1) / 2
    vertexShader: `varying vec3 pm; varying vec3 nm; varying float rel;
      void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); pm = w.xyz; nm = mat3( modelMatrix ) * normal; rel = 0.0;
        #ifdef USE_COLOR
          rel = color.r * 2.0 - 1.0;
        #endif
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 pm; varying vec3 nm; varying float rel; uniform sampler2D carte; uniform float plancher; uniform float indice; uniform float gain; uniform vec3 fond; uniform vec3 teinte; uniform float releve; uniform vec2 renfort;
      ${DEV_STANDARD}
      void main() { vec3 n = normalize( nm ), v = normalize( cameraPosition - pm ); if ( dot( n, v ) < 0.0 ) n = - n;
        float c = dot( n, v ), g = indice * indice - 1.0 + c * c, f = 1.0;
        if ( g > 0.0 ) { g = sqrt( g ); float a = ( g - c ) / ( g + c ), b = ( c * ( g + c ) - 1.0 ) / ( c * ( g - c ) + 1.0 ); f = 0.5 * a * a * ( 1.0 + b * b ); }
        f = plancher + ( 1.0 - plancher ) * f;
        // comme vues.py : un carreau releve (0 < rel < 1) reflete plus fort ; une valeur negative renforce le reflet sans le relever
        if ( rel > 0.01 && rel < 0.99 ) f += renfort.x * rel; f = min( 1.0, f + max( - renfort.y * rel, 0.0 ) );
        vec3 nr = normalize( n + vec3( 0.0, releve * max( rel, 0.0 ), 0.0 ) );          // la normale relevee, pour le reflet seulement (les vitres basses de l'avant)
        vec3 r = reflect( - v, nr ); vec2 uv = vec2( atan( r.x, - r.z ) / 6.28318530718 + 0.5, asin( clamp( r.y, -1.0, 1.0 ) ) / 3.14159265359 + 0.5 );
        vec3 e = texture2D( carte, uv ).rgb * teinte * gain * f;
        // l'addition se fait a l'ecran sur des valeurs deja developpees : ajouter developper( e ) au fond sombre donnait des vitres trop
        // claires (mesure de la v1 : +9 a +14 points). On ajoute donc ce qui manque pour que fond + reflet soit developpe ENSEMBLE.
        gl_FragColor = vec4( masque > 0.5 ? vec3( 0.0 ) : developper( e + fond, poseDev ) - developper( fond, poseDev ), 1.0 ); }`,
  });
  return sh;
}

async function demarrer() {
  const esp = Q.get('espace') || 'dehors';          // [dehors] ma copie ouvre le dehors
  M = await (await fetch(DON + esp + '.json' + VERSION)).json();
  // les annexes de l'espace (le dehors proche, en vraie geometrie) : memes fichiers, memes regles
  const morceaux = [M];
  { const R = await Promise.all((M.annexes || []).map((a) => fetch(DON + a + '.json' + VERSION))); for (const r of R) if (r.ok) morceaux.push(await r.json()); }
  for (const X of morceaux) { Object.assign(TAILLES, X.fichiers); Object.assign(EMPREINTES, X.empreintes); }          // (empreintes)
  etat.total = morceaux.reduce((t, X) => t + Object.values(selonSoleil(X).fichiers).reduce((a, b) => a + b, 0), 0) || 1;
  const choix = M.developpements[Q.get('dev') || 'a'] || M.developpements.a;
  STANDARD = choix.table === 'standard';          // [dehors]
  U.poseDev.value = Math.pow(2, Q.has('pose') ? Number(Q.get('pose')) : choix.pose);
  U.poseDehors.value = (M.retenue_vitre || 0.297) * Math.pow(2, choix.pose - M.pose);          // [dehors] vu du dehors, la vitre retient ce qui est derriere elle
  if (M.teinte_vitre) U.teinteDehors.value.set(...M.teinte_vitre);
  if (M.herbe) U.herbe.value.set(...M.herbe);
  const dehorsNom = M.dehors[Q.get('dev') || 'a'] || M.dehors.a;
  if (M.boite_reflet && !Q.get('sansboite')) { const b = M.boite_reflet, p0 = versPage(b[0], b[1], b[2]), p1 = versPage(b[3], b[4], b[5]); U.boiteMin.value.copy(p0).min(p1); U.boiteMax.value.copy(p0).max(p1); }
  if (M.fond_sol) {          // une plaque unie sous le plancher, dans les murs : ce que le tri de visibilite aurait manque du plancher (sous l'escalier) ne montre pas le terrain
    const b = M.fond_sol, a = versPage(b[0], b[1], M.sol - 1.5), c = versPage(b[2], b[3], M.sol - 1.5);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(c.x - a.x), Math.abs(c.z - a.z)), new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(120 / 255, 104 / 255, 84 / 255, THREE.LinearSRGBColorSpace) }));
    pl.rotation.x = -Math.PI / 2; pl.position.set((a.x + c.x) / 2, a.y, (a.z + c.z) / 2); pl.updateMatrix(); pl.matrixAutoUpdate = false; scene.add(pl);
  }
  U.sonde.value.copy(versPage(...M.dehors.centre)); U.refletRef.value = Q.has('ro') ? Number(Q.get('ro')) : (M.reflet_ref || 0.5);
  if (M.compresser) preparerBC1();          // [dehors]
  // LE GAZON EN BRINS (outils/patch_gazon.py) : dehors/gazon.js, demande avec la version de la page ; « ?gazon=0 » : le gazon a plat, comme avant
  const pGazon = Q.get('gazon') === '0' ? null : import('./gazon.js' + (typeof VERSION === 'string' ? VERSION : '')).catch((e) => { console.log('gazon : ' + e.message + ' ; il reste a plat'); return null; });
  // tout part en meme temps
  const pTable = STANDARD ? null : recevoir(choix.table);
  const pCol = recevoir(M.collision);
  const pReflet = M.fichiers[M.reflet] ? recevoir(M.reflet).then(exr) : null;
  const pDehors = M.fichiers[dehorsNom] ? image(dehorsNom, false, PART('panorama')) : null;
  const bandeNom = M.dehors['bande_' + (Q.get('dev') || 'a')], pBande = bandeNom && M.fichiers[bandeNom] ? image(bandeNom, false, PART('panorama')) : null;
  for (const X of morceaux) {
    X.pGlb = recevoir(X.glb);
    const P2 = X.pages.map((p) => { if (Q.get('leger') === '0' || !X.fichiers[p.couleur_legere] || !X.fichiers[p.lumiere_legere] || !/\.exr$/.test(p.lumiere_legere)) return p; etat.total -= X.fichiers[p.couleur] + X.fichiers[p.lumiere]; return { ...p, couleur: p.couleur_legere, lumiere: p.lumiere_legere, reduite: true }; }); X.reduites = P2.map((p) => !!p.reduite);          // (programme) le decor en deux temps ; au telephone, les reduites restent (100 Mo de moins dans la carte, 11 Mo de moins a telecharger)
    X.pCoul = P2.map((p) => { const part = Math.min(1, PART('couleur') * (p.reduite ? 2 : 1)); return !X.fichiers[p.couleur] ? null : (BC1 && M.compresser) ? imageBC1(p.couleur).catch((e) => { console.warn('compression impossible, image ordinaire : ' + e.message); return image(p.couleur, true, part); }) : image(p.couleur, true, part); });
    X.pLum = P2.map((p) => !X.fichiers[p.lumiere] ? null : /\.exr$/.test(p.lumiere) ? recevoir(p.lumiere).then(exr) : image(p.lumiere, true, PART('lumiere')));          // [dehors] la lumiere en 8 bits sRGB sans perte (echelle dans le manifeste)
    X.pTex = {}; const parFichier = {}; for (const [nom, t] of Object.entries(X.textures || {})) X.pTex[nom] = parFichier[t.fichier] || (parFichier[t.fichier] = image(t.fichier, true, t.repete ? 1 : PART('photo') * (LEGER && t.part ? t.part : 1)));          // (un fichier cite par plusieurs sols — la tuile d'herbe du terrain, des abords de la rue, de la pelouse large — n'est charge qu'une fois)
             // (les tuiles de detail du sol restent entieres : elles sont petites et portent le grain)          // [dehors] les photos (sol, haies, arbres)
  }

  // la table du developpement : 48 x 48 x 48, trois octets par case
  if (pTable) { const b = new Uint8Array(await pTable), n = 48, d = new Uint8Array(n * n * n * 4);
    for (let i = 0; i < n * n * n; i++) { d[4 * i] = b[3 * i]; d[4 * i + 1] = b[3 * i + 1]; d[4 * i + 2] = b[3 * i + 2]; d[4 * i + 3] = 255; }
    const t = new THREE.Data3DTexture(d, n, n, n); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; U.tableDev.value = t; }

  const aniso = Math.min(IMG && !LEGER ? IMG.aniso : 8, rendu.capabilities.getMaxAnisotropy());
  let memoire = 48 * 48 * 48 * 4;
  // le reflet d'ambiance : un panorama rendu par Cycles au centre de l'espace
  if (pReflet) {
    const t = textureExr(await pReflet); const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), sphere(t, true)));
    const g = new THREE.PMREMGenerator(rendu); scene.environment = g.fromScene(s, 0, 0.1, 100).texture; g.dispose(); if (M.vitre) { refletNet = t; t.wrapS = THREE.RepeatWrapping; memoire += t.image.width * t.image.height * 8; } else t.dispose(); memoire += 768 * 1024 * 8;          // [dehors] le panorama reste, pour le reflet net des vitres
  }
  // le dehors lointain : un panorama deja developpe, rendu par Cycles au centre de l'espace
  if (pDehors) {
    const t = await pDehors; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; memoire += t.image.width * t.image.height * 4;
    // projete depuis son centre sur des formes a leur vraie place : un sol au niveau du terrain, un mur circulaire, un plafond de ciel ;
    // la direction se prend du centre du panorama vers le point du monde : quand on marche, la pelouse et les arbres se deplacent comme en vrai
    const c = versPage(...M.dehors.centre), R = M.dehors.rayon || 32, H = 60, g = new THREE.CylinderGeometry(R, R, H, 96, 1, false);
    g.translate(0, M.dehors.terrain * PO + H / 2 - c.y, 0);
    let bande = null;
    if (pBande) { const tb = await pBande; tb.minFilter = THREE.LinearFilter; tb.generateMipmaps = false; tb.wrapS = THREE.RepeatWrapping; memoire += tb.image.width * tb.image.height * 4; bande = { tex: tb, lat0: M.dehors.bande[0] * Math.PI / 180, lat1: M.dehors.bande[1] * Math.PI / 180 }; }
    const m = new THREE.Mesh(g, sphere(t, false, bande, [0.3647, 0.3647, 0.2784])); m.position.copy(c); m.renderOrder = -1; scene.add(m);
  }
  // les modeles
  let triangles = 0, nMats = 0;
  for (const X of morceaux) {
    const coul = [], lum = [];
    for (let i = 0; i < X.pages.length; i++) {
      const c = X.pCoul[i] ? await X.pCoul[i] : null;
      if (c && c.userData.bc1) { c.anisotropy = aniso; memoire += c.image.width * c.image.height / 2 * 4 / 3; }          // [dehors] BC1 : un demi-octet par texel
      else if (c) { c.anisotropy = aniso; c.generateMipmaps = true; c.minFilter = THREE.LinearMipmapLinearFilter; memoire += c.image.width * c.image.height * 4 * 4 / 3; }
      coul.push(c);
      let l = null;
      if (X.pLum[i]) { const d = await X.pLum[i]; if (d.isTexture) { l = d; l.minFilter = THREE.LinearFilter; l.generateMipmaps = false; memoire += l.image.width * l.image.height * 4; } else { l = textureExr(d); memoire += l.image.width * l.image.height * 8; } }
      lum.push(l);
    }
    X.coul = coul; X.lum = lum; const tex = {};          // [dehors] les photos : une texture par nom
    const comptees = new Set();
    for (const [nom, t] of Object.entries(X.textures || {})) { const c = await X.pTex[nom]; c.anisotropy = aniso; c.generateMipmaps = true; c.minFilter = THREE.LinearMipmapLinearFilter;
      if (t.repete) { c.wrapS = c.wrapT = THREE.RepeatWrapping; } if (!comptees.has(c)) { comptees.add(c); memoire += c.image.width * c.image.height * 4 * 4 / 3; } tex[nom] = c; }
    const gltf = await new Promise((oui, non) => X.pGlb.then((b) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(b, '', oui, non)));
    const mats = new Map();
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let d = null;          // la page d'atlas et la matiere : dans le nom du noeud (pNN_matiere, dNN_matiere, x_matiere, y_matiere), le sien ou celui d'un parent
      for (let n = o; n && !d; n = n.parent) d = /^([pd])(\d\d)_(.+)$/.exec(n.name) || /^([xy])()_(.+)$/.exec(n.name) || /^(?:loin_)?(f[ab]?|g|s)()_(.+)$/.exec(n.name);
      if (!d) { console.error('maillage sans page : ' + o.name); return; }
      if (/^[fgs]/.test(d[1])) { prendreSoleil(o.geometry, X.soleil);          // [dehors] f_ : une photo rendue par Cycles (fa_ : a decoupe ; fb_ : fondue par son alpha) ; g_ : la pelouse (tuile x orthophoto) ; s_ : couleur aux sommets
        const cle = d[1] + '|' + d[3]; let m = mats.get(cle);
        if (!m) {
          const t = (X.textures || {})[d[3]] || {};
          if (d[1] === 's') m = developpe(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
          else if (d[1] === 'g') { const lm = tex[t.macro]; lm.channel = 1;          // (l'orthophoto garde ses reductions : sans elles, au loin, elle scintillait et doublait le grain de la pelouse)
            const r = t.rampe || M.herbe || [10, 38, 1], tt = t.teinte || [1, 1, 1];
            m = developpe(new THREE.MeshBasicMaterial({ map: tex[d[3]], lightMap: lm, lightMapIntensity: Math.PI * (t.echelle || 1) }), { herbe: new THREE.Vector3(r[0], r[1], r[2]), teinte: new THREE.Vector3(tt[0], tt[1], tt[2]), fondu: new THREE.Vector3(...(t.fondu || [1e4, 2e4]), 1 / (t.gain || 1)) }); }
          else { m = developpe(new THREE.MeshBasicMaterial({ map: tex[d[3]], vertexColors: !!o.geometry.attributes.color, side: d[1] === 'f' ? THREE.FrontSide : THREE.DoubleSide }), t.normale ? { tranche: new THREE.Vector2(t.normale[0], -t.normale[1]), centre: t.centre ? new THREE.Vector2(t.centre[0] * PO, -t.centre[1] * PO) : null, detail: t.detail ? new THREE.Vector2(...t.detail) : null, rang: t.rang || null } : t.detail ? { detail: new THREE.Vector2(...t.detail) } : {}, SOLEIL && X.soleil && t.soleil ? { S: X.soleil, f: t.soleil } : null);
            if (d[1] === 'fa') { m.alphaTest = 0.5; m.alphaToCoverage = true; }
            if (d[1] === 'fb') { m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; } }
          if (t.recule) { m.polygonOffset = true; m.polygonOffsetFactor = 0; m.polygonOffsetUnits = t.recule; }          // (un arbre derriere un rang : tout entier derriere)
          if (t.gain) m.color.setScalar(t.gain);
          if (t.couleur) m.color.setRGB(...t.couleur.map((v) => v * (t.gain || 1)));
          m.name = cle; mats.set(cle, m); nMats++;
        }
        o.material = m; o.matrixAutoUpdate = false; if (d[1] === 'fb') o.renderOrder = 1;
        triangles += o.geometry.index.count / 3; return;
      }
      const dehors = d[1] === 'd' || d[1] === 'y';          // de l'autre cote des vitres : la pose du dehors
      const page = d[2] === '' ? -2 : Number(d[2]), nom = (o.userData && o.userData.matiere) || d[3], p = X.matieres[nom]          /* [dehors] deux noeuds de meme nom sont renommes par le chargeur (x_verre, x_verre_1) : la matiere se lit dans les extras du noeud */ || { genre: 'cuit', rug: 0.5, metal: 0, couleur: [0.8, 0.8, 0.8], emission: [0, 0, 0] };
      const cle = page + '|' + nom + (dehors ? '|d' : ''); let m = mats.get(cle);
      if (!m) {
        const o2 = { dehors, grain: page >= 0 && !dehors && M.grain ? M.grain : 0 };
        if (page >= 0) {
          // une seule face, sauf les matieres minces (rideaux, feuilles, tissus poses) : deux faces dos a dos dans le meme plan (le dessus d'un caisson contre le plafond) se disputaient les pixels
          const cote = Q.get('faces') === '2' || /rideau|leaves|feuille|plant|jete|tapis|serviette|literie|drap|wicker|noir_mat|^deco_/.test(nom) ? THREE.DoubleSide : THREE.FrontSide;
          m = developpe(new THREE.MeshStandardMaterial({ map: coul[page], lightMap: lum[page], lightMapIntensity: Math.PI * (X.pages[page].echelle || 1), roughness: p.rug, metalness: 0, side: cote }), o2);
          if (!coul[page]) m.color.setRGB(0.6, 0.6, 0.6);
          else if (p.teinte) m.color.setRGB(...p.teinte);          // (2026-12-23 : le revetement et les moulures, a mi-chemin entre les images de reference et la photo de la galerie)
          if (/noir_mat/.test(nom) && X.pages[page].classe !== 'dessous') m.defines = Object.assign({}, m.defines, { ABAT_JOUR: '' });
          if (X.pages[page].classe === 'dessous' && /noir_mat|joint/.test(nom)) m.defines = Object.assign({}, m.defines, { JOINT: '' });
          // la joue du foyer : la scene y pose une face de mur dans le meme plan que la pierre (noire, les deux s'ombrant) ; la pierre passe devant
          if (/travertin|pierre_foyer/.test(nom)) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
        } else if (p.genre === 'verre' && M.vitre && refletNet) {          // [dehors] la vitre vue du dehors : le reflet NET du panorama (lu tel quel, sans le flou de l'ambiance), ajoute a ce qui est derriere
          m = vitreNette(!!o.geometry.attributes.color);
        } else if (p.genre === 'verre') {
          // le verre des images fixes reflete 4 % de face et 13 % au plus en rasant (vues_int.py retient le reflet rasant) : sans cette borne,
          // le vantail d'une porte-patio vu de biais devenait un miroir blanc
          m = developpe(new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.03, metalness: 0, ior: 2.333, specularColor: new THREE.Color(1.92, 1.92, 1.92), specularIntensity: 0.13, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          m.stencilWrite = true; m.stencilFunc = THREE.AlwaysStencilFunc; m.stencilZPass = THREE.IncrementStencilOp;          // chaque vitre devant un point y compte pour un (voir « voileVitres »)
        } else if (p.genre === 'lampe') {          // [dehors] une lanterne eteinte : un verre sombre et brillant
          m = developpe(new THREE.MeshStandardMaterial({ color: 0x080808, roughness: 0.08, metalness: 0, side: THREE.DoubleSide }), o2);
        } else if (p.genre === 'emissif') {
          m = developpe(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), o2); m.color.setRGB(...p.emission.map((v) => Math.min(v, 30)));
        } else {
          m = developpe(new THREE.MeshStandardMaterial({ roughness: p.rug, metalness: p.genre === 'metal' || p.genre === 'miroir' ? 1 : p.metal, side: THREE.DoubleSide }), o2); m.color.setRGB(...p.couleur);
          if (/inox|brosse/.test(nom)) m.defines = Object.assign({}, m.defines, { BROSSE: '' });
        }
        m.name = cle; mats.set(cle, m); nMats++;
      }
      if (Q.get('debug')) { m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }); m.color.setHSL(Math.random(), 0.9, 0.3 + 0.4 * Math.random()); console.log('debug ' + o.name + ' #' + m.color.getHexString()); }          // ?debug=1 : une couleur par maillage
      o.material = m; o.matrixAutoUpdate = false; if (p.genre === 'verre' && page < 0) o.renderOrder = 2;
      triangles += o.geometry.index.count / 3;
    });
    scene.add(gltf.scene);
  }
  // le gazon : il se plante quand tous les sols sont la ; s'il echoue, il reste a plat
  let gazon = null; const planteur = pGazon && await pGazon;
  if (planteur) try { const X = morceaux.find((X) => X.textures && X.textures.tuile_herbe); gazon = planteur.planter({ rendu, scene, developpe, textures: X && X.textures, zone: M.zone, leger: LEGER, force: Q.get('gazon') === '1' }); memoire += gazon.octets; }
    catch (e) { console.log('gazon : ' + e.message + ' ; il reste a plat'); }
  // la collision
  const gc = await new Promise((oui, non) => pCol.then((b) => new GLTFLoader().parse(b, '', oui, non)));
  let geo = null; gc.scene.traverse((o) => { if (o.isMesh) geo = o.geometry; });
  bvh = new MeshBVH(geo); solY = M.sol * PO;

  // la pose de depart
  if (Q.has('pos') && Q.has('cible')) viser(nombres(Q.get('pos')), nombres(Q.get('cible')), Q.has('f') ? Number(Q.get('f')) : null);
  else if (Q.get('parcours') && M.depart) viser([M.depart[0], M.depart[1], M.sol + YEUX / PO], [M.parcours[0][1], M.parcours[0][2], M.sol + YEUX / PO], null);
  else if (Q.has('lieu')) {          // [dehors] le lieu d'arrivee, par son numero (comme l'autre page : le rang dans la liste, a partir de 0 ; les arrivees des portes suivent les lieux du menu) ou par son nom (un lieu du menu, ou une arrivee : « P103 », « porte d'entree »...)
    const q = Q.get('lieu'), tous = M.lieux.concat(M.arrivees || []), sans = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const l = /^\d+$/.test(q) ? tous[Math.min(Number(q), tous.length - 1)] : tous.find((l) => sans(l.nom) === sans(q) || (l.cles || []).some((c) => sans(c) === sans(q)));
    aller(l || M.lieux[0], false);
  }
  else aller(M.lieux[0], false);
  // l'interface
  ouvrirGarage(false); voisinsPresents();
  for (const l of M.lieux) { const b = document.createElement('button'); b.type = 'button'; b.textContent = l.nom; b.addEventListener('click', () => aller(l, true)); $('lieux').appendChild(b); }
  if (M.essai) $('note').textContent += ' ' + M.essai;
  setTimeout(() => $('aide').classList.add('efface'), window.matchMedia('(pointer: coarse)').matches ? 15000 : 9000);
  window.__visite = { gazon, THREE, vue, M, scene, cam, rendu, viser, adapt, stats: () => ({ leger: LEGER, bc1: BC1 && !!M.compresser, appels: rendu.info.render.calls, triangles: rendu.info.render.triangles, trianglesModele: triangles, maillages: nMats, texturesMo: memoire / 1048576, geometries: rendu.info.memory.geometries, textures: rendu.info.memory.textures }) };
  if (!Q.has('pose') && M.pose_fenetres !== undefined && M.pose_fenetres !== null) {
    adapt.active = true; adapt.haut = choix.pose; adapt.bas = choix.pose - (M.pose - M.pose_fenetres); if (M.part_dehors) { adapt.f0 = M.part_dehors[0]; adapt.f1 = M.part_dehors[1]; }
    cadrer(); poser(); adapt.pose = adapt.but = poseVoulue(); U.poseDev.value = Math.pow(2, adapt.pose);          // la premiere image est deja a sa pose
  } else if (!Q.has('pose') && M.ombre) {          // [dehors] la pose monte quand le regard est surtout fait de surfaces a l'ombre (voir « poseVoulue »)
    adapt.active = true; adapt.ombre = M.ombre; adapt.haut = choix.pose; cadrer(); poser(); adapt.pose = adapt.but = poseVoulue(); U.poseDev.value = Math.pow(2, adapt.pose); U.poseDehors.value = (M.retenue_vitre || 0.297) * Math.pow(2, adapt.pose - M.pose);
  }
  cadrer(); rendu.compile(scene, cam); rendu.render(scene, cam);
  if (Q.get('nu')) $('charge').remove(); else { $('charge').classList.add('fini'); setTimeout(() => $('charge').remove(), 700); }
  if (!LEGER && morceaux.some((X) => X.reduites.includes(true))) { window.__complet = false; (async () => {          // (programme) le second temps du decor : les images entieres a la place des reduites
    for (const X of morceaux) for (let i = 0; i < X.pages.length; i++) { if (!X.reduites[i]) continue; const p = X.pages[i], c0 = X.coul[i], l0 = X.lum[i];
      try { const [c, d] = await Promise.all([BC1 && M.compresser ? imageBC1(p.couleur).catch(() => image(p.couleur, true, PART('couleur'))) : image(p.couleur, true, PART('couleur')), recevoir(X.pages[i].lumiere).then(exr)]), l = textureExr(d); c.anisotropy = aniso; if (!c.userData.bc1) { c.generateMipmaps = true; c.minFilter = THREE.LinearMipmapLinearFilter; }
        rendu.initTexture(c); rendu.initTexture(l); scene.traverse((o) => { for (const m of [].concat(o.material || [])) { if (c0 && m.map === c0) m.map = c; if (l0 && m.lightMap === l0) m.lightMap = l; } });
        const pc = (t) => t.image.width * t.image.height * (t.userData.bc1 ? 0.5 : 4) * 4 / 3; memoire += pc(c) - (c0 ? pc(c0) : 0) + (l.image.width * l.image.height - (l0 ? l0.image.width * l0.image.height : 0)) * 8; X.coul[i] = c; X.lum[i] = l; if (c0) c0.dispose(); if (l0) l0.dispose(); sale = true;
      } catch (e) { console.log('decor entier : ' + (e && e.message) + ' ; les images reduites restent'); } }
    window.__complet = true; console.log('decor entier : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s'); })(); } else window.__complet = true;
  pret = true; window.__pret = true;
  console.log('pret : premiere image en ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s ; ' + JSON.stringify(window.__visite.stats()));
  if (Q.get('parcours')) parcourir();
  else if (!LEGER && !Q.get('nu') && Q.get('leger') !== '0') setTimeout(() => import('../interieur/avance.js').then((m) => m.devancer('interieur', 'vestibule')).catch(() => {}), 1200);          // (avance.js) pendant qu'on regarde la maison, le rez-de-chaussee entre dans la reserve du navigateur
  requestAnimationFrame(boucle);
}

// ------------------------------------------------------------------------------------------------ marcher
const seg = new THREE.Line3(), boite = new THREE.Box3(), pt = new THREE.Vector3(), pc = new THREE.Vector3(), rayon = new THREE.Ray(), bas = new THREE.Vector3(0, -1, 0);
let but = null, arrive = null, bloque = 0, mieux = Infinity;          // la destination d'un clic ; ce qu'on appelle a l'arrivee ; le temps passe sans avancer
const touches = new Set();
function dansLaZone(p) {          // la limite invisible de l'essai (pouces du plan)
  if (M.zone) {          // [dehors] le terrain : des polygones (pouces du plan) ; hors d'eux, le visiteur est ramene au bord le plus proche
    const x = p.x / PO, y = -p.z / PO; let dedans = false, mx = 0, my = 0, md = 1e18;
    for (const P of M.zone) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [xi, yi] = P[i], [xj, yj] = P[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dedans = !dedans;
      const ex = xj - xi, ey = yj - yi, t = Math.max(0, Math.min(1, ((x - xi) * ex + (y - yi) * ey) / (ex * ex + ey * ey))), qx = xi + t * ex, qy = yi + t * ey, dd = (x - qx) ** 2 + (y - qy) ** 2;
      if (dd < md) { md = dd; mx = qx; my = qy; }
    }
    if (dedans) return false; p.x = mx * PO; p.z = -my * PO; return true;
  }
  const m = M.marche, x = p.x / PO, y = -p.z / PO; let hors = false;
  if (x < m[0]) { p.x = m[0] * PO; hors = true; } if (x > m[2]) { p.x = m[2] * PO; hors = true; }
  if (y < m[1]) { p.z = -m[1] * PO; hors = true; } if (y > m[3]) { p.z = -m[3] * PO; hors = true; }
  return hors;
}
function pousser(p) {          // sort la capsule du visiteur de tout ce qu'elle touche (a l'horizontale)
  const y0 = p.y - YEUX;
  seg.start.set(p.x, y0 + 0.30 + RAYON, p.z); seg.end.set(p.x, y0 + 1.75 - RAYON, p.z);
  boite.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end); boite.min.addScalar(-RAYON); boite.max.addScalar(RAYON);
  bvh.shapecast({
    intersectsBounds: (b) => b.intersectsBox(boite),
    intersectsTriangle: (tri) => {
      const d = tri.closestPointToSegment(seg, pt, pc);
      if (d < RAYON) { pc.sub(pt); pc.y = 0; const n = pc.length(); if (n > 1e-6) { pc.multiplyScalar((RAYON - d) / n); seg.start.add(pc); seg.end.add(pc); } }
    },
  });
  p.x = seg.start.x; p.z = seg.start.z;
}
function sol(p) {          // la hauteur du plancher sous le visiteur
  rayon.origin.set(p.x, p.y - YEUX + 0.6, p.z); rayon.direction.copy(bas);
  const h = bvh.raycastFirst(rayon, THREE.DoubleSide);
  return h && h.distance < 1.6 ? h.point.y : solY;
}
const sonde = new THREE.Vector3();
function deplacer(dx, dz) {          // un deplacement horizontal, par petits pas ; rend la distance vraiment parcourue
  const d = Math.hypot(dx, dz); if (d < 1e-6) return 0; const n = Math.ceil(d / 0.05), ax = vue.pos.x, az = vue.pos.z;
  // [dehors] on ne tombe de nulle part : un vide de plus de 45 cm arrete. Le vide se mesure d'un petit pas (5 cm) au suivant, pas contre la
  // hauteur des yeux, qui suit le sol avec retard : sur une machine lente (une image longue = beaucoup de petits pas d'un coup), descendre
  // trois marches dans la meme image passait pour une chute et arretait le visiteur en haut de l'escalier (trajet du 20 dec. 21 h 20 : 36 sur 37).
  let ys = M.zone ? sol(vue.pos) : 0;
  for (let i = 0; i < n; i++) {
    const px = vue.pos.x, pz = vue.pos.z; vue.pos.x += dx / n; vue.pos.z += dz / n; pousser(vue.pos); dansLaZone(vue.pos);
    if (M.zone) { let s2 = sol(vue.pos);
      if (s2 < ys - 0.45) {          // un vide... ou une FENTE : entre le bord d'un platelage et le haut d'une volee de marches il peut manquer 4 cm de sol ; selon ou tombait le petit pas, le visiteur y voyait un vide et s'arretait en haut de l'escalier (une fois sur quatre au trajet). On regarde 12 cm plus loin : si le sol y reprend, c'est une fente, on passe.
        const l = Math.hypot(dx, dz) || 1, av = sonde.set(vue.pos.x + dx / l * 0.12, vue.pos.y, vue.pos.z + dz / l * 0.12), s3 = sol(av);
        if (s3 < ys - 0.45) { vue.pos.x = px; vue.pos.z = pz; break; }
        s2 = ys; }
      ys = s2; vue.pos.y += (s2 + YEUX - vue.pos.y) * Math.min(1, 0.35 / n * 3); }
  }
  const y = sol(vue.pos) + YEUX; vue.pos.y += (y - vue.pos.y) * 0.35;
  seuils(dx, dz);
  return Math.hypot(vue.pos.x - ax, vue.pos.z - az);
}
// [dehors] LES SEUILS VERS UNE AUTRE PAGE (la maison d'un seul tenant : le dedans est une page soeur). Une porte du manifeste qui a un
// « voisin » ({ page : une adresse relative, espace, lieu }) se franchit a pied : quand le visiteur, a son niveau, arrive a moins de
// 55 cm de son seuil en avancant vers le dedans (la porte est fermee : il bute contre elle, ou il a touche le sol devant elle), la
// page verifie que le voisin existe (son manifeste repond) puis s'y rend par un fondu. Tant qu'un voisin manque, le seuil ne fait
// rien. Un seuil ne s'arme qu'une fois le visiteur passe a plus de 1,15 m de lui : arrive par cette porte, on ne repart pas aussitot.
const seuilArme = []; let enPassage = false;
function seuils(dx, dz) {
  if (!M || !M.portes || enPassage) return;
  const x = vue.pos.x / PO, y = -vue.pos.z / PO, h = (vue.pos.y - YEUX) / PO;
  M.portes.forEach((p, i) => {
    if (!p.voisin) return;
    const a = p.seuil[0], b = p.seuil[1], ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey)));
    const d = Math.hypot(x - a[0] - t * ex, y - a[1] - t * ey);
    if (seuilArme[i] === undefined) seuilArme[i] = d > 22;          // (mot 27 : arrive par la porte, a 34 po du seuil, on peut se retourner et rentrer ; 45 po reste la regle du rearmement)
    if (d > 45) seuilArme[i] = true;
    const vers = -(dx * p.dehors[0] - dz * p.dehors[1]);          // > 0 : on avance vers le dedans (y du plan = -z de la page)
    if (seuilArme[i] && d < 22 && Math.abs(h - p.niveau) < 24 && vers > 1e-5) { seuilArme[i] = false; franchir(p); }
  });
}
// (programme) la derniere image de cette page reste, assombrie, derriere l'attente de la suivante (index.html la reprend) ; rien n'est garde apres
function laisserVue() { try { rendu.render(scene, cam); const k = Math.min(1, 960 / toile.width), c = document.createElement('canvas'); c.width = Math.round(toile.width * k); c.height = Math.round(toile.height * k); c.getContext('2d').drawImage(toile, 0, 0, c.width, c.height); sessionStorage.setItem('visite_vue', JSON.stringify([Date.now(), c.toDataURL('image/jpeg', 0.7)])); } catch (e) { /* rien : l'attente sera unie */ } }
async function franchir(p) {
  const v = p.voisin, url = v.page + '?espace=' + encodeURIComponent(v.espace) + (v.lieu !== undefined && v.lieu !== null ? '&lieu=' + encodeURIComponent(v.lieu) : '') + (Q.has('leger') ? '&leger=' + encodeURIComponent(Q.get('leger')) : '');
  if (enPassage) return; enPassage = true; let la = false;
  try { la = (await fetch(v.page + 'donnees/' + v.espace + '.json', { method: 'HEAD', cache: 'no-store' })).ok; } catch (e) { la = false; }
  console.log('seuil ' + p.nom + ' : franchi au pas, vers ' + url + (la ? '' : ' ; le voisin manque : le seuil ne fait rien'));
  (window.__seuils = window.__seuils || []).push(p.nom + (la ? ' (voisin present)' : ' (voisin absent)'));
  if (!la || Q.get('parcours')) { enPassage = false; return; }          // (le trajet de controle franchit les seuils sans quitter la page)
  if (but) finir('interrompu'); laisserVue(); $('voile').classList.add('noir'); setTimeout(() => { location.href = url; }, 380);
}
// [dehors] entrer par une porte (un clic sur elle, ou son bouton du menu) : on marche jusqu'a son pied si l'on est a moins de 8 m et a son
// niveau, puis on la franchit (franchir() verifie d'abord que le voisin repond) ; de plus loin, on la franchit par le fondu.
function entrer(p) {
  const a = p.seuil[0], b = p.seuil[1], px = ((a[0] + b[0]) / 2 + p.dehors[0] * 18) * PO, pz = -((a[1] + b[1]) / 2 + p.dehors[1] * 18) * PO;
  const pres = Math.hypot(vue.pos.x - px, vue.pos.z - pz) < 8 && Math.abs((vue.pos.y - YEUX) / PO - p.niveau) < 24;
  if (!pres) { franchir(p); return; }
  allerVers(px, pz, (mot) => { if (mot !== 'interrompu') franchir(p); });
}
// [dehors] LE GARAGE OUVERT (mot 29 du relecteur) : quand le voisin « garage » repond, ses portes sont ouvertes dans la page du dedans ; du
// dehors la page cache alors les vantaux (les noeuds nommes au manifeste, « garage_ouvert.cacher ») et montre le dedans du garage (le noeud
// « garage_ouvert » : un panorama de Cycles plaque sur le relief du garage). Sans voisin, les portes restent fermees.
function ouvrirGarage(voir) {
  const g = M.garage_ouvert; if (!g) return;
  scene.traverse((o) => { if (o.name === g.noeud) o.visible = voir; else if (g.cacher.includes(o.name)) o.visible = !voir; }); sale = true;
}
async function voisinsPresents() {          // au chargement : chaque voisin repond-il ? S'il repond, sa porte se clique et a son bouton au menu (« Entrer : ... »)
  const boutons = new Set();          // (un seul bouton par espace voisin : les deux portes de garage menent au meme garage)
  for (const p of (M.portes || [])) { if (!p.voisin) continue;
    try { p.la = (await fetch(p.voisin.page + 'donnees/' + p.voisin.espace + '.json', { method: 'HEAD', cache: 'no-store' })).ok; } catch (e) { p.la = false; }
    if (p.la && !boutons.has(p.voisin.espace)) { boutons.add(p.voisin.espace); const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Entrer : ' + (p.voisin.nom || p.voisin.espace); b.addEventListener('click', () => entrer(p)); $('lieux').appendChild(b); }
    if (M.garage_ouvert && p.la && p.voisin.espace === M.garage_ouvert.espace && !M.garage_ouvert.ouvert) { M.garage_ouvert.ouvert = true; ouvrirGarage(true); console.log('garage ouvert : les portes de garage sont cachees, le dedans est montre'); }
    console.log('voisin de ' + p.nom + ' (' + p.voisin.espace + ') : ' + (p.la ? 'present : la porte se clique, bouton « Entrer : ' + (p.voisin.nom || p.voisin.espace) + ' »' : 'absent')); }
}
function finir(mot) { const f = arrive; but = null; arrive = null; bloque = 0; if (f) f(mot); }
function avancer(dt) {
  let dx = 0, dz = 0; const av = (touches.has('KeyW') || touches.has('ArrowUp') ? 1 : 0) - (touches.has('KeyS') || touches.has('ArrowDown') ? 1 : 0), co = (touches.has('KeyD') ? 1 : 0) - (touches.has('KeyA') ? 1 : 0);
  const tr = (touches.has('ArrowRight') ? 1 : 0) - (touches.has('ArrowLeft') ? 1 : 0);
  if (tr) { vue.cap += tr * 1.4 * dt; relacher(); sale = true; }
  if (av || co) {
    if (but) finir('interrompu'); relacher();
    const s = Math.sin(vue.cap), c = Math.cos(vue.cap), n = Math.hypot(av, co);
    dx = (s * av + c * co) / n * PAS * dt; dz = (-c * av + s * co) / n * PAS * dt; deplacer(dx, dz); sale = true;
  } else if (but) {
    const ex = but.x - vue.pos.x, ez = but.z - vue.pos.z, e = Math.hypot(ex, ez), pas = Math.min(e, PAS * dt);
    if (e < 0.03) { finir('atteint'); return; }
    const fait = deplacer(ex / e * pas, ez / e * pas), reste = Math.hypot(but.x - vue.pos.x, but.z - vue.pos.z);
    if (reste < mieux - 0.25 * pas) { mieux = reste; bloque = 0; } else bloque += dt; sale = true;
    if (reste < 0.03) finir('atteint'); else if (bloque > 0.45) finir('arrete');
  }
}
function relacher() { if (vue.focale) { vue.site = Math.atan(vue.decentre * 36 / vue.focale); vue.focale = null; vue.decentre = 0; cadrer(); } }          // on quitte la pose d'une image fixe
function allerVers(x, z, fin) { if (but) finir('interrompu'); relacher(); but = new THREE.Vector3(x, 0, z); arrive = fin || null; bloque = 0; mieux = Infinity; }

// regarder : glisser ; avancer : un clic ou un toucher sur le plancher
const doigts = new Map(); let glisse = 0;
const viseur = new THREE.Raycaster();
toile.addEventListener('pointerdown', (e) => { toile.setPointerCapture(e.pointerId); doigts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }); glisse = 0; toile.classList.add('glisse'); toile.focus(); });
toile.addEventListener('pointermove', (e) => {
  const d = doigts.get(e.pointerId); if (!d || !pret) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY; glisse = Math.max(glisse, Math.hypot(e.clientX - d.x0, e.clientY - d.y0));
  if (glisse < 5) return;
  relacher(); const k = cam.fov * Math.PI / 180 / toile.clientHeight;          // la scene suit le doigt
  vue.cap -= dx * k; vue.site = Math.max(-1.35, Math.min(1.35, vue.site + dy * k)); sale = true;
});
function lever(e) {
  const d = doigts.get(e.pointerId); if (!d) return; doigts.delete(e.pointerId); toile.classList.remove('glisse');
  if (glisse >= 5 || !pret || e.type === 'pointercancel') return;
  const r = toile.getBoundingClientRect(); viseur.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
  const o = viseur.ray.origin, v = viseur.ray.direction, h = bvh.raycastFirst(viseur.ray, THREE.DoubleSide);
  if (M.portes) {          // [dehors] un clic sur une porte au voisin present : le rayon du clic coupe le rectangle de la porte (son seuil, 15 cm de marge, sur 2,5 m de haut) avant tout autre obstacle (a 50 cm pres : le vantail, la vitre, le cadre) : on va a son pied et on la franchit
    for (const p of M.portes) { if (!p.voisin || !p.la) continue;
      const a = p.seuil[0], b = p.seuil[1], nx = p.dehors[0], ny = p.dehors[1], ox = o.x / PO, oy = -o.z / PO, dx = v.x, dy = -v.z, den = dx * nx + dy * ny; if (Math.abs(den) < 1e-6) continue;
      const s = ((a[0] - ox) * nx + (a[1] - oy) * ny) / den; if (s <= 0) continue;          // s : la distance le long du rayon, en pouces (v est unitaire)
      const x = ox + dx * s, y = oy + dy * s, z = (o.y + v.y * s * PO) / PO, ex = b[0] - a[0], ey = b[1] - a[1], L = Math.hypot(ex, ey), u = ((x - a[0]) * ex + (y - a[1]) * ey) / L;
      if (u > -6 && u < L + 6 && z > p.niveau - 4 && z < p.niveau + 100 && (!h || h.distance > s * PO - 0.5)) { entrer(p); return; } }
  }
  if (v.y > -0.02) return;
  const t = (solY - o.y) / v.y;
  if (M.zone) {          // [dehors] le sol a plusieurs niveaux : on va au point touche s'il est a plat (pelouse, paves, marche, platelage)
    if (!h || Math.abs(h.face.normal.y) < 0.7 || h.point.y > vue.pos.y - 0.3) return;
    const p = h.point.clone(); dansLaZone(p); allerVers(p.x, p.z); return;
  }
  if (h && h.distance < t - 0.08) return;          // le clic tombe sur un meuble ou un mur, pas sur le plancher
  const p = new THREE.Vector3(o.x + v.x * t, 0, o.z + v.z * t); dansLaZone(p); allerVers(p.x, p.z);
}
toile.addEventListener('pointerup', lever); toile.addEventListener('pointercancel', lever);
const CLES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
window.addEventListener('keydown', (e) => { if (CLES.includes(e.code)) { touches.add(e.code); e.preventDefault(); } });
window.addEventListener('keyup', (e) => touches.delete(e.code));
window.addEventListener('blur', () => touches.clear());
window.addEventListener('resize', cadrer);
$('plein').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); });

function aller(lieu, fondu) {          // un lieu du menu, par un fondu
  const z = (lieu.z !== undefined ? lieu.z : M.sol) + YEUX / PO, zc = lieu.cible.length > 2 ? lieu.cible[2] : z;          // [dehors] un lieu a son niveau (la galerie) et peut regarder plus haut ou plus bas
  const faire = () => { if (but) finir('interrompu'); viser([lieu.pos[0], lieu.pos[1], z], [lieu.cible[0], lieu.cible[1], zc], null); };
  if (!fondu) { faire(); return; }
  $('voile').classList.add('noir'); setTimeout(() => { faire(); requestAnimationFrame(() => $('voile').classList.remove('noir')); }, 380);
}

// le trajet de controle : la preuve des collisions, etape par etape, dans la console
let vite = Number(Q.get('vite') || 1);
async function parcourir() {
  let bon = 0;
  for (let i = 0; i < M.parcours.length; i++) {
    const [nom, x, y, attendu] = M.parcours[i];
    const mot = await new Promise((fin) => allerVers(x * PO, -y * PO, fin));
    const ok = mot === attendu; bon += ok ? 1 : 0;
    console.log('parcours ' + (i + 1) + '/' + M.parcours.length + ' : ' + nom + ' : ' + mot + ' (attendu : ' + attendu + ') ' + (ok ? 'OK' : 'ECART') + ' ; position ' + (vue.pos.x / PO).toFixed(0) + ', ' + (-vue.pos.z / PO).toFixed(0));
  }
  console.log('seuils franchis par le trajet : ' + ((window.__seuils || []).join(', ') || 'aucun'));
  console.log('parcours fini : ' + bon + '/' + M.parcours.length); window.__parcours = bon + '/' + M.parcours.length;
}

// La pose s'adapte, comme l'oeil : pleine (celle de la vue dos aux fenetres) quand on ne voit presque pas de vitrage, retenue quand les
// fenetres prennent le cadre (les deux images fixes de la cuisine sont a 1,25 et a 0,25). La part de dehors dans le cadre se lit sur un
// petit rendu hors ecran (64 x 36), quatre fois par seconde ; la pose la suit avec une constante de temps d'une seconde. ?pose= la fige.
// Ce qu'on voit a travers DEUX vitres (la salle a diner vue par la porte-patio puis par sa propre fenetre, a travers le coin de la
// galerie) : dans les images fixes chaque vitre retient la lumiere pour la camera, la seconde vue sort donc sombre. Chaque vitre a
// ajoute un au pochoir ; un voile assombrit les points vus a travers deux vitres ou plus.
const voileVitres = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: 'void main() { gl_FragColor = vec4( vec3( 0.35 ), 1.0 ); }',
  blending: THREE.MultiplyBlending, transparent: true, depthTest: false, depthWrite: false, stencilWrite: true, stencilFunc: THREE.LessEqualStencilFunc, stencilRef: 2 }));
voileVitres.frustumCulled = false; voileVitres.renderOrder = 10; if (!Q.get('sansvoile')) scene.add(voileVitres);
const cibleMasque = new THREE.WebGLRenderTarget(64, 36, { depthBuffer: true }), tamponMasque = new Uint8Array(64 * 36 * 4);
const adapt = { active: false, pose: 0, but: 0, haut: 0, bas: 0, f0: 0.03, f1: 0.2, part: 0, t: 0 };
function partDehors() {
  const fond = scene.background; voileVitres.visible = false; U.masque.value = 1; scene.background = null; rendu.setRenderTarget(cibleMasque); rendu.setClearColor(0x000000, 1); rendu.clear(); rendu.render(scene, cam);
  rendu.readRenderTargetPixels(cibleMasque, 0, 0, 64, 36, tamponMasque); rendu.setRenderTarget(null); U.masque.value = 0; scene.background = fond; voileVitres.visible = true;
  let n = 0; for (let i = 0; i < tamponMasque.length; i += 4) n += tamponMasque[i]; return n / (255 * 64 * 36);
}
// [dehors] A L'OMBRE, COMME L'OEIL (mot 27 du relecteur, point 3) : sous le toit de la galerie le mur de la maison est conforme a sa
// reference de Cycles, mais tres sombre (V 31 sur 255 en moyenne) : c'est la que le visiteur cherche la porte. Quatre fois par seconde la
// page compte, sur un petit rendu hors ecran A LA POSE DE BASE, la part des pixels sous 40 sur 255 : de 35 % a 60 % de pixels sombres (manifeste, « ombre »),
// la pose monte de 0 a 1,5 valeur (borne) ; elle la suit en une seconde. Un regard de plein jour (moins de 35 % de pixels sombres)
// garde la pose de base, sans changement. adapt.active = false fige la pose ; ?pose= aussi.
function partSombre() {
  const p0 = U.poseDev.value, d0 = U.poseDehors.value, fond = scene.background; U.poseDev.value = Math.pow(2, adapt.haut); U.poseDehors.value = (M.retenue_vitre || 0.297) * Math.pow(2, adapt.haut - M.pose);
  voileVitres.visible = false; rendu.setRenderTarget(cibleMasque); rendu.setClearColor(0x000000, 1); rendu.clear(); rendu.render(scene, cam);
  rendu.readRenderTargetPixels(cibleMasque, 0, 0, 64, 36, tamponMasque); rendu.setRenderTarget(null); voileVitres.visible = true; U.poseDev.value = p0; U.poseDehors.value = d0; scene.background = fond;
  let n = 0; for (let i = 0; i < tamponMasque.length; i += 4) if (Math.max(tamponMasque[i], tamponMasque[i + 1], tamponMasque[i + 2]) < 40) n++; return n / (64 * 36);
}
function poseVoulue() {
  if (adapt.ombre) { adapt.part = partSombre(); const o = adapt.ombre, x = Math.min(1, Math.max(0, (adapt.part - o.de) / (o.a - o.de))); return adapt.haut + o.max * x * x * (3 - 2 * x); }
  adapt.part = partDehors(); const x = Math.min(1, Math.max(0, (adapt.part - adapt.f0) / (adapt.f1 - adapt.f0))); return adapt.haut + (adapt.bas - adapt.haut) * x * x * (3 - 2 * x); }
function adapter(t, dt) {
  if (!adapt.active) {          // [dehors] pose figee (adapt.active = false) : a l'ombre aussi on revient a la pose de base
    if (adapt.ombre && adapt.pose !== adapt.haut) { adapt.pose = adapt.but = adapt.haut; U.poseDev.value = Math.pow(2, adapt.pose); U.poseDehors.value = (M.retenue_vitre || 0.297) * Math.pow(2, adapt.pose - M.pose); sale = true; }
    return; }
  if (t - adapt.t > 250) { adapt.t = t; const s0 = sale; poser(); if (IMG && IMG.repos()) sale = s0; adapt.but = poseVoulue(); }
  const e = adapt.but - adapt.pose; if (Math.abs(e) < 0.004) return;
  adapt.pose += e * (1 - Math.exp(-dt / (adapt.ombre ? 0.35 : 1.0))); U.poseDev.value = Math.pow(2, adapt.pose); sale = true;
  if (adapt.ombre) U.poseDehors.value = (M.retenue_vitre || 0.297) * Math.pow(2, adapt.pose - M.pose);
}

let avant = performance.now();
function boucle(t) {
  requestAnimationFrame(boucle);
  const dt = Math.min(0.1, (t - avant) / 1000) * vite; avant = t;
  const n = Math.max(1, Math.round(vite)); for (let i = 0; i < n; i++) avancer(dt / n);
  // Ajout local du relecteur (2026-12-21) : au nord du mur arriere du garage, les portes de devant ne se voient pas ; les vitres de l arriere y restent sombres (dehors v12).
  { const g = M.garage_ouvert; if (g && g.ouvert) { const devant = -vue.pos.z / PO < -146; if (devant !== g.devant) { g.devant = devant; ouvrirGarage(devant); } } }
  adapter(t, Math.min(0.1, dt / vite));
  if (!sale) return; sale = false;
  poser(); sale = false; rendu.render(scene, cam);
}
demarrer().catch((e) => { console.error(e); $('etat').textContent = 'La visite ne peut pas se charger : ' + e.message; });

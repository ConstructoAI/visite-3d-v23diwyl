// Visite de la maison : la page. Tout est charge depuis ce dossier (aucune requete ailleurs).
// La lumiere est cuite d'avance (Cycles) et reste lineaire ; la page fait le produit lumiere x couleur, ajoute le reflet
// d'ambiance, puis developpe l'image par la table 3D tiree de Blender (pose, blanc, AgX) : le meme developpement que les images fixes.
// Adresse : ?pos=x,y,z&cible=x,y,z&f=20&nu=1 (pouces du plan, comme vues_int.py) ; ?parcours=1 ; ?dev=b ; ?pose=0.25 ; ?espace=cuisine
import * as THREE from './lib/three.module.js';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './lib/addons/libs/meshopt_decoder.module.js';
import { MeshBVH } from './lib/three-mesh-bvh.module.js';

const Q = new URLSearchParams(location.search);
// La variante LEGERE (mot du relecteur 34), pour les telephones : « ?leger=1 », ou d'elle-meme quand le pointeur est grossier (ecran tactile) ; « ?leger=0 » force la lourde.
// Memes fichiers, memes cuissons : la couleur reste a demi-taille (pas de second temps), la lumiere est reduite de moitie au decodage, la bande d'horizon de 8192 px n'est pas chargee.
const LEGER = Q.get('leger') === '1' || (Q.get('leger') !== '0' && !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches));
const PO = 0.0254, YEUX = 1.60, PAS = 1.4, RAYON = 0.22;
const nombres = (s) => s.split(',').map(Number);
const versPage = (x, y, z) => new THREE.Vector3(x * PO, z * PO, -y * PO);          // (x, y, z) du plan, en pouces -> metres, Y en haut
const $ = (id) => document.getElementById(id);
const DON = 'donnees/';
const T0 = performance.now();
if (Q.get('nu')) document.body.classList.add('nu');

// ------------------------------------------------------------------------------------------------ le chargement
const etat = { recu: 0, total: 1 };
function avance(n) { etat.recu += n; if (!$('barre')) return;          // la barre a disparu avec l'ecran de chargement : les pages de couleur entieres arrivent apres
  $('barre').firstElementChild.style.width = Math.min(100, 100 * etat.recu / etat.total).toFixed(1) + '%'; }
// Les fichiers deja pris restent dans le cache du navigateur : un retour dans un espace ne retelecharge rien (mot du relecteur 18).
// L'adresse porte la taille du fichier (lue au manifeste) : un fichier refait, de taille differente, est repris.
const TAILLES = {};
async function octets(nom) {
  const r = await fetch(DON + nom + (TAILLES[nom] ? '?t=' + TAILLES[nom] : ''), TAILLES[nom] ? { cache: 'force-cache' } : {}); if (!r.ok) throw new Error(nom + ' : ' + r.status);
  const lecteur = r.body.getReader(); const morceaux = []; let n = 0;
  for (;;) { const { done, value } = await lecteur.read(); if (done) break; morceaux.push(value); n += value.length; avance(value.length); }
  const t = new Uint8Array(n); let o = 0; for (const m of morceaux) { t.set(m, o); o += m.length; }
  return t.buffer;
}
// les EXR (la lumiere, le reflet) sont decodes hors du fil principal
const NB = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2)));
const ouvriers = []; const attente = new Map(); let tour = 0, numero = 0;
for (let i = 0; i < NB; i++) {
  const w = new Worker('decodeur.js', { type: 'module' });
  w.onmessage = (e) => { const a = attente.get(e.data.id); attente.delete(e.data.id); e.data.erreur ? a.non(new Error(e.data.erreur)) : a.oui(e.data); };
  w.onerror = (e) => { console.error('decodeur : ' + e.message); };
  ouvriers.push(w);
}
function exr(tampon, demi) { return new Promise((oui, non) => { const id = ++numero; attente.set(id, { oui, non }); ouvriers[tour++ % NB].postMessage({ id, tampon, demi: demi === true }, [tampon]); }); }
function textureExr(d) {
  const t = new THREE.DataTexture(d.donnees, d.l, d.h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.colorSpace = THREE.LinearSRGBColorSpace; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true; return t;
}
async function image(nom, srgb) {
  const b = await octets(nom); const im = await createImageBitmap(new Blob([b]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(im); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; return t;
}

// ------------------------------------------------------------------------------------------------ le developpement
const U = { masque: { value: 0 }, boiteMin: { value: new THREE.Vector3(-1e3, -1e3, -1e3) }, boiteMax: { value: new THREE.Vector3(1e3, 1e3, 1e3) }, sonde: { value: new THREE.Vector3() }, refletRef: { value: 0.5 }, tableDev: { value: null }, poseDev: { value: 1.0 }, poseDehors: { value: 0.297 } };          // la vitre retient le dehors pour la camera (vues_int.ATTENUATION_VITRE)
const DEV = /* glsl */`
uniform highp sampler3D tableDev; uniform float poseDev; uniform float masque;
vec3 developper( vec3 c, float pose ) {
  c = max( c * pose, vec3( 1e-7 ) );
  vec3 t = clamp( ( log2( c ) + 12.0 ) / 18.0, 0.0, 1.0 );
  return texture( tableDev, ( t * 47.0 + 0.5 ) / 48.0 ).rgb;
}`;
function developpe(mat, o = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tableDev = U.tableDev; sh.uniforms.poseDev = o.dehors ? U.poseDehors : U.poseDev; sh.uniforms.masque = U.masque;
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DEV)
      .replace('#include <tonemapping_fragment>', `
        #if defined( JOINT_MUR )
          // Le joint entre deux dalles de pierre (0,1 po) n'a pas un texel de lumiere a lui : il sortait en trait noir dur. Il prend la
          // lumiere d'ambiance de la piece sur sa face, a demi (le fond d'une fente), et une teinte de mortier clair.
          gl_FragColor.rgb = vec3( 0.62, 0.58, 0.52 ) * getIBLIrradiance( geometryNormal ) * RECIPROCAL_PI * 0.5;
        #endif
        ` + (o.dehors ? 'gl_FragColor.rgb = developper( gl_FragColor.rgb * vec3( 1.0, 1.02, 1.02 ), poseDev );' : 'gl_FragColor.rgb = developper( gl_FragColor.rgb, poseDev );')
        + ' if ( masque > 0.5 ) gl_FragColor.rgb = vec3( ' + (o.dehors ? '1.0' : '0.0') + ` );
        #if defined( ABAT_JOUR )
          // le dedans d'un abat-jour de metal noir (une face vue de dos) : eclaire par son ampoule dans les images fixes
          if ( ! gl_FrontFacing && masque < 0.5 ) gl_FragColor.rgb = vec3( 0.93, 0.90, 0.85 );
        #endif
        #if defined( JOINT )
          // Le fond d'un joint (entre deux lames, deux carreaux) est plus fin qu'un pixel des qu'on s'eloigne : il sortait en pointilles
          // noirs. Quand le pixel devient plus large que le joint (2,5 mm), le fond tend vers une teinte moyenne (celle de la plaque
          // posee sous le plancher) : le joint reste lisible, sans pointilles durs.
          else gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.47, 0.41, 0.33 ), 0.75 );
        #endif
        #if defined( LAME )
          // le chant d'une lame ou d'un carreau (une face qui ne regarde pas vers le haut) : la meme teinte douce que le fond du joint,
          // a toute distance. Un plancher a tous ses joints, fins et doux, pas des traits noirs par endroits (mot du relecteur 17, b).
          if ( masque < 0.5 && dot( normalize( geometryNormal ), normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) < 0.7 ) gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.47, 0.41, 0.33 ), 0.75 );
        #endif
        `)          // le masque du dehors, pour la pose qui s'adapte
      .replace('#include <colorspace_fragment>', '');
    // la lumiere diffuse vient de la cuisson seule : le panorama d'ambiance ne donne que le reflet
    f = f.replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', `
      #if defined( USE_LIGHTMAP )
        // Aucune surface visible ne reste a zero (mot du relecteur 17) : un texel sans lumiere cuite (le creux derriere un coussin, le
        // coin d'une dalle trop petit pour avoir son texel) prend la lumiere d'ambiance de la piece, a demi. Sans effet au-dela de 0,06.
        { float lumCuite = dot( lightMapTexel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
          irradiance += getIBLIrradiance( geometryNormal ) * 0.5 * ( 1.0 - smoothstep( 0.0, 0.06, lumCuite ) ); }
      #endif
      #if defined( VOILAGE ) && defined( USE_LIGHTMAP )
        // un voilage laisse passer le jour : la cuisson ne compte que la lumiere recue du cote de la normale ; on y ajoute une part de
        // celle qui arrive de l'autre cote (lue dans le panorama d'ambiance), sans quoi le rideau sortait brun devant sa fenetre
        irradiance += getIBLIrradiance( - geometryNormal ) * 0.6;
      #endif`));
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
			float lumIci = dot( lightMapTexel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), lumSonde = dot( getIBLIrradiance( geometryNormal ), vec3( 0.2126, 0.7152, 0.0722 ) ) * RECIPROCAL_PI;
			radiance *= clamp( refletRef * lumIci / max( lumSonde, 1e-3 ), 0.0, 2.0 );
		#endif`);
    // Les UV sont interpoles au centre de la partie couverte du pixel (centroid) : au bord d'un triangle vu de biais, l'interpolation
    // ordinaire sort du triangle et va lire le texel d'une autre ile de l'atlas (des points sombres le long des aretes).
    const centre = (c) => c.replace(/varying vec2 v(Map|LightMap)Uv;/g, 'centroid varying vec2 v$1Uv;');
    f = f.replace('#include <uv_pars_fragment>', centre(THREE.ShaderChunk.uv_pars_fragment));
    sh.vertexShader = sh.vertexShader.replace('#include <uv_pars_vertex>', centre(THREE.ShaderChunk.uv_pars_vertex));
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => (o.dehors ? 'devd' : 'dev');
  mat.dithering = true;
  return mat;
}

// ------------------------------------------------------------------------------------------------ la scene
const toile = $('vue');
const rendu = new THREE.WebGLRenderer({ canvas: toile, antialias: Q.get('aa') !== '0', stencil: true, powerPreference: 'high-performance' });
rendu.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
rendu.outputColorSpace = THREE.LinearSRGBColorSpace; rendu.toneMapping = THREE.NoToneMapping;      // la table 3D rend deja la couleur affichee
const scene = new THREE.Scene();          // le fond, vu par les jeux entre deux facades : un brun tres sombre, jamais du noir pur (?fond=ff00ff pour chercher une fente)
// le fond : la teinte d'un mur peint a l'ombre. Ce que l'espace ne porte pas encore (la cage d'escalier vue de l'aire ouverte) se lit comme un mur pale, jamais comme un vide noir (mot du relecteur 17, d)
scene.background = Q.has('fond') ? new THREE.Color(parseInt(Q.get('fond'), 16)) : new THREE.Color().setRGB(176 / 255, 172 / 255, 164 / 255, THREE.LinearSRGBColorSpace);
const cam = new THREE.PerspectiveCamera(43, 16 / 9, 0.05, 400);
const vue = { pos: new THREE.Vector3(), cap: 0, site: 0, focale: null, decentre: 0 };          // cap : 0 = vers +y du plan ; site : vers le haut
let M = null, bvh = null, solY = 0, pret = false, sale = true;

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
function poser() { cam.position.copy(vue.pos); cam.rotation.set(vue.site, -vue.cap, 0, 'YXZ'); cam.updateMatrixWorld(); sale = true; }
function viser(pos, cible, focale) {          // pos, cible : pouces du plan
  vue.pos.copy(versPage(pos[0], pos[1], pos[2])); const dx = cible[0] - pos[0], dy = cible[1] - pos[1], dz = cible[2] - pos[2], dh = Math.hypot(dx, dy);
  vue.cap = Math.atan2(dx, dy);
  if (focale) { vue.focale = focale; vue.site = 0; vue.decentre = dz / dh * focale / 36; }           // comme vues_int.camera : la camera d'aplomb, le cadre decentre
  else { vue.focale = null; vue.decentre = 0; vue.site = Math.atan2(dz, dh); }
  cadrer(); poser();
}

function sphere(tex, bas, bande) {          // un panorama equirectangulaire de Blender, vu de son centre ; bas : la premiere ligne de la texture est le bas de l'image
  // bande : { tex, lat0, lat1 } : la bande de l'horizon, plus fine (un texel par pixel a l'ecran), par-dessus le panorama entier
  return new THREE.ShaderMaterial({
    uniforms: { carte: { value: tex }, masque: U.masque, carte2: { value: bande ? bande.tex : tex }, lats: { value: bande ? new THREE.Vector2(bande.lat0, bande.lat1) : new THREE.Vector2(9, 9) } }, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec3 d; uniform sampler2D carte; uniform sampler2D carte2; uniform vec2 lats; uniform float masque;
      void main() { vec3 n = normalize( d ); float lon = atan( n.x, -n.z ), lat = asin( clamp( n.y, -1.0, 1.0 ) );
        vec2 uv = vec2( lon / 6.28318530718 + 0.5, lat / 3.14159265359 + 0.5 ); ${bas ? '' : 'uv.y = 1.0 - uv.y;'}
        vec3 c = texture2D( carte, uv ).rgb;
        if ( lat > lats.x && lat < lats.y ) { float v = ( lat - lats.x ) / ( lats.y - lats.x ); float m = smoothstep( 0.0, 0.04, v ) * smoothstep( 1.0, 0.96, v );
          c = mix( c, texture2D( carte2, vec2( uv.x, 1.0 - v ) ).rgb, m ); }
        gl_FragColor = vec4( masque > 0.5 ? vec3( 1.0 ) : c, 1.0 ); }`,
  });
}

async function demarrer() {
  const esp = Q.get('espace') || 'cuisine';
  M = await (await fetch(DON + esp + '.json')).json();
  // les annexes de l'espace (le dehors proche, en vraie geometrie) : memes fichiers, memes regles
  const morceaux = [M];
  for (const a of (M.annexes || [])) { const r = await fetch(DON + a + '.json'); if (r.ok) morceaux.push(await r.json()); }
  for (const X of morceaux) Object.assign(TAILLES, X.fichiers);
  // La couleur arrive en deux temps (mot du relecteur 18) : les pages a demi-taille d'abord (un quart des texels a decoder et a envoyer a
  // la carte), l'image s'affiche, puis les pages entieres remplacent les demies une a une. La barre ne compte que le premier temps.
  const DEMI = LEGER || !Q.get('sansdemi');
  const demiDe = (p) => p.couleur_demi || (LEGER ? p.couleur_legere : null);
  const pleine = (X, p) => DEMI && demiDe(p) && X.fichiers[demiDe(p)];
  etat.total = morceaux.reduce((t, X) => t + Object.entries(X.fichiers).reduce((a, [f, n]) => a + (X.pages.some((p) => pleine(X, p) && p.couleur === f) ? 0 : n), 0), 0) || 1;
  const choix = M.developpements[Q.get('dev') || 'a'] || M.developpements.a;
  U.poseDev.value = Math.pow(2, Q.has('pose') ? Number(Q.get('pose')) : choix.pose);
  U.poseDehors.value = 0.297 * Math.pow(2, choix.pose - M.pose);
  const dehorsNom = M.dehors[Q.get('dev') || 'a'] || M.dehors.a;
  if (M.boite_reflet && !Q.get('sansboite')) { const b = M.boite_reflet, p0 = versPage(b[0], b[1], b[2]), p1 = versPage(b[3], b[4], b[5]); U.boiteMin.value.copy(p0).min(p1); U.boiteMax.value.copy(p0).max(p1); }
  if (M.fond_sol) {          // une plaque unie sous le plancher, dans les murs : ce que le tri de visibilite aurait manque du plancher (sous l'escalier) ne montre pas le terrain
    const b = M.fond_sol, a = versPage(b[0], b[1], M.sol - 1.5), c = versPage(b[2], b[3], M.sol - 1.5);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(c.x - a.x), Math.abs(c.z - a.z)), new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(120 / 255, 104 / 255, 84 / 255, THREE.LinearSRGBColorSpace) }));
    pl.rotation.x = -Math.PI / 2; pl.position.set((a.x + c.x) / 2, a.y, (a.z + c.z) / 2); pl.updateMatrix(); pl.matrixAutoUpdate = false; pl.name = 'fond_sol'; scene.add(pl);
    // le lit du plancher (mot 29, c) : le fond sous les lames et les carreaux n'est cuit que la ou la cuisson l'a vu ; un plan uni, a la
    // teinte des joints, le remplace partout a 0,45 po sous le plancher : par un joint on voit le lit, plus jamais la plaque de fond.
    const lit = new THREE.Mesh(pl.geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.47, 0.41, 0.33, THREE.LinearSRGBColorSpace) })); lit.rotation.x = -Math.PI / 2;
    lit.position.set(pl.position.x, versPage(0, 0, M.sol - 0.45).y, pl.position.z); lit.updateMatrix(); lit.matrixAutoUpdate = false; lit.name = 'lit_du_plancher'; scene.add(lit);
  }
  U.sonde.value.copy(versPage(...M.dehors.centre)); U.refletRef.value = Q.has('ro') ? Number(Q.get('ro')) : (M.reflet_ref || 0.5);
  // tout part en meme temps
  const pTable = octets(choix.table);
  const pCol = octets(M.collision);
  const pReflet = M.fichiers[M.reflet] ? octets(M.reflet).then(exr) : null;
  const pDehors = M.fichiers[dehorsNom] ? image(dehorsNom, false) : null;
  const bandeNom = M.dehors['bande_' + (Q.get('dev') || 'a')], pBande = !LEGER && bandeNom && M.fichiers[bandeNom] ? image(bandeNom, false) : null;
  for (const X of morceaux) {
    X.pGlb = octets(X.glb);
    X.pCoul = X.pages.map((p) => pleine(X, p) ? image(demiDe(p), true) : X.fichiers[p.couleur] ? image(p.couleur, true) : null);
    X.pLum = X.pages.map((p) => LEGER && p.lumiere_legere && X.fichiers[p.lumiere_legere] ? octets(p.lumiere_legere).then((b) => exr(b, false)) : X.fichiers[p.lumiere] ? octets(p.lumiere).then((b) => exr(b, LEGER)) : null);          // la legere a ses fichiers deja reduits (vis_leger.py) ; sinon elle reduit au decodage
  }

  // la table du developpement : 48 x 48 x 48, trois octets par case
  { const b = new Uint8Array(await pTable), n = 48, d = new Uint8Array(n * n * n * 4);
    for (let i = 0; i < n * n * n; i++) { d[4 * i] = b[3 * i]; d[4 * i + 1] = b[3 * i + 1]; d[4 * i + 2] = b[3 * i + 2]; d[4 * i + 3] = 255; }
    const t = new THREE.Data3DTexture(d, n, n, n); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; U.tableDev.value = t; }

  const aniso = Math.min(8, rendu.capabilities.getMaxAnisotropy());
  let memoire = 48 * 48 * 48 * 4;
  // le reflet d'ambiance : un panorama rendu par Cycles au centre de l'espace
  if (pReflet) {
    const t = textureExr(await pReflet); const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), sphere(t, true)));
    const g = new THREE.PMREMGenerator(rendu); scene.environment = g.fromScene(s, 0, 0.1, 100).texture; g.dispose(); t.dispose(); memoire += 768 * 1024 * 8;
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
    const m = new THREE.Mesh(g, sphere(t, false, bande)); m.position.copy(c); m.renderOrder = -1; m.name = 'dehors_lointain'; scene.add(m);
  }
  // les modeles
  let triangles = 0, nMats = 0;
  for (const X of morceaux) {
    const coul = [], lum = [];
    for (let i = 0; i < X.pages.length; i++) {
      const c = X.pCoul[i] ? await X.pCoul[i] : null;
      if (c) { c.anisotropy = aniso; c.generateMipmaps = true; c.minFilter = THREE.LinearMipmapLinearFilter; memoire += c.image.width * c.image.height * 4 * 4 / 3; }
      coul.push(c);
      const l = X.pLum[i] ? textureExr(await X.pLum[i]) : null; if (l) memoire += l.image.width * l.image.height * 8;
      lum.push(l);
    }
    const gltf = await new Promise((oui, non) => X.pGlb.then((b) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(b, '', oui, non)));
    const mats = new Map(); X.matsDePage = X.pages.map(() => []); X.coul = coul;
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let d = null;          // la page d'atlas et la matiere : dans le nom du noeud (pNN_matiere, dNN_matiere, x_matiere, y_matiere), le sien ou celui d'un parent
      for (let n = o; n && !d; n = n.parent) d = /^([pd])(\d\d)_(.+)$/.exec(n.name) || /^([xy])()_(.+)$/.exec(n.name);
      if (!d) { console.error('maillage sans page : ' + o.name); return; }
      const dehors = d[1] === 'd' || d[1] === 'y';          // de l'autre cote des vitres : la pose du dehors
      const page = d[2] === '' ? -2 : Number(d[2]), nom = d[3], p = X.matieres[nom] || { genre: 'cuit', rug: 0.5, metal: 0, couleur: [0.8, 0.8, 0.8], emission: [0, 0, 0] };
      if (/^dehors_/.test(nom)) { o.visible = false; return; }          // les decors poses derriere les vitres pour les images du DEHORS (fonds de piece, trouees) : jamais dans la visite
      const cle = page + '|' + nom + (dehors ? '|d' : ''); let m = mats.get(cle);
      if (!m) {
        const o2 = { dehors };
        if (page >= 0) {
          // une seule face, sauf les matieres minces (rideaux, feuilles, tissus poses) : deux faces dos a dos dans le meme plan (le dessus d'un caisson contre le plafond) se disputaient les pixels
          const cote = Q.get('faces') === '2' || /rideau|leaves|feuille|plant|jete|tapis|serviette|literie|drap|wicker|noir_mat/.test(nom) ? THREE.DoubleSide : THREE.FrontSide;
          m = developpe(new THREE.MeshStandardMaterial({ map: coul[page], lightMap: lum[page], lightMapIntensity: Math.PI, roughness: p.rug, metalness: 0, side: cote }), o2);
          if (!coul[page]) m.color.setRGB(0.6, 0.6, 0.6);
          X.matsDePage[page].push(m);
          if (/noir_mat/.test(nom) && X.pages[page].classe !== 'dessous') m.defines = Object.assign({}, m.defines, { ABAT_JOUR: '' });
          if (X.pages[page].classe === 'dessous' && /noir_mat|joint/.test(nom)) m.defines = Object.assign({}, m.defines, { JOINT: '' });
          if (X.pages[page].classe === 'sol') m.defines = Object.assign({}, m.defines, { LAME: '' });
          if (X.pages[page].classe !== 'dessous' && /joint/.test(nom)) m.defines = Object.assign({}, m.defines, { JOINT_MUR: '' });
          if (/rideau|voilage/.test(nom)) m.defines = Object.assign({}, m.defines, { VOILAGE: '' });
          // la joue du foyer : la scene y pose une face de mur dans le meme plan que la pierre (noire, les deux s'ombrant) ; la pierre passe devant
          if (/travertin|pierre_foyer/.test(nom)) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
        } else if (p.genre === 'verre') {
          if (Q.get('sansverre')) { o.visible = false; return; }          // ?sansverre=1 : pour separer, dans un controle, ce qui vient du reflet des vitres
          // (mot du relecteur 17, c : la vitre renvoyait, nette, l'image de la fenetre d'en face : un cadre bleu qui flottait dans les arbres. Le reflet est adouci et baisse de moitie.)
          // le verre des images fixes reflete 4 % de face et 13 % au plus en rasant (vues_int.py retient le reflet rasant) : sans cette borne,
          // le vantail d'une porte-patio vu de biais devenait un miroir blanc
          m = developpe(new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.22, metalness: 0, ior: 2.333, specularColor: new THREE.Color(1.92, 1.92, 1.92), specularIntensity: 0.06, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          m.stencilWrite = true; m.stencilFunc = THREE.AlwaysStencilFunc; m.stencilZPass = THREE.IncrementStencilOp;          // chaque vitre devant un point y compte pour un (voir « voileVitres »)
        } else if (p.genre === 'emissif') {
          m = developpe(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), o2); m.color.setRGB(...p.emission.map((v) => Math.min(v, 30)));
        } else {
          m = developpe(new THREE.MeshStandardMaterial({ roughness: p.rug, metalness: p.genre === 'metal' || p.genre === 'miroir' ? 1 : p.metal, side: THREE.DoubleSide }), o2); m.color.setRGB(...p.couleur);
          if (/inox|brosse/.test(nom)) m.defines = Object.assign({}, m.defines, { BROSSE: '' });
        }
        m.name = cle; mats.set(cle, m); nMats++;
      }
      if (Q.get('debug')) { m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }); m.color.setHSL(Math.random(), 0.9, 0.3 + 0.4 * Math.random()); console.log('debug ' + o.name + ' #' + m.color.getHexString()); }          // ?debug=1 : une couleur par maillage
      o.userData.matiere = nom; o.material = m; o.matrixAutoUpdate = false; if (p.genre === 'verre' && page < 0) o.renderOrder = 2;
      triangles += o.geometry.index.count / 3;
    });
    scene.add(gltf.scene); gltf.scene.updateMatrixWorld(true);
    // Les rustines (mot du relecteur 29) : des faces ajoutees a la geometrie exportee, sans recuisson, pour fermer un trou du MODELE.
    // Leurs sommets neufs reprennent les coordonnees de texture des sommets du bord : la rustine prend la couleur et la lumiere cuites du bord.
    //  « bande » : le bord d'une face (ses aretes sur le plan axe = bord) prolonge jusqu'a « vers » (le rampant du salon jusqu'au mur de la cuisine).
    //     Options : zmin, zmax, de, a (bornes sur l'autre axe du plan), tol, deux (les deux sens de la face, quand la normale du bord ne dit pas le cote vu).
    //  « plaque » : un rectangle de plancher, a la teinte du sommet de plancher le plus proche.
    for (const R of (X === M ? (M.rustines || []) : [])) {
      const pos = [], nor = [], uv = []; let mat = null, parent = null; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
      const quad = (P4, U4, N) => { e1.subVectors(P4[1], P4[0]); e2.subVectors(P4[3], P4[0]); const o = e1.cross(e2).dot(N) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        for (const i of o) { pos.push(P4[i].x, P4[i].y, P4[i].z); nor.push(N.x, N.y, N.z); uv.push(U4[i][0], U4[i][1]); } };
      gltf.scene.traverse((o) => { if (!o.isMesh || o.userData.matiere !== R.matiere || o.userData.rustine) return; const g = o.geometry, P = g.attributes.position, U = g.attributes.uv, Nn = g.attributes.normal, I = g.index; if (!U || !I) return;
        const plan = (i, w) => { w.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); return [w.x / PO, -w.z / PO, w.y / PO]; };
        if (R.type === 'bande') { const k = R.axe === 'x' ? 0 : 1, sur = new Uint8Array(P.count), w = new THREE.Vector3();
          for (let i = 0; i < P.count; i++) { const q = plan(i, w); sur[i] = Math.abs(q[k] - R.bord) < (R.tol ?? 0.06) && q[2] > (R.zmin ?? -1e9) && q[2] < (R.zmax ?? 1e9) && q[1 - k] >= (R.de ?? -1e9) && q[1 - k] <= (R.a ?? 1e9) ? 1 : 0; }
          for (let t = 0; t < I.count; t += 3) for (let e = 0; e < 3; e++) { const i = I.getX(t + e), j = I.getX(t + (e + 1) % 3); if (!sur[i] || !sur[j]) continue;
            a.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(P, j).applyMatrix4(o.matrixWorld); if (a.distanceToSquared(b) < 1e-10) continue;
            const a2 = a.clone(), b2 = b.clone(); if (k === 0) { a2.x = R.vers * PO; b2.x = R.vers * PO; } else { a2.z = -R.vers * PO; b2.z = -R.vers * PO; }
            n.fromBufferAttribute(Nn, i).transformDirection(o.matrixWorld); quad([a.clone(), b.clone(), b2, a2], [[U.getX(i), U.getY(i)], [U.getX(j), U.getY(j)], [U.getX(j), U.getY(j)], [U.getX(i), U.getY(i)]], n.clone()); if (R.deux) quad([a2.clone(), b2.clone(), b.clone(), a.clone()], [[U.getX(i), U.getY(i)], [U.getX(j), U.getY(j)], [U.getX(j), U.getY(j)], [U.getX(i), U.getY(i)]], n.clone()); mat = o.material; parent = o; } }
        else if (R.type === 'plaque') { const bx = R.boite, cx = (bx[0] + bx[2]) / 2, cy = (bx[1] + bx[3]) / 2, w = new THREE.Vector3(); let dm = 1e18, im = -1;
          for (let i = 0; i < P.count; i++) { const q = plan(i, w); if (Math.abs(q[2] - R.z) > 0.2 || (q[0] > bx[0] - 8 && q[0] < bx[2] + 8 && q[1] > bx[1] - 8 && q[1] < bx[3] + 8)) continue; const d = (q[0] - cx) ** 2 + (q[1] - cy) ** 2; /* un sommet hors de l'ombre du trou */ if (d < dm) { dm = d; im = i; } }
          if (im >= 0 && (!R._d || dm < R._d)) { R._d = dm; pos.length = 0; nor.length = 0; uv.length = 0; const u = [U.getX(im), U.getY(im)], z = R.z * PO;
            quad([new THREE.Vector3(bx[0] * PO, z, -bx[1] * PO), new THREE.Vector3(bx[2] * PO, z, -bx[1] * PO), new THREE.Vector3(bx[2] * PO, z, -bx[3] * PO), new THREE.Vector3(bx[0] * PO, z, -bx[3] * PO)], [u, u, u, u], new THREE.Vector3(0, 1, 0)); mat = o.material; parent = o; } } });
      if (pos.length && mat) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        const r = new THREE.Mesh(g, mat); r.name = 'rustine_' + R.type; r.userData.rustine = true; r.userData.matiere = R.matiere; r.matrixAutoUpdate = false; scene.add(r); triangles += pos.length / 9; console.log('rustine ' + R.type + ' (' + R.matiere + ') : ' + pos.length / 9 + ' triangles'); }
    }
  }
  // la collision
  const gc = await new Promise((oui, non) => pCol.then((b) => new GLTFLoader().parse(b, '', oui, non)));
  let geo = null; gc.scene.traverse((o) => { if (o.isMesh) geo = o.geometry; });
  bvh = new MeshBVH(geo); solY = M.sol * PO;

  // la pose de depart
  if (Q.has('pos') && Q.has('cible')) viser(nombres(Q.get('pos')), nombres(Q.get('cible')), Q.has('f') ? Number(Q.get('f')) : null);
  else if (Q.get('parcours') && M.depart) viser([M.depart[0], M.depart[1], M.sol + YEUX / PO], [M.parcours[0][1], M.parcours[0][2], M.sol + YEUX / PO], null);
  else aller(lieuDit(Q.get('lieu')), false);
  // l'interface
  for (const l of M.lieux) { const b = document.createElement('button'); b.type = 'button'; b.textContent = l.nom; b.addEventListener('click', () => aller(l, true)); $('lieux').appendChild(b); }
  for (const v of (M.pages_voisines || [])) { if (!v.page) continue; const b = document.createElement('button'); b.type = 'button'; b.textContent = v.nom; b.addEventListener('click', () => sortir(v)); $('lieux').appendChild(b); }
  for (const v of (M.voisins || [])) v.lieux.forEach((l, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = l.nom; b.addEventListener('click', () => passer(v.espace, i)); $('lieux').appendChild(b); });
  if (M.essai) $('note').textContent += ' ' + M.essai;
  setTimeout(() => $('aide').classList.add('efface'), 9000);
  window.__visite = { LEGER, THREE, MeshBVH, collision: bvh, vue, M, scene, cam, rendu, viser, adapt, stats: () => ({ appels: rendu.info.render.calls, triangles: rendu.info.render.triangles, trianglesModele: triangles, maillages: nMats, texturesMo: memoire / 1048576, geometries: rendu.info.memory.geometries, textures: rendu.info.memory.textures }) };
  if (!Q.has('pose') && M.pose_fenetres !== undefined && M.pose_fenetres !== null) {
    adapt.active = true; adapt.haut = choix.pose; adapt.bas = choix.pose - (M.pose - M.pose_fenetres); if (M.part_dehors) { adapt.f0 = M.part_dehors[0]; adapt.f1 = M.part_dehors[1]; }
    cadrer(); poser(); adapt.pose = adapt.but = poseVoulue(); U.poseDev.value = Math.pow(2, adapt.pose);          // la premiere image est deja a sa pose
  }
  cadrer(); rendu.compile(scene, cam); rendu.render(scene, cam);
  if (Q.get('nu')) $('charge').remove(); else { $('charge').classList.add('fini'); setTimeout(() => $('charge').remove(), 700); }
  pret = true; window.__pret = true;
  // le second temps de la couleur : les pages entieres, une a une, a la place des demies
  (async () => {
    for (const X of morceaux) for (let i = 0; i < X.pages.length; i++) {
      const p = X.pages[i]; if (LEGER || !pleine(X, p) || !X.coul[i]) continue;
      try {
        const t = await image(p.couleur, true), anc = X.coul[i]; t.anisotropy = anc.anisotropy; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
        for (const m of X.matsDePage[i]) m.map = t;
        memoire += (t.image.width * t.image.height - anc.image.width * anc.image.height) * 4 * 4 / 3; X.coul[i] = t; anc.dispose(); sale = true;
      } catch (e) { console.error('couleur entiere : ' + e.message); }
    }
    window.__couleurEntiere = true; console.log('couleur entiere : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s');
  })();
  console.log('pret : premiere image en ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s ; ' + JSON.stringify(window.__visite.stats()));
  if (Q.get('parcours')) parcourir();
  requestAnimationFrame(boucle);
}

// ------------------------------------------------------------------------------------------------ marcher
const seg = new THREE.Line3(), boite = new THREE.Box3(), pt = new THREE.Vector3(), pc = new THREE.Vector3(), rayon = new THREE.Ray(), bas = new THREE.Vector3(0, -1, 0);
let but = null, arrive = null, bloque = 0;          // la destination d'un clic ; ce qu'on appelle a l'arrivee ; le temps passe sans avancer
const touches = new Set();
function dansLaZone(p) {          // la limite invisible de l'essai (pouces du plan)
  const m = M.marche, x = p.x / PO, y = -p.z / PO; let hors = false;
  // sorti de la zone de cet espace mais entre dans celle d'un voisin : on y passe (la page charge l'espace voisin, a la meme place, du meme regard)
  // Trois sortes de voisins (mot du relecteur 36, « une seule maison ») :
  //  - de plain-pied (son plancher a moins de 30 po du notre) : on y passe en sortant de notre zone dans la sienne ;
  //  - par un escalier (son plancher est plus haut ou plus bas) : on y passe quand les pieds sont plus pres de son plancher que du notre, de 8 po
  //    au moins (le milieu de l'escalier, avec une marge pour ne pas osciller), si l'on est dans sa zone en plan ;
  //  - une autre PAGE (le dehors a pied) : on y passe en entrant dans son seuil, un rectangle du plan pose contre la porte.
  const pieds = p === vue.pos ? (p.y - YEUX) / PO : M.sol, dans = (w) => x >= w[0] && x <= w[2] && y >= w[1] && y <= w[3];
  if (p === vue.pos) {
    for (const v of (M.voisins || [])) { const vs = v.sol === undefined ? M.sol : v.sol; if (Math.abs(vs - M.sol) <= 30) continue;
      if (dans(v.marche) && Math.abs(pieds - vs) < Math.abs(pieds - M.sol) - 8) { passer(v.espace, null); return false; } }
    if (Math.abs(pieds - M.sol) < 12) for (const v of (M.pages_voisines || [])) if (v.seuil && dans(v.seuil)) { sortir(v); return false; }
  }
  if (x < m[0] || x > m[2] || y < m[1] || y > m[3]) for (const v of (M.voisins || [])) { const vs = v.sol === undefined ? M.sol : v.sol; if (Math.abs(vs - M.sol) > 30 || Math.abs(pieds - M.sol) > 30) continue; if (dans(v.marche)) { passer(v.espace, null); return false; } }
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
function deplacer(dx, dz) {          // un deplacement horizontal, par petits pas ; rend la distance vraiment parcourue
  const d = Math.hypot(dx, dz); if (d < 1e-6) return 0; const n = Math.ceil(d / 0.05), ax = vue.pos.x, az = vue.pos.z;
  for (let i = 0; i < n; i++) { vue.pos.x += dx / n; vue.pos.z += dz / n; pousser(vue.pos); dansLaZone(vue.pos); }
  const y = sol(vue.pos) + YEUX; vue.pos.y += (y - vue.pos.y) * 0.35;
  return Math.hypot(vue.pos.x - ax, vue.pos.z - az);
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
    const fait = deplacer(ex / e * pas, ez / e * pas); if (!but) { sale = true; return; } const reste = Math.hypot(but.x - vue.pos.x, but.z - vue.pos.z);
    bloque = (e - reste) < 0.25 * pas ? bloque + dt : 0; sale = true;
    if (reste < 0.03) finir('atteint'); else if (bloque > 0.45) finir('arrete');
  }
}
function relacher() { if (vue.focale) { vue.site = Math.atan(vue.decentre * 36 / vue.focale); vue.focale = null; vue.decentre = 0; cadrer(); } }          // on quitte la pose d'une image fixe
function allerVers(x, z, fin) { if (but) finir('interrompu'); relacher(); but = new THREE.Vector3(x, 0, z); arrive = fin || null; bloque = 0; }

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
  const o = viseur.ray.origin, v = viseur.ray.direction; if (Math.abs(v.y) < 0.02) return;
  const t = (solY - o.y) / v.y, h = bvh.raycastFirst(viseur.ray, THREE.DoubleSide);
  // le clic tombe sur une surface de la collision : si l'on peut y marcher (elle regarde vers le haut et n'est pas plus haute que la taille : une
  // marche d'escalier, un palier), on y va ; sinon (un meuble, un mur) on ne bouge pas. La hauteur suit le sol toute seule.
  if (h && (t < 0 || h.distance < t - 0.08)) { const pd = vue.pos.y - YEUX, haut = h.point.y - pd, nn = h.face ? Math.abs(h.face.normal.y) : 0;
    if (nn > 0.7 && haut < 0.5 && Math.abs(h.point.y - solY) > 0.03) { const q = new THREE.Vector3(h.point.x, 0, h.point.z); dansLaZone(q); allerVers(q.x, q.z); } return; }
  if (t < 0) return;
  const p = new THREE.Vector3(o.x + v.x * t, 0, o.z + v.z * t); dansLaZone(p); allerVers(p.x, p.z);
}
toile.addEventListener('pointerup', lever); toile.addEventListener('pointercancel', lever);
const CLES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
window.addEventListener('keydown', (e) => { if (CLES.includes(e.code)) { touches.add(e.code); e.preventDefault(); } });
window.addEventListener('keyup', (e) => touches.delete(e.code));
window.addEventListener('blur', () => touches.clear());
window.addEventListener('resize', cadrer);
$('plein').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); });

// Le passage d'un espace a l'autre (premiere version) : un fondu, puis la page se recharge sur l'espace voisin, a la meme place et du meme
// regard (ou a l'un de ses lieux). Un seul espace tient ainsi dans la carte graphique ; le prix : le temps de chargement, voile tire.
let enPassage = false;
function passer(espace, lieu) {
  if (enPassage || !pret) return; enPassage = true; if (but) finir('interrompu');
  const q = new URLSearchParams(location.search); q.set('espace', espace); for (const k of ['pos', 'cible', 'f', 'lieu', 'parcours', 'pose']) q.delete(k);
  if (lieu !== null) q.set('lieu', String(lieu));
  else { const x = vue.pos.x / PO, y = -vue.pos.z / PO, z = vue.pos.y / PO, ch = Math.cos(vue.site);
    q.set('pos', [x.toFixed(1), y.toFixed(1), z.toFixed(1)].join(',')); q.set('cible', [(x + 100 * Math.sin(vue.cap) * ch).toFixed(1), (y + 100 * Math.cos(vue.cap) * ch).toFixed(1), (z + 100 * Math.sin(vue.site)).toFixed(1)].join(',')); }
  $('voile').classList.add('noir'); setTimeout(() => location.replace(location.pathname + '?' + q.toString()), 380);
}
// Un voisin qui est une autre page (le dehors a pied, dossier frere dans la page publiee) : l'adresse RELATIVE vient du manifeste
// (pages_voisines : nom, page, espace, lieu, seuil) ; on y arrive a l'espace et au lieu dits. La variante legere suit si elle etait demandee.
function sortir(v) {
  if (enPassage || !pret || !v.page) return; enPassage = true; if (but) finir('interrompu');
  const q = new URLSearchParams(); if (v.espace) q.set('espace', v.espace); if (v.lieu !== undefined && v.lieu !== null) q.set('lieu', String(v.lieu)); if (Q.has('leger')) q.set('leger', Q.get('leger'));
  const u = new URL(v.page, location.href); const s2 = q.toString();
  $('voile').classList.add('noir'); setTimeout(() => location.assign(u.pathname + (s2 ? '?' + s2 : '')), 380);
}
// « ?lieu= » : un numero du menu, le nom d'un lieu du menu, ou le nom d'une ARRIVEE (cle « arrivees » du manifeste : une porte, par son nom du plan,
// P105 la porte-patio, P103 la porte d'entree ; on arrive en dedans de la porte, tourne vers la piece). Sans accents ni majuscules ; un nom inconnu
// mene au premier lieu, sans erreur (mot du relecteur 41).
const sansAccent = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
function lieuDit(q) {
  if (q === null || q === undefined || q === '') return M.lieux[0];
  if (/^\d+$/.test(q)) return M.lieux[Math.min(Number(q), M.lieux.length - 1)];
  const n = sansAccent(q); return (M.arrivees || []).find((a) => sansAccent(a.nom) === n) || M.lieux.find((l) => sansAccent(l.nom) === n) || M.lieux[0];
}
function aller(lieu, fondu) {          // un lieu du menu, par un fondu
  const z = M.sol + YEUX / PO, faire = () => { if (but) finir('interrompu'); viser([lieu.pos[0], lieu.pos[1], z], [lieu.cible[0], lieu.cible[1], z], null); };
  if (!fondu) { faire(); return; }
  $('voile').classList.add('noir'); setTimeout(() => { faire(); requestAnimationFrame(() => $('voile').classList.remove('noir')); }, 380);
}

// le trajet de controle : la preuve des collisions, etape par etape, dans la console
let vite = Number(Q.get('vite') || 1);
async function parcourir() {
  let bon = 0;
  for (let i = 0; i < M.parcours.length; i++) {
    const [nom, x, y, attendu, hauteur] = M.parcours[i];
    const mot = await new Promise((fin) => allerVers(x * PO, -y * PO, fin));
    const pd = (vue.pos.y - YEUX) / PO, ok = mot === attendu && (hauteur === undefined || hauteur === null || Math.abs(pd - hauteur) < 3); bon += ok ? 1 : 0;
    console.log('parcours ' + (i + 1) + '/' + M.parcours.length + ' : ' + nom + ' : ' + mot + ' (attendu : ' + attendu + ') ' + (ok ? 'OK' : 'ECART') + ' ; position ' + (vue.pos.x / PO).toFixed(0) + ', ' + (-vue.pos.z / PO).toFixed(0) + (hauteur === undefined || hauteur === null ? '' : ' ; pieds a ' + pd.toFixed(1) + ' po (attendu : ' + hauteur + ')'));
  }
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
voileVitres.frustumCulled = false; voileVitres.renderOrder = 10; voileVitres.name = 'voile'; if (!Q.get('sansvoile')) scene.add(voileVitres);
const cibleMasque = new THREE.WebGLRenderTarget(64, 36, { depthBuffer: true }), tamponMasque = new Uint8Array(64 * 36 * 4);
const adapt = { active: false, pose: 0, but: 0, haut: 0, bas: 0, f0: 0.03, f1: 0.2, part: 0, t: 0 };
function partDehors() {
  const fond = scene.background; voileVitres.visible = false; U.masque.value = 1; scene.background = null; rendu.setRenderTarget(cibleMasque); rendu.setClearColor(0x000000, 1); rendu.clear(); rendu.render(scene, cam);
  rendu.readRenderTargetPixels(cibleMasque, 0, 0, 64, 36, tamponMasque); rendu.setRenderTarget(null); U.masque.value = 0; scene.background = fond; voileVitres.visible = true;
  let n = 0; for (let i = 0; i < tamponMasque.length; i += 4) n += tamponMasque[i]; return n / (255 * 64 * 36);
}
function poseVoulue() { adapt.part = partDehors(); const x = Math.min(1, Math.max(0, (adapt.part - adapt.f0) / (adapt.f1 - adapt.f0))); return adapt.haut + (adapt.bas - adapt.haut) * x * x * (3 - 2 * x); }
function adapter(t, dt) {
  if (!adapt.active) return;
  if (t - adapt.t > 250) { adapt.t = t; poser(); adapt.but = poseVoulue(); }
  const e = adapt.but - adapt.pose; if (Math.abs(e) < 0.004) return;
  adapt.pose += e * (1 - Math.exp(-dt / 1.0)); U.poseDev.value = Math.pow(2, adapt.pose); sale = true;
}

let avant = performance.now();
function boucle(t) {
  requestAnimationFrame(boucle);
  const dt = Math.min(0.1, (t - avant) / 1000) * vite; avant = t;
  const n = Math.max(1, Math.round(vite)); for (let i = 0; i < n; i++) avancer(dt / n);
  adapter(t, Math.min(0.1, dt / vite));
  if (!sale) return; sale = false;
  poser(); sale = false; rendu.render(scene, cam);
}
demarrer().catch((e) => { console.error(e); $('etat').textContent = 'La visite ne peut pas se charger : ' + e.message; });

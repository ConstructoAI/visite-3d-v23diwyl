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
const QUAL = { dc: {}, dl: {}, estime: 0 };          // les diviseurs choisis par le budget de memoire : la couleur, la lumiere
const LEGER = Q.get('leger') === '1' || (Q.get('leger') !== '0' && !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches));
const PO = 0.0254, YEUX = 1.60, PAS = 1.4, RAYON = 0.22;
const nombres = (s) => s.split(',').map(Number);
const versPage = (x, y, z) => new THREE.Vector3(x * PO, z * PO, -y * PO);          // (x, y, z) du plan, en pouces -> metres, Y en haut
const $ = (id) => document.getElementById(id);
const DON = 'donnees/', VERSION = new URL(import.meta.url).search;          // Ajout local du relecteur (outils/poser_empreintes.py) : « ?v=... », pose par index.html : le code ne lit que les manifestes de sa version
const T0 = performance.now();
if (Q.get('nu')) document.body.classList.add('nu');

// ------------------------------------------------------------------------------------------------ le chargement
const etat = { recu: 0, total: 1 };
function avance(n) { etat.recu += n; if (!$('barre')) return;          // la barre a disparu avec l'ecran de chargement : les pages de couleur entieres arrivent apres
  $('barre').firstElementChild.style.width = Math.min(100, 100 * etat.recu / etat.total).toFixed(1) + '%'; }
// Les fichiers deja pris restent dans le cache du navigateur : un retour dans un espace ne retelecharge rien (mot du relecteur 18).
// L'adresse porte la taille du fichier (lue au manifeste) : un fichier refait, de taille differente, est repris.
const TAILLES = {}, EMPREINTES = {};          // Ajout local du relecteur (outils/poser_empreintes.py) : et son empreinte (cle « empreintes » du manifeste) : un fichier refait SOUS LA MEME TAILLE est repris aussi
async function octets(nom) {          // un fichier des donnees ; une seconde tentative d'elle-meme si la premiere echoue (un rate du reseau)
  for (let essai = 0; ; essai++) { let n = 0;
    try {
      const r = await fetch(DON + nom + (TAILLES[nom] ? '?t=' + TAILLES[nom] + (EMPREINTES[nom] ? '&e=' + EMPREINTES[nom] : '') : ''), TAILLES[nom] ? { cache: essai ? 'reload' : 'force-cache' } : {}); if (!r.ok) throw new Error(nom + ' : ' + r.status);
      const lecteur = r.body.getReader(); const morceaux = [];
      for (;;) { const { done, value } = await lecteur.read(); if (done) break; morceaux.push(value); n += value.length; avance(value.length); }
      const t = new Uint8Array(n); let o = 0; for (const m of morceaux) { t.set(m, o); o += m.length; }
      return t.buffer;
    } catch (e) { avance(-n); if (essai >= 1) throw e; await new Promise((f) => setTimeout(f, 700)); }
  }
}
// les EXR (la lumiere, le reflet) sont decodes hors du fil principal
const NB = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2)));
// Un ouvrier qui ne demarre pas (son script ou l'un de ses imports n'arrive pas : un rate du reseau) ou qui tombe est RETIRE du tour ; ses travaux en
// attente repartent sur un autre (le tampon etait transfere : le fichier est relu, il est au cache), sur un ouvrier neuf s'il n'en reste aucun (une
// fois), et sinon le decodage se fait sur le fil principal. Sans cela ces travaux n'etaient jamais regles et la page restait sur « Chargement… »
// (mot du relecteur 45). La ligne d'erreur garde son debut « decodeur ».
const ouvriers = []; const attente = new Map(); let tour = 0, numero = 0, neufs = 0;
function ouvrier() {
  const w = new Worker('decodeur.js' + VERSION, { type: 'module' });
  w.onmessage = (e) => { const a = attente.get(e.data.id); if (!a) return; attente.delete(e.data.id); e.data.erreur ? a.non(new Error(e.data.erreur)) : a.oui(e.data); };
  w.onerror = (e) => { console.error('decodeur : ' + e.message); if (e.preventDefault) e.preventDefault();
    const k = ouvriers.indexOf(w); if (k >= 0) ouvriers.splice(k, 1); try { w.terminate(); } catch (e2) { /* deja arrete */ }
    if (!ouvriers.length && neufs < 1) { neufs++; ouvrier(); }
    for (const [id, a] of [...attente]) if (a.w === w) { attente.delete(id); a.relance().then(a.oui, a.non); } };
  ouvriers.push(w); return w;
}
for (let i = 0; i < NB; i++) ouvrier();
let chargeurIci = null;
async function decoderIci(tampon, demi) {          // le decodage sur le fil principal, quand aucun ouvrier ne vit : plus lent, mais la page se charge
  if (!chargeurIci) chargeurIci = import('./lib/addons/loaders/EXRLoader.js').then((m) => new m.EXRLoader());
  const t = (await chargeurIci).parse(tampon); let r = { l: t.width, h: t.height, donnees: t.data };
  for (let k = 0; k < demi; k++) if (r.l > 64 && r.h > 64 && r.donnees instanceof Uint16Array) { const d = r.donnees, l = r.l, L = r.l >> 1, H = r.h >> 1, o2 = new Uint16Array(L * H * 4), F = THREE.DataUtils;
    for (let y = 0; y < H; y++) for (let x = 0; x < L; x++) { const a = (2 * y * l + 2 * x) * 4, o = (y * L + x) * 4; for (let c = 0; c < 4; c++) o2[o + c] = F.toHalfFloat(Math.min(65000, (F.fromHalfFloat(d[a + c]) + F.fromHalfFloat(d[a + 4 + c]) + F.fromHalfFloat(d[a + l * 4 + c]) + F.fromHalfFloat(d[a + l * 4 + 4 + c])) / 4)); }
    r = { l: L, h: H, donnees: o2 }; }
  return r;
}
// un EXR par son nom : lu, puis decode par un ouvrier vivant (ou ici)
function exrDe(nom, demi) { const d = demi === true ? 1 : (Number(demi) || 0), relance = () => exrDe(nom, d);
  return octets(nom).then((tampon) => { if (!ouvriers.length) return decoderIci(tampon, d);
    return new Promise((oui, non) => { const id = ++numero, w = ouvriers[tour++ % ouvriers.length]; attente.set(id, { oui, non, w, relance }); w.postMessage({ id, tampon, demi: d }, [tampon]); }); }); }
function textureExr(d) {
  const t = new THREE.DataTexture(d.donnees, d.l, d.h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.colorSpace = THREE.LinearSRGBColorSpace; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true; return t;
}
async function image(nom, srgb, div) {          // div : 2 pour reduire de moitie apres le decodage (le budget de memoire, quand aucun fichier plus petit n'existe)
  const b = await octets(nom); let im = await createImageBitmap(new Blob([b]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  if (div && div > 1 && im.width > 64 && im.height > 64) { const g = im; im = await createImageBitmap(g, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: Math.max(1, Math.round(g.width / div)), resizeHeight: Math.max(1, Math.round(g.height / div)), resizeQuality: 'high' }); g.close(); }
  const t = new THREE.Texture(im); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; return t;
}

// ------------------------------------------------------------------------------------------------ le developpement
const U = { blancLocal: { value: new THREE.Vector3(1, 1, 1) }, masque: { value: 0 }, boiteMin: { value: new THREE.Vector3(-1e3, -1e3, -1e3) }, boiteMax: { value: new THREE.Vector3(1e3, 1e3, 1e3) }, sonde: { value: new THREE.Vector3() }, refletRef: { value: 0.5 }, tableDev: { value: null }, poseDev: { value: 1.0 }, poseDehors: { value: 0.297 } };          // la vitre retient le dehors pour la camera (vues_int.ATTENUATION_VITRE)
const DEV = /* glsl */`
uniform highp sampler3D tableDev; uniform float poseDev; uniform float masque; uniform vec3 blancLocal;
#ifdef DECOUPE
uniform vec4 decGarde; uniform vec4 decTrous[ 3 ]; uniform int decNb; uniform vec4 decPlus; uniform vec2 decZ;
#endif
vec3 developper( vec3 c, float pose ) {
  c = max( c * pose, vec3( 1e-7 ) );
  vec3 t = clamp( ( log2( c ) + 12.0 ) / 18.0, 0.0, 1.0 );
  return texture( tableDev, ( t * 47.0 + 0.5 ) / 48.0 ).rgb;
}`;
function developpe(mat, o = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tableDev = U.tableDev; sh.uniforms.poseDev = o.dehors ? U.poseDehors : U.poseDev; sh.uniforms.masque = U.masque; sh.uniforms.blancLocal = U.blancLocal;
    if (mat.userData.dec) { sh.uniforms.decGarde = { value: mat.userData.dec.garde }; sh.uniforms.decTrous = { value: mat.userData.dec.trous }; sh.uniforms.decNb = { value: mat.userData.dec.nb }; sh.uniforms.decPlus = { value: mat.userData.dec.plus }; sh.uniforms.decZ = { value: mat.userData.dec.z }; }
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DEV)
      .replace('#include <tonemapping_fragment>', `
        #if defined( DECOUPE ) && ( defined( STANDARD ) || defined( PHYSICAL ) )
          // la decoupe : chaque espace charge n'est dessine que dans son rectangle du plan (« garde »), hors de ceux des autres (« trous »)
          // (« plus » : un second rectangle garde, la cage voisine vue par une porte ouverte ; « z » : la garde ne vaut qu'entre deux hauteurs — au-dessus et au-dessous, l'espace porte seul ce qu'on voit d'un escalier)
          { vec3 pw = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz; vec2 pm = pw.xz;
            if ( decGarde.x <= decGarde.z && pw.y > decZ.x && pw.y < decZ.y && ( pm.x < decGarde.x || pm.x > decGarde.z || pm.y < decGarde.y || pm.y > decGarde.w ) && ! ( pm.x > decPlus.x && pm.x < decPlus.z && pm.y > decPlus.y && pm.y < decPlus.w ) ) discard;
            for ( int k = 0; k < 3; k ++ ) if ( k < decNb && pm.x > decTrous[ k ].x && pm.x < decTrous[ k ].z && pm.y > decTrous[ k ].y && pm.y < decTrous[ k ].w ) discard; }
        #endif
        #if defined( JOINT_MUR )
          // Le joint entre deux dalles de pierre (0,1 po) n'a pas un texel de lumiere a lui : il sortait en trait noir dur. Il prend la
          // lumiere d'ambiance de la piece sur sa face, a demi (le fond d'une fente), et une teinte de mortier clair.
          gl_FragColor.rgb = vec3( 0.62, 0.58, 0.52 ) * getIBLIrradiance( geometryNormal ) * RECIPROCAL_PI * 0.5;
        #endif
        ` + (o.dehors ? 'gl_FragColor.rgb = developper( gl_FragColor.rgb * vec3( 1.0, 1.02, 1.02 ), poseDev );' : 'gl_FragColor.rgb = developper( gl_FragColor.rgb * blancLocal, poseDev );')
        + ' if ( masque > 0.5 ) gl_FragColor.rgb = vec3( ' + (o.dehors ? '1.0' : '0.0') + ` );
        // masque 2 : la LUMIERE CUITE du point vu (la carte de lumiere seule, sans la couleur de la surface : un plancher de bois ne fausse pas le blanc),
        // comprimee en c / (c + 1) ; alpha 1 la ou il y en a une, 0 ailleurs (le dehors, le verre, les petits objets) : pour l'adaptation a la piece.
        if ( masque > 1.5 ) {
          #ifdef USE_LIGHTMAP
            vec3 lumCuite = texture2D( lightMap, vLightMapUv ).rgb; gl_FragColor = vec4( lumCuite / ( lumCuite + 1.0 ), 1.0 );
          #else
            gl_FragColor = vec4( 0.0 );
          #endif
        }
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
        gl_FragColor = masque > 1.5 ? vec4( 0.0 ) : vec4( masque > 0.5 ? vec3( 1.0 ) : c, 1.0 ); }`,
  });
}

async function demarrer() {
  const esp = Q.get('espace') || 'cuisine';
  M = await (await fetch(DON + esp + '.json' + VERSION)).json();
  // les annexes de l'espace (le dehors proche, en vraie geometrie) : memes fichiers, memes regles
  const morceaux = [M];
  for (const a of (M.annexes || [])) { const r = await fetch(DON + a + '.json' + VERSION); if (r.ok) morceaux.push(await r.json()); }
  // LA DECOUPE (cle « decoupe » du manifeste : un rectangle du plan) : quand l'annexe est un autre ESPACE de la maison (la cuisine, annexe du vestibule), les
  // deux portent en partie les memes murs et les memes planchers. L'espace n'est alors dessine que DANS le rectangle, ses annexes que DEHORS : chacun sa part
  // de la maison, aucune face en double. C'est le premier pas d'« une seule maison » sans rechargement : la piece voisine deja cuite complete la vue.
  // Chaque morceau a sa part : l'espace ou l'on est, son rectangle ; une annexe qui a le sien (un autre espace decoupe : le vestibule vu du corridor), son
  // rectangle MOINS celui de l'espace ; une annexe sans rectangle (la cuisine, cuite sur tout le rez-de-chaussee), tout le reste.
  const rect = (b) => new THREE.Vector4(b[0] * PO, -b[3] * PO, b[2] * PO, -b[1] * PO), AUCUN = new THREE.Vector4(1, 0, -1, 0); let decoupeDedans = null;
  if (M.decoupe && morceaux.length > 1) { decoupeDedans = true; const tous = morceaux.filter((X) => X.decoupe).map((X) => rect(X.decoupe));
    // « decoupe_plus » (un rectangle de plus ou l'espace est dessine, et ou ses annexes ne le sont pas : la cage de E1 vue du corridor par la porte P114) ;
    // « decoupe_z » (deux hauteurs du plan : la garde de l'espace ne vaut qu'entre elles ; le vestibule porte lui-meme ce qu'on voit de l'etage et du sous-sol depuis son escalier).
    const plus = (M.decoupe_plus || []).map(rect), ZT = new THREE.Vector2(-1e9, 1e9);
    for (const X of morceaux) { const trous = (X === M ? [] : X.decoupe ? [rect(M.decoupe)] : tous.slice(0, 3 - Math.min(1, plus.length))).concat(X === M ? [] : plus.slice(0, 1)), nb = trous.length; while (trous.length < 3) trous.push(AUCUN.clone());
      X.dec = { garde: X.decoupe ? rect(X.decoupe) : AUCUN.clone(), trous, nb, plus: X === M && plus.length ? plus[0] : AUCUN.clone(), z: X.decoupe_z ? new THREE.Vector2(X.decoupe_z[0] * PO, X.decoupe_z[1] * PO) : ZT.clone() }; } }
  for (const X of morceaux) { Object.assign(TAILLES, X.fichiers); Object.assign(EMPREINTES, X.empreintes); }
  // La couleur arrive en deux temps (mot du relecteur 18) : les pages a demi-taille d'abord (un quart des texels a decoder et a envoyer a
  // la carte), l'image s'affiche, puis les pages entieres remplacent les demies une a une. La barre ne compte que le premier temps.
  const DEMI = !Q.get('sansdemi');
  const demiDe = (p) => p.couleur_demi || (LEGER ? p.couleur_legere : null);
  const pleine = (X, p) => DEMI && demiDe(p) && X.fichiers[demiDe(p)];
  // LES ANNEXES APRES LA PREMIERE IMAGE (mot du relecteur 48, 2) : une annexe qui est un ESPACE entier de la maison (elle a des lieux : la cuisine vue du vestibule)
  // n'est chargee et montee qu'une fois l'espace ou l'on est affiche ; « __pret » vient donc avec l'espace seul, « __complet » quand ses annexes sont montees.
  // Les annexes du dehors proche (sans lieux), que l'on voit par les fenetres des la premiere image, restent du premier temps. « ?ensemble=1 » : tout avant la premiere image, comme avant.
  // Ajout local du relecteur (cle « seul_d_abord » du manifeste, posee par son montage : des rectangles du plan, les pieces closes ou l espace SEUL fait une image complete).
  // Les annexes ne viennent APRES la premiere image que si le visiteur arrive dans un de ces rectangles ; ailleurs (un hall ouvert sur la piece voisine) tout vient AVANT, comme
  // avec « ?ensemble=1 » : sinon le visiteur voit le jardin a la place de la piece voisine. Tant qu elles ne sont pas montees, il reste dans ces rectangles (« tenir », plus bas).
  const ICI = (Q.has('pos') && Q.has('cible') ? nombres(Q.get('pos')) : (Q.get('parcours') && M.depart ? M.depart : (lieuDit(Q.get('lieu')) || {}).pos)) || [1e9, 1e9];
  const SEUL = (M.seul_d_abord || []).filter((r) => ICI[0] >= r[0] && ICI[0] <= r[2] && ICI[1] >= r[1] && ICI[1] <= r[3]);
  const APRES = (Q.get('ensemble') || !SEUL.length) ? [] : morceaux.filter((X) => X !== M && X.lieux && X.lieux.length), premiers = morceaux.filter((X) => !APRES.includes(X));
  etat.total = premiers.reduce((t, X) => t + Object.entries(X.fichiers).reduce((a, [f, n]) => a + (X.pages.some((p) => pleine(X, p) && p.couleur === f) ? 0 : n), 0), 0) || 1;
  const choix = M.developpements[Q.get('dev') || 'a'] || M.developpements.a;
  U.poseDev.value = Math.pow(2, Q.has('pose') ? Number(Q.get('pose')) : choix.pose);
  U.poseDehors.value = 0.297 * Math.pow(2, choix.pose - M.pose);
  const dehorsNom = M.dehors[Q.get('dev') || 'a'] || M.dehors.a;
  if (M.boite_reflet && !Q.get('sansboite')) { const b = M.boite_reflet, p0 = versPage(b[0], b[1], b[2]), p1 = versPage(b[3], b[4], b[5]); U.boiteMin.value.copy(p0).min(p1); U.boiteMax.value.copy(p0).max(p1); }
  if (M.fond_sol) {          // une plaque unie sous le plancher, dans les murs : ce que le tri de visibilite aurait manque du plancher (sous l'escalier) ne montre pas le terrain
    const b = M.fond_sol, a = versPage(b[0], b[1], M.sol - 1.5), c = versPage(b[2], b[3], M.sol - 1.5);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(c.x - a.x), Math.abs(c.z - a.z)), new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(120 / 255, 104 / 255, 84 / 255, THREE.LinearSRGBColorSpace) }));
    pl.rotation.x = -Math.PI / 2; pl.position.set((a.x + c.x) / 2, a.y, (a.z + c.z) / 2); pl.updateMatrix(); pl.matrixAutoUpdate = false; pl.name = 'fond_sol'; scene.add(pl);
    // Les tremies (cle « tremies » du manifeste : des rectangles du plan) : la ou un escalier descend, ni la plaque de fond ni le lit du plancher —
    // sans quoi un plan brun bouche la cage (vu au vestibule le 20 dec.). La plaque et le lit sont alors un rectangle perce.
    if ((M.tremies || []).length) { const cx = pl.position.x, cz = pl.position.z, f = M.fond_sol, sh = new THREE.Shape();
      const X = (x) => x * PO - cx, Y = (y) => cz + y * PO; sh.moveTo(X(f[0]), Y(f[1])); sh.lineTo(X(f[2]), Y(f[1])); sh.lineTo(X(f[2]), Y(f[3])); sh.lineTo(X(f[0]), Y(f[3])); sh.closePath();
      for (const t of M.tremies) { const h = new THREE.Path(); h.moveTo(X(t[0]), Y(t[1])); h.lineTo(X(t[0]), Y(t[3])); h.lineTo(X(t[2]), Y(t[3])); h.lineTo(X(t[2]), Y(t[1])); h.closePath(); sh.holes.push(h); }
      pl.geometry.dispose(); pl.geometry = new THREE.ShapeGeometry(sh); }
    if (Q.get('sansfond')) pl.visible = false;
    // le lit du plancher (mot 29, c) : le fond sous les lames et les carreaux n'est cuit que la ou la cuisson l'a vu ; un plan uni, a la
    // teinte des joints, le remplace partout a 0,45 po sous le plancher : par un joint on voit le lit, plus jamais la plaque de fond.
    const lit = new THREE.Mesh(pl.geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.47, 0.41, 0.33, THREE.LinearSRGBColorSpace) })); lit.rotation.x = -Math.PI / 2;
    lit.position.set(pl.position.x, versPage(0, 0, M.sol - 0.45).y, pl.position.z); lit.updateMatrix(); lit.matrixAutoUpdate = false; lit.name = 'lit_du_plancher'; scene.add(lit); if (Q.get('sansfond')) lit.visible = false;
  }
  U.sonde.value.copy(versPage(...M.dehors.centre)); U.refletRef.value = Q.has('ro') ? Number(Q.get('ro')) : (M.reflet_ref || 0.5);
  // tout part en meme temps
  const pTable = octets(choix.table);
  const pCol = octets(M.collision);
  const pReflet = M.fichiers[M.reflet] ? exrDe(M.reflet, 0) : null;
  const pDehors = M.fichiers[dehorsNom] ? image(dehorsNom, false) : null;
  const bandeNom = M.dehors['bande_' + (Q.get('dev') || 'a')], pBande = !LEGER && bandeNom && M.fichiers[bandeNom] ? image(bandeNom, false) : null;
  // LE BUDGET DE MEMOIRE (mot du relecteur 39) : la page choisit par la memoire des textures, pas par espace. Au doigt (ou ?leger=1) : jamais plus de
  // 250 Mo — la couleur a demi-taille, la lumiere a demi-taille, puis la couleur au quart, puis la lumiere au quart, autant qu'il faut. A la souris :
  // jamais plus de 900 Mo par defaut — la couleur a demi-taille quand l'espace depasse, puis la lumiere. « ?leger=0 » : la pleine qualite, sans budget.
  // Pas de troisieme jeu de fichiers (mot 40) : le quart se fait au decodage, a partir de la demi-taille.
  // PAR CLASSE DE PAGE (mot 42) : on reduit la classe la moins visible d'abord et l'on s'arrete des que le budget est tenu. L'ordre : loin, dessous,
  // mur (murs peints et plafonds unis : leur couleur a demi-taille ne se voit pas), puis proche, boiserie, meuble, et le sol en dernier (le grain du
  // plancher et le poil du tapis sont ce que l'oeil perd le premier). Une passe par cran : la couleur a 1/2 classe par classe, puis la lumiere a 1/2,
  // puis la couleur a 1/4, puis la lumiere a 1/4. Au doigt on part de tout a 1/2 (la variante legere), on reduit de meme s'il le faut, puis on REMONTE
  // ce qui tient dans le budget, le sol d'abord : a memoire egale, un plancher plus net.
  const ORDRE = ['loin', 'dessous', 'mur', 'proche', 'boiserie', 'meuble', 'sol'], rang = (c) => { const k = ORDRE.indexOf(c); return k < 0 ? 3 : k; };
  const dcDe = {}, dlDe = {}, classes = [...new Set(morceaux.flatMap((X) => X.pages.map((p) => p.classe)))].sort((a, b) => rang(a) - rang(b));
  const avecBande = !!(bandeNom && M.fichiers[bandeNom]);
  // une annexe qui est un espace entier (elle a des lieux : une piece voisine, vue de loin) part d'un cran plus bas que l'espace ou l'on est
  const loinDe = (X) => (X !== M && X.lieux && X.lieux.length && !pleineQualite) ? 2 : 1, divC = (X, p) => Math.min(4, (dcDe[p.classe] || 1) * loinDe(X)), divL = (X, p) => Math.min(4, (dlDe[p.classe] || 1) * loinDe(X));
  // avec une decoupe, les pages « loin » de l'espace (hors de son rectangle : la part que l'annexe dessine a sa place) ne sont pas chargees
  const inutile = (X, p) => X === M && !!decoupeDedans && p.classe === 'loin' && !M.decoupe_plus && !M.decoupe_z;          // (sauf si l'espace porte lui-meme une part hors de son rectangle)
  const estime = () => { let m = 7.4e6 + (pDehors ? 8.4e6 : 0) + (!LEGER && avecBande ? 68e6 : 0);          // 7 Mo : le reflet, la table du developpement et les petites textures (mesure contre estimation, 20 dec.)
    for (const X of morceaux) for (const p of X.pages) { if (inutile(X, p)) continue; const dc = divC(X, p), dl = divL(X, p);
      if (X.fichiers[p.couleur]) m += p.l * p.h / (dc * dc) * 4 * 4 / 3; if (X.fichiers[p.lumiere]) m += Math.floor(p.l / p.rapport) * Math.floor(p.h / p.rapport) / (dl * dl) * 8; } return m / 1048576; };
  const pleineQualite = Q.get('leger') === '0' || (Q.get('sansdemi') && !LEGER);          // (« sansdemi » : les controles de mesure, toujours en pleine qualite)
  const B = Q.has('budget') ? Number(Q.get('budget')) : (LEGER ? 250 : 900);          // « ?budget=N » : une autre limite, pour l'essai
  for (const c of classes) { dcDe[c] = LEGER && !pleineQualite ? 2 : 1; dlDe[c] = LEGER && !pleineQualite ? 2 : 1; }
  if (!pleineQualite) {
    for (const [table, cran] of [[dcDe, 2], [dlDe, 2], [dcDe, 4], [dlDe, 4]]) for (const c of classes) { if (estime() <= B) break; if (table[c] < cran) table[c] = cran; }
    if (LEGER) for (const c of [...classes].reverse()) for (const table of [dcDe, dlDe]) { const avant = table[c]; if (avant > 1) { table[c] = avant / 2; if (estime() > B) table[c] = avant; } }
  }
  QUAL.dc = dcDe; QUAL.dl = dlDe; QUAL.divC = divC; QUAL.estime = estime();
  console.log('budget ' + (pleineQualite ? '(pleine qualite)' : B + ' Mo') + (LEGER ? ', au doigt' : ', a la souris') + ' : estime ' + QUAL.estime.toFixed(0) + ' Mo ; ' + classes.map((c) => c + ' couleur 1/' + dcDe[c] + ' lumiere 1/' + dlDe[c]).join(', '));
  const lancer = (X) => {
    X.pGlb = octets(X.glb);
    // la couleur : entiere (avec, d'abord, sa demi-taille si elle existe : le second temps la remplace) ; ou, par budget, la demi-taille (son fichier, sinon reduite au decodage), ou le quart
    X.pCoul = X.pages.map((p) => { if (!X.fichiers[p.couleur] || inutile(X, p)) return null; const dm = p.couleur_demi || p.couleur_legere, aDemi = dm && X.fichiers[dm];
      const dc = divC(X, p); if (dc === 1) return (!LEGER && pleine(X, p)) ? image(demiDe(p), true) : image(p.couleur, true);
      return aDemi ? image(dm, true, dc / 2) : image(p.couleur, true, dc); });
    X.pLum = X.pages.map((p) => { if (inutile(X, p)) return null; const dl = divL(X, p); return dl > 1 && p.lumiere_legere && X.fichiers[p.lumiere_legere] ? exrDe(p.lumiere_legere, dl === 4 ? 1 : 0) : X.fichiers[p.lumiere] ? exrDe(p.lumiere, dl === 4 ? 2 : dl === 2 ? 1 : 0) : null; });          // la legere a ses fichiers deja reduits (vis_leger.py) ; sinon elle reduit au decodage
  }; for (const X of premiers) lancer(X);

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
  const monter = async (X) => {
    const coul = [], lum = [];
    for (let i = 0; i < X.pages.length; i++) {
      const c = X.pCoul[i] ? await X.pCoul[i] : null;
      if (c) { c.anisotropy = aniso; c.generateMipmaps = true; c.minFilter = THREE.LinearMipmapLinearFilter; memoire += c.image.width * c.image.height * 4 * 4 / 3; }
      coul.push(c);
      const l = X.pLum[i] ? textureExr(await X.pLum[i]) : null; if (l) memoire += l.image.width * l.image.height * 8;
      lum.push(l);
    }
    const gltf = await new Promise((oui, non) => X.pGlb.then((b) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(b, '', oui, non), non));          // (un .glb qui n'arrive pas : l'echec remonte au chargeur)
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
        // (un verre clair du DEDANS — un garde-corps, une cloison vitree — arrive cuit dans une page : opaque et noir, il bouchait la haute baie de la cage ; c'est un verre, mot 46, 2)
        if (page >= 0 && !/verre_clair/.test(nom)) {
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
        } else if (p.genre === 'verre' || /verre_clair/.test(nom)) {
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
        if (X.dec) { m.userData.dec = X.dec; m.defines = Object.assign({}, m.defines, { DECOUPE: '' }); }
        // Ajout local du relecteur : une annexe nommee par la cle « annexes_derriere » de l espace recule d un rien en profondeur : la ou tous deux portent la meme surface dans le meme plan, celle de l espace passe devant.
        if (X !== M && (M.annexes_derriere || []).includes(X.espace) && !m.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 4; }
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
    for (const R of (X.rustines || [])) {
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
  }; for (const X of premiers) await monter(X);
  // la collision
  const gc = await new Promise((oui, non) => pCol.then((b) => new GLTFLoader().parse(b, '', oui, non), non));
  let geo = null; gc.scene.traverse((o) => { if (o.isMesh) geo = o.geometry; });
  // Ajout local du relecteur (cle « colonnes_fantomes » du manifeste, posee par son montage : des rectangles du plan). La collision porte, sous les luminaires
  // du plafond, des colonnes de 20 cm du plancher au plafond que rien ne montre : le visiteur s y cogne et ses clics au sol s y perdent. Dans ces rectangles,
  // les triangles etroits (moins de 22 cm en plan, donc les faces d une colonne) sont otes avant le tri ; le plancher et les murs, plus grands, restent.
  if ((M.colonnes_fantomes || []).length && geo) { const gp = geo.getAttribute('position'), gi = geo.index, nt = (gi ? gi.count : gp.count) / 3, garde = []; let otes = 0;
    for (let k = 0; k < nt; k++) { const s3 = [0, 1, 2].map((j) => gi ? gi.getX(3 * k + j) : 3 * k + j), xs = s3.map((s) => gp.getX(s) / PO), ys = s3.map((s) => -gp.getZ(s) / PO);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); let fantome = false;
      if (x1 - x0 < 8.7 && y1 - y0 < 8.7) for (const r of M.colonnes_fantomes) if (x0 >= r[0] && x1 <= r[2] && y0 >= r[1] && y1 <= r[3]) { fantome = true; break; }
      if (fantome) otes++; else garde.push(s3[0], s3[1], s3[2]); }
    if (otes) { geo.setIndex(garde); console.log('collision : ' + otes + ' triangles de colonnes fantomes otes sur ' + nt); } }
  bvh = new MeshBVH(geo); solY = M.sol * PO; FRANCHIR = M.portes_franchissables || [];

  // la pose de depart
  if (Q.has('pos') && Q.has('cible')) viser(nombres(Q.get('pos')), nombres(Q.get('cible')), Q.has('f') ? Number(Q.get('f')) : null);
  else if (Q.get('parcours') && M.depart) viser([M.depart[0], M.depart[1], M.sol + YEUX / PO], [M.parcours[0][1], M.parcours[0][2], M.sol + YEUX / PO], null);
  else aller(lieuDit(Q.get('lieu')), false);
  // l'interface
  for (const l of M.lieux) { const b = document.createElement('button'); b.type = 'button'; b.textContent = l.nom; b.addEventListener('click', () => aller(l, true)); $('lieux').appendChild(b); }
  for (const v of (M.pages_voisines || [])) { if (!v.page || v.sans_bouton) continue; const b = document.createElement('button'); b.type = 'button'; b.textContent = v.nom; b.addEventListener('click', () => sortir(v)); $('lieux').appendChild(b); }
  for (const v of (M.voisins || [])) v.lieux.forEach((l, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = l.nom; b.addEventListener('click', () => passer(v.espace, i)); $('lieux').appendChild(b); });
  if (M.essai) $('note').textContent += ' ' + M.essai;
  setTimeout(() => $('aide').classList.add('efface'), 9000);
  window.__visite = { LEGER, QUAL, loc, coupe, THREE, MeshBVH, collision: bvh, vue, M, scene, cam, rendu, viser, adapt, stats: () => ({ appels: rendu.info.render.calls, triangles: rendu.info.render.triangles, trianglesModele: triangles, maillages: nMats, texturesMo: memoire / 1048576, geometries: rendu.info.memory.geometries, textures: rendu.info.memory.textures }) };
  if (!Q.has('pose') && M.pose_fenetres !== undefined && M.pose_fenetres !== null) {
    adapt.active = true; adapt.haut = choix.pose; adapt.bas = choix.pose - (M.pose - M.pose_fenetres); if (M.part_dehors) { adapt.f0 = M.part_dehors[0]; adapt.f1 = M.part_dehors[1]; }
    cadrer(); poser(); adapt.pose = adapt.but = poseVoulue(); U.poseDev.value = Math.pow(2, adapt.pose); U.blancLocal.value.copy(loc.butBlanc);          // la premiere image est deja a sa pose et a son blanc
  }
  cadrer(); rendu.compile(scene, cam); rendu.render(scene, cam);
  if (Q.get('nu')) $('charge').remove(); else { $('charge').classList.add('fini'); setTimeout(() => $('charge').remove(), 700); }
  if (APRES.length) { tenu = SEUL; window.__complet = false; noteSuite('La suite de la maison se charge…', false); }          // (seul_d_abord) « __complet » vaut false tant que la suite n est pas montee
  pret = true; window.__pret = true;          // (seul_d_abord : la ligne d avant)
  // le second temps de la couleur : les pages entieres, une a une, a la place des demies
  (async () => {
    for (const X of APRES) { for (let essai = 0; essai < 2; essai++) { try { lancer(X); await monter(X); X.montee = true; break; } catch (e) { console.error('annexe ' + X.espace + ' : ' + (e && e.message)); await new Promise((f) => setTimeout(f, 3000)); } } sale = true; }
    if (APRES.length) console.log('annexes montees : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s');
    // (seul_d_abord) toutes montees : le visiteur est libre, et le bouton qu il a clique en attendant s execute ; une annexe en echec deux fois : il reste dans la piece close, et la page le dit
    if (APRES.length) { if (APRES.every((X) => X.montee)) { tenu = []; noteSuite(null); if (apresSuite) { const f = apresSuite; apresSuite = null; f(); } } else noteSuite('Une partie de la maison n’a pas pu se charger. ', true); }
    window.__complet = true;
    for (const X of morceaux) for (let i = 0; i < X.pages.length; i++) {
      const p = X.pages[i]; if (LEGER || QUAL.divC(X, p) > 1 || !pleine(X, p) || !X.coul || !X.coul[i]) continue;
      try {
        let t; try { t = await image(p.couleur, true); } catch (e1) { await new Promise((f) => setTimeout(f, 2500)); t = await image(p.couleur, true); }          // sous pression de memoire le decodage peut echouer une fois : une seconde tentative, puis la demi-taille reste
        const anc = X.coul[i]; t.anisotropy = anc.anisotropy; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
        for (const m of X.matsDePage[i]) m.map = t;
        memoire += (t.image.width * t.image.height - anc.image.width * anc.image.height) * 4 * 4 / 3; X.coul[i] = t; anc.dispose(); sale = true;
      } catch (e) { console.error('couleur entiere : ' + e.message); }
    }
    window.__couleurEntiere = true; console.log('couleur entiere : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s');
  })();
  console.log('pret : premiere image en ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s ; ' + JSON.stringify(window.__visite.stats()));
  if (Q.get('parcours')) parcourir();
  else if (Q.has('va')) { const w = nombres(Q.get('va')), q2 = new URLSearchParams(location.search); q2.delete('va'); history.replaceState(null, '', location.pathname + '?' + q2.toString()); if (w.length === 2 && w.every(Number.isFinite)) allerVers(w[0] * PO, -w[1] * PO); }          // (la marche reprend ou le clic menait)
  requestAnimationFrame(boucle);
}

// ------------------------------------------------------------------------------------------------ marcher
const seg = new THREE.Line3(), boite = new THREE.Box3(), pt = new THREE.Vector3(), pc = new THREE.Vector3(), rayon = new THREE.Ray(), bas = new THREE.Vector3(0, -1, 0);
let but = null, arrive = null, bloque = 0;          // la destination d'un clic ; ce qu'on appelle a l'arrivee ; le temps passe sans avancer
const touches = new Set();
// Ajout local du relecteur (cle « seul_d_abord ») : tant que les pieces voisines ne sont pas montees, le visiteur, et la cible d un clic, restent dans la piece close ou il est arrive.
let tenu = [], apresSuite = null;
function tenir(p) { if (!tenu.length) return; const fx = p.x / PO, fy = -p.z / PO; let mieux = null;
  for (const r of tenu) { const cx = Math.min(Math.max(fx, r[0]), r[2]), cy = Math.min(Math.max(fy, r[1]), r[3]), d = (cx - fx) * (cx - fx) + (cy - fy) * (cy - fy); if (!mieux || d < mieux[0]) mieux = [d, cx, cy]; }
  if (mieux[0] > 0) { p.x = mieux[1] * PO; p.z = -mieux[2] * PO; } }
function noteSuite(texte, lien) { let d = document.getElementById('suite'); if (!texte) { if (d) d.remove(); return; }
  if (!d) { d = document.createElement('div'); d.id = 'suite'; d.className = 'ui'; d.style.cssText = 'left:50%;bottom:96px;transform:translateX(-50%);max-width:92vw;text-align:center;font-size:13px;line-height:1.4;background:rgba(20,20,20,.55);border-radius:8px;padding:7px 14px;pointer-events:none'; document.body.appendChild(d); }
  d.textContent = texte;
  if (lien) { const a = document.createElement('a'); a.href = location.href; a.textContent = 'Recharger la page'; a.style.cssText = 'color:#fff;text-decoration:underline;cursor:pointer;pointer-events:auto'; a.addEventListener('click', (ev) => { ev.preventDefault(); location.reload(); }); d.appendChild(a); } }
function dansLaZone(p) {          // la limite invisible de l'essai (pouces du plan)
  tenir(p);          // (seul_d_abord)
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
      if (dans(v.marche) && (v.passe_des === undefined ? Math.abs(pieds - vs) < Math.abs(pieds - M.sol) - 8 : vs > M.sol ? pieds > v.passe_des : pieds < v.passe_des)) { passer(v.espace, null); return false; } }
    if (Math.abs(pieds - M.sol) < 12) for (const v of (M.pages_voisines || [])) if (v.seuil && dans(v.seuil)) { sortir(v); return false; }
  }
  // Ajout local du relecteur : une CIBLE (un clic) posee chez un voisin de plain-pied ne change plus la page sur-le-champ — le visiteur restait sur place, hors de la
  // zone du voisin, et son premier pas le renvoyait d ou il venait. On y marche : la page change quand le visiteur lui-meme sort de notre zone, et il passe alors
  // chez le voisin ou va sa marche (deux voisins peuvent se recouvrir).
  if (x < m[0] || x > m[2] || y < m[1] || y > m[3]) { let choix = null, fond = -1e9;
    for (const v of (M.voisins || [])) { const vs = v.sol === undefined ? M.sol : v.sol; if (Math.abs(vs - M.sol) > 30 || Math.abs(pieds - M.sol) > 30) continue; if (!dans(v.marche)) continue;
      if (p !== vue.pos) return false;
      const w = v.marche, bx = but ? but.x / PO : 0, by = but ? -but.z / PO : 0, pf = Math.min(bx - w[0], w[2] - bx, by - w[1], w[3] - by);          // la profondeur de la destination dans la zone de ce voisin (negative : hors de sa zone) : on passe chez celui ou elle est le plus au fond
      if (!choix || (but && pf > fond)) { choix = v; fond = pf; } }
    if (choix) { passer(choix.espace, null); return false; } }
  if (x < m[0]) { p.x = m[0] * PO; hors = true; } if (x > m[2]) { p.x = m[2] * PO; hors = true; }
  if (y < m[1]) { p.z = -m[1] * PO; hors = true; } if (y > m[3]) { p.z = -m[3] * PO; hors = true; }
  // Ajout local du relecteur (cle « fermes » du manifeste, posee par son montage) : des rectangles du plan fermes au visiteur tant que ce
  // qu ils menent a voir n est pas pret (un escalier dont l etage n est pas monte). Le visiteur, et la cible d un clic, sont ramenes au bord.
  for (const f of (M.fermes || [])) { if (f.length > 4 && (p !== vue.pos || pieds < f[4] || pieds > f[5])) continue; const fx = p.x / PO, fy = -p.z / PO; if (fx > f[0] && fx < f[2] && fy > f[1] && fy < f[3]) { const d = [fx - f[0], f[2] - fx, fy - f[1], f[3] - fy], k = d.indexOf(Math.min(d[0], d[1], d[2], d[3])); if (k === 0) p.x = f[0] * PO; else if (k === 1) p.x = f[2] * PO; else if (k === 2) p.z = -f[1] * PO; else p.z = -f[3] * PO; hors = true; } }
  return hors;          // (fermes)
}
let FRANCHIR = [];
function pousser(p) {          // sort la capsule du visiteur de tout ce qu'elle touche (a l'horizontale)
  const y0 = p.y - YEUX;
  seg.start.set(p.x, y0 + 0.30 + RAYON, p.z); seg.end.set(p.x, y0 + 1.75 - RAYON, p.z);
  boite.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end); boite.min.addScalar(-RAYON); boite.max.addScalar(RAYON);
  bvh.shapecast({
    intersectsBounds: (b) => b.intersectsBox(boite),
    intersectsTriangle: (tri) => {
      const d = tri.closestPointToSegment(seg, pt, pc);
      // Une porte FRANCHISSABLE (cle « portes_franchissables » du manifeste : des rectangles du plan) : le vantail d'une porte laissee entrouverte dans
      // la scene n'arrete pas le visiteur — il la « pousse » (on passe au travers du vantail). Les jambages, hors du rectangle, arretent toujours.
      if (d < RAYON && FRANCHIR.length) { const fx = pt.x / PO, fy = -pt.z / PO; for (const w of FRANCHIR) if (fx >= w[0] && fx <= w[2] && fy >= w[1] && fy <= w[3]) return; }
      if (d < RAYON) { pc.sub(pt); pc.y = 0; const n = pc.length(); if (n > 1e-6) { pc.multiplyScalar((RAYON - d) / n); seg.start.add(pc); seg.end.add(pc); } }
    },
  });
  p.x = seg.start.x; p.z = seg.start.z;
}
function sol(p) {          // la hauteur du plancher sous le visiteur
  rayon.origin.set(p.x, p.y - YEUX + 0.6, p.z); rayon.direction.copy(bas);
  const h = bvh.raycastFirst(rayon, THREE.DoubleSide);
  if (h && h.distance < 1.6 && h.point.y > p.y - YEUX - 0.35) return h.point.y;
  // Ajout local du relecteur (2026-12-21) : LE PIED ENJAMBE UNE FENTE. La collision d un escalier peut porter une fente de l epaisseur d un cheveu entre deux
  // surfaces (lue a outils/hauteurs_sol.py dans le vestibule v04 : a y -375,0, entre la derniere marche de la premiere volee, 62,6 po, et le palier, 70,4 po).
  // Le rayon du plancher y passait : la page rendait la hauteur du plancher de l espace, le visiteur tombait dans le massif de l escalier, et la capsule le
  // projetait hors de la cage (outils/trajet.py, t6, pas 3). Sans surface a portee sous le centre, ou si elle est a plus de 35 cm sous les pieds (plus qu une
  // contremarche), on regarde aussi a 6 cm autour : la plus haute surface a portee porte le pied.
  let haut = h && h.distance < 1.6 ? h.point.y : null;
  for (const a of [[0.06, 0], [-0.06, 0], [0, 0.06], [0, -0.06]]) { rayon.origin.set(p.x + a[0], p.y - YEUX + 0.6, p.z + a[1]); const g = bvh.raycastFirst(rayon, THREE.DoubleSide); if (g && g.distance < 1.6 && (haut === null || g.point.y > haut)) haut = g.point.y; }
  return haut === null ? solY : haut;
}
function deplacer(dx, dz) {          // un deplacement horizontal, par petits pas ; rend la distance vraiment parcourue
  const d = Math.hypot(dx, dz); if (d < 1e-6) return 0; const n = Math.ceil(d / 0.05), ax = vue.pos.x, az = vue.pos.z;
  for (let i = 0; i < n; i++) { vue.pos.x += dx / n; vue.pos.z += dz / n; pousser(vue.pos); dansLaZone(vue.pos); }
  const y = sol(vue.pos) + YEUX; vue.pos.y += (y - vue.pos.y) * 0.35;
  return Math.hypot(vue.pos.x - ax, vue.pos.z - az);
}
// UN CHEMIN QUI CONTOURNE (mot du relecteur 45, 2) : de la place du visiteur a un point, par les cases libres d'une grille de 20 cm lue dans la collision
// (une case est libre si la capsule y tient : rien a moins d'un rayon, a 0,6 et a 1,2 m des pieds). Recherche A* a huit voisins, bornee a la zone de
// marche ; rend les points ou le chemin tourne, ou null s'il n'y en a pas. Sert au clic sur une porte : un meuble sur la ligne droite ne laisse plus
// le visiteur sans reponse.
function chemin(bx, bz) {
  const pas = 0.2, m = M.marche, x0 = m[0] * PO, z0 = -m[3] * PO, nx = Math.ceil((m[2] - m[0]) * PO / pas) + 1, nz = Math.ceil((m[3] - m[1]) * PO / pas) + 1; if (nx * nz > 40000) return null;
  const ia = Math.round((vue.pos.x - x0) / pas), ja = Math.round((vue.pos.z - z0) / pas);
  const etat2 = new Int8Array(nx * nz).fill(-1), q = new THREE.Vector3(), c = { point: new THREE.Vector3(), distance: 0 }, y = vue.pos.y - YEUX;
  const libre = (i, j) => { if (i < 0 || j < 0 || i >= nx || j >= nz) return false; const k = j * nx + i; if (etat2[k] < 0) { let ok = 1; for (const hh of [0.6, 1.2]) { q.set(x0 + i * pas, y + hh, z0 + j * pas); bvh.closestPointToPoint(q, c); if (c.distance < RAYON - 0.01) { ok = 0; break; } } etat2[k] = ok; } return etat2[k] === 1 || (Math.abs(i - ia) <= 1 && Math.abs(j - ja) <= 1); };          // (les cases autour du depart : on y est deja)
  let ib = Math.round((bx - x0) / pas), jb = Math.round((bz - z0) / pas);
  if (!libre(ib, jb)) { let best = null; for (let r = 1; r <= 4 && !best; r++) for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) if (libre(ib + di, jb + dj)) { const d = di * di + dj * dj; if (!best || d < best[0]) best = [d, ib + di, jb + dj]; } if (!best) return null; ib = best[1]; jb = best[2]; }
  const N = nx * nz, g = new Float32Array(N).fill(1e9), de = new Int32Array(N).fill(-1), ferme = new Uint8Array(N), ouvert = [[0, ja * nx + ia]]; g[ja * nx + ia] = 0;
  const V = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]]; let trouve = false;
  for (let tours = 0; ouvert.length && tours < 60000; tours++) { let bi = 0; for (let k = 1; k < ouvert.length; k++) if (ouvert[k][0] < ouvert[bi][0]) bi = k; const [, k0] = ouvert.splice(bi, 1)[0]; if (ferme[k0]) continue; ferme[k0] = 1;
    const i = k0 % nx, j = (k0 - i) / nx; if (i === ib && j === jb) { trouve = true; break; }
    for (const [di, dj, cout] of V) { const i2 = i + di, j2 = j + dj; if (!libre(i2, j2)) continue; if (di && dj && (!libre(i + di, j) || !libre(i, j + dj))) continue; const k2 = j2 * nx + i2, g2 = g[k0] + cout; if (g2 < g[k2]) { g[k2] = g2; de[k2] = k0; ouvert.push([g2 + Math.hypot(ib - i2, jb - j2), k2]); } } }
  if (!trouve) return null;
  const pts = []; for (let k = jb * nx + ib; k >= 0 && k !== ja * nx + ia; k = de[k]) pts.unshift([x0 + (k % nx) * pas, z0 + Math.floor(k / nx) * pas]);
  const coins = []; for (let n = 0; n < pts.length; n++) { const a = pts[n - 1] || [vue.pos.x, vue.pos.z], b = pts[n], d = pts[n + 1]; if (!d || Math.abs((b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0])) > 1e-6) coins.push(b); }
  return coins;
}
function allerPar(points, fin) { const suite = (n) => { if (n >= points.length) { if (fin) fin('atteint'); return; } allerVers(points[n][0], points[n][1], (mot) => { if (mot === 'atteint') suite(n + 1); else if (fin) fin(mot); }); }; suite(0); }
function coupe(mat, p) {          // un point (repere de la page) d'une matiere est-il ote par la decoupe ?
  const d = mat && mat.userData ? mat.userData.dec : null; if (!d) return false; const g = d.garde;
  if (g.x <= g.z && p.y > d.z.x && p.y < d.z.y && (p.x < g.x || p.x > g.z || p.z < g.y || p.z > g.w) && !(p.x > d.plus.x && p.x < d.plus.z && p.z > d.plus.y && p.z < d.plus.w)) return true;
  for (let k = 0; k < d.nb; k++) { const t = d.trous[k]; if (p.x > t.x && p.x < t.z && p.z > t.y && p.z < t.w) return true; } return false;
}
function finir(mot) { const f = arrive; but = null; arrive = null; bloque = 0; if (f) f(mot); }
function avancer(dt) {
  // la hauteur des yeux finit de rejoindre le sol meme a l'arret (sur une marche, elle restait quelques pouces en retard apres le dernier pas)
  if (pret && bvh) { const ys = sol(vue.pos) + YEUX, ey = ys - vue.pos.y; if (Math.abs(ey) > 0.002) { vue.pos.y += ey * (1 - Math.exp(-dt / 0.12)); sale = true; } }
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
    const fait = deplacer(ex / e * pas, ez / e * pas); if (!but) { sale = true; return; }          // deplacer() a pu declencher un passage : finir() a vide le but (mot 44, 1)
    const reste = Math.hypot(but.x - vue.pos.x, but.z - vue.pos.z);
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
// Ajout local du relecteur (2026-12-21) : LE CLIC DANS UNE CAGE D ESCALIER (cle « volees » du manifeste : des rectangles du plan, en pouces). Hors d elle, rien ne change :
// le cote d un divan, une bordure, le terrain vu sous la piece voisine ne sont pas des marches.
const dansVolee = (p) => (M.volees || []).some((r) => { const x = p.x / PO, y = -p.z / PO; return x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]; });
// LE NEZ D UNE MARCHE (ou une contremarche) CLIQUE mene a la marche qu il porte (null : ce n en est pas un) ; ces clics restaient sans effet. C en est un si, a 10 cm de chaque
// cote de la surface touchee, deux surfaces ou l on marche sont a 10 a 24 cm l une de l autre, celle du dessus libre sur 1,2 m.
function contremarche(h) {
  if (!dansVolee(h.point)) return null;
  const n = h.face.normal, l = Math.hypot(n.x, n.z); if (l < 0.7) return null;
  const s = (n.x * (vue.pos.x - h.point.x) + n.z * (vue.pos.z - h.point.z) < 0 ? -1 : 1) / l, nx = n.x * s, nz = n.z * s;          // de la contremarche vers le visiteur
  const lire = (d2, y, sens) => { rayon.origin.set(h.point.x + nx * d2, y, h.point.z + nz * d2); rayon.direction.set(0, sens, 0); return bvh.raycastFirst(rayon, THREE.DoubleSide); };
  const haut = lire(-0.10, h.point.y + 0.24, -1), devant = lire(0.10, h.point.y + 0.05, -1);
  if (!haut || !devant || !haut.face || Math.abs(haut.face.normal.y) < 0.7) return null;
  const monte = haut.point.y - devant.point.y; if (haut.point.y < h.point.y - 0.02 || monte < 0.10 || monte > 0.24) return null;
  const q = haut.point.clone(), libre = lire(-0.10, q.y + 0.05, 1); return libre && libre.distance < 1.2 ? null : q;
}
function lever(e) {          // (le clic dans un escalier)
  const d = doigts.get(e.pointerId); if (!d) return; doigts.delete(e.pointerId); toile.classList.remove('glisse');
  if (glisse >= 5 || !pret || e.type === 'pointercancel') return;
  const r = toile.getBoundingClientRect(); viseur.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
  const o = viseur.ray.origin, v = viseur.ray.direction, h = bvh.raycastFirst(viseur.ray, THREE.DoubleSide);
  // Une PORTE qui mene a une page voisine (mots 44 et 45 : le visiteur clique la porte, pas le plancher a son pied) : le regard traverse le volume de la
  // porte (le rectangle du seuil elargi de 14 po, de 20 po a 8 pi du sol) et la porte est VUE — rien de visible n'est touche avant ce volume (un meuble bas
  // de la collision, plus gros que ce qu'on voit, ne compte pas : on regarde la geometrie affichee). On y va alors en deux temps : d'abord l'arrivee de
  // cette porte, dans son axe, a 35 po en dedans, puis le seuil. La marche contourne ou s'arrete, mais ne reste pas sans reponse.
  if (Math.abs((vue.pos.y - YEUX) / PO - M.sol) < 12) for (const pv of (M.pages_voisines || [])) { const w = pv.seuil; if (!w || !pv.page) continue;
    const bp = new THREE.Box3().setFromPoints([versPage(w[0] - 14, w[1] - 14, M.sol + 20), versPage(w[2] + 14, w[3] + 14, M.sol + 96)]);
    // Ajout local du relecteur : de TOUT PRES (l oeil deja dans ce volume elargi), « intersectBox » rend le point de SORTIE, derriere la porte, et le clic etait perdu. On vise alors le volume du seuil lui-meme, sans les 14 po.
    const bq = bp.containsPoint(o) ? new THREE.Box3().setFromPoints([versPage(w[0], w[1], M.sol + 20), versPage(w[2], w[3], M.sol + 96)]) : bp, pt2 = bq.containsPoint(o) ? null : viseur.ray.intersectBox(bq, new THREE.Vector3());
    if (!pt2) continue; const dp = pt2.distanceTo(o); let vue2 = !h || h.distance > dp - 0.3;
    if (!vue2) {          // la collision barre : et ce qu'on VOIT ? (un seul regard dans la geometrie affichee, coupes de la decoupe respectees)
      const cibles = []; scene.traverse((m) => { if (m.isMesh && m.visible && m.name !== 'voile' && m.name !== 'dehors_lointain' && m.name !== 'fond_sol' && m.name !== 'lit_du_plancher' && !(m.material && m.material.transparent)) cibles.push(m); });
      const touches2 = viseur.intersectObjects(cibles, false); let premier = null;
      for (const t2 of touches2) { if (coupe(t2.object.material, t2.point)) continue; premier = t2; break; }
      vue2 = !premier || premier.distance > dp - 0.3; }
    if (vue2) { const cx = (w[0] + w[2]) / 2 * PO, cz = -(w[1] + w[3]) / 2 * PO, a = (M.arrivees || []).find((q) => String(q.nom) === String(pv.lieu));
      const loin = a ? Math.hypot(vue.pos.x - a.pos[0] * PO, vue.pos.z + a.pos[1] * PO) > 0.5 : false;
      // par l'arrivee de la porte (dans son axe), en contournant ce qui barre la ligne droite ; puis le seuil
      const but1 = a && loin ? [a.pos[0] * PO, -a.pos[1] * PO] : null, route = but1 ? (chemin(but1[0], but1[1]) || [but1]) : [];
      if (Q.get('dev')) console.log('porte : chemin de ' + route.length + ' point(s) : ' + route.map((r2) => (r2[0] / PO).toFixed(0) + ',' + (-r2[1] / PO).toFixed(0)).join(' > '));
      allerPar(route, (mot) => { if (mot !== 'interrompu') allerVers(cx, cz); });
      return; } }
  // (on s arrete a 3 cm du but : au bord d une marche, on restait sur celle d avant ; dans une cage, le but avance donc de 4 cm, s il reste sur la meme marche)
  const vers = (g) => { const q = new THREE.Vector3(g.x, 0, g.z), l = Math.hypot(v.x, v.z);
    if (l > 1e-3 && dansVolee(g)) { rayon.origin.set(g.x + v.x / l * 0.04, g.y + 0.1, g.z + v.z / l * 0.04); rayon.direction.set(0, -1, 0); const s = bvh.raycastFirst(rayon, THREE.DoubleSide); if (s && Math.abs(s.point.y - g.y) < 0.03) { q.x = s.point.x; q.z = s.point.z; } }
    dansLaZone(q); allerVers(q.x, q.z); }, nh = h && h.face ? Math.abs(h.face.normal.y) : 1;
  const marche = h && nh < 0.3 ? contremarche(h) : null; if (marche) { vers(marche); return; }
  if (Math.abs(v.y) < 0.02) return;
  // Le plan du clic : le plancher de l espace, ou celui des pieds quand ils sont plus bas (une volee marchee sous ce plancher). Dans une cage d escalier, une surface ou l on marche,
  // vue au-dela de ce plan (une marche plus basse), se prend telle quelle.
  const pieds = vue.pos.y - YEUX, plan = pieds < solY - 0.1 ? pieds : solY, t = (plan - o.y) / v.y;
  if (h && h.face && nh > 0.7 && t >= 0 && h.distance >= t - 0.08 && h.point.y < plan - 0.03 && h.point.y < vue.pos.y - 0.3 && dansVolee(h.point)) { vers(h.point); return; }
  // Le clic tombe sur une surface de la collision : si l'on peut y marcher (elle regarde vers le haut, a 0,3 m au moins sous les yeux : la regle de la
  // page du dehors, mot 44, 4 — une volee d'escalier se monte ainsi en deux ou trois clics), on y va, la hauteur suit le sol ; sinon on ne bouge pas.
  if (h && (t < 0 || h.distance < t - 0.08)) {
    const nn = h.face ? Math.abs(h.face.normal.y) : 0;
    // Ajout local du relecteur : un clic sur le vantail d une porte FRANCHISSABLE (une surface debout, dans un rectangle de « portes_franchissables » elargi de 14 po)
    // la franchit : on marche 1 m au-dela du point clique, dans la direction ou l on regarde la porte.
    if (nn < 0.3 && FRANCHIR.length && h.point.y > solY + 0.05 && h.point.y < solY + 2.2) { const hx = h.point.x / PO, hy = -h.point.z / PO; for (const w of FRANCHIR) if (hx >= w[0] - 14 && hx <= w[2] + 14 && hy >= w[1] - 14 && hy <= w[3] + 14) { const ux = h.point.x - vue.pos.x, uz = h.point.z - vue.pos.z, ul = Math.hypot(ux, uz) || 1, q = new THREE.Vector3(h.point.x + ux / ul, 0, h.point.z + uz / ul); dansLaZone(q); allerVers(q.x, q.z); return; } }
    if (nn > 0.7 && h.point.y < vue.pos.y - 0.3 && dansVolee(h.point)) vers(h.point);
    else if (nn > 0.7 && h.point.y < vue.pos.y - 0.3 && (plan < solY || Math.abs(h.point.y - solY) > 0.03)) { const q = new THREE.Vector3(h.point.x, 0, h.point.z); dansLaZone(q); allerVers(q.x, q.z); } return; }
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
  if (enPassage || !pret) return; enPassage = true; const va = lieu === null && but ? (but.x / PO).toFixed(1) + ',' + (-but.z / PO).toFixed(1) : null; if (but) finir('interrompu');
  const q = new URLSearchParams(location.search); q.set('espace', espace); for (const k of ['pos', 'cible', 'f', 'lieu', 'parcours', 'pose', 'va']) q.delete(k); if (va) q.set('va', va);          // (« va » : la destination du clic, reprise a l arrivee)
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
  if (fondu && tenu.length && lieu && lieu.pos && !tenu.some((r) => lieu.pos[0] >= r[0] && lieu.pos[0] <= r[2] && lieu.pos[1] >= r[1] && lieu.pos[1] <= r[3])) { apresSuite = () => aller(lieu, true); return; }          // (seul_d_abord) un lieu hors de la piece close : on y va des que la suite est montee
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
    const mot = await new Promise((fin) => allerVers(x * PO, -y * PO, fin)); for (let k = 0; k < 40; k++) { await new Promise((f) => setTimeout(f, 100)); if (k >= 3 && Math.abs(sol(vue.pos) + YEUX - vue.pos.y) < 0.01) break; }          // le temps que la hauteur se pose (4 s au plus, sur une machine chargee)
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
// L'ADAPTATION A LA PIECE (mot du relecteur 43) : dans une piece sans grande fenetre, eclairee par ses seuls encastres (3000 K), la page developpee comme
// la cuisine sortait sombre et beige. Comme l'oeil : la pose monte dans une piece sombre, et le blanc suit EN PARTIE la couleur de la lumiere qui domine
// dans le regard. La mesure est prise sur la LUMIERE CUITE visible (masque 2), pas sur l'image : la couleur des surfaces ne la fausse pas. Elle ne joue
// que sous un seuil de lumiere (LOC.y0) : dans les pieces de jour (cuisine, aire ouverte, salle de jeux, cage de l'escalier) rien ne change.
// Mesure du 20 dec. (lumiere cuite moyenne du regard) : entree 0,10 a 0,13, couleur (1,28 ; 1 ; 0,68) ; cage 1,16 ; cuisine 0,96 ; salon 1,13 ; salle a diner 3,2 ; salle de jeux 1,48.
const LOC = { y0: 0.5, y1: 0.12, stopsMax: 1.5, part: 0.6, blancPart: 0.65, ref: [1.03, 1.0, 0.93], gMin: 0.72, gMax: 1.30 };
const loc = { y: 1, rvb: [1, 1, 1], n: 0, stops: 0, blanc: new THREE.Vector3(1, 1, 1), butStops: 0, butBlanc: new THREE.Vector3(1, 1, 1) };
function lumiereVue() {
  const fond = scene.background; voileVitres.visible = false; U.masque.value = 2; scene.background = null; rendu.setRenderTarget(cibleMasque); rendu.setClearColor(0x000000, 0); rendu.clear(); rendu.render(scene, cam);
  rendu.readRenderTargetPixels(cibleMasque, 0, 0, 64, 36, tamponMasque); rendu.setRenderTarget(null); rendu.setClearColor(0x000000, 1); U.masque.value = 0; scene.background = fond; voileVitres.visible = true;
  let r = 0, v = 0, b = 0, n = 0; const d = (o) => { const c = Math.min(0.985, o / 255); return c / (1 - c); };
  for (let i = 0; i < tamponMasque.length; i += 4) { if (tamponMasque[i + 3] < 128) continue; r += d(tamponMasque[i]); v += d(tamponMasque[i + 1]); b += d(tamponMasque[i + 2]); n++; }
  loc.n = n / (64 * 36); if (n < 60) { loc.butStops = 0; loc.butBlanc.set(1, 1, 1); return; }          // presque rien de cuit dans le regard (le dehors) : pas d'adaptation
  r /= n; v /= n; b /= n; const y = 0.2126 * r + 0.7152 * v + 0.0722 * b; loc.y = y; loc.rvb = [r / Math.max(v, 1e-6), 1, b / Math.max(v, 1e-6)];
  const w = Math.min(1, Math.max(0, (LOC.y0 - y) / (LOC.y0 - LOC.y1))), ww = w * w * (3 - 2 * w);
  loc.butStops = ww * Math.min(LOC.stopsMax, LOC.part * Math.log2(LOC.y0 / Math.max(y, 1e-4)));
  // le blanc : vers la couleur de la lumiere, en partie ; borne ; la luminance gardee
  let g = [0, 1, 2].map((k) => Math.min(LOC.gMax, Math.max(LOC.gMin, Math.pow(LOC.ref[k] / Math.max(loc.rvb[k], 1e-3), LOC.blancPart))));
  const yl = 0.2126 * g[0] * loc.rvb[0] + 0.7152 * g[1] + 0.0722 * g[2] * loc.rvb[2], y0 = 0.2126 * loc.rvb[0] + 0.7152 + 0.0722 * loc.rvb[2]; g = g.map((x) => x * y0 / yl);
  loc.butBlanc.set(1 + (g[0] - 1) * ww, 1 + (g[1] - 1) * ww, 1 + (g[2] - 1) * ww);
}
function poseVoulue() { adapt.part = partDehors(); if (!Q.get('sanslocal')) lumiereVue(); const x = Math.min(1, Math.max(0, (adapt.part - adapt.f0) / (adapt.f1 - adapt.f0))); return adapt.haut + (adapt.bas - adapt.haut) * x * x * (3 - 2 * x) + loc.butStops; }
function adapter(t, dt) {
  if (!adapt.active) return;
  if (t - adapt.t > 250) { adapt.t = t; poser(); adapt.but = poseVoulue(); }
  const e = adapt.but - adapt.pose, eb = loc.butBlanc.distanceTo(U.blancLocal.value); if (Math.abs(e) < 0.004 && eb < 0.003) return;
  const k = 1 - Math.exp(-dt / 1.0); adapt.pose += e * k; U.poseDev.value = Math.pow(2, adapt.pose); U.blancLocal.value.lerp(loc.butBlanc, k); sale = true;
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
// TOUT echec du premier temps (un fichier qui ne vient pas apres deux essais, un decodage qui echoue, une promesse rejetee que rien n'attendait) arrive
// ici : la page se recharge d'elle-meme UNE fois, puis ecrit son mot avec un lien pour recharger. Jamais un « Chargement… » sans fin (mot 45).
let echoue = false;
function echec(e) {
  if (pret || echoue) return; echoue = true; console.error(e);
  let deja = 0; try { deja = Number(sessionStorage.getItem('visite_echec') || 0); sessionStorage.setItem('visite_echec', String(deja + 1)); } catch (e2) { deja = 1; }
  if (deja < 1) { $('etat').textContent = 'Nouvel essai…'; setTimeout(() => location.reload(), 600); return; }
  const m = (e && e.message) ? e.message : String(e); $('etat').textContent = 'La visite ne peut pas se charger : ' + m + '. ';
  const a = document.createElement('a'); a.href = location.href; a.textContent = 'Recharger la page'; a.style.color = '#fff'; a.addEventListener('click', (ev) => { ev.preventDefault(); try { sessionStorage.removeItem('visite_echec'); } catch (e2) { /* rien */ } location.reload(); }); $('etat').appendChild(a);
}
window.addEventListener('unhandledrejection', (ev) => { if (!pret) echec(ev.reason); });
demarrer().then(() => { try { sessionStorage.removeItem('visite_echec'); } catch (e) { /* rien */ } }, echec);

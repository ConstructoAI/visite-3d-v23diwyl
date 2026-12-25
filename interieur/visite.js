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
const etat = { recu: 0, total: 1, demande: 0 };
function avance(n) { etat.recu += n; if (!$('barre')) return;          // la barre a disparu avec l'ecran de chargement : les pages de couleur entieres arrivent apres
  $('barre').firstElementChild.style.width = Math.min(100, 100 * etat.recu / etat.total).toFixed(1) + '%'; }
// Les fichiers deja pris restent dans le cache du navigateur : un retour dans un espace ne retelecharge rien (mot du relecteur 18).
// L'adresse porte la taille du fichier (lue au manifeste) : un fichier refait, de taille differente, est repris.
const TAILLES = {}, EMPREINTES = {};          // Ajout local du relecteur (outils/poser_empreintes.py) : et son empreinte (cle « empreintes » du manifeste) : un fichier refait SOUS LA MEME TAILLE est repris aussi
const AVANCE = new Map();          // (fin) les fichiers pleins demandes d avance : nom -> sa promesse, que le premier qui la demande emporte
// (programme) LA LIGNE : ce qui est en route, ce qui partira des qu'elle se libere (dans l'ordre), et le mot dit au visiteur quand elle hesite
const LIGNE = { ouvertes: 0, apres: [], garde: 0, pris: new Set(), ratees: new Set() }, PAUSES = [700, 1500, 3000, 6000], progres = avance;
const dormir = (ms) => new Promise((f) => setTimeout(f, ms)), auRetour = (ms) => (navigator.onLine === false ? Promise.race([new Promise((f) => window.addEventListener('online', f, { once: true })), dormir(30000)]) : dormir(ms));
function hesite(nom, oui) {          // un mot simple, et seulement tant que c'est vrai
  if (oui) LIGNE.ratees.add(nom); else if (!LIGNE.ratees.delete(nom)) return; const mal = LIGNE.ratees.size > 0; let d = $('ligne');
  if (!pret) { const z = $('etat'); if (z && z.textContent.indexOf('Chargement') === 0) z.textContent = mal ? 'Chargement… La connexion hésite : la page réessaie.' : 'Chargement…'; return; }
  if (!mal) { if (d) d.remove(); return; } if (d) return; d = document.createElement('div'); d.id = 'ligne'; d.className = 'ui'; d.textContent = 'La connexion hésite : la page réessaie.';
  d.style.cssText = 'left:50%;top:14px;transform:translateX(-50%);font-size:13px;background:rgba(20,20,20,.4);border-radius:8px;padding:6px 12px;pointer-events:none;text-shadow:0 1px 2px rgba(0,0,0,.7)'; document.body.appendChild(d); }
function suivants() {          // la ligne se libere : ce qui servira ensuite part d'avance (avant la premiere image, un seul a la fois et seulement si rien d'autre n'est en route ; ensuite six), 96 Mo en attente au plus
  while (LIGNE.apres.length && LIGNE.ouvertes < (pret ? 6 : 1) && LIGNE.garde < 96e6) { const nom = LIGNE.apres.shift(); if (LIGNE.pris.has(nom)) continue; LIGNE.pris.add(nom); LIGNE.garde += TAILLES[nom] || 0; const q = enLigne(nom, true); q.catch(() => {}); AVANCE.set(nom, q); } }
async function enLigne(nom, bas) { LIGNE.ouvertes++; try { return await lire(nom, bas); } finally { LIGNE.ouvertes--; suivants(); } }
async function octets(nom) {          // un fichier des donnees : deja demande d'avance, ou demande maintenant
  if (AVANCE.has(nom)) { const p = AVANCE.get(nom); AVANCE.delete(nom); LIGNE.garde -= TAILLES[nom] || 0; suivants(); return p; }
  LIGNE.pris.add(nom); return enLigne(nom, false);
}
async function lire(nom, bas) {          // s'il ne vient pas (un rate du reseau), il est redemande quatre fois, de plus en plus tard ; la barre ne compte que ce que la premiere image attend
  const avance = bas ? () => {} : progres;
  etat.demande += TAILLES[nom] || 0;          // (patch_telephone.py)
  for (let essai = 0; ; essai++) { let n = 0;
    try {
      const r = await fetch(DON + nom + (TAILLES[nom] ? '?t=' + TAILLES[nom] + (EMPREINTES[nom] ? '&e=' + EMPREINTES[nom] : '') : ''), TAILLES[nom] ? { cache: essai ? 'reload' : 'force-cache', priority: bas ? 'low' : 'auto' } : {}); if (!r.ok) throw new Error(nom + ' : ' + r.status);
      const lecteur = r.body.getReader(); const morceaux = [];
      for (;;) { const { done, value } = await lecteur.read(); if (done) break; morceaux.push(value); n += value.length; avance(value.length); }
      const t = new Uint8Array(n); let o = 0; for (const m of morceaux) { t.set(m, o); o += m.length; }
      hesite(nom, false); return t.buffer;
    } catch (e) { avance(-n); if (essai >= (/ : 4\d\d$/.test(e && e.message) ? 1 : PAUSES.length)) { hesite(nom, false); throw e; } if (essai) hesite(nom, true); await auRetour(PAUSES[essai]); }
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
let ESPACES = [];
let MIROIRS = null;          // (miroirs.js) les vrais reflets des glaces
let JARDIN = null, MAISON_VUE = null;          // (jardin.js) le vrai terrain derriere les fenetres, une fois charge
const U = { blancLocal: { value: new THREE.Vector3(1, 1, 1) }, masque: { value: 0 }, boiteMin: { value: new THREE.Vector3(-1e3, -1e3, -1e3) }, boiteMax: { value: new THREE.Vector3(1e3, 1e3, 1e3) }, sonde: { value: new THREE.Vector3() }, refletRef: { value: 0.5 }, yeuxPhoto: { value: [ new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3() ] }, yeuxNb: { value: 0 }, tableDev: { value: null }, poseDev: { value: 1.0 }, poseDehors: { value: 0.297 } };          // la vitre retient le dehors pour la camera (vues_int.ATTENUATION_VITRE)
// (outils/gemini_visite/patch_halos.py) la lueur des lampes allumees, comme sur les photos
let texLueur = null; const LUEURS = [[1, 0.96, 0.88, 0.42], [1, 0.74, 0.42, 0.72], [1, 0.62, 0.28, 0.8], [1, 0.74, 0.42, 0.72, 0]], matLueurs = [];          // (la derniere, patch_halo_abat_jour.py : sous une cloche opaque, sans tirage vers l'oeil)
const allumer = (S) => {
  let G = scene.getObjectByName('halos'); if (!G) { G = new THREE.Group(); G.name = 'halos'; scene.add(G); } G.clear(); if (!S.halos || Q.get('halos') === '0') return;
  if (!texLueur) { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), d = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (let k = 0; k <= 24; k++) { const r = k / 24, v = 0.55 * Math.exp(-22 * r * r) + 0.45 * Math.exp(-5 * r * r) - 0.45 * Math.exp(-5) * r, q = Math.round(255 * Math.max(v, 0)); d.addColorStop(r, 'rgb(' + q + ',' + q + ',' + q + ')'); }
    g.fillStyle = d; g.fillRect(0, 0, 128, 128); texLueur = new THREE.CanvasTexture(c); texLueur.colorSpace = THREE.NoColorSpace;
    for (const [r, v, b, f, tire = 0.3] of LUEURS) { const m = new THREE.SpriteMaterial({ map: texLueur, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false }); m.color.setRGB(r * f, v * f, b * f, THREE.LinearSRGBColorSpace);
      const sousPlafond = !matLueurs.length;          // (patch_lueur_plafond.py : la premiere sorte, les lampes encastrees, s'eteint en montant vers le plafond au lieu d'y etre coupee net)
      m.onBeforeCompile = (sh) => { if (sousPlafond) { sh.vertexShader = 'varying float vSous;\n' + sh.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n\tvSous = dot( modelViewMatrix[ 3 ].xyz - mvPosition.xyz, viewMatrix[ 1 ].xyz ) / scale.x;'); sh.fragmentShader = 'varying float vSous;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb *= smoothstep( 0.0, 0.1, vSous );'); }
        sh.vertexShader = sh.vertexShader.replace('gl_Position = projectionMatrix * mvPosition;', 'mvPosition.xyz *= 1.0 - min( ' + tire.toFixed(2) + ' * scale.x / max( length( mvPosition.xyz ), 1e-3 ), 0.6 ); gl_Position = projectionMatrix * mvPosition;'); }; m.customProgramCacheKey = () => 'lueur' + tire + (sousPlafond ? ' sous' : ''); matLueurs.push(m); } }
  for (const [x, y, z, r, k] of S.halos) { const s = new THREE.Sprite(matLueurs[k] || matLueurs[0]); s.position.copy(versPage(x, y, z)); s.scale.setScalar(2 * r * PO); s.renderOrder = 3; s.name = 'halo'; G.add(s); }
};
const regarderPhotos = (S) => { allumer(S); const L = S.etalon && !Q.get('sansoeil') && S.yeux_photo || []; U.yeuxNb.value = Math.min(L.length, 3); L.slice(0, 3).forEach((p, i) => U.yeuxPhoto.value[i].copy(versPage(p[0], p[1], p[2]))); };          // (outils/gemini_visite/patch_reflet.py)
const DEV = /* glsl */`
uniform highp sampler3D tableDev; uniform float poseDev; uniform float masque; uniform vec3 blancLocal;
#ifdef DECOUPE
uniform vec4 decGarde; uniform vec4 decTrous[ 3 ]; uniform int decNb; uniform vec4 decPlus; uniform vec2 decZ; uniform vec4 decH;
#endif
vec3 developper( vec3 c, float pose ) {
  c = max( c * pose, vec3( 1e-7 ) );
  vec3 t = clamp( ( log2( c ) + 12.0 ) / 18.0, 0.0, 1.0 );
  return texture( tableDev, ( t * 47.0 + 0.5 ) / 48.0 ).rgb;
}`;
function developpe(mat, o = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tableDev = U.tableDev; sh.uniforms.poseDev = o.dehors ? U.poseDehors : o.pose || U.poseDev; sh.uniforms.masque = U.masque; sh.uniforms.blancLocal = U.blancLocal;
    if (mat.userData.dec) { sh.uniforms.decGarde = { value: mat.userData.dec.garde }; sh.uniforms.decTrous = { value: mat.userData.dec.trous }; sh.uniforms.decNb = mat.userData.dec.nb; sh.uniforms.decPlus = { value: mat.userData.dec.plus }; sh.uniforms.decZ = { value: mat.userData.dec.z }; sh.uniforms.decH = { value: mat.userData.dec.h }; }
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DEV)
      .replace('#include <tonemapping_fragment>', `
        #if defined( DECOUPE ) && ( defined( STANDARD ) || defined( PHYSICAL ) )
          // la decoupe : chaque espace charge n'est dessine que dans son rectangle du plan (« garde »), hors de ceux des autres (« trous »)
          // (« plus » : un second rectangle garde, la cage voisine vue par une porte ouverte ; « z » : la garde ne vaut qu'entre deux hauteurs — au-dessus et au-dessous, l'espace porte seul ce qu'on voit d'un escalier)
          { vec3 pw = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz; vec2 pm = pw.xz;
            if ( decGarde.x <= decGarde.z && pw.y > decZ.x && pw.y < decZ.y && ( pm.x < decGarde.x || pm.x > decGarde.z || pm.y < decGarde.y || pm.y > decGarde.w ) && ! ( pm.x > decPlus.x && pm.x < decPlus.z && pm.y > decPlus.y && pm.y < decPlus.w ) ) discard;
            if ( pw.y < decH.x || pw.y > decH.y ) discard;          // (« decoupe_sous » : l annexe sous cette hauteur, les trous de l espace aussi)
            for ( int k = 0; k < 3; k ++ ) if ( k < decNb && pw.y > decH.z && pw.y < decH.w && pm.x > decTrous[ k ].x && pm.x < decTrous[ k ].z && pm.y > decTrous[ k ].y && pm.y < decTrous[ k ].w ) discard; }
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
        #if defined( OBJET_VERRE )
          // (« outgoingLight » n'est ici que le reflet : le contour, ou le verre est vu par la tranche, prend un gris de la piece ; un voile trop faible pour etre un eclat ne s'ajoute pas)
          { float ovB = 1.0 - abs( dot( normalize( geometryNormal ), geometryViewDir ) ); float ovA = 0.06 + 0.64 * ovB * ovB;
            vec3 ovGris = developper( getIBLIrradiance( geometryNormal ) * RECIPROCAL_PI * 0.34, poseDev ), ovE = max( developper( outgoingLight * 1.3, poseDev ) - 0.30, 0.0 ), ovEclat = dot( ovE, vec3( 0.2126, 0.7152, 0.0722 ) ) * vec3( 1.0, 0.985, 0.95 );
            ovGris = mix( dot( ovGris, vec3( 0.2126, 0.7152, 0.0722 ) ) * vec3( 1.0, 0.99, 0.965 ), ovGris, 0.35 ); gl_FragColor = vec4( ovGris * ovA + ovEclat * 0.55, ovA ); }
        #endif
        #if defined( ABAT_JOUR )
          // le dedans d'un abat-jour de metal noir (une face vue de dos) : eclaire par son ampoule dans les images fixes
          if ( ! gl_FrontFacing && masque < 0.5 ) { vec3 pA = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz;          // (outils/gemini_visite/patch_poignees.py) dans les vraies lampes seulement : le dos d'une poignee reste noir
            if ( ( all( greaterThan( pA, vec3( 13.6906, 4.7498, 9.7790 ) ) ) && all( lessThan( pA, vec3( 14.0462, 5.0165, 10.1346 ) ) ) ) || ( all( greaterThan( pA, vec3( 18.1229, -1.1430, 1.8288 ) ) ) && all( lessThan( pA, vec3( 18.4277, -0.9017, 2.1336 ) ) ) ) || ( all( greaterThan( pA, vec3( 10.3632, -1.1430, 4.1148 ) ) ) && all( lessThan( pA, vec3( 10.6680, -0.9017, 4.4196 ) ) ) ) || ( all( greaterThan( pA, vec3( 13.3350, 2.6162, 2.8956 ) ) ) && all( lessThan( pA, vec3( 13.4874, 2.7305, 3.0480 ) ) ) ) ) gl_FragColor.rgb = vec3( 0.93, 0.90, 0.85 ); }
        #endif
        #if defined( JOINTS_MUR )
          // (patch_joints_mur.py) le joint entre deux carreaux de mur
          if ( masque < 0.5 ) gl_FragColor.rgb *= 1.0 - ( 1.0 - vec3( JM_TON ) ) * jointMur;
        #endif
        #if defined( JOINT_PROPRE )
          // (outils/gemini_visite/patch_lignes.py) le fond des joints de la ceramique est au ton de ses carreaux (joints_sol.py) : plus sombre d'un tiers de pres, fondu dans le carreau de loin
          if ( masque < 0.5 ) { vec3 pJ = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz; float fJ = max( sqrt( length( dFdx( pJ.xz ) ) * length( dFdy( pJ.xz ) ) ), 1e-5 ); gl_FragColor.rgb *= 1.0 - vec3( 0.30, 0.33, 0.36 ) * min( 1.0, 0.0060 / fJ ); }
        #elif defined( JOINT )
          // Le fond d'un joint (entre deux lames, deux carreaux) est plus fin qu'un pixel des qu'on s'eloigne : il sortait en pointilles
          // noirs. Quand le pixel devient plus large que le joint (2,5 mm), le fond tend vers une teinte moyenne (celle de la plaque
          // posee sous le plancher) : le joint reste lisible, sans pointilles durs.
          else gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.47, 0.41, 0.33 ), 0.75 );
        #endif
        #if defined( PALIER )
          // (outils/gemini_visite/patch_paliers.py) les deux paliers du grand escalier : la meme fine ligne entre leurs planches
          { vec3 pP = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz; float fP = max( length( vec2( dFdx( pP.z ), dFdy( pP.z ) ) ), 1e-5 ), hP = min( abs( pP.y - 1.7892 ), abs( pP.y + 1.1906 ) );
            if ( masque < 0.5 && hP < 0.0062 && pP.z > 9.53 && pP.z < 10.72 && pP.x > 12.95 && pP.x < 15.32 ) { float dP = abs( fract( ( pP.z - 10.7353 ) / 0.127 + 0.5 ) - 0.5 ) * 0.127;
              gl_FragColor.rgb *= 1.0 - vec3( 0.38, 0.42, 0.46 ) * clamp( ( 0.0010 + fP * 0.5 - dP ) / fP, 0.0, min( 1.0, 0.0020 / fP ) ); } }
        #endif
        #if defined( TRAITS_BETON )
          // (patch_beton.py) le plancher du garage : ses quatre traits de scie, droits, a leur place sur la photo ; adoucis selon la taille du point d'ecran ; rien sur les deux drains
          { vec3 pB = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz; float fBx = max( length( vec2( dFdx( pB.x ), dFdy( pB.x ) ) ), 1e-5 ), fBz = max( length( vec2( dFdx( pB.z ), dFdy( pB.z ) ) ), 1e-5 );
            if ( masque < 0.5 && abs( pB.y + 1.1875 ) < 0.004 && pB.x < 7.21 && ! ( pB.z > 7.361 && pB.z < 8.184 && ( abs( pB.x - 1.9964 ) < 0.2363 || abs( pB.x - 5.4254 ) < 0.2286 ) ) ) {
              #define TRAIT_B( d, f ) clamp( ( 0.0025 + f * 0.5 - abs( d ) ) / f, 0.0, min( 1.0, 0.0050 / f ) )
              float cB = max( TRAIT_B( pB.x - 5.4381, fBx ), TRAIT_B( pB.z - 7.7851, fBz ) );
              if ( pB.z > 6.6142 ) cB = max( cB, TRAIT_B( pB.x - 3.7135, fBx ) );
              if ( pB.x > 3.6932 ) cB = max( cB, TRAIT_B( pB.z - 5.6007, fBz ) * 0.6 );
              gl_FragColor.rgb *= 1.0 - vec3( 0.48, 0.52, 0.56 ) * cB; } }
        #endif
        #if defined( LAME_PAS )
          // (outils/gemini_visite/patch_lignes.py) le joint entre deux rangs : une fine ligne continue, a sa place exacte, adoucie selon la taille du point d'ecran ; le biseau du bout la suit
          if ( masque < 0.5 ) { vec3 pL = ( inverse( viewMatrix ) * vec4( - vViewPosition, 1.0 ) ).xyz, nL = ( vec4( normalL, 0.0 ) * viewMatrix ).xyz; float creux = 0.55, pasL = LAME_PAS, larL = 0.0020;
            float fX = max( length( vec2( dFdx( pL.x ), dFdy( pL.x ) ) ), 1e-5 ), fZ = max( length( vec2( dFdx( pL.z ), dFdy( pL.z ) ) ), 1e-5 );
            if ( penteL > 0.2 ) { creux = 0.0; if ( pL.y < 0.004 && pL.y > -0.03 && pL.x > 7.46 && pL.x < 8.54 && pL.z > 6.11 && pL.z < 7.36 ) {          // (outils/gemini_visite/patch_palier_garage.py) le palier de l'escalier du garage : ses planches vont vers l'escalier
                float dX = abs( fract( ( pL.x - 7.6327 ) / 0.12446 + 0.5 ) - 0.5 ) * 0.12446, dN = abs( pL.z - 7.2568 ); if ( pL.z > 7.2568 || pL.x < 7.56 ) dX = 1.0;
                creux = max( clamp( ( larL * 0.5 + fX * 0.5 - dX ) / fX, 0.0, min( 1.0, larL / fX ) ), clamp( ( larL * 0.5 + fZ * 0.5 - dN ) / fZ, 0.0, min( 1.0, larL / fZ ) ) );
              } else if ( pasL > 0.0 ) { float dL = abs( fract( pL.z / pasL + 0.5 ) - 0.5 ) * pasL; creux = clamp( ( larL * 0.5 + fZ * 0.5 - dL ) / fZ, 0.0, min( 1.0, larL / fZ ) ); }
              float fB = abs( nL.x ) > abs( nL.z ) ? fX : fZ, kB = min( 1.0, larL / fB ); creux = max( creux, smoothstep( 0.10, 0.45, length( nL.xz ) ) * kB * sqrt( kB ) ); }
            gl_FragColor.rgb *= 1.0 - vec3( 0.38, 0.42, 0.46 ) * creux; }
        #elif defined( LAME )
          // le chant d'une lame ou d'un carreau (une face qui ne regarde pas vers le haut) : la meme teinte douce que le fond du joint,
          // a toute distance. Un plancher a tous ses joints, fins et doux, pas des traits noirs par endroits (mot du relecteur 17, b).
          if ( masque < 0.5 && dot( normalize( geometryNormal ), normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) < 0.7 ) gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.47, 0.41, 0.33 ), 0.75 );
        #endif
        `)          // le masque du dehors, pour la pose qui s'adapte
      .replace('#include <colorspace_fragment>', '');
    // (patch_joints_mur.py) un mur de carreaux : le mur de ce point, et la part de joint dans ce point d'ecran ; les biseaux, les chants et le fond d'une fente sont vus comme le plat du mur
    f = f.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
	#if defined( JOINTS_MUR )
		float jointMur = 0.0;
		{ const vec4 jmA[ JOINTS_MUR ] = vec4[ JOINTS_MUR ]( JM_A ); const vec4 jmB[ JOINTS_MUR ] = vec4[ JOINTS_MUR ]( JM_B ); const vec2 jmC[ JOINTS_MUR ] = vec2[ JOINTS_MUR ]( JM_C ); const vec4 jmP = vec4( JM_PAS );
			vec3 rJ = vec3( - vViewPosition.xy / vViewPosition.z, - 1.0 ), dJ = ( vec4( rJ, 0.0 ) * viewMatrix ).xyz, xJ = ( vec4( dFdx( rJ.x ), 0.0, 0.0, 0.0 ) * viewMatrix ).xyz, yJ = ( vec4( 0.0, dFdy( rJ.y ), 0.0, 0.0 ) * viewMatrix ).xyz, nJ = ( vec4( normal, 0.0 ) * viewMatrix ).xyz;
			vec3 oJ = vec3( cameraPosition.x, - cameraPosition.z, cameraPosition.y ) / 0.0254; dJ = vec3( dJ.x, - dJ.z, dJ.y ) / 0.0254; xJ = vec3( xJ.x, - xJ.z, xJ.y ) / 0.0254; yJ = vec3( yJ.x, - yJ.z, yJ.y ) / 0.0254;
			vec3 pJ = oJ + dJ * vViewPosition.z; float eJ = 1e3; int mJ = - 1;
			for ( int i = 0; i < JOINTS_MUR; i ++ ) { vec4 a = jmA[ i ], b = jmB[ i ]; vec2 w = a.x < 0.5 ? pJ.xy : pJ.yx; float e = abs( w.x - a.z );
				if ( e < JM_CREUX && w.y > b.x - 0.3 && w.y < b.y + 0.3 && pJ.z > b.z - 0.3 && pJ.z < b.w + 0.3 ) { if ( ( a.x < 0.5 ? nJ.x : - nJ.z ) * a.y > 0.7 ) e -= 1.0; e += max( 0.0, max( max( b.x - w.y, w.y - b.y ), max( b.z - pJ.z, pJ.z - b.w ) ) ); if ( e < eJ ) { eJ = e; mJ = i; } } }
			if ( mJ >= 0 ) { vec4 a = jmA[ mJ ], b = jmB[ mJ ]; vec2 c = jmC[ mJ ]; bool sX = a.x < 0.5;
				normal = normalize( ( viewMatrix * vec4( sX ? vec3( a.y, 0.0, 0.0 ) : vec3( 0.0, 0.0, - a.y ), 0.0 ) ).xyz );
				vec3 o = sX ? oJ : oJ.yxz, d = sX ? dJ : dJ.yxz, x = sX ? xJ : xJ.yxz, y = sX ? yJ : yJ.yxz; if ( abs( d.x ) < 1e-4 ) d.x = 1e-4; float s = ( a.z - o.x ) / d.x;
				vec2 q = o.yz + d.yz * s, qx = s * ( x.yz - d.yz * x.x / d.x ), qy = s * ( y.yz - d.yz * y.x / d.x ), f = max( sqrt( qx * qx + qy * qy ), vec2( 1e-4 ) );
				float u = q.x - a.w - 0.5 * jmP.x * mod( floor( ( q.y - jmP.z ) / jmP.y ), 2.0 );
				vec2 v = vec2( min( abs( fract( u / jmP.x + 0.5 ) - 0.5 ) * jmP.x, min( abs( q.x - b.x ) + c.x, abs( q.x - b.y ) + c.y ) ), abs( fract( ( q.y - jmP.z ) / jmP.y + 0.5 ) - 0.5 ) * jmP.y );
				if ( q.y > b.w - 0.02 || q.y < b.z + 0.02 ) v.x = 1e3;          // (un joint debout ne depasse pas la ligne du haut ni celle du bas)
				v = clamp( ( 0.5 * jmP.w + 0.5 * f - v ) / f, vec2( 0.0 ), min( vec2( 1.0 ), jmP.w / f ) ); jointMur = max( v.x, v.y ); } }
	#endif`);
    // (outils/gemini_visite/patch_lignes.py) une planche est plate : son biseau de 1 mm reflete la piece comme le dessus (la vraie normale reste dans « normalL »)
    f = f.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
	#if defined( LAME_PAS )
		vec3 hautL = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ), normalL = normal; float penteL = dot( normal, hautL ); if ( penteL > 0.2 ) normal = hautL;
	#endif`);
    if (IMG && !LEGER) { sh.uniforms.niveauImage = IMG.niveau; f = f.replace('#include <common>', '#include <common>\nuniform float niveauImage;').replace('#include <map_fragment>', '#ifdef USE_ALPHATEST\n#include <map_fragment>\n#else\n' + THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', 'texture2D( map, vMapUv, niveauImage )') + '\n#endif'); }          // (patch_image.py) un niveau un peu plus fin, sauf les feuillages decoupes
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
	vec3 regA = geometryNormal;
	#if defined( PHOTO_DEJA ) && defined( USE_LIGHTMAP )
		if ( dot( oeilP, oeilP ) > 0.5 ) regA = oeilP;          // (la photo : le regard d'ou la couleur a ete lue)
	#endif
	computeMultiscattering( geometryNormal, regA, material.specularColor, material.specularF90, material.roughness, ssA, msA );
	vec3 tsA = ssA + msA;
	reflectedLight.indirectDiffuse *= ( 1.0 - max( max( totalScattering.r, totalScattering.g ), totalScattering.b ) ) / ( 1.0 - max( max( tsA.r, tsA.g ), tsA.b ) );`));
    // Le reflet d'ambiance vient d'un seul panorama, rendu au centre de l'espace. Deux corrections le rapprochent du reflet de Cycles :
    // (1) il est replace sur les parois de la piece (une boite : murs, plancher, plafond) au lieu d'etre a l'infini : la fenetre se
    //     reflete dans le comptoir la ou elle est ; (2) il est remis a l'echelle de la lumiere cuite : le cote d'un meuble a l'ombre reflete surtout de l'ombre, un plancher
    //     au soleil reflete plus de jour que le centre de la piece n'en voit.
    sh.uniforms.boiteMin = U.boiteMin; sh.uniforms.boiteMax = U.boiteMax; sh.uniforms.sonde = U.sonde; sh.uniforms.refletRef = U.refletRef; sh.uniforms.yeuxPhoto = U.yeuxPhoto; sh.uniforms.yeuxNb = U.yeuxNb;
    f = f.replace('#include <envmap_physical_pars_fragment>', 'uniform vec3 boiteMin; uniform vec3 boiteMax; uniform vec3 sonde; uniform float refletRef; uniform vec3 yeuxPhoto[ 3 ]; uniform int yeuxNb; vec3 oeilP = vec3( 0.0 );\n' + THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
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
			#ifdef NEUTRE
				radiance = mix( vec3( 0.91, 0.785, 0.63 ) * dot( radiance, vec3( 0.2126, 0.7152, 0.0722 ) ), radiance, 0.25 );          // (l'inox d'une piece etalonnee : le jardin s'y reflete en gris d'acier, comme dans l'image, pas en vert)
			#endif
		#else
			radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
		#endif
		#ifdef USE_LIGHTMAP
			// le panorama est remis a l'echelle de la lumiere cuite a cet endroit : (lumiere recue ici) / (lumiere que le panorama donnerait a cette face)
			float lumIci = dot( lightMapTexel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), lumSonde = dot( getIBLIrradiance( geometryNormal ), vec3( 0.2126, 0.7152, 0.0722 ) ) * RECIPROCAL_PI;
			float echR = clamp( refletRef * lumIci / max( lumSonde, 1e-3 ), 0.0, 2.0 );
			radiance *= echR;
			#ifdef PHOTO_DEJA
				// (une piece etalonnee : la photo a deja peint, dans la couleur, le reflet vu de SA place. On ajoute celui d'ici, on ote celui de la : a la place de la photo, exactement la photo ; ailleurs, l'eclat suit le regard)
				{ vec3 pmP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz; float dP = 1e9, cP = 0.0; vec3 uOE[ 3 ]; float dOE[ 3 ]; float cOE[ 3 ];
				for ( int k = 0; k < 3; k ++ ) { uOE[ k ] = vec3( 0.0 ); dOE[ k ] = 1e9; cOE[ k ] = 0.0; if ( k < yeuxNb ) { vec3 vk = yeuxPhoto[ k ] - pmP; float dk = max( length( vk ), 1e-3 ); vec3 uk = ( viewMatrix * vec4( vk / dk, 0.0 ) ).xyz; float ck = dot( uk, geometryNormal ); uOE[ k ] = uk; dOE[ k ] = ck > 0.03 ? dk : 1e9; cOE[ k ] = ck; dP = min( dP, dOE[ k ] ); } }
				// (outils/gemini_visite/patch_yeux_doux.py) entre deux photos, l'on passe de l'une a l'autre sur 1,5 m : une droite se voyait au plancher, a egale distance des deux
				if ( dP < 1e8 ) { float sOE = 0.0; for ( int k = 0; k < 3; k ++ ) if ( dOE[ k ] < 1e8 ) { float wk = 1.0 - min( ( dOE[ k ] - dP ) / 1.5, 1.0 ); wk = wk * wk * ( 3.0 - 2.0 * wk ); oeilP += wk * uOE[ k ]; cP += wk * cOE[ k ]; sOE += wk; } oeilP = normalize( oeilP ); cP /= sOE; }
				if ( dP < 1e8 ) {
					vec3 brutP = radiance; float fonduP = smoothstep( 0.03, 0.2, cP );          // (outils/gemini_visite/patch_reflet_doux.py) vue par la tranche : l'on fond dans la regle des faces que la photo n'a pas vues
					vec2 fI = DFGApprox( geometryNormal, geometryViewDir, material.roughness ), fP = DFGApprox( geometryNormal, oeilP, material.roughness );
					vec3 eI = material.specularColor * fI.x + material.specularF90 * fI.y, eP = material.specularColor * fP.x + material.specularF90 * fP.y;
					radiance = 0.5 * ( radiance - getIBLRadiance( oeilP, geometryNormal, material.roughness ) * echR * eP / max( eI, vec3( 1e-3 ) ) );
					// (ce que l'on ote ne prend jamais plus du quart de la couleur : un bois sombre, au reflet bleu, tournait au jaune vu d'ailleurs)
					vec3 difP = material.diffuseColor * irradiance * RECIPROCAL_PI, otP = max( - radiance * eI, vec3( 1e-5 ) ); radiance *= min( 1.0, 0.25 * min( min( difP.r / otP.r, difP.g / otP.g ), difP.b / otP.b ) );
					radiance = mix( 0.35 * brutP, radiance, fonduP ); oeilP = normalize( mix( geometryNormal, oeilP, fonduP ) );
				} else radiance *= 0.35; }
			#endif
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
rendu.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); toile.addEventListener('webglcontextrestored', () => location.reload());          // (la carte a perdu ses images et la page ne les a plus : elle les reprend au cache)
rendu.outputColorSpace = THREE.LinearSRGBColorSpace; rendu.toneMapping = THREE.NoToneMapping;      // la table 3D rend deja la couleur affichee
const scene = new THREE.Scene();          // le fond, vu par les jeux entre deux facades : un brun tres sombre, jamais du noir pur (?fond=ff00ff pour chercher une fente)
// le fond : la teinte d'un mur peint a l'ombre. Ce que l'espace ne porte pas encore (la cage d'escalier vue de l'aire ouverte) se lit comme un mur pale, jamais comme un vide noir (mot du relecteur 17, d)
scene.background = Q.has('fond') ? new THREE.Color(parseInt(Q.get('fond'), 16)) : new THREE.Color().setRGB(176 / 255, 172 / 255, 164 / 255, THREE.LinearSRGBColorSpace);
const cam = new THREE.PerspectiveCamera(43, 16 / 9, 0.05, 400);
// (patch_image.py) >>> LA PASSE FINALE : a la souris, l'image dessinee est relue dans la carte et repassee une fois (nettete legere, relief des matieres, ombres plus profondes) ; au doigt, la meme droite sans relecture. ?image=0 l'eteint
const IMG = Q.get('image') === '0' ? null : { biais: -0.5, aniso: 16, lieux: [
  [638, -186, 0, 1.03, -0.01, 0.15, 0.35, 0.5], [315, -265, 0, 1.04, -0.045, 0.5, 0.45, 0.4],          // la cuisine et l'aire ouverte ; l'escalier du garage
  [440, -400, 0, 1.03, -0.02, 0.3, 0.35, 0.35], [384, -170, 0, 1.03, -0.02, 0.3, 0.35, 0.35],          // l'entree, le corridor (moyen)
  [498, -218, 125, 1.02, 0, 0.1, 0.05, 0.75], [480, -150, 125, 1.02, 0, 0.1, 0.05, 0.75], [400, -265, 125, 1.05, -0.04, 0.2, 0.35, 0], [393, -158, 125, 1.01, -0.06, 0.5, 0.45, 0.2], [480, -385, 125, 1.03, -0.02, 0.3, 0.35, 0.35],          // l'etage : la chambre, la salle de bain, le garde-robe, le coin lecture (moyen)
  [205, -345, -46.8, 1.06, -0.06, 0.5, 0.45, 0.6], [122, -317, 86, 1.02, -0.005, 0.1, 0.15, 0.5],          // le garage, la salle de jeux
  [582, -264, -110.5, 1.06, -0.06, 0.35, 0.4, 0.1], [782, -148, -110.5, 1.01, -0.01, 0.45, 0.45, 0.5]], affine: Q.get('affine') === '0' ? 0 : 16, passe: !LEGER, allume: true, force: Q.has('image'), mince: Q.get('image') === 'mince' };          // (?image=mince : la passe sans le relief, la version legere)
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
let M = null, bvh = null, solY = 0, pret = false, sale = true;
// LES BLOCS (outils/patch_blocs.py) : la cle « bloc » du manifeste nomme les espaces d un meme etage (le rez-de-chaussee ; le garage et la salle de jeux). Apres la premiere image, la
// page charge les autres espaces du bloc et les garde : passer de l un a l autre ne recharge plus rien. PIECES : ce qu un espace pret a en propre (son reflet, sa collision) ; ACTIFS :
// les morceaux montres dans l espace ou l on est ; « installer » remet d un coup l etat d un espace. « ?bloc=0 » : une piece a la fois, comme avant.
let PORTES = null;          // (portes.js 88e23c6a) les vantaux qui s ouvrent au clic
let BLOC = null, COMP = null, ACTIFS = new Set(), installer = null, enAttente = null, choisirLointain = null; const PIECES = {};
// (les portes vitrees, outils/patch_vitrees.py) la vitre d une porte reste un panneau blanc uni tant que tout ce qu on voit d ici n est pas monte : sinon elle montrerait le jardin a la place de la piece d en face
const vitrer = () => { const la = [...ACTIFS].every((X) => X.groupe); for (const X of ACTIFS) if (X.vitrees && X.groupe) X.groupe.traverse((o) => { if (/^attente_vitree_/.test(o.name)) o.visible = !la; else if (/^x_vitree_/.test(o.name)) o.visible = la; }); };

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
  // au doigt, ou en pleine qualite sans budget (« ?leger=0 », « ?sansdemi=1 » : les controles) : une piece a la fois, des textures ordinaires
  const seule = LEGER || Q.get('leger') === '0' || !!Q.get('sansdemi');
  for (const m of ['./miroirs.js', './portes.js']) import(m + VERSION).catch(() => {});          // (programme) demandes tout de suite ; ils serviront plus bas
  // les images gardees COMPRESSEES dans la carte (compresse.js) : quatre a huit fois moins de memoire. Si la carte ne sait pas, ou si la preuve echoue : les textures ordinaires.
  const pComp = !seule && Q.get('compresse') !== '0' ? import('./compresse.js' + VERSION).then((m) => m.preparer(rendu)).catch((e) => { console.log('compresse : non (' + (e && e.message) + ')'); return null; }) : Promise.resolve(null);
  const MANIFESTES = new Map(), manifeste = (a) => { if (!MANIFESTES.has(a)) MANIFESTES.set(a, fetch(DON + a + '.json' + VERSION).then((r) => (r.ok ? r.json() : null))); return MANIFESTES.get(a); };
  M = await (await fetch(DON + esp + '.json' + VERSION)).json(); MANIFESTES.set(esp, Promise.resolve(M));          // (ces deux lectures, telles quelles : poser_empreintes.py les cherche)
  // les annexes de l'espace (le dehors proche, en vraie geometrie) : memes fichiers, memes regles
  const annexesDe = (S) => (S.annexes || []).concat(LEGER ? [] : S.annexes_pleines || []);          // (« annexes_pleines » : a l ordinateur seulement ; au doigt, la memoire est comptee)
  const avecAnnexes = async (S) => [S].concat((await Promise.all(annexesDe(S).map(manifeste))).filter(Boolean));
  // LE BLOC : les manifestes des autres espaces et de leurs annexes, les voisins d abord ; un manifeste qui ne vient pas : cet espace se gagne en rechargeant, comme avant
  const autres = !seule && Q.get('bloc') !== '0' && (M.bloc || []).includes(esp) ? M.bloc.filter((n) => n !== esp) : [];
  const pAutres = Promise.all(autres.map((n) => manifeste(n).then((S) => (S ? avecAnnexes(S) : null)).catch(() => null)));
  const morceaux = await avecAnnexes(M); ACTIFS = new Set(morceaux);
  const rangDe = (S) => { const k = (M.voisins || []).findIndex((v) => v.espace === S.espace); return k < 0 ? 99 : k; }, listesDes = (await pAutres).filter(Boolean).sort((a, b) => rangDe(a[0]) - rangDe(b[0]));
  const voisines = listesDes.map((L) => L[0]), LISTES = new Map([[M, morceaux]]); for (const L of listesDes) LISTES.set(L[0], L);
  if (voisines.length) BLOC = M.bloc.filter((n) => n === esp || voisines.some((S) => S.espace === n));
  const tout = [...new Set([...LISTES.values()].flat())]; ESPACES = tout;
  // LA DECOUPE (cle « decoupe » du manifeste : un rectangle du plan) : quand l'annexe est un autre ESPACE de la maison (la cuisine, annexe du vestibule), les
  // deux portent en partie les memes murs et les memes planchers. L'espace n'est alors dessine que DANS le rectangle, ses annexes que DEHORS : chacun sa part
  // de la maison, aucune face en double. C'est le premier pas d'« une seule maison » sans rechargement : la piece voisine deja cuite complete la vue.
  // Chaque morceau a sa part : l'espace ou l'on est, son rectangle ; une annexe qui a le sien (un autre espace decoupe : le vestibule vu du corridor), son
  // rectangle MOINS celui de l'espace ; une annexe sans rectangle (la cuisine, cuite sur tout le rez-de-chaussee), tout le reste.
  const rect = (b) => new THREE.Vector4(b[0] * PO, -b[3] * PO, b[2] * PO, -b[1] * PO), AUCUN = new THREE.Vector4(1, 0, -1, 0); const decoupeDedans = !!(M.decoupe && morceaux.length > 1);
  const decoupesDe = (M, morceaux) => { const D = new Map();
    // « decoupe_de » : cet espace n a pas de rectangle a lui, il prend celui d une annexe, a l envers (la salle de jeux et l escalier) ; « decoupe_sous » : sous cette hauteur seulement, l annexe dessous ; « decoupe_rects » : ses rectangles vus d ici, au coeur des murs mitoyens (elle deborde de 0,8 po : les deux faces du muret ne sont pas dans le meme plan, un jour s y voyait), l espace dessus
    if (M.decoupe_de) { const A = morceaux.find((X) => X.espace === M.decoupe_de && X.decoupe); if (!A) return D; const R = M.decoupe_rects, a0 = A.decoupe, a1 = A.decoupe_plus; if (R) { A.decoupe = R[0]; A.decoupe_plus = R.slice(1); } const E = decoupesDe(A, [A, ...morceaux.filter((X) => X !== A)]); A.decoupe = a0; A.decoupe_plus = a1; const h = (M.decoupe_sous === undefined ? 1e9 : M.decoupe_sous) * PO;
      if (M.decoupe_sous !== undefined) for (const [X, d] of E) d.h = X === A ? new THREE.Vector4(-1e9, h + 0.8 * PO, -1e9, 1e9) : new THREE.Vector4(-1e9, 1e9, -1e9, h); return E; }
    if (!M.decoupe || morceaux.length < 2) return D; const tous = morceaux.filter((X) => X.decoupe).map((X) => rect(X.decoupe));
    // « decoupe_plus » (un rectangle de plus ou l'espace est dessine, et ou ses annexes ne le sont pas : la cage de E1 vue du corridor par la porte P114) ;
    // « decoupe_z » (deux hauteurs du plan : la garde de l'espace ne vaut qu'entre elles ; le vestibule porte lui-meme ce qu'on voit de l'etage et du sous-sol depuis son escalier).
    const plus = (!LEGER && (M.annexes_pleines || []).length ? [] : M.decoupe_plus || []).map(rect), pleines = !LEGER && M.trou_pleines ? M.annexes_pleines || [] : null /* (« trou_pleines » : la, seules les annexes pleines) */, ZT = new THREE.Vector2(-1e9, 1e9);
    for (const X of morceaux) { if (/_decor$/.test(X.espace) || X.entiere) continue; /* (les objets poses n existent que la : rien a couper ; « entiere » : l etage vu de l escalier, au-dessus du rectangle) */ const trous = (X === M ? [] : X.decoupe ? [rect(M.decoupe)] : tous.slice(0, 3 - Math.min(1, plus.length))).concat(X === M ? [] : !pleines ? plus.slice(0, 1) : pleines.includes(X.espace) ? [] : [rect(M.trou_pleines)]).slice(0, 3), nb = trous.length; while (trous.length < 3) trous.push(AUCUN.clone());
      D.set(X, { garde: X.decoupe ? rect(X.decoupe) : AUCUN.clone(), trous, nb, plus: X === M && plus.length ? plus[0] : AUCUN.clone(), z: X.decoupe_z ? new THREE.Vector2(X.decoupe_z[0] * PO, X.decoupe_z[1] * PO) : ZT.clone() }); } return D; };
  // les matieres lisent « X.dec », le meme objet tout le long ; changer d espace y recopie la decoupe de cet espace
  const DEC = new Map([...LISTES].map(([S, L]) => [S, decoupesDe(S, L)]));
  if ([...DEC.values()].some((D) => D.size)) for (const X of tout) X.dec = { garde: AUCUN.clone(), trous: [AUCUN.clone(), AUCUN.clone(), AUCUN.clone()], nb: { value: 0 }, plus: AUCUN.clone(), z: new THREE.Vector2(-1e9, 1e9), h: new THREE.Vector4(-1e9, 1e9, -1e9, 1e9) };
  const couper = (D) => { for (const X of tout) { if (!X.dec) continue; const d = D.get(X), t = X.dec; t.garde.copy(d ? d.garde : AUCUN); t.plus.copy(d ? d.plus : AUCUN); t.trous.forEach((v, k) => v.copy(d ? d.trous[k] : AUCUN)); t.nb.value = d ? d.nb : 0; if (d) t.z.copy(d.z); else t.z.set(-1e9, 1e9); if (d && d.h) t.h.copy(d.h); else t.h.set(-1e9, 1e9, -1e9, 1e9); } };
  couper(DEC.get(M));
  // (portes) les pieces voisines qu'une porte ouverte decouvre (cle « montre » de la porte) : chacune dessinee dans son rectangle seulement, et l'espace ou l'on est y fait un trou ; la vitre de leurs portes est claire
  const MONTRES = new Map();
  // (cle « tient_lieu » d'une petite piece : le nom de la grande dont elle montre un morceau ; la grande montree par la porte, la petite s'efface)
  const tenirLieu = () => { for (const V of tout) if (V.tient_lieu && V.groupe) V.groupe.visible = ACTIFS.has(V) && ![...MONTRES.keys()].some((X) => X.espace === V.tient_lieu); };
  const montrerParLaPorte = (m, oui) => { const X = tout.find((T) => T.espace === m.espace); if (!X || !X.groupe || !X.dec) return false; if (oui === undefined || ACTIFS.has(X) || (MONTRES.has(X) === oui && X.groupe.visible === oui)) return true;
    const XD = tout.find((T) => T.espace === m.espace + '_decor'); if (XD && XD.groupe && !ACTIFS.has(XD)) XD.groupe.visible = oui;          // (et ses objets poses)
    X.groupe.visible = oui; if (oui) { MONTRES.set(X, rect(m.rect)); X.groupe.traverse((o) => { if (/^attente_vitree_/.test(o.name)) o.visible = false; else if (/^x_vitree_/.test(o.name)) o.visible = true; }); } else MONTRES.delete(X);
    couper(DEC.get(M)); const T = M.dec; for (const [Y, r] of MONTRES) { const t = Y.dec; t.garde.copy(r); t.plus.copy(AUCUN); t.trous.forEach((v) => v.copy(AUCUN)); t.nb.value = 0; t.z.set(-1e9, 1e9); t.h.set(-1e9, 1e9, -1e9, 1e9); if (T && T.nb.value < 3) { T.trous[T.nb.value].copy(r); T.nb.value++; } }
    tenirLieu(); sale = true; return true; };
  for (const X of morceaux) { Object.assign(TAILLES, X.fichiers); Object.assign(EMPREINTES, X.empreintes); }
  for (const X of tout) if (!morceaux.includes(X)) { Object.assign(TAILLES, X.fichiers); Object.assign(EMPREINTES, X.empreintes); }          // (la ligne d avant, telle quelle : poser_empreintes.py la cherche)
  // La couleur arrive en deux temps (mot du relecteur 18) : les pages a demi-taille d'abord (un quart des texels a decoder et a envoyer a
  // la carte), l'image s'affiche, puis les pages entieres remplacent les demies une a une. La barre ne compte que le premier temps.
  const DEMI = !Q.get('sansdemi');
  // (fin) quand la carte garde les images compressees : l espace d arrivee se montre avec ses fichiers reduits, couleur et lumiere, et les pleins les remplacent un a un
  const FIN = !seule && Q.get('compresse') !== '0' && Q.get('fin') !== '0' && !!rendu.getContext().getExtension('EXT_texture_compression_bptc'), lumDemi = (X, p) => FIN && p.lumiere_legere && X.fichiers[p.lumiere_legere] && X.fichiers[p.lumiere];
  const demiDe = (p) => p.couleur_demi || (LEGER || FIN ? p.couleur_legere : null);
  const pleine = (X, p) => DEMI && demiDe(p) && X.fichiers[demiDe(p)];
  // LES ANNEXES APRES LA PREMIERE IMAGE (mot du relecteur 48, 2) : une annexe qui est un ESPACE entier de la maison (elle a des lieux : la cuisine vue du vestibule)
  // n'est chargee et montee qu'une fois l'espace ou l'on est affiche ; « __pret » vient donc avec l'espace seul, « __complet » quand ses annexes sont montees.
  // Les annexes du dehors proche (sans lieux), que l'on voit par les fenetres des la premiere image, restent du premier temps. « ?ensemble=1 » : tout avant la premiere image, comme avant.
  // Ajout local du relecteur (cle « seul_d_abord » du manifeste, posee par son montage : des rectangles du plan, les pieces closes ou l espace SEUL fait une image complete).
  // Les annexes ne viennent APRES la premiere image que si le visiteur arrive dans un de ces rectangles ; ailleurs (un hall ouvert sur la piece voisine) tout vient AVANT, comme
  // avec « ?ensemble=1 » : sinon le visiteur voit le jardin a la place de la piece voisine. Tant qu elles ne sont pas montees, il reste dans ces rectangles (« tenir », plus bas).
  const ICI = (Q.has('pos') && Q.has('cible') ? nombres(Q.get('pos')) : (Q.get('parcours') && M.depart ? M.depart : (lieuDit(Q.get('lieu')) || {}).pos)) || [1e9, 1e9];
  const SEUL = (M.seul_d_abord || []).filter((r) => ICI[0] >= r[0] && ICI[0] <= r[2] && ICI[1] >= r[1] && ICI[1] <= r[3]);
  const APRES = (Q.get('ensemble') || !SEUL.length) ? [] : morceaux.filter((X) => X !== M && ((X.lieux && X.lieux.length) || (M.apres || []).includes(X.espace))), premiers = morceaux.filter((X) => !APRES.includes(X));
  // (« decoupe_de ») l annexe qui commande la decoupe vient apres la premiere image : d ici la, rien n est coupe et la plaque du dessous reste pleine ; « ouvrirCage » des qu elle est montee
  const cageFermee = (S) => !!S.decoupe_de && APRES.some((X) => X.espace === S.decoupe_de && !X.groupe); if (cageFermee(M)) couper(new Map());
  const ouvrirCage = () => { if (cageFermee(M)) return; FONDS.forEach((g) => { if (g.userData.percer) { g.userData.percer(); g.userData.percer = null; } }); if (M.decoupe_de) couper(DEC.get(M)); sale = true; };
  etat.total = premiers.reduce((t, X) => t + Object.entries(X.fichiers).reduce((a, [f, n]) => a + (X.pages.some((p) => (pleine(X, p) && p.couleur === f) || (lumDemi(X, p) && p.lumiere === f)) ? 0 : n), 0), 0) || 1;
  const choix = M.developpements[Q.get('dev') || 'a'] || M.developpements.a;
  U.poseDev.value = Math.pow(2, Q.has('pose') ? Number(Q.get('pose')) : choix.pose);
  U.poseDehors.value = 0.297 * (M.clarte || 1) * Math.pow(2, choix.pose - M.pose);
  const dehorsNom = M.dehors[Q.get('dev') || 'a'] || M.dehors.a;
  if (M.boite_reflet && !Q.get('sansboite')) { const b = M.boite_reflet, p0 = versPage(b[0], b[1], b[2]), p1 = versPage(b[3], b[4], b[5]); U.boiteMin.value.copy(p0).min(p1); U.boiteMax.value.copy(p0).max(p1); }
  // (jardin) la plaque de fond reste dans la maison : dessinee plus large que ses murs, elle se montrait sous les fenetres en une bande brune
  const DEDANS = [[4, -428, 341, -148], [341, -428, 608, -100], [371, -464, 463, -428], [608, -380, 812, -100], [652, -100, 788, -4]].map(rect), sansDeborder = (m) => { m.onBeforeCompile = (sh) => { sh.uniforms.dedans = { value: DEDANS };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFond;').replace('#include <project_vertex>', '#include <project_vertex>\n\tvFond = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFond; uniform vec4 dedans[ 5 ];').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tbool chezNous = false; for ( int i = 0; i < 5; i ++ ) if ( vFond.x > dedans[ i ].x && vFond.x < dedans[ i ].z && vFond.z > dedans[ i ].y && vFond.z < dedans[ i ].w ) chezNous = true; if ( ! chezNous ) discard;'); }; return m; };
  const fondDe = (M) => { const scene = new THREE.Group(); scene.name = 'fond_' + M.espace;          // (« scene » : ici, le groupe de cet espace)
  if (M.fond_sol) {          // une plaque unie sous le plancher, dans les murs : ce que le tri de visibilite aurait manque du plancher (sous l'escalier) ne montre pas le terrain
    const b = M.fond_sol, a = versPage(b[0], b[1], M.sol - 1.5), c = versPage(b[2], b[3], M.sol - 1.5);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(c.x - a.x), Math.abs(c.z - a.z)), sansDeborder(new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(120 / 255, 104 / 255, 84 / 255, THREE.LinearSRGBColorSpace) })));
    pl.rotation.x = -Math.PI / 2; pl.position.set((a.x + c.x) / 2, a.y, (a.z + c.z) / 2); pl.updateMatrix(); pl.matrixAutoUpdate = false; pl.name = 'fond_sol'; scene.add(pl);
    // Les tremies (cle « tremies » du manifeste : des rectangles du plan) : la ou un escalier descend, ni la plaque de fond ni le lit du plancher —
    // sans quoi un plan brun bouche la cage (vu au vestibule le 20 dec.). La plaque et le lit sont alors un rectangle perce.
    if ((M.tremies || []).length) { const cx = pl.position.x, cz = pl.position.z, f = M.fond_sol, sh = new THREE.Shape();
      const X = (x) => x * PO - cx, Y = (y) => cz + y * PO; sh.moveTo(X(f[0]), Y(f[1])); sh.lineTo(X(f[2]), Y(f[1])); sh.lineTo(X(f[2]), Y(f[3])); sh.lineTo(X(f[0]), Y(f[3])); sh.closePath();
      for (const t of M.tremies) { const h = new THREE.Path(), q = t.length > 4 ? t : [t[0], t[1], t[0], t[3], t[2], t[3], t[2], t[1]]; for (let i = 0; i < q.length; i += 2) h[i ? 'lineTo' : 'moveTo'](X(q[i]), Y(q[i + 1])); h.closePath(); sh.holes.push(h); }
      const percee = new THREE.ShapeGeometry(sh); if (cageFermee(M)) scene.userData.percer = () => { const pleine0 = pl.geometry; for (const o of scene.children) o.geometry = percee; pleine0.dispose(); }; else { pl.geometry.dispose(); pl.geometry = percee; } }
    if (Q.get('sansfond')) pl.visible = false;
    // le lit du plancher (mot 29, c) : le fond sous les lames et les carreaux n'est cuit que la ou la cuisson l'a vu ; un plan uni, a la
    // teinte des joints, le remplace partout a 0,45 po sous le plancher : par un joint on voit le lit, plus jamais la plaque de fond.
    const lit = new THREE.Mesh(pl.geometry, sansDeborder(new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.47, 0.41, 0.33, THREE.LinearSRGBColorSpace) }))); lit.rotation.x = -Math.PI / 2;
    lit.position.set(pl.position.x, versPage(0, 0, M.sol - 0.45).y, pl.position.z); lit.updateMatrix(); lit.matrixAutoUpdate = false; lit.name = 'lit_du_plancher'; scene.add(lit); if (Q.get('sansfond')) lit.visible = false;
  } return scene; };
  const FONDS = new Map([[M, fondDe(M)]]); scene.add(FONDS.get(M));
  regarderPhotos(M); U.sonde.value.copy(versPage(...M.dehors.centre)); U.refletRef.value = Q.has('ro') ? Number(Q.get('ro')) : (M.reflet_ref || 0.5);
  // tout part en meme temps
  const pTable = octets(choix.table);
  const pCol = octets(M.collision);
  const pReflet = M.fichiers[M.reflet] ? exrDe(M.reflet, 0) : null;
  const pDehors = M.fichiers[dehorsNom] ? image(dehorsNom, false) : null;
  const bandeNom = M.dehors['bande_' + (Q.get('dev') || 'a')], bandeFine = LEGER && M.dehors.bande_legere && M.fichiers[M.dehors.bande_legere] ? M.dehors.bande_legere : null, pBande = bandeFine ? image(bandeFine, false) : !LEGER && bandeNom && M.fichiers[bandeNom] ? image(bandeNom, false) : null;          // (bande_fine.py) au doigt : la meme, a demi-taille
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
  const dcDe = {}, dlDe = {}, classes = [...new Set(tout.flatMap((X) => X.pages.map((p) => p.classe)))].sort((a, b) => rang(a) - rang(b));
  const avecBande = !!(bandeNom && M.fichiers[bandeNom]);
  // une annexe qui est un espace entier (elle a des lieux : une piece voisine, vue de loin) part d'un cran plus bas que l'espace ou l'on est
  const depart = M, loinDe = (X) => (X !== depart && !(BLOC && LISTES.has(X)) && X.lieux && X.lieux.length && !pleineQualite) ? 2 : 1, pleineDe = (X, p) => { const L = !LEGER && depart.pleines && depart.pleines[X.espace]; return !!L && L.includes(X.pages.indexOf(p)); }, divC = (X, p) => pleineDe(X, p) ? 1 : Math.min(4, (dcDe[p.classe] || 1) * loinDe(X)), divL = (X, p) => pleineDe(X, p) ? 1 : Math.min(4, (dlDe[p.classe] || 1) * loinDe(X));          // (« pleines » : les pages d une annexe a garder entieres, vues d ici ; le foyer, par la porte du palier, etait en gros carres)
  // avec une decoupe, les pages « loin » de l'espace (hors de son rectangle : la part que l'annexe dessine a sa place) ne sont pas chargees
  const inutile = (X, p) => !BLOC && X === depart && decoupeDedans && p.classe === 'loin' && !depart.decoupe_plus && !depart.decoupe_z;          // (sauf si l'espace porte lui-meme une part hors de son rectangle)
  const serre = !seule && Q.get('compresse') !== '0' && !!rendu.getContext().getExtension('EXT_texture_compression_bptc'), oC = serre ? 1 : 4, oL = serre ? 1 : 8;          // des octets par point : la couleur, la lumiere
  const estime = () => { let m = 7.4e6 + (LEGER && Q.get('jardin') !== '0' ? 22 * 1048576 : 0) + (pDehors ? 8.4e6 : 0) * oC / 4 + (!LEGER && avecBande ? 68e6 : 0) * oC / 4 + (bandeFine ? 8.4e6 : 0) + (serre && !LEGER && Q.get('jardin') !== '0' ? voisines.length * 6.3e6 + 90e6 : voisines.length * (6.3e6 + 8.4e6 * oC / 4 + 17e6));          // 7 Mo : le reflet, la table du developpement et les petites textures (mesure contre estimation, 20 dec.)
    for (const X of tout) for (const x of Object.values(X.textures || {})) if (X.fichiers[x.fichier]) m += (LEGER && x.leger ? x.points_leger || 0 : x.points || 0) * 16 / 3;          // (les images posees : jamais compressees)
    for (const X of tout) for (const p of X.pages) { if (inutile(X, p)) continue; const dc = divC(X, p), dl = divL(X, p);
      if (X.fichiers[p.couleur]) m += p.l * p.h / (dc * dc) * oC * 4 / 3; if (X.fichiers[p.lumiere]) m += Math.floor(p.l / p.rapport) * Math.floor(p.h / p.rapport) / (dl * dl) * oL; } return m / 1048576; };
  const pleineQualite = Q.get('leger') === '0' || (Q.get('sansdemi') && !LEGER);          // (« sansdemi » : les controles de mesure, toujours en pleine qualite)
  const B = Q.has('budget') ? Number(Q.get('budget')) : (LEGER ? (bandeFine ? 258 : 250) + (Q.get('jardin') !== '0' ? 22 : 0) : 900);          // « ?budget=N » : une autre limite, pour l'essai
  for (const c of classes) { dcDe[c] = LEGER && !pleineQualite ? 2 : 1; dlDe[c] = LEGER && !pleineQualite ? 2 : 1; }
  if (!pleineQualite) {
    for (const [table, cran] of [[dcDe, 2], [dlDe, 2], [dcDe, 4], [dlDe, 4]]) for (const c of classes) { if (estime() <= B) break; if (table[c] < cran) table[c] = cran; }
    if (LEGER) for (const c of [...classes].reverse()) for (const table of [dcDe, dlDe]) { const avant = table[c]; if (avant > 1) { table[c] = avant / 2; if (estime() > B) table[c] = avant; } }
  }
  QUAL.dc = dcDe; QUAL.dl = dlDe; QUAL.divC = divC; QUAL.estime = estime();
  console.log('budget ' + (pleineQualite ? '(pleine qualite)' : B + ' Mo') + (LEGER ? ', au doigt' : ', a la souris') + (BLOC ? ', le bloc ' + BLOC.join(' + ') : '') + (serre ? ', images compressees' : '') + ' : estime ' + QUAL.estime.toFixed(0) + ' Mo ; ' + classes.map((c) => c + ' couleur 1/' + dcDe[c] + ' lumiere 1/' + dlDe[c]).join(', '));
  const lancer = (X) => {
    X.pGlb = octets(X.glb); X.pPhotos = Object.entries(X.textures || {}).filter(([, x]) => X.fichiers[x.fichier]).map(([n, x]) => [n, image(LEGER && x.leger && X.fichiers[x.leger] ? x.leger : x.fichier, false)]);          // (« leger » : l image reduite, au telephone)
    // la couleur : entiere (avec, d'abord, sa demi-taille si elle existe : le second temps la remplace) ; ou, par budget, la demi-taille (son fichier, sinon reduite au decodage), ou le quart
    X.pCoul = X.pages.map((p) => { if (!X.fichiers[p.couleur] || inutile(X, p)) return null; const dm = p.couleur_demi || p.couleur_legere, aDemi = dm && X.fichiers[dm];
      const dc = divC(X, p); if (dc === 1) return (!LEGER && pleine(X, p)) ? image(demiDe(p), true) : image(p.couleur, true);
      return aDemi ? image(dm, true, dc / 2) : image(p.couleur, true, dc); });
    X.passage = X.pages.map((p) => (pret || inutile(X, p) ? [false, false] : [FIN && divC(X, p) === 1 && !!pleine(X, p), divL(X, p) === 1 && !!lumDemi(X, p)]));          // (fin) ce qui arrive reduit, et sera remplace : la couleur, la lumiere
    X.pLum = X.pages.map((p, i) => { if (inutile(X, p)) return null; if (X.passage[i][1]) return exrDe(p.lumiere_legere, 0); const dl = divL(X, p); return dl > 1 && p.lumiere_legere && X.fichiers[p.lumiere_legere] ? exrDe(p.lumiere_legere, dl === 4 ? 1 : 0) : X.fichiers[p.lumiere] ? exrDe(p.lumiere, dl === 4 ? 2 : dl === 2 ? 1 : 0) : null; });          // la legere a ses fichiers deja reduits (vis_leger.py) ; sinon elle reduit au decodage
  }; for (const X of premiers) lancer(X); if (LEGER) etat.total = etat.demande || 1;          // (patch_telephone.py) au doigt, la barre compte ce qui vient vraiment
  const parUtilite = (X) => [...X.pages.keys()].sort((a, b) => rang(X.pages[b].classe) - rang(X.pages[a].classe) || a - b);          // (programme) le plancher, les meubles, les boiseries d'abord
  const nomsDe = (X) => [X.glb, ...Object.values(X.textures || {}).map((x) => x.fichier), ...parUtilite(X).flatMap((i) => { const p = X.pages[i]; return inutile(X, p) ? [] : [divC(X, p) === 1 && (pleine(X, p) ? demiDe(p) : p.couleur), divL(X, p) === 1 && p.lumiere]; })].filter((n) => n && X.fichiers[n]);          // (les memes que « lancer »)
  for (const X of premiers) for (const i of parUtilite(X)) LIGNE.apres.push(...[X.passage[i][0] && X.pages[i].couleur, X.passage[i][1] && X.pages[i].lumiere].filter(Boolean));
  if (!LEGER) for (const S of voisines) LIGNE.apres.push(...LISTES.get(S).filter((X) => !premiers.includes(X) && !APRES.includes(X)).flatMap(nomsDe), ...[S.collision, S.reflet].filter((n) => S.fichiers[n]));          // (puis les pieces voisines, pendant que celle-ci s'installe)
  if (!LEGER) for (const S of voisines) for (const X of LISTES.get(S)) if (!premiers.includes(X)) LIGNE.apres.push(...parUtilite(X).filter((i) => !inutile(X, X.pages[i]) && divC(X, X.pages[i]) === 1 && pleine(X, X.pages[i])).map((i) => X.pages[i].couleur));          // (et leurs couleurs entieres, a la fin)
  suivants();
  COMP = await pComp; if (COMP) COMP.calme = () => performance.now() - remue > 400; if (serre && !COMP) { const q = new URLSearchParams(location.search); q.set('compresse', '0'); location.replace(location.pathname + '?' + q.toString()); await new Promise(() => {}); }          // (la carte le promettait et la preuve echoue : le budget comptait dessus ; la page se rouvre en ordinaire)

  // la table du developpement : 48 x 48 x 48, trois octets par case
  { const b = new Uint8Array(await pTable), n = 48, d = new Uint8Array(n * n * n * 4);
    for (let i = 0; i < n * n * n; i++) { d[4 * i] = b[3 * i]; d[4 * i + 1] = b[3 * i + 1]; d[4 * i + 2] = b[3 * i + 2]; d[4 * i + 3] = 255; }
    const t = new THREE.Data3DTexture(d, n, n, n); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; U.tableDev.value = t; }

  const aniso = Math.min(IMG && !LEGER ? IMG.aniso : 8, rendu.capabilities.getMaxAnisotropy());
  let memoire = 48 * 48 * 48 * 4;
  // le reflet d'ambiance : un panorama rendu par Cycles au centre de l'espace
  // une image qui passe compressee dans la carte ; elle-meme si la carte ne sait pas
  const serrer = async (t, o) => { const c = COMP && t ? await (pret ? COMP.couleurDouce(t.image, o) : COMP.couleur(t.image, o)) : null; if (!c) return t; if (t.image.close) t.image.close(); t.dispose(); c.userData.serree = true; return c; };
  const octetsPar = (t) => (t.userData.serree ? 1 : 4), poserTout = (t) => { if (!BLOC || t.userData.serree) return; rendu.initTexture(t); const im = t.image; if (im && im.close) { t.image = { width: im.width, height: im.height }; im.close(); } };
  const refletDe = async (pReflet) => {
    const t = textureExr(await pReflet); const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), sphere(t, true)));
    const g = new THREE.PMREMGenerator(rendu); const env = g.fromScene(s, 0, 0.1, 100).texture; g.dispose(); t.dispose(); memoire += 768 * 1024 * 8; return env;
  }; if (pReflet) scene.environment = await refletDe(pReflet);
  // le dehors lointain : un panorama deja developpe, rendu par Cycles au centre de l'espace
  const lointainDe = async (M, pDehors, pBande) => {
    const t0 = await pDehors, t = await serrer(t0, { srgb: false, mips: false }); if (t === t0) { t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; } memoire += t.image.width * t.image.height * octetsPar(t); poserTout(t);
    // projete depuis son centre sur des formes a leur vraie place : un sol au niveau du terrain, un mur circulaire, un plafond de ciel ;
    // la direction se prend du centre du panorama vers le point du monde : quand on marche, la pelouse et les arbres se deplacent comme en vrai
    const c = versPage(...(M.dehors.centre_image || M.dehors.centre)), R = M.dehors.rayon || 32, H = 60, g = new THREE.CylinderGeometry(R, R, H, 96, 1, false);
    g.translate(0, M.dehors.terrain * PO + H / 2 - c.y, 0);
    let bande = null;
    if (pBande) { const b0 = await pBande, tb = await serrer(b0, { srgb: false, mips: false, repeteX: true }); if (tb === b0) { tb.minFilter = THREE.LinearFilter; tb.generateMipmaps = false; tb.wrapS = THREE.RepeatWrapping; } memoire += tb.image.width * tb.image.height * octetsPar(tb); poserTout(tb); bande = { tex: tb, lat0: M.dehors.bande[0] * Math.PI / 180, lat1: M.dehors.bande[1] * Math.PI / 180 }; }
    const m = new THREE.Mesh(g, sphere(t, false, bande)); m.position.copy(c); m.renderOrder = -1; m.name = 'dehors_lointain'; return m;
  };
  let jardinAttendu = !LEGER && !!COMP && Q.get('jardin') !== '0'; if (jardinAttendu) window.__jardin = null; const veutLoin = () => !JARDIN && !jardinAttendu;          // (jardin) les pieces voisines n attendent pas leur image peinte : le vrai terrain vient
  const LOINS = new Map(); if (pDehors) { LOINS.set(M, await lointainDe(M, pDehors, pBande)); scene.add(LOINS.get(M)); }
  // (dehors_haut) une fenetre haute vue d un escalier : le panorama de l espace, pris au ras du terrain, y etire le sol en trainees. Quand l oeil monte au-dessus de « des » (po du plan), celui de la piece du dessus prend sa place
  const HAUTS = new Map(); const dehorsHaut = async (S) => { const h = S.dehors_haut; if (!h || !veutLoin() || HAUTS.has(S)) return; HAUTS.set(S, null);
    try { const v = Q.get('dev') || 'a', m = await lointainDe({ dehors: h }, image(h[v] || h.a, false), LEGER ? (h.bande_legere ? image(h.bande_legere, false) : null) : !h['bande_' + v] ? null : image(h['bande_' + v], false, COMP ? 1 : 2)); await rendu.compileAsync(m, cam, scene); m.visible = false; m.name = 'dehors_haut'; HAUTS.set(S, m); scene.add(m); sale = true; }
    catch (e) { console.log('dehors_haut : ' + (e && e.message) + ' ; le panorama de l espace reste'); } };
  choisirLointain = () => { if (JARDIN) return; for (const [S, m] of HAUTS) { if (!m) continue; if (M !== S) { m.visible = false; continue; } const l = LOINS.get(S), h = cam.position.y / PO > S.dehors_haut.des + (LEGER ? 7 : 0) - (m.visible ? 4 : 0); m.visible = h; if (l) l.visible = !h; } };
  const hautTot = M.dehors_haut && Q.has('pos') && nombres(Q.get('pos'))[2] > M.dehors_haut.des ? dehorsHaut(M) : null;          // (on arrive par le haut de l escalier : la premiere image attend ce panorama-la)
  // les modeles
  let triangles = 0, nMats = 0;
  if (Q.get('miroirs') !== '0') try { const e = new THREE.Raycaster().ray; MIROIRS = (await import('./miroirs.js' + VERSION)).creerMiroirs({ rendu, U, LEGER, bouche: (a, b) => { if (!bvh) return false; let l = a.distanceTo(b); if (l < 0.5) return false; e.origin.copy(a); e.direction.subVectors(b, a).divideScalar(l); for (let k = 0; k < 6; k++) { const h = bvh.raycastFirst(e, THREE.DoubleSide); if (!h || h.distance >= l - 0.35) return false; const x = h.point.x / PO, y = -h.point.z / PO, z = h.point.y / PO; if (!(M.verres || []).some((v) => x > v[0] && y > v[1] && z > v[2] && x < v[3] && y < v[4] && z < v[5])) return true; l -= h.distance + 0.002; e.origin.addScaledVector(e.direction, h.distance + 0.002); } return true; } }); /* (verre_douche.py) une vitre ne cache pas un miroir */ } catch (e) { console.log('miroirs : ' + (e && e.message)); }
  if (tout.some((X) => X.portes)) { PORTES = (await import('./portes.js' + VERSION)).creerPortes({ scene, masque: U.masque, RAYON, YEUX, redessiner: () => { sale = true; }, debut: Q.get('portes'), montrer: montrerParLaPorte }); { const a = PORTES.basculer; if (a) PORTES.basculer = (...x) => { remue = performance.now() + 1000; return a.apply(PORTES, x); }; } for (const X of tout) PORTES.lire(X); }
  // ce qui vient droit des photos (un tableau, une prise, l ombre d un cadre) : la photo porte deja sa lumiere ; dans le masque, comme le reste du dedans
  const RECUL = Q.get('recul') !== '0';
  const photoDe = (X, genre, nom, sommets) => { const cle = genre + '_' + nom; let m = X.photos.get(cle); if (m) return m; m = new THREE.MeshBasicMaterial({ color: 0xffffff, map: genre === 'fb' ? null : X.tPhotos[nom] || null, vertexColors: sommets, toneMapped: false, side: THREE.DoubleSide });
    if (genre === 'fb') { m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; } if (genre === 'fa') { m.alphaTest = 0.5; m.alphaToCoverage = true; }
    m.onBeforeCompile = (sh) => { sh.uniforms.masque = U.masque; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float masque;').replace('#include <colorspace_fragment>', 'if ( masque > 0.5 ) gl_FragColor = vec4( vec3( 0.0 ), masque > 1.5 ? 0.0 : gl_FragColor.a );'); };
    m.customProgramCacheKey = () => 'photo_' + genre; m.name = cle; X.photos.set(cle, m); nMats++; return m; };
  // un miroir : la photo 360 de sa piece, replacee sur les parois de la piece (une boite), vue dans la glace
  const miroirDe = (X) => { const L = X.miroirs.slice(0, 2), P = (b) => versPage(b[0], b[1], b[2]), u = { masque: U.masque };
    for (let k = 0; k < 2; k++) { const z = L[Math.min(k, L.length - 1)], b0 = P(z.boite), b1 = P(z.boite.slice(3)), z0 = P(z.zone), z1 = P(z.zone.slice(3)); u['photo' + k] = { value: X.tPhotos[z.texture] || null }; u['centre' + k] = { value: P(z.centre) }; u['bMin' + k] = { value: b0.clone().min(b1) }; u['bMax' + k] = { value: b0.clone().max(b1) }; u['zMin' + k] = { value: z0.clone().min(z1).subScalar(0.03) }; u['zMax' + k] = { value: z0.clone().max(z1).addScalar(0.03) }; }
    const regard = (k) => `vec3 tm = max( ( bMax${k} - vP ) * inv, ( bMin${k} - vP ) * inv ); vec3 q = vP + r * max( min( min( tm.x, tm.y ), tm.z ), 0.0 ) - centre${k}; vec2 uv = vec2( clamp( atan( q.x, - q.z ) / 4.71238898 + 0.5, 0.002, 0.998 ), clamp( 0.5 - atan( q.y, length( q.xz ) ) / 2.0943951, 0.002, 0.998 ) ); c = textureLod( photo${k}, uv, 0.0 ).rgb;`;
    const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: u, vertexShader: 'varying vec3 vP; varying vec3 vN; void main() { vec4 p = modelMatrix * vec4( position, 1.0 ); vP = p.xyz; vN = normalize( mat3( modelMatrix ) * normal ); gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: `uniform float masque; uniform sampler2D photo0; uniform sampler2D photo1; uniform vec3 centre0; uniform vec3 centre1; uniform vec3 bMin0; uniform vec3 bMin1; uniform vec3 bMax0; uniform vec3 bMax1; uniform vec3 zMin0; uniform vec3 zMin1; uniform vec3 zMax0; uniform vec3 zMax1; varying vec3 vP; varying vec3 vN;
        void main() { if ( masque > 0.5 ) { gl_FragColor = vec4( vec3( 0.0 ), masque > 1.5 ? 0.0 : 1.0 ); return; } vec3 r = reflect( normalize( vP - cameraPosition ), normalize( vN ) ), inv = 1.0 / ( r + vec3( 1e-6 ) * sign( r + vec3( 1e-9 ) ) ), c;
          if ( all( greaterThan( vP, zMin0 ) ) && all( lessThan( vP, zMax0 ) ) ) { ${regard(0)} } else { ${regard(1)} }
          gl_FragColor = vec4( c * 0.96, 1.0 ); }` }); m.name = 'miroir'; return m; };
  const monter = async (X) => {
    X.photos = new Map(); X.tPhotos = {}; for (const [n, p] of X.pPhotos || []) { const x = await p; x.anisotropy = aniso; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; memoire += x.image.width * x.image.height * 16 / 3; poserTout(x); X.tPhotos[n] = x; } X.pPhotos = null;
    const coul = [], lum = [];
    for (let i = 0; i < X.pages.length; i++) {
      const c0 = X.pCoul[i] ? await X.pCoul[i] : null, c = c0 && X.passage[i][0] ? c0 : c0 && await serrer(c0, { srgb: true, mips: true, anisotropie: aniso });
      if (c) { if (c === c0) { c.anisotropy = aniso; c.generateMipmaps = true; c.minFilter = THREE.LinearMipmapLinearFilter; } memoire += c.image.width * c.image.height * octetsPar(c) * 4 / 3; poserTout(c); }
      coul.push(c);
      const d0 = X.pLum[i] ? await X.pLum[i] : null, ls = d0 && COMP && !X.passage[i][1] ? await (pret ? COMP.lumiereDouce(d0) : COMP.lumiere(d0)) : null, l = ls || (d0 ? textureExr(d0) : null); if (l) memoire += l.image.width * l.image.height * (ls ? 1 : 8);
      if (l && !ls && BLOC) { const im = l.image; l.onUpdate = () => { im.data = null; l.onUpdate = null; }; rendu.initTexture(l); }          // (un bloc entier : la copie de la memoire vive ne reste pas)
      lum.push(l); X.pCoul[i] = X.pLum[i] = null;          // (la promesse gardait l image decodee en memoire vive ; « lancer » les refait si le morceau est repris)
    }
    const gltf = await new Promise((oui, non) => X.pGlb.then((b) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(b, '', oui, non), non)); X.pGlb = null;          // (un .glb qui n'arrive pas : l'echec remonte au chargeur)
    const mats = new Map(); X.matsDePage = X.pages.map(() => []); X.coul = coul; X.lum = lum;
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let d = null;          // la page d'atlas et la matiere : dans le nom du noeud (pNN_matiere, dNN_matiere, x_matiere, y_matiere), le sien ou celui d'un parent
      for (let n = o; n && !d; n = n.parent) d = /^([pd])(\d\d)_(.+)$/.exec(n.name) || /^([xy])()_(.+)$/.exec(n.name);
      if (!d) { let q = null; for (let n = o; n && !q; n = n.parent) q = /^(f|fa|fb)_(.+)$/.exec(n.name); if (q) { o.material = photoDe(X, q[1], q[2], !!o.geometry.attributes.color); o.userData.matiere = q[0]; o.matrixAutoUpdate = false; if (q[1] === 'fb') o.renderOrder = 1; triangles += o.geometry.index.count / 3; return; } }
      if (!d) { console.error('maillage sans page : ' + o.name); return; }
      const derriere = d[1] === 'd' || d[1] === 'y';          // de l'autre cote des vitres : la pose du dehors
      const page = d[2] === '' ? -2 : Number(d[2]), nom = d[3], p = X.matieres[nom] || { genre: 'cuit', rug: 0.5, metal: 0, couleur: [0.8, 0.8, 0.8], emission: [0, 0, 0] }, dehors = derriere && !(nom === 'cadre_ext' && page >= 0 && X.pages[page].fondu);          // (cadres_fondus.py) un cadre dont la lumiere est deja a la mesure de la piece
      if (MIROIRS && (p.genre === 'miroir' || nom === 'int_verre_clair')) { (X.glaces = X.glaces || []).push([o, p.genre === 'miroir' ? 'miroir' : 'vitre', () => {          // (rien d'assez grand pour un reflet : des bocaux ; ils prennent le verre des objets)
          const m = developpe(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide }), { dehors, pose: X.poseU || (X.poseU = { value: U.poseDev.value }) }); m.defines = Object.assign({}, m.defines, { OBJET_VERRE: '' });
          m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; if (X.dec) { m.userData.dec = X.dec; m.defines = Object.assign({}, m.defines, { DECOUPE: '' }); } m.name = 'verre_objet'; o.material = m; o.matrixAutoUpdate = false; o.renderOrder = 2; o.visible = true; }]); o.visible = false; o.userData.matiere = nom; return; }          // (miroirs.js) une glace, une vitre du dedans : un vrai reflet, pose avec le groupe
      if (/^dehors_/.test(nom)) { o.visible = false; return; }          // les decors poses derriere les vitres pour les images du DEHORS (fonds de piece, trouees) : jamais dans la visite
      const nPorte = PORTES && PORTES.noeud(o.name), cle = page + '|' + nom + (derriere ? '|d' : '') + (nPorte ? '|' + nPorte.cle : ''); let m = mats.get(cle);
      if (!m) {
        const o2 = { dehors, pose: X.poseU || (X.poseU = { value: U.poseDev.value }) };          // (outils/gemini_visite/patch_poses.py)
        // (un verre clair du DEDANS — un garde-corps, une cloison vitree — arrive cuit dans une page : opaque et noir, il bouchait la haute baie de la cage ; c'est un verre, mot 46, 2)
        if (page >= 0 && !/verre_clair/.test(nom)) {
          // une seule face, sauf les matieres minces (rideaux, feuilles, tissus poses) : deux faces dos a dos dans le meme plan (le dessus d'un caisson contre le plafond) se disputaient les pixels
          const cote = Q.get('faces') === '2' || /rideau|leaves|feuille|plant|jete|tapis|serviette|literie|drap|wicker|noir_mat|abat_jour|^deco_/.test(nom) ? THREE.DoubleSide : THREE.FrontSide;
          m = developpe(new THREE.MeshStandardMaterial({ map: coul[page], lightMap: lum[page], lightMapIntensity: Math.PI, roughness: p.rug, metalness: 0, side: cote }), o2);
          if (!coul[page]) m.color.setRGB(0.6, 0.6, 0.6);
          if (M.etalon && !dehors) m.defines = Object.assign({}, m.defines, { PHOTO_DEJA: '' });
          X.matsDePage[page].push(m);
          if (/noir_mat/.test(nom) && X.pages[page].classe !== 'dessous' && M.abat_jour !== false) m.defines = Object.assign({}, m.defines, { ABAT_JOUR: '' });
          if (X.pages[page].classe === 'dessous' && /noir_mat|joint/.test(nom)) m.defines = Object.assign({}, m.defines, { JOINT: '' });
          if (X.joints_sol && m.defines.JOINT !== undefined && /int_joint/.test(nom) && Q.get('lignes') !== '0') m.defines = Object.assign({}, m.defines, { JOINT_PROPRE: '' });
          if (X.pages[page].classe === 'sol' && /plancher|int_vinyle|gres|joint|bois_|chene|beton|noir/.test(nom)) m.defines = Object.assign({}, m.defines, { LAME: '' });          // (les murs, les portes et le revetement ranges dans une page de plancher gardent leur couleur : outils/patch_lames.py)
          if ((/int_(plancher|vinyle)/.test(nom) || (m.defines.LAME !== undefined && /int_gres/.test(nom))) && Q.get('lignes') !== '0') m.defines = Object.assign({}, m.defines, { LAME_PAS: /plancher/.test(nom) ? '0.127' : /vinyle/.test(nom) ? '0.1778' : '0.0' });          // (outils/gemini_visite/patch_lignes.py : un rang tous les 5 po, 7 po pour le vinyle)
          if (/int_chene/.test(nom) && Q.get('lignes') !== '0') m.defines = Object.assign({}, m.defines, { PALIER: '' });          // (outils/gemini_visite/patch_paliers.py)
          if (nom === 'beton' && !dehors && Q.get('lignes') !== '0') m.defines = Object.assign({}, m.defines, { TRAITS_BETON: '' });          // (patch_beton.py)
          if (X.pages[page].classe !== 'dessous' && /joint/.test(nom)) m.defines = Object.assign({}, m.defines, { JOINT_MUR: '' });
          if (X.joints_mur && X.joints_mur.page === page && /int_(gres|joint)_clair/.test(nom) && Q.get('lignes') !== '0') { const j = X.joints_mur, v = (l) => l.map((q) => Number(q).toFixed(4)).join(', '), d = Object.assign({}, m.defines, { JOINTS_MUR: j.murs.length, JM_A: j.murs.map((q) => `vec4( ${v(q.slice(0, 4))} )`).join(', '), JM_B: j.murs.map((q) => `vec4( ${v(q.slice(4, 8))} )`).join(', '), JM_C: j.murs.map((q) => `vec2( ${v([q[8] ? 0 : 1000, q[9] ? 0 : 1000])} )`).join(', '), JM_PAS: v([j.pas[0], j.pas[1], j.z0, j.largeur]), JM_TON: v(j.ton), JM_CREUX: Number(j.creux).toFixed(4) }); delete d.JOINT_MUR; m.defines = d; }          // (patch_joints_mur.py)
          if (/rideau|voilage/.test(nom) && !X.etalon && !M.etalon) m.defines = Object.assign({}, m.defines, { VOILAGE: '' });
          // la joue du foyer : la scene y pose une face de mur dans le meme plan que la pierre (noire, les deux s'ombrant) ; la pierre passe devant
          if (/travertin|pierre_foyer/.test(nom)) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
        } else if (p.genre === 'verre' && /^deco_/.test(nom) && !/grillage/.test(nom)) {          // un OBJET de verre : clair de face, plus gris sur ses contours, avec le reflet de la piece
          m = developpe(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide }), o2); m.defines = Object.assign({}, m.defines, { OBJET_VERRE: '' });
          m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
        } else if (p.genre === 'verre' || /verre_clair/.test(nom)) {
          if (Q.get('sansverre')) { o.visible = false; return; }          // ?sansverre=1 : pour separer, dans un controle, ce qui vient du reflet des vitres
          // (mot du relecteur 17, c : la vitre renvoyait, nette, l'image de la fenetre d'en face : un cadre bleu qui flottait dans les arbres. Le reflet est adouci et baisse de moitie.)
          // le verre des images fixes reflete 4 % de face et 13 % au plus en rasant (vues_int.py retient le reflet rasant) : sans cette borne,
          // le vantail d'une porte-patio vu de biais devenait un miroir blanc
          m = developpe(new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.22, metalness: 0, ior: 2.333, specularColor: new THREE.Color(1.92, 1.92, 1.92), specularIntensity: 0.06, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          if (!/cloison/.test(nom)) { m.stencilWrite = true; m.stencilFunc = THREE.AlwaysStencilFunc; m.stencilZPass = THREE.IncrementStencilOp; }          // chaque vitre devant un point y compte pour un (voir « voileVitres ») ; le verre d'une cloison du dedans, non (outils/patch_cloison.py)
          else { m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneMinusDstColorFactor; m.blendDst = THREE.OneFactor; }          // (une vitre du dedans : son reflet n eblouit pas le mur clair qui est derriere)
        } else if (p.genre === 'miroir' && X.miroirs && X.miroirs.every((z) => X.tPhotos[z.texture])) { m = miroirDe(X);
        } else if (p.genre === 'emissif') {
          m = developpe(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), o2); m.color.setRGB(...p.emission.map((v) => Math.min(v, 30)));
        } else {
          m = developpe(new THREE.MeshStandardMaterial({ roughness: p.rug, metalness: p.genre === 'metal' || p.genre === 'miroir' ? 1 : p.metal, side: THREE.DoubleSide }), o2); m.color.setRGB(...p.couleur);
          if (/inox|brosse/.test(nom)) m.defines = Object.assign({}, m.defines, M.etalon ? { BROSSE: '', NEUTRE: '' } : { BROSSE: '' });
        }
        if (X.dec && !nPorte && m.name !== 'miroir') { m.userData.dec = X.dec; m.defines = Object.assign({}, m.defines, { DECOUPE: '' }); }
        // Ajout local du relecteur : une annexe nommee par la cle « annexes_derriere » de l espace recule d un rien en profondeur : la ou tous deux portent la meme surface dans le meme plan, celle de l espace passe devant.
        if (X !== M && (M.annexes_derriere || []).includes(X.espace) && !m.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 4; }
        if (X.devant && !m.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -4; }          // (cle « devant » d'une petite piece : ses murs passent devant les memes murs de la grande)
        if (RECUL && page >= 0 && !nPorte && !m.polygonOffset) { const rang = (derriere ? 2 : /cadre_ext/.test(nom) ? 1 : 0) + (/^(vestibule|cuisine|aire|corridor|e1|garage|jeux|sous_sol|etage)$|_decor$|_plante$/.test(X.espace) ? 0 : 3); if (rang) { m.polygonOffset = true; m.polygonOffsetFactor = 0.03 * rang; m.polygonOffsetUnits = 2 * rang; } }          // (patch_recul.py) deux surfaces dans le meme plan : celle de derriere recule d'un rien ; ?recul=0
        m.name = cle; mats.set(cle, m); nMats++;
      }
      if (Q.get('debug')) { m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }); m.color.setHSL(Math.random(), 0.9, 0.3 + 0.4 * Math.random()); console.log('debug ' + o.name + ' #' + m.color.getHexString()); }          // ?debug=1 : une couleur par maillage
      o.userData.matiere = nom; o.material = m; o.matrixAutoUpdate = false; if (p.genre === 'verre' && page < 0) o.renderOrder = 2;
      if (nPorte) PORTES.accueillir(X, o, m, nPorte);
      triangles += o.geometry.index.count / 3;
    });
    X.groupe = new THREE.Group(); X.groupe.name = 'espace_' + X.espace; X.groupe.visible = ACTIFS.has(X); scene.add(X.groupe); X.groupe.add(gltf.scene); gltf.scene.updateMatrixWorld(true); if (X.glaces) { for (const [o, g, petit] of X.glaces) { const L = MIROIRS.prendre(o, g); for (const q of L) X.groupe.add(q); if (!L.length && g === 'vitre') petit(); } X.glaces = null; } vitrer(); if (PORTES) PORTES.changer(M, ACTIFS); if (X.tient_lieu) tenirLieu();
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
        const r = new THREE.Mesh(g, mat); r.name = 'rustine_' + R.type; r.userData.rustine = true; r.userData.matiere = R.matiere; r.matrixAutoUpdate = false; X.groupe.add(r); triangles += pos.length / 9; console.log('rustine ' + R.type + ' (' + R.matiere + ') : ' + pos.length / 9 + ' triangles'); }
    }
  }; for (const X of premiers) await monter(X);
  // (fin) les reduits sont la, la ligne est libre : les pleins partent, dans l ordre des pages (le sol d abord)
  suivants();          // (programme) les pleins et les pieces voisines : voir « LIGNE.apres », plus haut
  // la collision
  const collisionDe = async (M, pCol) => {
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
  return new MeshBVH(geo); };
  const programmes = FIN ? Promise.race([rendu.compileAsync(scene, cam), new Promise((f) => setTimeout(f, 8000))]) : null;          // (fin) la carte les compile de front ; la premiere mesure de lumiere les attendait un a un, la page figee
  bvh = await collisionDe(M, pCol); if (programmes) await programmes; solY = M.sol * PO; FRANCHIR = M.portes_franchissables || []; PIECES[M.espace] = { reflet: scene.environment, bvh };

  // la pose de depart
  if (Q.has('pos') && Q.has('cible')) viser(nombres(Q.get('pos')), nombres(Q.get('cible')), Q.has('f') ? Number(Q.get('f')) : null);
  else if (Q.get('parcours') && M.depart) viser([M.depart[0], M.depart[1], M.sol + YEUX / PO], [M.parcours[0][1], M.parcours[0][2], M.sol + YEUX / PO], null);
  else aller(lieuDit(Q.get('lieu')), false);
  // l'interface
  { const vus = new Set(), bouton = (nom, f) => { if (BLOC && vus.has(nom)) return; vus.add(nom); const b = document.createElement('button'); b.type = 'button'; b.textContent = nom; b.addEventListener('click', f); $('lieux').appendChild(b); };
    const E = BLOC ? BLOC.map((n) => [...LISTES.keys()].find((S) => S.espace === n)) : [M];
    for (const S of E) S.lieux.forEach((l, i) => bouton(l.nom, () => (S === M ? aller(l, true) : passer(S.espace, i))));
    for (const S of E) for (const v of (S.pages_voisines || [])) if (v.page && !v.sans_bouton) bouton(v.nom, () => sortir(v));
    for (const S of E) for (const v of (S.voisins || [])) if (!BLOC || !BLOC.includes(v.espace)) v.lieux.forEach((l, i) => bouton(l.nom, () => passer(v.espace, i))); }
  if (M.essai) $('note').textContent += ' ' + M.essai;
  setTimeout(() => $('aide').classList.add('efface'), window.matchMedia('(pointer: coarse)').matches ? 15000 : 9000);
  if (PORTES) { const n = $('note'); if (n && n.previousSibling && n.previousSibling.nodeType === 3) n.previousSibling.textContent = LEGER && window.matchMedia('(pointer: coarse)').matches ? 'Glissez le doigt pour tourner la tête. Touchez le sol pour avancer, une porte pour l’ouvrir ou la fermer.' : 'Glissez pour regarder. Cliquez au sol pour avancer, sur une porte pour l’ouvrir ou la fermer.'; }
  window.__visite = { get PORTES() { return PORTES; }, get MIROIRS() { return MIROIRS; }, LEGER, QUAL, loc, coupe, THREE, MeshBVH, get collision() { return bvh; }, vue, get M() { return M; }, get bloc() { return BLOC && { espaces: BLOC, prets: Object.keys(PIECES), compresse: !!COMP }; }, scene, cam, rendu, viser, adapt, stats: () => ({ appels: rendu.info.render.calls, triangles: rendu.info.render.triangles, trianglesModele: triangles, maillages: nMats, texturesMo: (memoire + (MIROIRS ? MIROIRS.octets() : 0)) / 1048576, geometries: rendu.info.memory.geometries, textures: rendu.info.memory.textures }) };
  if (!Q.has('pose') && M.pose_fenetres !== undefined && M.pose_fenetres !== null) {
    adapt.active = true; adapt.haut = choix.pose; adapt.bas = choix.pose - (M.pose - M.pose_fenetres); if (M.part_dehors) { adapt.f0 = M.part_dehors[0]; adapt.f1 = M.part_dehors[1]; }
    cadrer(); poser(); adapt.pose = adapt.but = poseVoulue(); U.poseDev.value = Math.pow(2, adapt.pose); U.blancLocal.value.copy(loc.butBlanc);          // la premiere image est deja a sa pose et a son blanc
  }
  poserEspaces(1); if (hautTot) await hautTot; cadrer(); poser(); choisirLointain(); rendu.compile(scene, cam); dessinerTout();
  if (Q.get('nu')) $('charge').remove(); else { $('charge').classList.add('fini'); setTimeout(() => $('charge').remove(), 700); }
  if (APRES.length) { tenu = SEUL; window.__complet = false; noteSuite('La suite de la maison se charge…', false); if (PORTES) PORTES.retenir(M, vue.pos); }          // (seul_d_abord) « __complet » vaut false tant que la suite n est pas montee
  dehorsHaut(M); pret = true; window.__pret = true;          // (seul_d_abord : la ligne d avant)
  // (blocs) ce qu un espace regle dans la page : la boite et le centre du reflet, la pose
  const reperes = (S) => { if (S.boite_reflet && !Q.get('sansboite')) { const b = S.boite_reflet, p0 = versPage(b[0], b[1], b[2]), p1 = versPage(b[3], b[4], b[5]); U.boiteMin.value.copy(p0).min(p1); U.boiteMax.value.copy(p0).max(p1); } else { U.boiteMin.value.setScalar(-1e3); U.boiteMax.value.setScalar(1e3); }
    regarderPhotos(S); U.sonde.value.copy(versPage(...S.dehors.centre)); U.refletRef.value = Q.has('ro') ? Number(Q.get('ro')) : (S.reflet_ref || 0.5);
    const c = S.developpements[Q.get('dev') || 'a'] || S.developpements.a; U.poseDehors.value = 0.297 * (S.clarte || 1) * Math.pow(2, c.pose - S.pose); if (Q.has('pose')) return;
    adapt.active = S.pose_fenetres !== undefined && S.pose_fenetres !== null; adapt.haut = c.pose; adapt.bas = adapt.active ? c.pose - (S.pose - S.pose_fenetres) : c.pose; [adapt.f0, adapt.f1] = S.part_dehors || [0.03, 0.2]; if (!adapt.active) { adapt.pose = c.pose; U.poseDev.value = Math.pow(2, c.pose); } };
  installer = (nom) => { const S = [...LISTES.keys()].find((T) => T.espace === nom), P = PIECES[nom]; M = S; ACTIFS = new Set(LISTES.get(S));
    for (const X of tout) if (X.groupe) X.groupe.visible = ACTIFS.has(X); vitrer();
    MONTRES.clear(); couper(DEC.get(S)); if (PORTES) PORTES.changer(M, ACTIFS); FONDS.forEach((g, T) => { g.visible = T === S; }); LOINS.forEach((m, T) => { m.visible = T === S && !JARDIN; }); if (JARDIN) JARDIN.suivre(S.espace); if (MAISON_VUE) MAISON_VUE.suivre(S.espace); if (P.reflet) scene.environment = P.reflet; reperes(S);
    bvh = P.bvh; solY = S.sol * PO; FRANCHIR = S.portes_franchissables || []; sale = true;
    const q = new URLSearchParams(location.search); q.set('espace', nom); for (const k of ['pos', 'cible', 'f', 'lieu', 'parcours', 'va']) q.delete(k); try { history.replaceState(null, '', location.pathname + '?' + q.toString()); } catch (e) { /* l adresse reste celle de l arrivee */ } };
  // un morceau tout juste monte est envoye a la carte tout de suite (un rendu de 64 x 36) : pas de saccade a la porte
  const chauffer = async (X) => { rendu.setRenderTarget(cibleMasque); const p1 = rendu.compileAsync(X.groupe, cam, scene); rendu.setRenderTarget(null); await Promise.all([p1, rendu.compileAsync(X.groupe, cam, scene)]);
    const vis = tout.filter((Y) => Y.groupe).map((Y) => [Y.groupe, Y.groupe.visible]), fc = []; for (const [g] of vis) g.visible = false; X.groupe.visible = true;
    X.groupe.traverse((o) => { if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; fc.push(o); } }); rendu.setRenderTarget(cibleMasque); rendu.render(scene, cam); rendu.setRenderTarget(null);
    for (const o of fc) o.frustumCulled = true; for (const [g, v] of vis) g.visible = v; sale = true; };
  window.__bloc = !voisines.length;          // (« __bloc » : true quand toutes les pieces du bloc sont montees)
  const charger = async (S) => { const dev = Q.get('dev') || 'a', dn = S.dehors[dev] || S.dehors.a, bn = S.dehors['bande_' + dev];
    for (const X of LISTES.get(S)) if (!X.groupe) { lancer(X); await monter(X); await chauffer(X); }
    const pC = octets(S.collision), pR = S.fichiers[S.reflet] ? exrDe(S.reflet, 0) : null, pD = veutLoin() && S.fichiers[dn] ? image(dn, false) : null, pB = veutLoin() && bn && S.fichiers[bn] ? image(bn, false, COMP ? 1 : 2) : null;          // (sans compression, la bande de l horizon d un voisin est a demi-finesse : 17 Mo au lieu de 68)
    const P = {}; if (pR) P.reflet = await refletDe(pR); if (pD && !LOINS.has(S)) { const m = await lointainDe(S, pD, pB); await rendu.compileAsync(m, cam, scene); m.visible = false; LOINS.set(S, m); scene.add(m); }
    if (!FONDS.has(S)) { const g = fondDe(S); await rendu.compileAsync(g, cam, scene); g.visible = false; FONDS.set(S, g); scene.add(g); }
    P.bvh = await collisionDe(S, pC); PIECES[S.espace] = P; dehorsHaut(S); };
  // (fin) le second temps de la lumiere de l espace d arrivee : les cartes entieres, une a une, a la place des reduites
  let nette = false; const lumiereEntiere = (async () => { const F = premiers.flatMap((X) => parUtilite(X).filter((i) => X.passage[i][1] && X.lum[i]).map((i) => [X, i])), D = new Map(), lu = (k) => { if (k < F.length && !D.has(k)) { const q = exrDe(F[k][0].pages[F[k][1]].lumiere, 0); q.catch(() => {}); D.set(k, q); } return D.get(k); };          // (programme) trois cartes d'avance dans les decodeurs
    for (let k = 0; k < F.length; k++) { const [X, i] = F[k], p = X.pages[i], anc = X.lum[i]; for (let j = 0; j < 4; j++) lu(k + j);
    try { let d; try { d = await lu(k); D.set(k, null); } catch (e1) { await new Promise((f) => setTimeout(f, 2500)); d = await exrDe(p.lumiere, 0); }
      const t = await COMP.lumiereDouce(d); if (!t) continue; t.userData.serree = true; for (const m of X.matsDePage[i]) m.lightMap = t;
      memoire += t.image.width * t.image.height - anc.image.width * anc.image.height * 8; X.lum[i] = t; anc.dispose(); sale = true;
    } catch (e) { console.error('lumiere entiere : ' + e.message); } } nette = true; if (FIN) console.log('lumiere entiere : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s'); })();
  // le second temps de la couleur : les pages entieres, une a une, a la place des demies
  (async () => {
    for (const X of APRES) { for (let essai = 0; essai < 2; essai++) { try { lancer(X); await monter(X); X.montee = true; ouvrirCage(); break; } catch (e) { console.error('annexe ' + X.espace + ' : ' + (e && e.message)); await new Promise((f) => setTimeout(f, 3000)); } } sale = true; }
    if (APRES.length) console.log('annexes montees : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s');
    // (seul_d_abord) toutes montees : le visiteur est libre, et le bouton qu il a clique en attendant s execute ; une annexe en echec deux fois : il reste dans la piece close, et la page le dit
    if (APRES.length) { if (APRES.every((X) => X.montee)) { tenu = []; noteSuite(null); if (PORTES) PORTES.relacher(); if (apresSuite) { const f = apresSuite; apresSuite = null; f(); } } else noteSuite('Une partie de la maison n’a pas pu se charger. ', true); }
    if (LEGER && Q.get('jardin') !== '0') import('./jardin.js' + VERSION).then((m) => m.creerJardin({ U, VERSION, rendu, COMP: null, aniso, proche: true })).then((j) => { MAISON_VUE = j; scene.add(j.groupe); j.suivre(M.espace); memoire += j.octets; sale = true; window.__maisonVue = true; console.log('maison vue : ' + Math.round(j.faces) + ' faces, ' + Math.round(j.octets / 1048576) + ' Mo'); }).catch((e) => { window.__maisonVue = false; console.log('maison vue : ' + (e && e.message)); });          // (maison_tel) au telephone : le perron, les murs voisins et les arbustes, a leur vraie place devant l image du jardin
    if (!jardinAttendu) window.__complet = true;          // (jardin) sinon : quand le terrain est pose, ou refuse
    // (jardin, outils/gemini_visite/patch_jardin.py) le vrai terrain a la place de l image peinte : une seule fois pour toutes les pieces ; l image d avant s efface par-dessus la neuve
    if (jardinAttendu) import('./jardin.js' + VERSION).then((m) => m.creerJardin({ U, VERSION, rendu, COMP, aniso })).then(async (j) => { await rendu.compileAsync(j.groupe, cam, scene); let c = null;
      try { dessinerTout(); c = document.createElement('canvas'); c.width = toile.width; c.height = toile.height; c.getContext('2d').drawImage(toile, 0, 0); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;opacity:1;transition:opacity .4s linear'; toile.after(c); } catch (e) { c = null; }
      JARDIN = j; scene.add(j.groupe); j.suivre(M.espace); memoire += j.octets;
      for (const x of [...LOINS.values(), ...HAUTS.values()]) if (x) { scene.remove(x); x.geometry.dispose(); for (const u of ['carte', 'carte2']) { const q = x.material.uniforms[u] && x.material.uniforms[u].value; if (q && q.image) { memoire -= q.image.width * q.image.height * octetsPar(q); q.dispose(); } } x.material.dispose(); }
      LOINS.clear(); HAUTS.clear(); sale = true; if (c) { const d = c; requestAnimationFrame(() => requestAnimationFrame(() => { d.style.opacity = '0'; })); setTimeout(() => d.remove(), 700); }
      window.__jardin = window.__complet = true; console.log('jardin : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s, ' + Math.round(j.faces) + ' faces, ' + Math.round(j.octets / 1048576) + ' Mo'); })
      .catch(async (e) => { jardinAttendu = false; window.__jardin = false; window.__complet = true; console.log('jardin : ' + (e && e.message) + ' ; l image peinte reste'); dehorsHaut(M);
        for (const S of LISTES.keys()) if (PIECES[S.espace] && !LOINS.has(S)) try { const v = Q.get('dev') || 'a', dn = S.dehors[v] || S.dehors.a, bn = S.dehors['bande_' + v]; if (!S.fichiers[dn]) continue; const m = await lointainDe(S, image(dn, false), bn && S.fichiers[bn] ? image(bn, false, COMP ? 1 : 2) : null); m.visible = S === M; LOINS.set(S, m); scene.add(m); sale = true; } catch (e2) { /* la piece garde son fond */ } });
    // (blocs) CE QUI RESTE A CHARGER, dans cet ordre : la piece ou le visiteur attend ; la couleur entiere de ce qu il a sous les yeux ; les autres pieces, les plus proches d abord ; la
    // couleur entiere du reste. Une piece en echec deux fois se gagne en rechargeant la page, comme avant.
    const file = voisines.slice(), vues = new Set(); if (file.length) noteBloc(0, voisines.length);
    const prochaine = (L) => { for (const X of L) { if (!X.groupe) continue; for (const i of parUtilite(X)) { const cle = X.espace + '|' + i, p = X.pages[i]; if (vues.has(cle)) continue; vues.add(cle); if (LEGER || QUAL.divC(X, p) > 1 || !pleine(X, p) || !X.coul || !X.coul[i]) continue; return [X, i]; } } return null; };
    const DECODEES = new Map(), decoder = (X, i) => { const cle = X.espace + '|' + i; if (!DECODEES.has(cle)) { const q = image(X.pages[i].couleur, true); q.catch(() => {}); DECODEES.set(cle, q); } return DECODEES.get(cle); };          // (programme) les deux images suivantes se decodent pendant que la carte serre celle-ci
    const guetter = (L) => { for (const X of L) { if (!X.groupe) continue; for (const i of parUtilite(X)) { if (DECODEES.size > 1) return; const cle = X.espace + '|' + i, p = X.pages[i]; if (vues.has(cle) || DECODEES.has(cle) || LEGER || QUAL.divC(X, p) > 1 || !pleine(X, p) || !X.coul || !X.coul[i]) continue; decoder(X, i); } } };
    const unePiece = async (S) => { if (enAttente) noteSuite('La suite de la maison se charge…', false);
      for (let essai = 0; essai < 2 && !PIECES[S.espace]; essai++) { try { await charger(S); } catch (e) { console.error('bloc, ' + S.espace + ' : ' + (e && e.message)); if (!essai) await new Promise((f) => setTimeout(f, 3000)); } }
      if (!PIECES[S.espace]) BLOC = BLOC.filter((n) => n !== S.espace); else console.log('bloc : ' + S.espace + ' prete a ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s');
      if (tenu.length && APRES.every((X) => X.groupe)) { ouvrirCage(); tenu = []; noteSuite(null); if (apresSuite) { const f = apresSuite; apresSuite = null; f(); } }
      noteBloc(voisines.length - file.length, voisines.length); reprendre(S.espace);
      if (!file.length) { noteBloc(0, 0); window.__bloc = true; console.log('bloc : ' + BLOC.join(' + ') + ' monte en ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s ; ' + JSON.stringify(window.__visite.stats())); } };
    for (;;) { const k = enAttente ? file.findIndex((S) => S.espace === enAttente.espace) : -1; if (k >= 0) { await unePiece(file.splice(k, 1)[0]); continue; }
      let a = prochaine(LISTES.get(M)); if (!a && !nette) { await new Promise((f) => setTimeout(f, 50)); continue; } if (!a && !window.__pieceNette) { window.__pieceNette = true; console.log('piece nette : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s'); } if (!a && file.length) { await unePiece(file.shift()); continue; } if (!a) a = prochaine(tout); if (!a) break; const [X, i] = a, p = X.pages[i];
      try {
        let t; try { const pT = decoder(X, i); DECODEES.delete(X.espace + '|' + i); guetter(file.length ? LISTES.get(M) : [...LISTES.get(M), ...tout]); t = await pT; } catch (e1) { await new Promise((f) => setTimeout(f, 2500)); t = await image(p.couleur, true); } { const t1 = t; t = await serrer(t1, { srgb: true, mips: true, anisotropie: aniso }); }          // sous pression de memoire le decodage peut echouer une fois : une seconde tentative, puis la demi-taille reste
        const anc = X.coul[i]; if (!t.userData.serree) { t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
        for (const m of X.matsDePage[i]) m.map = t;
        memoire += (t.image.width * t.image.height * octetsPar(t) - anc.image.width * anc.image.height * octetsPar(anc)) * 4 / 3; poserTout(t); X.coul[i] = t; anc.dispose(); sale = true;
      } catch (e) { console.error('couleur entiere : ' + e.message); }
    }
    await lumiereEntiere; window.__couleurEntiere = true; console.log('couleur entiere : ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s');
    if (!seule && !Q.get('nu') && !Q.get('parcours')) setTimeout(() => import('./avance.js').then(async (m) => { const S = [M, ...LISTES.keys()].flatMap((X) => (X.voisins || []).map((v) => v.espace)), F = BLOC || [M.espace]; for (const n of [...new Set(S)].filter((e) => !F.includes(e)).slice(0, 2)) await m.devancer('interieur', n, { bloc: false, entieres: false }); }).catch(() => {}), 1500);          // (avance.js) tout est la : l'image d'arrivee des etages voisins entre dans la reserve du navigateur
  })();
  console.log('pret : premiere image en ' + ((performance.now() - T0) / 1000).toFixed(1) + ' s ; ' + JSON.stringify(window.__visite.stats()));
  if (Q.get('parcours')) parcourir();
  else if (Q.has('va')) { const w = nombres(Q.get('va')), q2 = new URLSearchParams(location.search); q2.delete('va'); history.replaceState(null, '', location.pathname + '?' + q2.toString()); if (w.length === 2 && w.every(Number.isFinite)) allerVers(w[0] * PO, -w[1] * PO); }          // (la marche reprend ou le clic menait)
  requestAnimationFrame(boucle);
}

// ------------------------------------------------------------------------------------------------ marcher
const seg = new THREE.Line3(), boite = new THREE.Box3(), pt = new THREE.Vector3(), pc = new THREE.Vector3(), rayon = new THREE.Ray(), bas = new THREE.Vector3(0, -1, 0);
let but = null, arrive = null, bloque = 0, mieux = Infinity;          // la destination d'un clic ; ce qu'on appelle a l'arrivee ; le temps passe sans avancer
const touches = new Set();
// (blocs) UN ESPACE DU BLOC PAS ENCORE MONTE : on attend au bord, un mot le dit, et la marche (ou le lieu demande) reprend des qu il l est
const avantPas = new THREE.Vector3();
function retenu(espace) { if (!BLOC || !BLOC.includes(espace) || PIECES[espace]) return false; attendre(espace, null); return true; }
function attendre(espace, lieu) { const b = lieu === null && but ? but.clone() : null; if (!enAttente || enAttente.espace !== espace || lieu !== null) { enAttente = { espace, lieu, but: b }; noteSuite('La suite de la maison se charge…', false); } else if (b) enAttente.but = b; }
function reprendre(espace) { if (!enAttente || enAttente.espace !== espace) return; const a = enAttente; enAttente = null; noteSuite(null); if (a.lieu !== null) passer(espace, a.lieu); else if (a.but) allerVers(a.but.x, a.but.z); }
function noteBloc(fait, sur) { let d = document.getElementById('suite_bloc'); if (!sur) { if (d) d.remove(); return; }
  if (!d) { d = document.createElement('div'); d.id = 'suite_bloc'; d.className = 'ui'; d.style.cssText = 'right:14px;bottom:14px;font-size:12px;opacity:.75;text-shadow:0 1px 3px rgba(0,0,0,.6);pointer-events:none'; document.body.appendChild(d); }
  d.textContent = 'Les pièces voisines se chargent : ' + fait + ' sur ' + sur; }
// Ajout local du relecteur (cle « seul_d_abord ») : tant que les pieces voisines ne sont pas montees, le visiteur, et la cible d un clic, restent dans la piece close ou il est arrive.
let tenu = [], apresSuite = null;
function tenir(p) { if (!tenu.length) return; const fx = p.x / PO, fy = -p.z / PO; let mieux = null;
  for (const r of tenu) { const cx = Math.min(Math.max(fx, r[0]), r[2]), cy = Math.min(Math.max(fy, r[1]), r[3]), d = (cx - fx) * (cx - fx) + (cy - fy) * (cy - fy); if (!mieux || d < mieux[0]) mieux = [d, cx, cy]; }
  if (mieux[0] > 0) { p.x = mieux[1] * PO; p.z = -mieux[2] * PO; } }
function noteSuite(texte, lien) { let d = document.getElementById('suite'); if (!texte) { if (d) d.remove(); return; }
  if (!d) { d = document.createElement('div'); d.id = 'suite'; d.className = 'ui'; d.style.cssText = 'left:50%;bottom:96px;transform:translateX(-50%);max-width:92vw;text-align:center;font-size:13px;line-height:1.4;background:rgba(20,20,20,.26);text-shadow:0 0 3px rgba(0,0,0,.85),0 1px 2px rgba(0,0,0,.7);border-radius:8px;padding:7px 14px;pointer-events:none'; document.body.appendChild(d); const h = $('aide'); if (LEGER && h && !h.classList.contains('efface')) d.style.bottom = Math.max(96, h.offsetHeight + 32) + 'px'; }          // (patch_telephone.py) au-dessus de l'aide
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
      if (dans(v.marche) && (v.passe_des === undefined ? Math.abs(pieds - vs) < Math.abs(pieds - M.sol) - 8 : vs > M.sol ? pieds > v.passe_des : pieds < v.passe_des)) { if (retenu(v.espace)) { p.x = avantPas.x; p.z = avantPas.z; return true; } passer(v.espace, null); return false; } }
    if (Math.abs(pieds - M.sol) < 12) for (const v of (M.voisins || [])) if (v.entre && dans(v.entre) && !retenu(v.espace)) { passer(v.espace, null); return false; }          // (outils/gemini_visite/patch_entre.py) deux zones qui se recouvrent : on passe des qu on y entre
    for (const v of (M.pages_voisines || [])) if (v.seuil && Math.abs(pieds - (v.sol === undefined ? M.sol : v.sol)) < 12 && dans(v.seuil)) { if (v.page === 'index.html' && v.espace && retenu(v.espace)) { p.x = avantPas.x; p.z = avantPas.z; return true; } sortir(v); return false; }
  }
  // Ajout local du relecteur : une CIBLE (un clic) posee chez un voisin de plain-pied ne change plus la page sur-le-champ — le visiteur restait sur place, hors de la
  // zone du voisin, et son premier pas le renvoyait d ou il venait. On y marche : la page change quand le visiteur lui-meme sort de notre zone, et il passe alors
  // chez le voisin ou va sa marche (deux voisins peuvent se recouvrir).
  if (x < m[0] || x > m[2] || y < m[1] || y > m[3]) { let choix = null, fond = -1e9;
    for (const v of (M.voisins || [])) { const vs = v.sol === undefined ? M.sol : v.sol; if (Math.abs(vs - M.sol) > 30 || Math.abs(pieds - M.sol) > 30) continue; if (!dans(v.marche)) continue;
      if (p !== vue.pos) return false;
      const w = v.marche, bx = but ? but.x / PO : 0, by = but ? -but.z / PO : 0, pf = Math.min(bx - w[0], w[2] - bx, by - w[1], w[3] - by);          // la profondeur de la destination dans la zone de ce voisin (negative : hors de sa zone) : on passe chez celui ou elle est le plus au fond
      if (!choix || (but && pf > fond)) { choix = v; fond = pf; } }
    if (choix && !retenu(choix.espace)) { passer(choix.espace, null); return false; } }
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
// (outils/gemini_visite/patch_porte_pousse.py) un vantail qui bouge pousse le visiteur, jamais dans un mur ni au travers : ce pas-la est refuse, et la porte s arrete contre lui
const AVANT_PORTE = new THREE.Vector3(), ESSAI_MUR = new THREE.Vector3();
function horsDesMurs(a, p) { ESSAI_MUR.copy(p); pousser(ESSAI_MUR); if (ESSAI_MUR.distanceTo(p) > 0.02) return false; ESSAI_MUR.subVectors(p, a); const l = ESSAI_MUR.length(); if (l < 1e-4) return true;
  for (const h of [-0.9, -0.3]) { rayon.origin.set(a.x, a.y + h, a.z); rayon.direction.copy(ESSAI_MUR).divideScalar(l); const q = bvh.raycastFirst(rayon, THREE.DoubleSide); if (!q || q.distance >= l) continue; const x = q.point.x / PO, y = -q.point.z / PO; if (!FRANCHIR.some((w) => x >= w[0] && x <= w[2] && y >= w[1] && y <= w[3])) return false; } return true; }
function sortirDesPortes(p) { if (PORTES && PORTES.pousser(p)) { pousser(p); PORTES.pousser(p); } }          // un vantail pousse le visiteur, le mur le repousse
function entrerPar(c) { const a = [c.devant[0] * PO, -c.devant[1] * PO], voile = $('voile'), voir = () => voile.classList.remove('noir'); setTimeout(() => voile.classList.add('noir'), 260); setTimeout(voir, 7000); setTimeout(() => { const loin = Math.hypot(vue.pos.x - a[0], vue.pos.z - a[1]) > 0.5; allerPar(loin ? chemin(a[0], a[1]) || [a] : [], (mot) => { if (mot === 'interrompu') voir(); else allerVers(c.derriere[0] * PO, -c.derriere[1] * PO, voir); }); }, 1000 * c.attendre * 0.8); }          // (au telephone) la porte s'ouvre, l'image s'eteint doucement (la piece d'apres n'est pas encore la), et l'on entre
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
  for (let i = 0; i < n; i++) { avantPas.copy(vue.pos); vue.pos.x += dx / n; vue.pos.z += dz / n; pousser(vue.pos); if (PORTES) { sortirDesPortes(vue.pos); if (!PORTES.libre(vue.pos) && PORTES.libre(avantPas)) { vue.pos.x = avantPas.x; vue.pos.z = avantPas.z; } } dansLaZone(vue.pos); }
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
  const libre = (i, j) => { if (i < 0 || j < 0 || i >= nx || j >= nz) return false; const k = j * nx + i; if (etat2[k] < 0) { let ok = 1; for (const hh of [0.6, 1.2]) { q.set(x0 + i * pas, y + hh, z0 + j * pas); bvh.closestPointToPoint(q, c); if (c.distance < RAYON - 0.01) { ok = 0; break; } } if (ok && PORTES) { q.y = vue.pos.y; if (!PORTES.libre(q)) ok = 0; } etat2[k] = ok; } return etat2[k] === 1 || (Math.abs(i - ia) <= 1 && Math.abs(j - ja) <= 1); };          // (les cases autour du depart : on y est deja)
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
  if (p.y < d.h.x || p.y > d.h.y) return true; if (p.y < d.h.z || p.y > d.h.w) return false;
  for (let k = 0; k < d.nb.value; k++) { const t = d.trous[k]; if (p.x > t.x && p.x < t.z && p.z > t.y && p.z < t.w) return true; } return false;
}
function finir(mot) { const f = arrive; but = null; arrive = null; bloque = 0; if (f) f(mot); }
function avancer(dt) {
  // la hauteur des yeux finit de rejoindre le sol meme a l'arret (sur une marche, elle restait quelques pouces en retard apres le dernier pas)
  if (pret && bvh) { const ys = sol(vue.pos) + YEUX, ey = ys - vue.pos.y; if (Math.abs(ey) > 0.002) { vue.pos.y += ey * (1 - Math.exp(-dt / 0.12)); sale = true; } }
  let dx = 0, dz = 0; const av = (touches.has('KeyW') || touches.has('ArrowUp') ? 1 : 0) - (touches.has('KeyS') || touches.has('ArrowDown') ? 1 : 0), co = (touches.has('KeyD') ? 1 : 0) - (touches.has('KeyA') ? 1 : 0);
  const tr = (touches.has('ArrowRight') ? 1 : 0) - (touches.has('ArrowLeft') ? 1 : 0);
  if (tr) { vue.cap += tr * 1.4 * dt; relacher(); sale = true; }
  if (av || co) {
    if (but) finir('interrompu'); if (enAttente) enAttente.but = null; relacher();
    const s = Math.sin(vue.cap), c = Math.cos(vue.cap), n = Math.hypot(av, co);
    dx = (s * av + c * co) / n * PAS * dt; dz = (-c * av + s * co) / n * PAS * dt; deplacer(dx, dz); sale = true;
  } else if (but) {
    const ex = but.x - vue.pos.x, ez = but.z - vue.pos.z, e = Math.hypot(ex, ez), pas = Math.min(e, PAS * dt);
    if (e < 0.03) { finir('atteint'); return; }
    const fait = deplacer(ex / e * pas, ez / e * pas); if (!but) { sale = true; return; }          // deplacer() a pu declencher un passage : finir() a vide le but (mot 44, 1)
    const reste = Math.hypot(but.x - vue.pos.x, but.z - vue.pos.z);
    if (reste < mieux - 0.25 * pas) { mieux = reste; bloque = 0; } else bloque += dt; sale = true;
    if (reste < 0.03) finir('atteint'); else if (bloque > 0.45) finir('arrete');
  }
}
function relacher() { if (vue.focale) { vue.site = Math.atan(vue.decentre * 36 / vue.focale); vue.focale = null; vue.decentre = 0; cadrer(); } }          // on quitte la pose d'une image fixe
function allerVers(x, z, fin) { if (but) finir('interrompu'); if (enAttente) enAttente.but = null; relacher(); but = new THREE.Vector3(x, 0, z); arrive = fin || null; bloque = 0; mieux = Infinity; }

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
  if (PORTES) { const c = PORTES.clic(viseur.ray, h ? h.distance : 60); if (c) { if (c.devant) entrerPar(c); return; } }          // une porte : elle s ouvre, ou se ferme
  // Une PORTE qui mene a une page voisine (mots 44 et 45 : le visiteur clique la porte, pas le plancher a son pied) : le regard traverse le volume de la
  // porte (le rectangle du seuil elargi de 14 po, de 20 po a 8 pi du sol) et la porte est VUE — rien de visible n'est touche avant ce volume (un meuble bas
  // de la collision, plus gros que ce qu'on voit, ne compte pas : on regarde la geometrie affichee). On y va alors en deux temps : d'abord l'arrivee de
  // cette porte, dans son axe, a 35 po en dedans, puis le seuil. La marche contourne ou s'arrete, mais ne reste pas sans reponse.
  for (const pv of (M.pages_voisines || [])) { const w = pv.seuil, sv = pv.sol === undefined ? M.sol : pv.sol; if (!w || !pv.page || Math.abs((vue.pos.y - YEUX) / PO - sv) >= 12) continue;          // (patch_porte_garage.py) « sol » : la hauteur du seuil if (PORTES && PORTES.barre(pv.lieu)) continue;
    const bp = new THREE.Box3().setFromPoints([versPage(w[0] - 14, w[1] - 14, sv + 20), versPage(w[2] + 14, w[3] + 14, sv + 96)]);
    // Ajout local du relecteur : de TOUT PRES (l oeil deja dans ce volume elargi), « intersectBox » rend le point de SORTIE, derriere la porte, et le clic etait perdu. On vise alors le volume du seuil lui-meme, sans les 14 po.
    const bq = bp.containsPoint(o) ? new THREE.Box3().setFromPoints([versPage(w[0], w[1], sv + 20), versPage(w[2], w[3], sv + 96)]) : bp, pt2 = bq.containsPoint(o) ? null : viseur.ray.intersectBox(bq, new THREE.Vector3());
    if (!pt2) continue; const dp = pt2.distanceTo(o);
    // Ajout local du relecteur (2026-12-21) : LE CLIC VISE-T-IL VRAIMENT CETTE PORTE ? Oui si ce qu on voit est contre elle (a 14 po de son seuil), ou si le regard passe par son ouverture (la ligne du
    // milieu du seuil, dans sa longueur). S il n effleure que le coin du volume elargi et voit plus loin le plancher de la piece, ou le jour d une autre fenetre, ce n est pas elle (du nord de la table, on sortait par P107).
    if (!h || h.distance > dp) { const g = h ? h.point : v.clone().multiplyScalar(100).add(o), X = g.x / PO, Y = -g.z / PO, ax = o.x / PO, ay = -o.z / PO, debout = w[3] - w[1] > w[2] - w[0], c0 = debout ? (w[0] + w[2]) / 2 : (w[1] + w[3]) / 2, a0 = debout ? ax : ay, b0 = debout ? X : Y;
      const t0 = (c0 - a0) / (b0 - a0), e0 = debout ? ay + (Y - ay) * t0 : ax + (X - ax) * t0, contre = X >= w[0] - 14 && X <= w[2] + 14 && Y >= w[1] - 14 && Y <= w[3] + 14;
      if (!contre && !((a0 - c0) * (b0 - c0) < 0 && e0 >= (debout ? w[1] : w[0]) - 14 && e0 <= (debout ? w[3] : w[2]) + 14)) continue; }
    let vue2 = !h || h.distance > dp - 0.3;
    if (!vue2) {          // la collision barre : et ce qu'on VOIT ? (un seul regard dans la geometrie affichee, coupes de la decoupe respectees)
      const cibles = []; scene.traverseVisible((m) => { if (m.isMesh && m.visible && m.name !== 'voile' && m.name !== 'dehors_lointain' && m.name !== 'fond_sol' && m.name !== 'lit_du_plancher' && !(m.material && m.material.transparent)) cibles.push(m); });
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
// (portes) la main au survol d une porte ; « E » ou « Entree » : la porte devant soi, a moins de trois metres
const survol = new THREE.Raycaster(); let survolT = 0;
function viserPorte(x, y, loin) { if (!PORTES || !pret || !bvh) return null; survol.setFromCamera(new THREE.Vector2(x, y), cam); const r = PORTES.toucher(survol.ray); if (!r || r.distance > loin) return null; const h = bvh.raycastFirst(survol.ray, THREE.DoubleSide); return h && h.distance < r.distance - 0.05 ? null : r; }
toile.addEventListener('pointermove', (e) => { if (!PORTES || doigts.size || e.pointerType !== 'mouse' || e.timeStamp - survolT < 70) return; survolT = e.timeStamp; const r = toile.getBoundingClientRect(); toile.classList.toggle('porte', !!viserPorte((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2, 60)); });
window.addEventListener('keydown', (e) => { if (e.repeat || (e.code !== 'KeyE' && e.code !== 'Enter') || (e.target && e.target.tagName === 'BUTTON')) return; for (const [x, y] of [[0, 0], [0, -0.35], [-0.35, 0], [0.35, 0]]) { const r = viserPorte(x, y, 3); if (r) { PORTES.basculer(r.porte); e.preventDefault(); return; } } });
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
// (blocs) D UNE PIECE A L AUTRE DU BLOC, RIEN NE SE RECHARGE. A pied : la meme place, le meme regard, la marche continue, et l image d avant s efface en un quart de seconde par-dessus la
// neuve (les deux pieces sont cuites a part : sans cela, un mur changerait d un ton d un coup). Par le menu : le voile, comme pour un lieu de la meme piece.
function changer(espace, lieu) {
  if (lieu === null) { let c = null;
    try { dessinerTout(); c = document.createElement('canvas'); c.width = toile.width; c.height = toile.height; c.getContext('2d').drawImage(toile, 0, 0); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;opacity:1;transition:opacity .25s linear'; toile.after(c); } catch (e) { c = null; }
    installer(espace); if (c) { const d = c; requestAnimationFrame(() => requestAnimationFrame(() => { d.style.opacity = '0'; })); setTimeout(() => d.remove(), 500); } return; }
  enPassage = true; $('voile').classList.add('noir'); setTimeout(() => { if (but) finir('interrompu'); installer(espace); aller(typeof lieu === 'number' ? M.lieux[Math.min(lieu, M.lieux.length - 1)] : lieuDit(lieu), false);
    if (adapt.active) { adapt.pose = adapt.but = poseVoulue(); U.poseDev.value = Math.pow(2, adapt.pose); U.blancLocal.value.copy(loc.butBlanc); } poserEspaces(1); enPassage = false; requestAnimationFrame(() => $('voile').classList.remove('noir')); }, 380);
}
function passer(espace, lieu) {
  if (enPassage || !pret) return; if (BLOC && BLOC.includes(espace)) { if (PIECES[espace]) changer(espace, lieu); else attendre(espace, lieu); return; } enPassage = true; const va = lieu === null && but ? (but.x / PO).toFixed(1) + ',' + (-but.z / PO).toFixed(1) : null; if (but) finir('interrompu');
  const q = new URLSearchParams(location.search); q.set('espace', espace); for (const k of ['pos', 'cible', 'f', 'lieu', 'parcours', 'pose', 'va']) q.delete(k); if (va) q.set('va', va);          // (« va » : la destination du clic, reprise a l arrivee)
  if (PORTES) { const a = PORTES.adresse(); if (a) q.set('portes', a); else q.delete('portes'); }          // (portes) ce qui est ouvert le reste
  if (lieu !== null) q.set('lieu', String(lieu));
  else { const x = vue.pos.x / PO, y = -vue.pos.z / PO, z = vue.pos.y / PO, ch = Math.cos(vue.site);
    q.set('pos', [x.toFixed(1), y.toFixed(1), z.toFixed(1)].join(',')); q.set('cible', [(x + 100 * Math.sin(vue.cap) * ch).toFixed(1), (y + 100 * Math.cos(vue.cap) * ch).toFixed(1), (z + 100 * Math.sin(vue.site)).toFixed(1)].join(',')); }
  laisserVue(); $('voile').classList.add('noir'); setTimeout(() => location.replace(location.pathname + '?' + q.toString()), 380);
}
// Un voisin qui est une autre page (le dehors a pied, dossier frere dans la page publiee) : l'adresse RELATIVE vient du manifeste
// (pages_voisines : nom, page, espace, lieu, seuil) ; on y arrive a l'espace et au lieu dits. La variante legere suit si elle etait demandee.
// (programme) la derniere image de cette page reste, assombrie, derriere l'attente de la suivante (index.html la reprend) ; rien n'est garde apres
function laisserVue() { try { dessinerTout(); const k = Math.min(1, 960 / toile.width), c = document.createElement('canvas'); c.width = Math.round(toile.width * k); c.height = Math.round(toile.height * k); c.getContext('2d').drawImage(toile, 0, 0, c.width, c.height); sessionStorage.setItem('visite_vue', JSON.stringify([Date.now(), c.toDataURL('image/jpeg', 0.7)])); } catch (e) { /* rien : l'attente sera unie */ } }
function sortir(v) {
  if (enPassage || !pret || !v.page) return; if (v.page === 'index.html' && BLOC && BLOC.includes(v.espace)) { passer(v.espace, v.lieu === undefined || v.lieu === null ? 0 : v.lieu); return; } enPassage = true; if (but) finir('interrompu');
  const q = new URLSearchParams(); if (v.espace) q.set('espace', v.espace); if (v.lieu !== undefined && v.lieu !== null) q.set('lieu', String(v.lieu)); if (Q.has('leger')) q.set('leger', Q.get('leger'));
  const u = new URL(v.page, location.href); const s2 = q.toString(); laisserVue();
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
  const z = M.sol + YEUX / PO, faire = () => { if (but) finir('interrompu'); viser([lieu.pos[0], lieu.pos[1], z], [lieu.cible[0], lieu.cible[1], lieu.cible.length > 2 ? lieu.cible[2] : z], null); };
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
// (la pose de chaque espace charge : « poses » du manifeste de la piece ou l'on est, sinon celle de la piece)
function poserEspaces(k) { let bouge = false; for (const X of ESPACES) if (X.poseU) { const q = M.poses && M.poses[X.espace], v = Q.has('pose') ? Number(Q.get('pose')) : q !== undefined && q !== null ? q : M.etalon && adapt.active ? adapt.haut : Math.log2(U.poseDev.value); if (X.poseA === undefined || k >= 1 || Math.abs(v - X.poseA) < 0.003) X.poseA = v; else { X.poseA += (v - X.poseA) * k; bouge = true; } X.poseU.value = Math.pow(2, X.poseA); } if (bouge) sale = true; }
const adapt = { active: false, pose: 0, but: 0, haut: 0, bas: 0, f0: 0.03, f1: 0.2, part: 0, t: 0 };
// (blocs) les deux petits rendus de mesure, et leur lecture : tout de suite (la premiere image, un lieu du menu), ou SANS ATTENDRE LA CARTE (en marchant, et pendant que les pieces voisines se
// chargent : la lecture ordinaire attend la fin de tout ce que la carte a a faire, jusqu a 0,3 s d image figee)
const cibleMasque2 = cibleMasque.clone(), tamponMasque2 = new Uint8Array(64 * 36 * 4); let mesure = false;
function dessinerTout() { if (MIROIRS) MIROIRS.avant(scene, cam); rendu.render(scene, cam); }          // (les reflets d abord)
function masquer(k, cible) { const fond = scene.background; voileVitres.visible = false; U.masque.value = k; scene.background = null; rendu.setRenderTarget(cible); rendu.setClearColor(0x000000, k === 1 ? 1 : 0); rendu.clear(); rendu.render(scene, cam);
  rendu.setRenderTarget(null); rendu.setClearColor(0x000000, 1); U.masque.value = 0; scene.background = fond; voileVitres.visible = true; }
const partDe = (T) => { let n = 0; for (let i = 0; i < T.length; i += 4) n += T[i]; return n / (255 * 64 * 36); };
function partDehors() { masquer(1, cibleMasque); rendu.readRenderTargetPixels(cibleMasque, 0, 0, 64, 36, tamponMasque); return partDe(tamponMasque); }
function debrancher() { const g = rendu.getContext(); g.bindBuffer(g.PIXEL_PACK_BUFFER, null); }          // la lecture qui attend laisse son tampon branche : une lecture immediate lirait dans le vide (outils/patch_lecture.py)
function mesurer() { mesure = true; const local = !Q.get('sanslocal') && !M.etalon, S = M; masquer(1, cibleMasque2); if (local) masquer(2, cibleMasque);
  Promise.all([rendu.readRenderTargetPixelsAsync(cibleMasque2, 0, 0, 64, 36, tamponMasque2), local ? rendu.readRenderTargetPixelsAsync(cibleMasque, 0, 0, 64, 36, tamponMasque) : null, debrancher()])
    .then(() => { if (M !== S) return; adapt.part = partDe(tamponMasque2); if (local) jugerLumiere(); adapt.but = poseDite(); }).catch(() => { /* la mesure suivante le refera */ }).then(() => { mesure = false; }); }
// L'ADAPTATION A LA PIECE (mot du relecteur 43) : dans une piece sans grande fenetre, eclairee par ses seuls encastres (3000 K), la page developpee comme
// la cuisine sortait sombre et beige. Comme l'oeil : la pose monte dans une piece sombre, et le blanc suit EN PARTIE la couleur de la lumiere qui domine
// dans le regard. La mesure est prise sur la LUMIERE CUITE visible (masque 2), pas sur l'image : la couleur des surfaces ne la fausse pas. Elle ne joue
// que sous un seuil de lumiere (LOC.y0) : dans les pieces de jour (cuisine, aire ouverte, salle de jeux, cage de l'escalier) rien ne change.
// Mesure du 20 dec. (lumiere cuite moyenne du regard) : entree 0,10 a 0,13, couleur (1,28 ; 1 ; 0,68) ; cage 1,16 ; cuisine 0,96 ; salon 1,13 ; salle a diner 3,2 ; salle de jeux 1,48.
const LOC = { y0: 0.5, y1: 0.12, stopsMax: 1.5, part: 0.6, blancPart: 0.65, ref: [1.03, 1.0, 0.93], gMin: 0.72, gMax: 1.30 };
const loc = { y: 1, rvb: [1, 1, 1], n: 0, stops: 0, blanc: new THREE.Vector3(1, 1, 1), butStops: 0, butBlanc: new THREE.Vector3(1, 1, 1) };
function lumiereVue() { masquer(2, cibleMasque); rendu.readRenderTargetPixels(cibleMasque, 0, 0, 64, 36, tamponMasque); jugerLumiere(); }
function jugerLumiere() {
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
function poseVoulue() { adapt.part = partDehors(); if (M.etalon) { loc.butStops = 0; loc.butBlanc.set(1, 1, 1); } else if (!Q.get('sanslocal')) lumiereVue(); return poseDite(); }
function poseDite() { const x = Math.min(1, Math.max(0, (adapt.part - adapt.f0) / (adapt.f1 - adapt.f0))); return adapt.haut + (adapt.bas - adapt.haut) * x * x * (3 - 2 * x) + loc.butStops; }
function adapter(t, dt) {
  poserEspaces(1 - Math.exp(-dt / 1.0));
  if (!adapt.active) return;
  if (t - adapt.t > 250 && !mesure) { adapt.t = t; const s0 = sale; poser(); if (IMG && IMG.repos()) sale = s0; mesurer(); }
  const e = adapt.but - adapt.pose, eb = loc.butBlanc.distanceTo(U.blancLocal.value); if (Math.abs(e) < 0.004 && eb < 0.003) return;
  const k = 1 - Math.exp(-dt / 1.0); adapt.pose += e * k; U.poseDev.value = Math.pow(2, adapt.pose); U.blancLocal.value.lerp(loc.butBlanc, k); sale = true;
}

let avant = performance.now();
// (programme) quand le visiteur a-t-il bouge (son regard, ses pas, un toucher, une porte) ? Au repos, la carte compresse plus vite (compresse.js)
let remue = 0, repereVue = 0; const bouge = () => { remue = performance.now(); }; for (const n of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(n, bouge, { passive: true, capture: true });
function boucle(t) {
  requestAnimationFrame(boucle); { const k = vue.pos.x * 7.13 + vue.pos.y * 3.31 + vue.pos.z * 5.77 + vue.cap * 11.3 + vue.site * 13.9; if (k !== repereVue || but || touches.size) { repereVue = k; bouge(); } }
  const dt = Math.min(0.1, (t - avant) / 1000) * vite; avant = t;
  if (PORTES && pret) PORTES.avancer(dt, vue.pos, (p) => { AVANT_PORTE.copy(p); pousser(p); sortirDesPortes(p); if (!horsDesMurs(AVANT_PORTE, p)) p.copy(AVANT_PORTE); });
  const n = Math.max(1, Math.round(vite)); for (let i = 0; i < n; i++) avancer(dt / n);
  adapter(t, Math.min(0.1, dt / vite));
  if (!sale) return; sale = false;
  poser(); if (choisirLointain) choisirLointain(); sale = false; dessinerTout();
}
// TOUT echec du premier temps (un fichier qui ne vient pas apres deux essais, un decodage qui echoue, une promesse rejetee que rien n'attendait) arrive
// ici : la page se recharge d'elle-meme UNE fois, puis ecrit son mot avec un lien pour recharger. Jamais un « Chargement… » sans fin (mot 45).
let echoue = false;
function echec(e) {
  if (pret || echoue) return; echoue = true; console.error(e);
  let deja = 0; try { deja = Number(sessionStorage.getItem('visite_echec') || 0); sessionStorage.setItem('visite_echec', String(deja + 1)); } catch (e2) { deja = 1; }
  if (deja < 1) { $('etat').textContent = 'Nouvel essai…'; auRetour(600).then(() => location.reload()); return; }
  const m = (e && e.message) ? e.message : String(e); $('etat').textContent = 'La visite ne peut pas se charger : ' + m + '. ';
  const a = document.createElement('a'); a.href = location.href; a.textContent = 'Recharger la page'; a.style.color = '#fff'; a.addEventListener('click', (ev) => { ev.preventDefault(); try { sessionStorage.removeItem('visite_echec'); } catch (e2) { /* rien */ } location.reload(); }); $('etat').appendChild(a);
}
window.addEventListener('unhandledrejection', (ev) => { if (!pret) echec(ev.reason); });
demarrer().then(() => { try { sessionStorage.removeItem('visite_echec'); } catch (e) { /* rien */ } }, echec);

// compresse.js (2026-12-21) : garder les images COMPRESSEES dans la carte graphique, encodees par la carte elle-meme a l'arrivee de chacune.
// La couleur en BC7 (mode 6 : une droite de 16 teintes par bloc de 4 x 4), la lumiere en BC6H non signe (une region : modes 11 a 14) : un octet par
// point, au lieu de 4 et de 8. Les fichiers telecharges ne changent pas.
//
//   const COMP = await preparer(rendu);          // null si la carte ne sait pas, ou si la preuve echoue ; jamais une exception
//   TOUT DE SUITE : une texture prete a brancher, ou null (taille non multiple de 4, contexte perdu : la page garde l'ordinaire). L'ImageBitmap peut etre ferme au retour.
//     COMP.couleur(imageBitmap, { srgb, mips, anisotropie, repeteX })          COMP.lumiere({ l, h, donnees })          // donnees : Uint16Array RGBA, demi-flottants
//   EN DOUCEUR : les memes, mais une PROMESSE (de la texture, ou de null), pour les images qui arrivent pendant la visite : aucun appel ne retient la page plus de quelques
//   millisecondes. L'ImageBitmap (ou le tableau) doit rester ouvert jusque-la.
//     await COMP.couleurDouce(imageBitmap, { ... })                             await COMP.lumiereDouce({ l, h, donnees })
//   COMP.fini() : une promesse, tenue quand la file est vide ; COMP.souffle(mo) : quand les originaux en attente occupent moins de « mo ».
//
// COMMENT. L'original part a la carte comme three.js l'aurait envoye, mips compris. Puis, par tranches de quelques millisecondes, un programme encode un bloc par pixel dans une cible
// RGBA32UI, « readPixels » vers un tampon de la carte, « compressedTexSubImage2D » depuis ce tampon (rien ne passe par la page). A la fin un temoin compare mille points de l'original et
// de la compressee : s'ils s'accordent, la compressee sert et l'original est jete ; sinon l'original reste. Jamais une image fausse, jamais une image a moitie faite : la forme immediate
// montre l'original tant que la compressee n'est pas prete (la meme THREE.Texture change alors de contenu), la forme douce ne rend la texture que finie.
import * as THREE from './lib/three.module.js';

const LARGE = 1024, RANGEES = 128;          // une tranche : 1024 x 128 blocs au plus, donc 2 millions de points
const BANDE = 4 * 1048576;          // l'original part par bandes de 4 Mo dans la forme douce : 3 ou 4 ms du fil principal chacune (50 a 110 ms d'un seul coup)
const PATIENCE = 12000;          // ms : au-dela, la page n'attend plus les programmes et garde ses textures ordinaires
const RESERVE = 256 * 1048576;          // ce que les originaux en attente peuvent occuper ; au-dela, le plus ancien est fini sur-le-champ
const ZERO = new Uint32Array(4);
const TEMOIN = [64, 16];          // les points compares avant de jeter l'original

// ------------------------------------------------------------------------------------------------ les programmes
const SOMMETS = `#version 300 es
void main() { gl_Position = vec4( vec2( ( gl_VertexID << 1 ) & 2, gl_VertexID & 2 ) * 2.0 - 1.0, 0.0, 1.0 ); }`;

const TETE = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D source;
`;

// ce que les deux encodeurs ont en commun : le bloc du pixel, les poids des 16 indices, l'ecriture des indices
const COMMUN = TETE + `
uniform ivec4 seg;          // le rang, dans son niveau, du premier bloc de la cible ; le nombre de blocs du niveau ; le niveau ; sa largeur en blocs
uniform int large;          // la largeur de la cible
uniform bool recoder;          // la lecture d'une texture SRGB8 rend du lineaire : on revient aux codes
out uvec4 sortie;
const vec4 UN = vec4( 1.0 );
vec4 R[ 4 ], V[ 4 ], B[ 4 ], T[ 4 ], I[ 4 ];          // les 16 points, une rangee par vec4 ; leur place sur l'axe ; leur indice
ivec2 blocDuPixel() { int n = seg.x + int( gl_FragCoord.y ) * large + int( gl_FragCoord.x ); if ( n < 0 || n >= seg.y ) discard; return ivec2( n % seg.w, n / seg.w ) * 4; }
vec4 poidsDe( vec4 q ) { return floor( ( 64.0 * q + 7.5 ) / 15.0 ) / 64.0; }          // 0 4 9 13 17 21 26 30 34 38 43 47 51 55 60 64, sur 64
void etaler( float s, float t0, float t1 ) { for ( int y = 0; y < 4; y ++ ) I[ y ] = clamp( floor( s + ( 15.0 - 2.0 * s ) * ( T[ y ] - t0 ) / ( t1 - t0 ) + 0.5 ), 0.0, 15.0 ); }
uvec2 motsDesIndices() { uvec4 a = uvec4( I[ 0 ] + 0.5 ), b = uvec4( I[ 1 ] + 0.5 ), c = uvec4( I[ 2 ] + 0.5 ), d = uvec4( I[ 3 ] + 0.5 );
  return uvec2( ( a.x << 1 ) | ( a.y << 4 ) | ( a.z << 8 ) | ( a.w << 12 ) | ( b.x << 16 ) | ( b.y << 20 ) | ( b.z << 24 ) | ( b.w << 28 ),
    c.x | ( c.y << 4 ) | ( c.z << 8 ) | ( c.w << 12 ) | ( d.x << 16 ) | ( d.y << 20 ) | ( d.z << 24 ) | ( d.w << 28 ) ); }
`;

// BC7, mode 6. Les extremites s'ecrivent sur 7 bits plus une parite commune aux quatre canaux. Le soin va aux aplats et aux degrades doux, la ou l'oeil verrait un carreau :
// (1) un aplat est rendu exactement ; (2) les extremites viennent des moindres carres, puis du meilleur point de la grille des entiers (pas d'un arrondi canal par canal) ;
// (3) on essaie aussi des droites plus longues que le bloc (les points tombent alors sur des indices du milieu, et l'arrondi du decodeur redonne souvent la teinte exacte) ;
// (4) entre deux essais, l'ecart MOYEN du bloc pese en plus : c'est lui qui fait un carreau, pas un ecart qui change de signe d'un point a l'autre.
const COULEUR = COMMUN + `
vec4 A[ 4 ];
vec4 lire( ivec2 p, ivec2 fin ) { vec4 t = texelFetch( source, min( p, fin ), seg.z );
  if ( recoder ) t.rgb = mix( 1.055 * pow( t.rgb, vec3( 1.0 / 2.4 ) ) - 0.055, t.rgb * 12.92, vec3( lessThanEqual( t.rgb, vec3( 0.0031308 ) ) ) );
  return floor( t * 255.0 + 0.5 ); }
float mesurer( vec4 e0, vec4 e1, float pa ) {          // l'ecart exact, tel que le decodeur arrondit ; les indices vont dans I
  vec4 d = e1 - e0, p = vec4( d.rgb, d.a * pa ), somme = vec4( 0.0 ); float n = dot( d, p ), inv = n > 0.0 ? 15.0 / n : 0.0, e = 0.0;
  for ( int y = 0; y < 4; y ++ ) {
    vec4 q = clamp( floor( ( ( R[ y ] - e0.r ) * p.r + ( V[ y ] - e0.g ) * p.g + ( B[ y ] - e0.b ) * p.b + ( A[ y ] - e0.a ) * p.a ) * inv + 0.5 ), 0.0, 15.0 ), w = poidsDe( q );
    vec4 r = floor( e0.r + w * d.r + 0.5 ) - R[ y ], v = floor( e0.g + w * d.g + 0.5 ) - V[ y ], b = floor( e0.b + w * d.b + 0.5 ) - B[ y ], a = ( floor( e0.a + w * d.a + 0.5 ) - A[ y ] ) * pa;
    e += dot( r, r ) + dot( v, v ) + dot( b, b ) + dot( a, a ); somme += vec4( dot( r, UN ), dot( v, UN ), dot( b, UN ), dot( a, UN ) ); I[ y ] = q; }
  return e + 0.125 * dot( somme, somme ); }
void main() {
  ivec2 o = blocDuPixel(), fin = textureSize( source, seg.z ) - 1; vec4 m = vec4( 0.0 );
  for ( int y = 0; y < 4; y ++ ) { vec4 a = lire( o + ivec2( 0, y ), fin ), b = lire( o + ivec2( 1, y ), fin ), c = lire( o + ivec2( 2, y ), fin ), d = lire( o + ivec2( 3, y ), fin );
    R[ y ] = vec4( a.r, b.r, c.r, d.r ); V[ y ] = vec4( a.g, b.g, c.g, d.g ); B[ y ] = vec4( a.b, b.b, c.b, d.b ); A[ y ] = vec4( a.a, b.a, c.a, d.a ); m += a + b + c + d; }
  m /= 16.0;
  float pa = m.a < 254.9 ? 1.0 : 0.0;          // un bloc opaque : son alpha (254 ou 255, selon la parite) ne guide pas le choix
  mat4 C = mat4( 0.0 );
  for ( int y = 0; y < 4; y ++ ) { vec4 r = R[ y ] - m.r, v = V[ y ] - m.g, b = B[ y ] - m.b, a = ( A[ y ] - m.a ) * pa; float rv = dot( r, v ), rb = dot( r, b ), ra = dot( r, a ), vb = dot( v, b ), va = dot( v, a ), ba = dot( b, a );
    C[ 0 ] += vec4( dot( r, r ), rv, rb, ra ); C[ 1 ] += vec4( rv, dot( v, v ), vb, va ); C[ 2 ] += vec4( rb, vb, dot( b, b ), ba ); C[ 3 ] += vec4( ra, va, ba, dot( a, a ) ); }
  vec4 E0, E1;
  if ( C[ 0 ].x + C[ 1 ].y + C[ 2 ].z + C[ 3 ].w < 0.01 ) {          // UN APLAT : de part et d'autre de la teinte quand la parite manque ; l'indice 7 la redonne exactement
    vec4 x = floor( m + 0.5 ); bool bas = min( min( x.r, x.g ), min( x.b, x.a ) ) < 0.5; float p = bas ? 0.0 : 1.0;          // (parite 1 : tout sauf 0 ; parite 0 : tout sauf 255)
    vec4 impair = abs( mod( x, 2.0 ) - p ); E0 = min( x + impair, vec4( 254.0 + p ) ); E1 = max( x - impair, vec4( p ) ); if ( pa < 0.5 ) { E0.a = 254.0 + p; E1.a = 254.0 + p; }
    for ( int y = 0; y < 4; y ++ ) I[ y ] = vec4( 7.0 );
  } else {
    vec4 x = C[ 0 ]; float g0 = C[ 0 ].x; if ( C[ 1 ].y > g0 ) { g0 = C[ 1 ].y; x = C[ 1 ]; } if ( C[ 2 ].z > g0 ) { g0 = C[ 2 ].z; x = C[ 2 ]; } if ( C[ 3 ].w > g0 ) x = C[ 3 ];
    for ( int k = 0; k < 8; k ++ ) { x = C * x; x /= max( max( abs( x.x ), abs( x.y ) ), max( abs( x.z ), abs( x.w ) ) ); }          // l'axe principal
    x = normalize( x ); float t0 = 1e9, t1 = - 1e9;
    for ( int y = 0; y < 4; y ++ ) { T[ y ] = ( R[ y ] - m.r ) * x.r + ( V[ y ] - m.g ) * x.g + ( B[ y ] - m.b ) * x.b + ( A[ y ] - m.a ) * x.a * pa; t0 = min( t0, min( min( T[ y ].x, T[ y ].y ), min( T[ y ].z, T[ y ].w ) ) ); t1 = max( t1, max( max( T[ y ].x, T[ y ].y ), max( T[ y ].z, T[ y ].w ) ) ); }
    float mieux = 1e12; E0 = vec4( 254.0 ); E1 = vec4( 254.0 );
    for ( int k = 0; k < 14; k ++ ) {
      if ( k == 0 || ( k > 2 && ( k & 1 ) == 1 ) ) etaler( k == 0 ? 0.0 : float( ( k - 1 ) / 2 ), t0, t1 );          // une droite de plus en plus longue : 0, puis 1 a 5 crans
      vec3 g = vec3( 0.0 ); vec4 x0 = vec4( 0.0 ), x1 = vec4( 0.0 );          // les moindres carres, les indices tenus
      for ( int y = 0; y < 4; y ++ ) { vec4 w = poidsDe( I[ y ] ), u = UN - w, r = R[ y ] - m.r, v = V[ y ] - m.g, b = B[ y ] - m.b, a = A[ y ] - m.a;
        g += vec3( dot( u, u ), dot( u, w ), dot( w, w ) ); x0 += vec4( dot( u, r ), dot( u, v ), dot( u, b ), dot( u, a ) ); x1 += vec4( dot( w, r ), dot( w, v ), dot( w, b ), dot( w, a ) ); }
      float det = g.x * g.z - g.y * g.y; if ( det < 0.02 ) continue;
      vec4 e0 = m + ( g.z * x0 - g.y * x1 ) / det, e1 = m + ( g.x * x1 - g.y * x0 ) / det, F0 = vec4( 0.0 ), F1 = vec4( 0.0 ); float cout = 1e12, pente = g.y / g.z;
      for ( int p = 0; p < 4; p ++ ) {          // les quatre parites ; pour chacune, le meilleur couple d'entiers de chaque canal
        float p0 = float( p & 1 ), p1 = float( p >> 1 ); vec4 base = 2.0 * floor( ( e0 - p0 ) * 0.5 ) + p0, c = vec4( 1e9 ), f0 = vec4( 0.0 ), f1 = vec4( 0.0 );
        for ( int j = - 1; j <= 2; j ++ ) {
          vec4 a = clamp( base + 2.0 * float( j ), p0, 254.0 + p0 ), da = a - e0, b = clamp( 2.0 * floor( ( e1 - da * pente - p1 ) * 0.5 + 0.5 ) + p1, p1, 254.0 + p1 ), db = b - e1;
          vec4 q = g.x * da * da + 2.0 * g.y * da * db + g.z * db * db; bvec4 s = lessThan( q, c ); c = mix( c, q, s ); f0 = mix( f0, a, s ); f1 = mix( f1, b, s ); }
        float q = c.r + c.g + c.b + c.a * pa; if ( q < cout ) { cout = q; F0 = f0; F1 = f1; if ( pa < 0.5 ) { F0.a = 254.0 + p0; F1.a = 254.0 + p1; } } }
      float e = mesurer( F0, F1, pa ); if ( e < mieux ) { mieux = e; E0 = F0; E1 = F1; }
      if ( mieux < 0.5 || ( k >= 2 && t1 - t0 > 48.0 ) ) break; }          // exact ; ou un bloc contraste, ou une droite plus longue ne sert a rien
    mesurer( E0, E1, pa );
  }
  if ( I[ 0 ].x > 7.5 ) { vec4 t = E0; E0 = E1; E1 = t; for ( int y = 0; y < 4; y ++ ) I[ y ] = 15.0 - I[ y ]; }          // le premier indice n'a que trois bits
  uvec4 a = uvec4( E0 + 0.5 ), b = uvec4( E1 + 0.5 ), a7 = a >> 1u, b7 = b >> 1u; uvec2 q = motsDesIndices();
  sortie = uvec4( 0x40u | ( a7.r << 7 ) | ( b7.r << 14 ) | ( a7.g << 21 ) | ( b7.g << 28 ), ( b7.g >> 4 ) | ( a7.b << 3 ) | ( b7.b << 10 ) | ( a7.a << 17 ) | ( b7.a << 24 ) | ( ( a.r & 1u ) << 31 ), ( b.r & 1u ) | q.x, q.y );
}`;

// BC6H non signe, une region. Le travail se fait dans l'echelle du decodeur (« u », de 0 a 65535, proportionnelle aux bits du demi-flottant : presque un logarithme), donc en ecart relatif.
// Le mode 11 (10 bits par extremite) a un pas de 1,5 a 3 % : trop gros pour un mur eclaire doucement. Quand les deux extremites sont proches, les modes 12, 13 et 14 les ecrivent
// sur 11, 12 et 16 bits (la seconde en difference) : le pas tombe a 1,5, 0,75 et 0,05 %. Chaque bloc prend le plus fin qui le contient.
const LUMIERE = COMMUN + `
vec4 K[ 4 ];          // le poids d'un point : une ombre presque noire ne commande pas a un point eclaire du meme bloc
const vec4 PAS = vec4( 1.0, 16.0, 32.0, 64.0 ), MAXI = vec4( 65535.0, 4095.0, 2047.0, 1023.0 ), ECART = vec4( 7.0, 127.0, 255.0, 1023.0 ), DEMI = vec4( 0.0, 0.5, 0.5, 0.5 );
vec4 lire( ivec2 p, ivec2 fin ) { vec3 c = clamp( texelFetch( source, min( p, fin ), seg.z ).rgb, 0.0, 65504.0 ); uint a = packHalf2x16( c.rg ), b = packHalf2x16( vec2( c.b, 0.0 ) );
  float l = max( c.r, max( c.g, c.b ) ), k = l / ( l + 0.02 ); return vec4( ( vec3( a & 0xffffu, a >> 16, b & 0xffffu ) * 64.0 + 32.0 ) / 31.0, k * k + 0.002 ); }
vec3 valeur( vec3 c, float pas, float maxi, float demi ) { return mix( ( c + demi ) * pas, vec3( 0.0 ), vec3( lessThan( c, vec3( 0.5 ) ) ) ); }
float mesurer( vec3 e0, vec3 e1 ) {
  vec3 d = e1 - e0, somme = vec3( 0.0 ); float n = dot( d, d ), inv = n > 0.0 ? 15.0 / n : 0.0, e = 0.0;
  for ( int y = 0; y < 4; y ++ ) {
    vec4 q = clamp( floor( ( ( R[ y ] - e0.r ) * d.r + ( V[ y ] - e0.g ) * d.g + ( B[ y ] - e0.b ) * d.b ) * inv + 0.5 ), 0.0, 15.0 ), w = poidsDe( q );
    vec4 r = e0.r + w * d.r - R[ y ], v = e0.g + w * d.g - V[ y ], b = e0.b + w * d.b - B[ y ];
    e += dot( K[ y ], r * r + v * v + b * b ); somme += vec3( dot( K[ y ], r ), dot( K[ y ], v ), dot( K[ y ], b ) ); I[ y ] = q; }
  return e + 0.125 * dot( somme, somme ); }
void main() {
  ivec2 o = blocDuPixel(), fin = textureSize( source, seg.z ) - 1; vec3 m = vec3( 0.0 ); float mk = 0.0;
  for ( int y = 0; y < 4; y ++ ) { vec4 a = lire( o + ivec2( 0, y ), fin ), b = lire( o + ivec2( 1, y ), fin ), c = lire( o + ivec2( 2, y ), fin ), d = lire( o + ivec2( 3, y ), fin );
    R[ y ] = vec4( a.r, b.r, c.r, d.r ); V[ y ] = vec4( a.g, b.g, c.g, d.g ); B[ y ] = vec4( a.b, b.b, c.b, d.b ); K[ y ] = vec4( a.a, b.a, c.a, d.a );
    m += a.rgb * a.a + b.rgb * b.a + c.rgb * c.a + d.rgb * d.a; mk += dot( K[ y ], UN ); }
  m /= mk; mat3 C = mat3( 0.0 );
  for ( int y = 0; y < 4; y ++ ) { vec4 r = R[ y ] - m.r, v = V[ y ] - m.g, b = B[ y ] - m.b, k = K[ y ]; float rv = dot( k * r, v ), rb = dot( k * r, b ), vb = dot( k * v, b );
    C[ 0 ] += vec3( dot( k * r, r ), rv, rb ); C[ 1 ] += vec3( rv, dot( k * v, v ), vb ); C[ 2 ] += vec3( rb, vb, dot( k * b, b ) ); }
  vec3 E0 = floor( m + 0.5 ), E1 = E0; int mode = 0;          // UN APLAT : 16 bits, tous les points sur la premiere extremite
  for ( int y = 0; y < 4; y ++ ) I[ y ] = vec4( 0.0 );
  if ( C[ 0 ].x + C[ 1 ].y + C[ 2 ].z > 0.5 * mk ) {
    vec3 x = C[ 0 ]; float g0 = C[ 0 ].x; if ( C[ 1 ].y > g0 ) { g0 = C[ 1 ].y; x = C[ 1 ]; } if ( C[ 2 ].z > g0 ) x = C[ 2 ];
    for ( int k = 0; k < 8; k ++ ) { x = C * x; x /= max( abs( x.x ), max( abs( x.y ), abs( x.z ) ) ); }
    x = normalize( x ); float t0 = 1e9, t1 = - 1e9;
    for ( int y = 0; y < 4; y ++ ) { T[ y ] = ( R[ y ] - m.r ) * x.r + ( V[ y ] - m.g ) * x.g + ( B[ y ] - m.b ) * x.b; t0 = min( t0, min( min( T[ y ].x, T[ y ].y ), min( T[ y ].z, T[ y ].w ) ) ); t1 = max( t1, max( max( T[ y ].x, T[ y ].y ), max( T[ y ].z, T[ y ].w ) ) ); }
    float mieux = 1e30;
    for ( int k = 0; k < 8; k ++ ) {
      if ( k == 0 || k == 3 || k == 5 ) etaler( float( k ) * 0.5, t0, t1 );
      vec3 g = vec3( 0.0 ), x0 = vec3( 0.0 ), x1 = vec3( 0.0 );
      for ( int y = 0; y < 4; y ++ ) { vec4 w = poidsDe( I[ y ] ), u = UN - w, r = R[ y ] - m.r, v = V[ y ] - m.g, b = B[ y ] - m.b, ku = K[ y ] * u, kw = K[ y ] * w;
        g += vec3( dot( ku, u ), dot( ku, w ), dot( kw, w ) ); x0 += vec3( dot( ku, r ), dot( ku, v ), dot( ku, b ) ); x1 += vec3( dot( kw, r ), dot( kw, v ), dot( kw, b ) ); }
      float det = g.x * g.z - g.y * g.y; if ( det < 0.001 * mk * mk / 256.0 || g.z < 1e-6 ) continue;
      vec3 e0 = clamp( m + ( g.z * x0 - g.y * x1 ) / det, 0.0, 65535.0 ), e1 = clamp( m + ( g.x * x1 - g.y * x0 ) / det, 0.0, 65535.0 ), F0 = vec3( 0.0 ), F1 = vec3( 0.0 ); float cout = 1e30, pente = g.y / g.z; int fm = 3;
      for ( int p = 0; p < 4; p ++ ) {          // du plus fin au plus large ; dans chacun, le meilleur couple de chaque canal, la difference bornee
        float pas = PAS[ p ], maxi = MAXI[ p ], ec = ECART[ p ], demi = DEMI[ p ]; vec3 base = floor( e0 / pas - demi + 0.5 ), c = vec3( 1e30 ), f0 = vec3( 0.0 ), f1 = vec3( 0.0 );
        for ( int j = - 1; j <= 1; j ++ ) {
          vec3 a = clamp( base + float( j ), 0.0, maxi ), da = ( a + demi ) * pas - e0, b = clamp( floor( ( e1 - da * pente ) / pas - demi + 0.5 ), max( a - ec, 0.0 ), min( a + ec, maxi ) ), db = ( b + demi ) * pas - e1;
          vec3 q = g.x * da * da + 2.0 * g.y * da * db + g.z * db * db; bvec3 s = lessThan( q, c ); c = mix( c, q, s ); f0 = mix( f0, a, s ); f1 = mix( f1, b, s ); }
        float q = c.r + c.g + c.b; if ( q < cout ) { cout = q; F0 = f0; F1 = f1; fm = p; } }
      float e = mesurer( valeur( F0, PAS[ fm ], MAXI[ fm ], DEMI[ fm ] ), valeur( F1, PAS[ fm ], MAXI[ fm ], DEMI[ fm ] ) );
      if ( e < mieux ) { mieux = e; E0 = F0; E1 = F1; mode = fm; }
      if ( k >= 2 && t1 - t0 > 2000.0 ) break; }
    mesurer( valeur( E0, PAS[ mode ], MAXI[ mode ], DEMI[ mode ] ), valeur( E1, PAS[ mode ], MAXI[ mode ], DEMI[ mode ] ) );
  }
  if ( I[ 0 ].x > 7.5 ) { vec3 t = E0; E0 = E1; E1 = t; for ( int y = 0; y < 4; y ++ ) I[ y ] = 15.0 - I[ y ]; }
  uvec3 a = uvec3( E0 + 0.5 ), b = uvec3( E1 + 0.5 ), d = b - a, bas = a & 1023u, h; uint m5; uvec2 q = motsDesIndices();          // (d : la difference, en complement a deux)
  if ( mode == 3 ) { m5 = 3u; h = b; }
  else if ( mode == 2 ) { m5 = 7u; h = ( d & 511u ) | ( ( ( a >> 10u ) & 1u ) << 9u ); }
  else if ( mode == 1 ) { m5 = 11u; h = ( d & 255u ) | ( ( ( a >> 11u ) & 1u ) << 8u ) | ( ( ( a >> 10u ) & 1u ) << 9u ); }
  else { m5 = 15u; h = ( d & 15u ) | ( ( ( a >> 15u ) & 1u ) << 4u ) | ( ( ( a >> 14u ) & 1u ) << 5u ) | ( ( ( a >> 13u ) & 1u ) << 6u ) | ( ( ( a >> 12u ) & 1u ) << 7u ) | ( ( ( a >> 11u ) & 1u ) << 8u ) | ( ( ( a >> 10u ) & 1u ) << 9u ); }
  sortie = uvec4( m5 | ( bas.r << 5 ) | ( bas.g << 15 ) | ( bas.b << 25 ), ( bas.b >> 7 ) | ( h.r << 3 ) | ( h.g << 13 ) | ( h.b << 23 ), ( h.b >> 9 ) | q.x, q.y );
}`;

// le temoin : des points repartis sur tous les niveaux, lus dans l'original et dans la compressee ; l'ecart, en niveaux sur 255 (la couleur) ou en relatif (la lumiere)
const COMPARER = TETE + `
uniform sampler2D serree; uniform ivec3 forme;          // la largeur du temoin, le nombre de niveaux, le genre (0 : des codes ; 1 : du lineaire a recoder ; 2 : la lumiere)
out uvec4 sortie;
vec3 coder( vec3 c ) { return forme.z == 1 ? mix( 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, c * 12.92, vec3( lessThanEqual( c, vec3( 0.0031308 ) ) ) ) : c; }
void main() {
  int j = int( gl_FragCoord.y ) * forme.x + int( gl_FragCoord.x ), k = j % 3 == 0 ? ( j / 3 ) % forme.y : 0; ivec2 t = textureSize( source, k );
  ivec2 p = min( ivec2( fract( vec2( 0.5 ) + float( j ) * vec2( 0.7548776662, 0.5698402910 ) ) * vec2( t ) ), t - 1 ); vec3 a = max( texelFetch( source, p, k ).rgb, 0.0 ), b = texelFetch( serree, p, k ).rgb;
  vec3 d = forme.z == 2 ? abs( a - b ) / ( a + 0.05 ) : abs( coder( a ) - coder( b ) ) * 255.0; sortie = uvec4( floatBitsToUint( max( d.r, max( d.g, d.b ) ) ), a.r + a.g + a.b > 0.0 ? 1u : 0u, 0u, 0u );
}`;

// relire une texture telle qu'une matiere la verrait (pour la preuve du depart)
const RELIRE = TETE + `
uniform int niveau; out uvec4 sortie;
void main() { sortie = floatBitsToUint( texelFetch( source, ivec2( gl_FragCoord.xy ), niveau ) ); }`;

// ------------------------------------------------------------------------------------------------ une image qui ne vit plus que dans la carte
class Serree extends THREE.Texture { set needsUpdate( v ) { /* rien a renvoyer : la page n'a plus l'image */ } }

const dormir = (ms) => new Promise((f) => setTimeout(f, ms));
const enCode = (x) => 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055), enLineaire = (c) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };

export async function preparer(rendu) {
  const t0 = performance.now(), non = (raison) => { console.log('compresse : non (' + raison + ') ; les textures ordinaires'); return null; };
  let A = null;
  try {
    const gl = rendu.getContext();
    if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return non('pas de WebGL2');
    if (gl.isContextLost()) return non('le contexte est perdu');
    const ext = gl.getExtension('EXT_texture_compression_bptc'); if (!ext) return non('la carte ne connait pas BC7 et BC6H');
    A = atelier(rendu, gl, ext); await A.compiler(); const t1 = performance.now(), faute = await A.prouver();
    if (faute) { A.fermer(); return non('la preuve echoue : ' + faute); }
    console.log('compresse : oui (programmes ' + (t1 - t0).toFixed(0) + ' ms, preuve ' + (performance.now() - t1).toFixed(0) + ' ms)'); return A.dehors;
  } catch (e) { try { if (A) A.fermer(); } catch (e2) { /* rien de plus a rendre */ } return non(String((e && e.message) || e)); }
}

function atelier(rendu, gl, ext) {
  const P = {}, file = [], attentes = [], fiches = new WeakMap(); let vol = null, courant = null, cible = null, cadre = null, vao = null, occupe = 0, minuterie = 0, perdu = false, rangees = 32, durees = []; const ne = performance.now();
  const bilan = { faites: 0, refusees: 0, gardees: 0, forcees: 0, octets: 0, pirePas: 0, temoin: 0 };
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic'), anisoMax = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1, tailleMax = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const surPerte = () => { perdu = true; clearTimeout(minuterie); minuterie = 0; vol = null; occupe = 0; for (const J of file.splice(0)) if (J.oui) J.oui(null); reveiller(); }; rendu.domElement.addEventListener('webglcontextlost', surPerte);

  // ---------------------------------------------------------------- les programmes, compiles hors du fil principal quand le navigateur sait le faire
  const programme = async (fs, noms) => {
    const p = gl.createProgram(), S = [[gl.VERTEX_SHADER, SOMMETS], [gl.FRAGMENT_SHADER, fs]].map(([g, t]) => { const s = gl.createShader(g); gl.shaderSource(s, t); gl.compileShader(s); gl.attachShader(p, s); return s; }); gl.linkProgram(p);
    const par = gl.getExtension('KHR_parallel_shader_compile'); if (par) while (!gl.isContextLost() && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR)) { if (performance.now() - ne > PATIENCE) throw new Error('les programmes tardent'); await dormir(5); }
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('un programme ne se compile pas : ' + String(gl.getProgramInfoLog(p) || gl.getShaderInfoLog(S[1]) || '').slice(0, 300));
    for (const s of S) gl.deleteShader(s); const u = {}; for (const n of noms) u[n] = gl.getUniformLocation(p, n); return { p, u };
  };
  const compiler = async () => { [P.couleur, P.lumiere, P.comparer, P.relire] = await Promise.all([programme(COULEUR, ['source', 'seg', 'large', 'recoder']), programme(LUMIERE, ['source', 'seg', 'large']), programme(COMPARER, ['source', 'serree', 'forme']), programme(RELIRE, ['source', 'niveau'])]); };

  // ---------------------------------------------------------------- nos appels directs, entre deux remises a neuf de l'etat de three.js
  const dansGL = (f) => {
    const rt = rendu.getRenderTarget(), face = rendu.getActiveCubeFace(), mip = rendu.getActiveMipmapLevel(); rendu.resetState();
    if (!vao) vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);          // (readRenderTargetPixelsAsync laisse le sien branche pendant qu'il attend)
    try { return f(); } finally {
      gl.bindVertexArray(null); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      for (const k of [1, 0]) { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, null); }
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      rendu.resetState(); rendu.setRenderTarget(rt, face, mip);
    }
  };
  const viser = () => {          // la cible des blocs : un entier de 128 bits par pixel
    if (!cible) { cible = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, cible); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, LARGE, RANGEES); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      cadre = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, cadre); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cible, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('la cible des blocs est refusee'); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, cadre);
  };
  const tampon = (octets, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, octets, usage); return b; };
  const texture = (J, format) => { const x = gl.TEXTURE_2D, d = J.d, t = gl.createTexture(); gl.bindTexture(x, t); gl.texStorage2D(x, J.N.length, format, d.l, d.h);
    gl.texParameteri(x, gl.TEXTURE_WRAP_S, d.repeteX ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(x, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(x, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(x, gl.TEXTURE_MIN_FILTER, d.mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (d.mips && d.aniso > 1 && anisoExt) gl.texParameterf(x, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(d.aniso, anisoMax)); return t; };

  // ---------------------------------------------------------------- une image, en quatre temps : l'original envoye, ses mips, ses blocs, le temoin
  const fiche = (d, envoyer) => {          // d : l, h, lum, srgb, mips, aniso, repeteX ; envoyer(y, H) : H rangees de l'original, a partir de y
    const N = []; let blocs = 0; for (let l = d.l, h = d.h; ;) { const bl = Math.ceil(l / 4), nb = bl * Math.ceil(h / 4); N.push({ l, h, bl, nb, o: blocs }); blocs += nb; if (!d.mips || (l === 1 && h === 1)) break; l = Math.max(1, l >> 1); h = Math.max(1, h >> 1); }          // (o : le premier bloc du niveau, dans la suite de toute la chaine)
    return { d, N, envoyer, brut: N.reduce((a, n) => a + n.l * n.h, 0) * (d.lum ? 8 : 4), blocs, net: blocs * 16, format: d.lum ? ext.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT : d.srgb ? ext.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT : ext.COMPRESSED_RGBA_BPTC_UNORM_EXT,
      src: null, bc: null, pbo: null, y: 0, mips: !d.mips, n: 0, t: null, oui: null, mort: false };
  };
  const envoyer = (J, H) => {          // des rangees de l'original
    if (!J.src) { J.src = texture(J, J.d.lum ? gl.RGBA16F : J.d.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8); occupe += J.brut; } else gl.bindTexture(gl.TEXTURE_2D, J.src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    H = Math.min(H, J.d.h - J.y); J.envoyer(J.y, H); J.y += H; if (J.y >= J.d.h) J.envoyer = null;
  };
  // un envoi SEUL dort 250 ms dans le pilote avant de partir, si rien ne se dessine (mesure : Chrome sous Windows, GTX 1050 Ti ; 2,5 s par image quand le visiteur ne bouge pas) ;
  // un petit effacement derriere lui le fait partir aussitot (8 ms)
  const pousser = () => { viser(); gl.clearBufferuiv(gl.COLOR, 0, ZERO); };
  const moyenner = (J) => { gl.bindTexture(gl.TEXTURE_2D, J.src); gl.generateMipmap(gl.TEXTURE_2D); J.mips = true; };          // (la chaine de three.js : moyennee en lineaire, recodee en sRGB)
  const encoder = (J, haut) => {          // une tranche : « haut » rangees de la cible ; ses blocs vont a leur place dans le tampon de l'image
    if (!J.pbo) J.pbo = tampon(Math.ceil(J.blocs / LARGE) * LARGE * 16, gl.STREAM_COPY);
    const Q = J.d.lum ? P.lumiere : P.couleur, H = Math.min(haut, Math.ceil((J.blocs - J.n) / LARGE)); viser(); gl.useProgram(Q.p); gl.bindTexture(gl.TEXTURE_2D, J.src); gl.uniform1i(Q.u.source, 0); gl.uniform1i(Q.u.large, LARGE); if (!J.d.lum) gl.uniform1i(Q.u.recoder, J.d.srgb ? 1 : 0);
    J.N.forEach((n, k) => { const a = Math.max(0, Math.floor((n.o - J.n) / LARGE)), b = Math.min(H, Math.ceil((n.o + n.nb - J.n) / LARGE)); if (b <= a) return; gl.viewport(0, a, LARGE, b - a); gl.uniform4i(Q.u.seg, J.n - n.o, n.nb, k, n.bl); gl.drawArrays(gl.TRIANGLES, 0, 3); });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, J.pbo); gl.readPixels(0, 0, LARGE, H, gl.RGBA_INTEGER, gl.UNSIGNED_INT, J.n * 16); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); J.n += H * LARGE;
  };
  // chaque niveau est pose D'UN SEUL COUP : rempli en plusieurs morceaux, un niveau compresse garde a vie une copie de travail en memoire vive (Chrome sous Windows ; 700 Mo pour le rez-de-chaussee)
  const poser = (J) => { J.bc = texture(J, J.format); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, J.pbo); J.N.forEach((n, k) => gl.compressedTexSubImage2D(gl.TEXTURE_2D, k, 0, 0, n.l, n.h, J.format, n.nb * 16, n.o * 16)); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null); gl.deleteBuffer(J.pbo); J.pbo = null; };
  const comparer = (J) => { const Q = P.comparer, [L, H] = TEMOIN; viser(); gl.useProgram(Q.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, J.bc); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, J.src); gl.uniform1i(Q.u.source, 0); gl.uniform1i(Q.u.serree, 1);
    gl.uniform3i(Q.u.forme, L, J.N.length, J.d.lum ? 2 : J.d.srgb ? 1 : 0); gl.viewport(0, 0, L, H); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const lu = tampon(L * H * 16, gl.STREAM_READ); gl.readPixels(0, 0, L, H, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); return { J, lu }; };
  const conclure = (J, lu) => {          // le verdict du temoin : au premier niveau, 98 points sur 100 s'accordent (une tranche perdue en fausserait 5) ; tous niveaux ensemble, neuf sur dix
    const [L, H] = TEMOIN, m = new Float32Array(L * H * 4), u = new Uint32Array(m.buffer), tous = [], premier = []; let clairs = 0; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, lu); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, m); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteBuffer(lu);
    for (let i = 0; i < L * H; i++) { const e = m[4 * i] >= 0 ? m[4 * i] : 1e9; clairs += u[4 * i + 1]; tous.push(e); if (i % 3 || J.N.length === 1) premier.push(e); }
    const rang = (t, q) => t.sort((a, b) => a - b)[Math.floor(t.length * q)], [s0, s1] = J.d.lum ? [0.35, 0.5] : [25, 40], pire = Math.max(rang(premier, 0.98) / s0, rang(tous, 0.9) / s1), vide = !clairs && !J.d.noire, bon = !vide && pire <= 1; sortir(J);          // (vide : tout noir dans la carte, mais pas a la source : la carte n'a pas eu la place de l'original)
    if (bon) { gl.deleteTexture(J.src); J.src = null; bilan.faites++; bilan.temoin = Math.max(bilan.temoin, Math.round(100 * pire) / 100); bilan.octets += J.brut - J.net; if (J.t) rendu.properties.get(J.t).__webglTexture = J.bc; else fabriquer(J); }
    else { gl.deleteTexture(J.bc); J.bc = null; bilan.gardees++; console.warn('compresse : une image de ' + J.d.l + ' x ' + J.d.h + (vide ? ' est arrivee vide dans la carte' : ' ne ressemble pas a son original (' + pire.toFixed(2) + ' fois le seuil)') + ' ; l\'ordinaire reste'); if (!J.t) { gl.deleteTexture(J.src); J.src = null; } }
    if (J.oui) J.oui(J.t); reveiller();
  };
  const sortir = (J) => { const k = file.indexOf(J); if (k >= 0) { file.splice(k, 1); if (J.src) occupe -= J.brut; } };

  // ---------------------------------------------------------------- la file : UNE SEULE CHOSE A LA FOIS dans la carte (une bande, une tranche, un temoin) ; la suivante part quand la barriere de la precedente est levee
  const repos = () => { try { return !!(dehors.calme && dehors.calme()); } catch (e) { return false; } };          // (programme) la page dit quand rien ne bouge (visite.js)
  const pas = (J, vite) => { const t0 = performance.now(), gros = !vite && repos(); let v = { J };
    if (J.y < J.d.h) { envoyer(J, vite ? J.d.h : Math.max(4, Math.floor((gros ? 4 : 1) * BANDE / (J.d.l * (J.d.lum ? 8 : 4))))); pousser(); } else if (!J.mips) moyenner(J); else if (J.n < J.blocs) { encoder(J, vite || gros ? RANGEES : rangees); v.tranche = !gros; } else if (!J.bc) poser(J); else v = comparer(J);
    v.t0 = t0; v.sync = vite ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); return v; };
  const clore = (v) => { if (v.sync) gl.deleteSync(v.sync); if (v.lu) { if (v.J.mort) gl.deleteBuffer(v.lu); else conclure(v.J, v.lu); } };
  const regler = (ms) => { durees.push(ms); if (durees.length < 4) return; const m = Math.min(...durees); durees = []; bilan.tranche = Math.round(m); if (m > 14) rangees = Math.max(8, rangees >> 1); else if (m < 7) rangees = Math.min(RANGEES, rangees + 8); };          // des tranches a la mesure de la carte : quelques millisecondes chacune
  const avancer = () => { if (document.hidden && file.length) { courant = file[0]; terminer(courant); return; }          // (un onglet cache : ses minuteries battent une fois par seconde ; une image entiere par battement)
    if (vol) { const v = vol; vol = null; courant = v.J; if (v.tranche) regler(performance.now() - v.t0); clore(v); } if (file.length) { courant = file[0]; vol = pas(courant); } gl.flush(); };
  const tic = () => { minuterie = 0; if (perdu || (!file.length && !vol)) return; if (vol && gl.getSyncParameter(vol.sync, gl.SYNC_STATUS) !== gl.SIGNALED) { armer(); return; } const t0 = performance.now(); try { dansGL(avancer); } catch (e) { abandonner(courant, e); } bilan.pirePas = Math.max(bilan.pirePas, Math.round(performance.now() - t0)); armer(); };
  const armer = () => { if (minuterie || !(file.length || vol) || perdu) return; if (repos() && self.scheduler && scheduler.postTask) { minuterie = -1; scheduler.postTask(tic, { delay: 1 }).catch(() => {}); } else minuterie = setTimeout(tic, 4); };
  const terminer = (J) => { if (vol) { const v = vol; vol = null; clore(v); } while (file.includes(J)) clore(pas(J, true)); };          // d'un coup, sans rendre la main
  const abandonner = (J, e) => {          // une image qui echoue ne coute qu'elle : la page garde l'ordinaire (forme immediate : l'original deja montre ; forme douce : null)
    console.warn('compresse : ' + ((e && e.message) || e) + ' ; la texture ordinaire'); if (vol && vol.lu) gl.deleteBuffer(vol.lu); vol = null; if (!J) return; sortir(J); bilan.gardees++; J.envoyer = null;
    if (J.bc) gl.deleteTexture(J.bc); if (J.pbo) gl.deleteBuffer(J.pbo); J.bc = J.pbo = null; if (!J.t && J.src) { gl.deleteTexture(J.src); J.src = null; } if (J.oui) J.oui(null); reveiller(); };
  const reveiller = () => { for (let k = 0; k < attentes.length;) if (perdu || !file.length || occupe <= attentes[k].octets) attentes.splice(k, 1)[0].oui(); else k++; };
  const attendre = (octets) => new Promise((oui) => { attentes.push({ octets, oui }); reveiller(); });

  // ---------------------------------------------------------------- la texture rendue a la page : three.js branche ce qu'il trouve dans ses proprietes (version 0 : rien a envoyer)
  const fabriquer = (J) => { const d = J.d, t = J.t = new Serree({ width: d.l, height: d.h }); t.format = d.lum ? THREE.RGB_BPTC_UNSIGNED_Format : THREE.RGBA_BPTC_Format; t.type = d.lum ? THREE.HalfFloatType : THREE.UnsignedByteType;
    t.colorSpace = d.lum ? THREE.LinearSRGBColorSpace : d.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.flipY = false; t.generateMipmaps = false; t.anisotropy = d.aniso; t.magFilter = THREE.LinearFilter; t.minFilter = d.mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.wrapS = d.repeteX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
    const p = rendu.properties.get(t); p.__webglInit = true; p.__webglTexture = J.bc && !J.src ? J.bc : J.src; p.__version = t.version; rendu.info.memory.textures++; t.addEventListener('dispose', surFin); fiches.set(t, J); return t; };
  const surFin = (e) => { const t = e.target, J = fiches.get(t); t.removeEventListener('dispose', surFin); if (!J) return; fiches.delete(t); J.mort = true; if (perdu) return;
    sortir(J); if (J.src) gl.deleteTexture(J.src); if (J.bc) gl.deleteTexture(J.bc); if (J.pbo) gl.deleteBuffer(J.pbo); J.src = J.bc = J.pbo = null; rendu.properties.remove(t); rendu.info.memory.textures--; reveiller(); };
  const refus = (d) => { const r = perdu || gl.isContextLost() || !(d.l > 0 && d.h > 0) || d.l % 4 !== 0 || d.h % 4 !== 0 || Math.max(d.l, d.h) > tailleMax; if (r) bilan.refusees++; return r; };
  const immediate = (d, envoi) => { if (refus(d)) return null; let J = null;          // tout de suite : l'original entier, que la compressee remplacera
    try { return dansGL(() => { const K = fiche(d, envoi); for (let F; occupe + K.brut > RESERVE && (F = file.find((x) => x.src));) { bilan.forcees++; terminer(F); } J = K; file.push(J); envoyer(J, d.h); if (!J.mips) moyenner(J); armer(); return fabriquer(J); }); }
    catch (e) { abandonner(J, e); return null; } };
  const douce = (d, envoi) => new Promise((oui) => { if (refus(d)) { oui(null); return; } const J = fiche(d, envoi); J.oui = oui; file.push(J); armer(); });          // par petites bandes : la promesse est tenue quand la compressee est prete
  // une image toute noire existe (une page que rien ne montre, une piece sans lumiere) ; elle ressemble a un original que la carte aurait perdu. Mille points de la SOURCE, lus avant l'envoi, les distinguent.
  let ardoise = null; const presque = (n) => n < 20;          // (moins de 2 points sur 100 : le temoin peut n'en voir aucun)
  const noireC = (im) => { try { if (!ardoise) { ardoise = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true }); ardoise.imageSmoothingEnabled = false; } ardoise.clearRect(0, 0, 32, 32); ardoise.drawImage(im, 0, 0, 32, 32);
    const p = ardoise.getImageData(0, 0, 32, 32).data; let n = 0; for (let i = 0; i < p.length; i += 4) if (p[i] || p[i + 1] || p[i + 2]) n++; return presque(n); } catch (e) { return false; } };
  const noireL = ({ l, h, donnees }) => { let n = 0; for (let j = 0; j < 1024; j++) { const i = (Math.floor((0.5 + j * 0.5698402910) % 1 * h) * l + Math.floor((0.5 + j * 0.7548776662) % 1 * l)) * 4; if (donnees[i] || donnees[i + 1] || donnees[i + 2]) n++; } return presque(n); };
  const DC = (im, { srgb = true, mips = true, anisotropie = 1, repeteX = false } = {}) => ({ l: im.width, h: im.height, lum: false, srgb, mips, aniso: anisotropie, repeteX, noire: im.width > 0 && noireC(im) });
  const EC = (im) => (y, H) => { gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, im.width, H, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); };
  const DL = ({ l, h, donnees }) => { const bon = donnees instanceof Uint16Array && donnees.length >= l * h * 4; return { l: bon ? l : 0, h, lum: true, srgb: false, mips: false, aniso: 1, repeteX: false, noire: bon && noireL({ l, h, donnees }) }; };
  const EL = ({ l, donnees }) => (y, H) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, l, H, gl.RGBA, gl.HALF_FLOAT, donnees, y * l * 4);
  const couleur = (im, o) => immediate(DC(im, o), EC(im)), lumiere = (x) => immediate(DL(x), EL(x)), couleurDouce = (im, o) => douce(DC(im, o), EC(im)), lumiereDouce = (x) => douce(DL(x), EL(x));

  // ---------------------------------------------------------------- LA PREUVE : un motif connu, encode par le meme chemin, relu par un rendu, compare a ce que la page sait
  const relire = (tex, k, l, h) => { const Q = P.relire, m = new Uint32Array(l * h * 4); viser(); gl.useProgram(Q.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(Q.u.source, 0); gl.uniform1i(Q.u.niveau, k); gl.viewport(0, 0, l, h); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, l, h, gl.RGBA_INTEGER, gl.UNSIGNED_INT, m); return new Float32Array(m.buffer); };
  const essayer = (d, envoi) => { const J = fiche(d, envoi); while (J.y < d.h) envoyer(J, 20); if (!J.mips) moyenner(J);          // (par bandes de 20 rangees, comme la forme douce : un navigateur qui enverrait toujours les premieres se trahit ici)
    while (J.n < J.blocs) encoder(J, 1); poser(J); occupe -= J.brut; return J; };
  const motif = () => { const n = 64, d = new Uint8Array(n * n * 4);          // quatre coins : des aplats de toutes parites ; un degrade doux ; deux teintes et une frontiere oblique ; des veines
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const bx = x >> 2, by = y >> 2, i = (y * n + x) * 4; let c;
      if (x < 32 && y < 32) c = [1 + (37 * bx + 91 * by) % 254, 1 + (53 * bx + 29 * by + 200) % 254, 1 + (101 * bx + 67 * by) % 254];
      else if (y < 32) { const t = x + 2 * y; c = [196 + (t >> 3), 188 + ((t + 3) >> 3), 170 + ((t + 5) >> 3)]; }
      else if (x < 32) c = (3 * x + 5 * y) % 61 < 30 ? [22, 26, 34] : [236, 228, 208];
      else { const v = (7 * x + 13 * y + x * y) % 48; c = [120 + v, 90 + Math.round(0.8 * v), 60 + Math.round(0.6 * v)]; }
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; } return { n, d }; };
  const SEUILS = { aplat: 0.6, doux: 1.6, frontiere: 3.6, veines: 6.6, chaine: 1.6, mip: 14 }, mesures = [];
  const prouver = async () => { const M = motif(), im = await createImageBitmap(new ImageData(new Uint8ClampedArray(M.d), M.n, M.n), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); try { return dansGL(() => juger(M, im)); } finally { im.close(); } };
  const juger = ({ n, d }, im) => {
    while (gl.getError() !== gl.NO_ERROR) { if (gl.isContextLost()) return 'le contexte est perdu'; }          // (les erreurs des autres ne sont pas les notres)
    const coin = (x, y) => (y < n / 2 ? (x < n / 2 ? 'aplat' : 'doux') : x < n / 2 ? 'frontiere' : 'veines');
    for (const srgb of [true, false]) {
      const J = essayer({ l: n, h: n, lum: false, srgb, mips: srgb, aniso: 1, repeteX: false }, EC(im)); let faute = null;
      const v = relire(J.bc, 0, n, n), pire = { aplat: 0, doux: 0, frontiere: 0, veines: 0 }, code = srgb ? enCode : (x) => 255 * x;
      for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) { const q = coin(i % n, (i / n) | 0), e = Math.abs(code(v[4 * i + c]) - d[4 * i + c]); if (!(e <= pire[q])) pire[q] = e; }
      for (const q in pire) mesures.push(q + ' ' + pire[q].toFixed(1)); for (const q in pire) if (!(pire[q] <= SEUILS[q])) faute = faute || 'la couleur' + (srgb ? ' sRGB' : '') + ', ' + q + ' : ' + pire[q].toFixed(1) + ' niveaux';
      if (srgb && !faute) {          // les niveaux de mip : la moyenne se fait en lineaire, et chaque niveau est encode
        let l = n, ref = Float32Array.from({ length: n * n * 3 }, (_, i) => enLineaire(d[4 * Math.floor(i / 3) + (i % 3)]));
        for (let k = 1; k < J.N.length && !faute; k++) { const L = l >> 1, s = new Float32Array(L * L * 3); for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) for (let c = 0; c < 3; c++) { const a = (2 * y * l + 2 * x) * 3 + c; s[(y * L + x) * 3 + c] = (ref[a] + ref[a + 3] + ref[a + 3 * l] + ref[a + 3 * l + 3]) / 4; }
          const o = relire(J.src, k, L, L), w = relire(J.bc, k, L, L); let chaine = 0, doux = 0, tout = 0;          // la chaine : l'original contre la moyenne calculee ici ; puis la compressee contre l'original
          for (let i = 0; i < L * L; i++) for (let c = 0; c < 3; c++) { const v = enCode(o[4 * i + c]), e = Math.abs(enCode(w[4 * i + c]) - v); chaine = Math.max(chaine, Math.abs(v - enCode(s[3 * i + c]))); tout += e / (L * L * 3); if (L >= 8 && i < L * L / 2 && i % L >= L / 2) doux = Math.max(doux, e); }
          mesures.push('mip ' + k + ' ' + chaine.toFixed(1) + '/' + doux.toFixed(1) + '/' + tout.toFixed(1)); if (!(chaine <= SEUILS.chaine)) faute = 'la chaine des mips, niveau ' + k + ' : ' + chaine.toFixed(1); else if (!(doux <= SEUILS.doux && tout <= SEUILS.mip)) faute = 'le niveau ' + k + ' des mips : ' + doux.toFixed(1) + ' et ' + tout.toFixed(1); ref = s; l = L; } }
      gl.deleteTexture(J.src); gl.deleteTexture(J.bc); if (faute) return faute; }
    // la lumiere : des aplats de l'ombre au plein soleil ; un degrade doux ; une ombre portee
    const m = 32, f = new Float32Array(m * m * 3), h = new Uint16Array(m * m * 4);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const i = y * m + x, bx = x >> 2, by = y >> 2; let c;
      if (y < 16) c = x < 16 ? [0.07 * Math.pow(1.41, bx + 4 * by), 0.06 * Math.pow(1.41, bx + 4 * by), 0.05 * Math.pow(1.41, bx + 4 * by)] : [0.6 + 0.004 * x + 0.003 * y, 0.52 + 0.004 * x + 0.003 * y, 0.44 + 0.003 * x + 0.003 * y];
      else c = x + 2 * y < 60 + (y % 3) ? [0.21, 0.23, 0.27] : [6.1, 5.6, 4.7];
      for (let k = 0; k < 3; k++) { h[4 * i + k] = THREE.DataUtils.toHalfFloat(c[k]); f[3 * i + k] = THREE.DataUtils.fromHalfFloat(h[4 * i + k]); } h[4 * i + 3] = 15360; }
    const J = essayer({ l: m, h: m, lum: true, srgb: false, mips: false, aniso: 1, repeteX: false }, EL({ l: m, donnees: h })), v = relire(J.bc, 0, m, m), pire = [0, 0, 0];
    for (let i = 0; i < m * m; i++) for (let k = 0; k < 3; k++) { const q = ((i / m) | 0) >= 16 ? 2 : i % m < 16 ? 0 : 1, e = Math.abs(v[4 * i + k] / f[3 * i + k] - 1); if (!(e <= pire[q])) pire[q] = e; }
    gl.deleteTexture(J.src); gl.deleteTexture(J.bc); mesures.push('lumiere ' + pire.map((x) => (100 * x).toFixed(2)).join('/') + ' %');
    for (const [q, nom, s] of [[0, 'aplat', 0.002], [1, 'degrade', 0.006], [2, 'ombre portee', 0.04]]) if (!(pire[q] <= s)) return 'la lumiere, ' + nom + ' : ' + (100 * pire[q]).toFixed(2) + ' %';
    const err = gl.getError(); return err === gl.NO_ERROR ? null : 'erreur WebGL ' + err;
  };

  const fermer = () => { perdu = true; clearTimeout(minuterie); rendu.domElement.removeEventListener('webglcontextlost', surPerte); if (gl.isContextLost()) return; for (const n in P) if (P[n]) gl.deleteProgram(P[n].p); if (cible) gl.deleteTexture(cible); if (cadre) gl.deleteFramebuffer(cadre); if (vao) gl.deleteVertexArray(vao); };
  const dehors = { calme: null, couleur, lumiere, couleurDouce, lumiereDouce, souffle: (mo = 96) => attendre(mo * 1048576), fini: () => attendre(-1), finir: () => { if ((file.length || vol) && !perdu) dansGL(() => { while (file.length) terminer(file[0]); }); },
    etat: () => ({ ...bilan, rangees, enAttente: file.length, octetsEnAttente: occupe, preuve: mesures.join(', ') }) };
  return { compiler, prouver, fermer, dehors };
}

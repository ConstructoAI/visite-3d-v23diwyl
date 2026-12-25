// Ajout local du relecteur : le filet. Une page de la visite qui ne se dit jamais prete (un decodeur qui ne demarre pas, un fichier qui
// n'arrive pas) restait sur « Chargement… » pour toujours. Ici, tant que la page n'est pas prete (window.__pret) :
//   - si elle ecrit une erreur de son decodeur (« decodeur : … »), si une promesse est rejetee sans etre attrapee ou si une erreur de script
//     remonte : elle se recharge aussitot (ce qui est deja recu vient du cache) ;
//   - si sa barre de chargement n'avance plus depuis 45 s (onglet visible) : de meme.
// Deux rechargements d'elle-meme au plus ; ensuite elle l'ecrit et offre un lien, sans rien arreter : une page seulement lente finit de se charger.
// Script classique, pose AVANT visite.js : il tourne des la lecture de la page, quoi qu'il arrive au module.
(function () {
  var CLE = 'visite_filet:' + location.pathname + location.search, vu = null, depuis = Date.now(), fait = false;
  function lire() { try { return Number(sessionStorage.getItem(CLE) || 0); } catch (e) { return 9; } }
  function ecrire(n) { try { sessionStorage.setItem(CLE, String(n)); } catch (e) {} }
  function relancer(raison) {
    if (fait || window.__pret === true) return; fait = true; clearInterval(filet);
    var n = lire();
    if (n < 2) { ecrire(n + 1); console.warn('filet : ' + raison + ' ; la page se recharge (' + (n + 1) + ')'); var aller = function () { location.reload(); }; if (navigator.onLine === false) window.addEventListener('online', aller, { once: true }); else setTimeout(aller, 250); return; }
    console.warn('filet : ' + raison + ' ; deux rechargements n\'ont pas suffi');
    // le mot du filet a sa propre ligne, sous celle de la page : si la page ecrit elle-meme pourquoi elle ne se charge pas, les deux se lisent
    var z = document.getElementById('etat'), c = document.getElementById('charge') || document.body, d = document.createElement('div');
    if (z && z.textContent.indexOf('Chargement') === 0) z.textContent = '';
    d.id = 'filet'; d.style.cssText = 'margin-top:10px;font-size:14px;color:#ddd;pointer-events:auto'; d.textContent = 'Le chargement a échoué. ';
    var r = document.createElement('a'); r.href = location.href; r.textContent = 'Recharger la page';
    r.style.cssText = 'color:#fff;text-decoration:underline;cursor:pointer;pointer-events:auto';
    r.addEventListener('click', function (e) { e.preventDefault(); ecrire(0); location.reload(); }); d.appendChild(r); c.appendChild(d);
  }
  var filet = setInterval(function () {
    if (window.__pret === true) { clearInterval(filet); ecrire(0); return; }
    var b = document.querySelector('#barre > div'), l = b ? b.style.width : '';
    if (l !== vu || document.hidden || navigator.onLine === false) { vu = l; depuis = Date.now(); return; }          // (sans reseau, recharger perdrait la page : elle attend qu'il revienne)
    if (Date.now() - depuis >= 45000) relancer('la barre n\'avance plus (' + (l || '0') + ')');
  }, 1000);
  var dire = console.error;
  console.error = function () { try { if (String(arguments[0]).indexOf('decodeur') === 0) relancer('le decodeur d\'images n\'a pas demarre'); } catch (e) {} return dire.apply(console, arguments); };
  window.addEventListener('unhandledrejection', function (e) { relancer('une etape du chargement a echoue (' + String(e && e.reason && e.reason.message || e && e.reason || '').slice(0, 80) + ')'); });
  window.addEventListener('error', function (e) { if (e && e.message) relancer('une erreur de script (' + String(e.message).slice(0, 80) + ')'); });
})();

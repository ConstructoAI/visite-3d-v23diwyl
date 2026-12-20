// Ajout local du relecteur : le bouton « Accueil », qui ramene a la page d'entree de l'ensemble (un cran plus haut).
const a = document.createElement('a');
a.id = 'accueil'; a.className = 'ui'; a.href = '../'; a.textContent = 'Accueil';
a.style.cssText = 'top:54px;right:14px;font-size:14px;color:#fff;background:rgba(20,20,20,.55);border:1px solid rgba(255,255,255,.28);border-radius:6px;padding:7px 12px;text-decoration:none;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);';
document.body.appendChild(a);

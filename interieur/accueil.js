// Ajout local du relecteur : le bouton « Accueil », qui ramene a la page d'entree de l'ensemble (un cran plus haut).
const a = document.createElement('a');
a.id = 'accueil'; a.className = 'ui'; a.href = '../'; a.textContent = 'Accueil';
a.style.cssText = 'top:54px;right:14px;font-size:14px;color:#fff;background:rgba(20,20,20,.14);border:1px solid rgba(255,255,255,.3);border-radius:6px;padding:7px 12px;text-decoration:none;text-shadow:0 0 3px rgba(0,0,0,.85),0 1px 2px rgba(0,0,0,.7);';
document.body.appendChild(a);
// (programme) au doigt : la liste des lieux se replie sous un seul bouton (elle cachait le tiers de l'image), et les gestes se disent avec les mots du doigt
if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
  const lieux = document.getElementById('lieux'), b = document.createElement('button'), n = document.getElementById('note'), t = n && n.previousSibling; b.id = 'aller'; b.className = 'ui'; b.type = 'button'; b.setAttribute('aria-controls', 'lieux');
  const montrer = (oui) => { lieux.classList.toggle('ouvert', oui); b.setAttribute('aria-expanded', String(oui)); b.textContent = oui ? 'Fermer la liste' : 'Aller à…'; }; montrer(false);
  b.addEventListener('click', () => montrer(!lieux.classList.contains('ouvert'))); lieux.addEventListener('click', (e) => { if (e.target.closest('button')) montrer(false); }); document.getElementById('vue').addEventListener('pointerdown', () => montrer(false)); document.body.appendChild(b); document.body.classList.add('replie');
  if (t && t.nodeType === 3) t.textContent = 'Glissez le doigt pour tourner la tête. Touchez le sol pour avancer, une porte pour entrer.';
}
if (!document.documentElement.requestFullscreen) document.body.classList.add('sans_plein');          // (un iPhone n'a pas le plein ecran : le bouton n'y faisait rien)

// QuizParty — Écran d'accueil des nouveaux visiteurs, revu à la demande par « À propos » (menu).
// Script classique (pas un module) : les fichiers de public/js partagent leurs déclarations, voir CLAUDE.md.
'use strict';

const WELCOME_KEY = 'quizparty:welcome'; // écran d'accueil passé sur cet appareil

/**
 * Montré au premier passage seulement : aucune trace sur l'appareil (ni compte, ni jeu en invité), et pas un
 * lien qui mène quelque part (salon, défi, direct, installation). Décidé au chargement, avant que main.js
 * ne retire ces paramètres de l'adresse.
 */
function firstVisit() {
  if (SCREEN) return false;
  const url = new URLSearchParams(location.search);
  if (['code', 'c', 'defi', 'direct', 'install'].some((p) => url.has(p))) return false;
  try { return !Object.keys(localStorage).some((k) => /^quizparty[:.]/.test(k) && k !== THEME_KEY); }
  catch { return false; }
}
const landing = { open: firstVisit() ? 'first' : null }; // 'first' | 'about' | null
// Une connexion faite entre-temps (autre onglet) ferme l'écran du premier passage
const landingShown = () => landing.open === 'about' || (landing.open === 'first' && !account.user);

/** Question d'essai (ordinateur) : une vraie question de la banque, vérifiée par test/landing-test.js. */
const ESSAI = { q: 'Quelle console Nintendo est sortie en 2017 ?', choices: ['La Wii U', 'La Switch', 'La GameCube', 'La 3DS'], good: 1, seconds: 15 };
const ESSAI_MQ = matchMedia('(min-width: 1000px) and (min-height: 600px)'); // même seuil que landing.css
ESSAI_MQ.addEventListener?.('change', () => render());
// Chrono local assumé : rien n'est compté, personne d'autre ne joue
const essai = { start: 0, pick: null, left: 0, timer: 0 };
const essaiLeft = () => Math.max(0, ESSAI.seconds - (performance.now() - essai.start) / 1000);

function essaiCard() {
  if (!ESSAI_MQ.matches) return '';
  essai.start ||= performance.now();
  const picked = essai.pick !== null;
  const left = picked ? essai.left : essaiLeft();
  const done = picked || left <= 0;
  if (!done) {
    essai.timer ||= setInterval(() => {
      if (displayPhase() !== 'landing' || essai.pick !== null || essaiLeft() <= 0) { clearInterval(essai.timer); essai.timer = 0; }
      render();
    }, 1000);
  }
  const answer = ESSAI.choices[ESSAI.good].replace(/^La /, 'la ');
  const result = !done ? ''
    : essai.pick === ESSAI.good ? 'Bien joué. Un point pour toi.'
    : `${picked ? 'Raté' : 'Temps écoulé'}, c’était ${answer}.`;
  return `
  <section class="lp-stage" aria-label="Question d’essai"><div class="lp-card">
    <img class="lp-perch" src="/mascotte-relief.svg" alt="" width="120" height="120">
    <div class="lp-meta"><span>Question d’essai</span><span>0:${String(Math.ceil(left)).padStart(2, '0')}</span></div>
    <div class="lp-time"><i style="transform:scaleX(${(Math.ceil(left) / ESSAI.seconds).toFixed(3)})"></i></div>
    <p class="lp-q">${esc(ESSAI.q)}</p>
    <div class="lp-keys">${ESSAI.choices.map((c, i) => `<button class="lp-key k${i} ${done ? (i === ESSAI.good ? 'ok' : 'no') : ''} ${essai.pick === i ? 'mine' : ''}" data-action="essai" data-value="${i}" ${done ? 'disabled' : ''}><b>${SHAPES[i]}</b><span>${esc(c)}</span></button>`).join('')}</div>
    <div class="lp-res" role="status">${result ? `<span>${esc(result)}</span>` : ''}${done && !picked ? '<button class="link" data-action="essaiagain">Réessayer</button>' : ''}</div>
  </div></section>`;
}
actions.essai = (btn) => {
  if (essai.pick !== null || essaiLeft() <= 0) return;
  essai.left = essaiLeft();
  essai.pick = Number(btn.dataset.value);
  render();
};
actions.essaiagain = () => { essai.start = 0; essai.pick = null; render(); };

const LP_TILES = [
  ['live', 'Directs à heure fixe', 'Midi, apéro et soirée'],
  ['sun', 'Un défi par jour', '10 manches, une tentative'],
  ['users', 'Salons entre amis', 'Un code de 4 lettres'],
  ['trophy', 'Ton Lore<span class="lp-narrow">, ton classement</span>', 'Classement du mois'],
];

function landingView() {
  const about = landing.open === 'about';
  const guest = !account.user;
  // Boutons affichés d'emblée (sans attendre le serveur) ; retirés s'il répond que les comptes sont désactivés
  const accounts = guest && account.cfg?.enabled !== false;
  const providers = account.cfg?.providers ?? ['discord', 'google'];
  const login = 'data-action="sheet" data-value="login"';
  return `
  <main class="lp ${accounts ? '' : 'lp-noacc'}">
    <div class="lp-bg" aria-hidden="true"><i>A</i><i>B</i><i>C</i><i>D</i></div>
    <div class="lp-in">
      <header class="lp-bar">
        <span class="logo lp-brand">${LOGO_HTML}</span>
        <nav class="lp-nav">
          ${accounts ? `<button class="lp-link" ${login}>Se connecter</button><button class="lp-btn lp-ghost lp-wide" ${login}>Créer un compte</button>` : ''}
          ${about ? `<button class="lp-close" data-action="welcomeclose" aria-label="Fermer">${ico('x')}</button>` : ''}
        </nav>
      </header>
      <div class="lp-grid">
        <section class="lp-hero">
          <img class="lp-mascot" src="/mascotte-relief.svg" alt="" width="150" height="150">
          <p class="lp-name">${esc(APP_NAME)}</p>
          <h1 class="lp-title">Tu penses connaître les jeux vidéo&nbsp;?</h1>
          <p class="lp-lead">Quiz jeu vidéo multijoueur, en direct avec tes amis. Joue dans le navigateur.</p>
        </section>
        ${essaiCard()}
        <ul class="lp-tiles">${LP_TILES.map(([icon, title, note]) => `<li>${ico(icon)}<div>${title}<small>${note}</small></div></li>`).join('')}</ul>
        <div class="lp-cta">
          <button class="lp-btn lp-main cut" data-action="welcome">${ico('play')}${guest ? 'Jouer en invité' : 'Jouer'}</button>
          <p class="lp-sub">Quiz jeu vidéo · gratuit · sans inscription</p>
          ${accounts ? `<div class="lp-acc">${providers.map((p) => `<button class="lp-btn lp-ghost" data-action="login" data-value="${p}" aria-label="Continuer avec ${PROVIDER_LABEL[p] || p}">${ico(p)}${PROVIDER_LABEL[p] || p}</button>`).join('')}</div>
          <p class="lp-mention">Ton compte se crée à la première connexion<span class="lp-narrow">&nbsp;: il garde ton Lore et te laisse lancer des défis</span>.</p>` : ''}
        </div>
      </div>
    </div>
  </main>`;
}

/** « Jouer en invité » : l'écran ne reviendra plus seul sur cet appareil. */
actions.welcome = () => {
  store.set(WELCOME_KEY, 1);
  landing.open = null;
  homeUi.tab = 'play';
  ui.sheet = null;
  render();
};
actions.welcomeclose = () => { landing.open = null; ui.sheet = null; render(); };
// Menu → « À propos » : une couche au-dessus de l'accueil, que le bouton Retour referme (nav.js)
actions.about = () => {
  essai.start = 0;
  essai.pick = null;
  ui.sheet = null;
  ui.base = null;
  landing.open = 'about';
  render();
};

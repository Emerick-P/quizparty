// QuizParty — Classée 12 questions de l'onglet Lore : carte de l'accueil, file d'attente, fin de partie.
// La partie elle-même passe par les vues habituelles (question, correction) : le serveur envoie state.ranked.

const rankedUi = { queue: null, timer: null }; // queue : { since, waitMs } pendant la recherche d'adversaires

/** Grande carte « Classée » de l'onglet Lore. */
function rankedCard() {
  const pills = '<div class="rk-pills"><span>12 questions</span><span>15 s</span><span>6 joueurs</span></div>';
  const go = account.user
    ? `<button class="rk-go" data-action="rankedstart">${ico('play')} Lancer une classée</button>`
    : account.cfg?.enabled ? `<button class="rk-go" data-action="sheet" data-value="login">${ico('user')} Se connecter pour jouer</button>` : '';
  return `<section class="rk-card">
    <h2>${ico('swords')} Classée</h2>
    <p>12 questions contre 5 adversaires de ton niveau. Ton Lore bouge selon qui tu bats.</p>
    ${pills}${go}
  </section>`;
}

/** Recherche d'adversaires (au plus 10 s), à la place de l'onglet Lore. */
function rankedQueue() {
  const left = Math.max(0, Math.ceil((rankedUi.queue.since + rankedUi.queue.waitMs - Date.now()) / 1000));
  const name = esc(store.get(NAME_KEY) || account.user?.nickname || account.user?.name || 'Toi');
  const seats = [`<div class="rk-seat">${avatar(name)}<b>${name}</b><small>toi</small></div>`]
    .concat(Array.from({ length: 5 }, () => `<div class="rk-seat empty">${ico('user')}<small>…</small></div>`));
  return `<main class="rk-queue">
    <div class="rk-q-side">
      <p class="muted">Classée · recherche d’adversaires</p>
      <div class="rk-ring"><span>${left}</span></div>
      <p class="muted">Des joueurs de ton niveau, 10 s au plus. Les places libres sont prises par des parties enregistrées et des adversaires simulés.</p>
    </div>
    <div class="rk-q-side">
      <div class="rk-seats">${seats.join('')}</div>
      <button class="btn ghost" data-action="rankedcancel">Annuler</button>
    </div>
  </main>`;
}

/** Icône d'un adversaire : partie enregistrée (horloge) ou adversaire simulé. */
const seatIcon = (p) => (p.seat === 'ghost' ? `<span class="rk-ico" title="Partie enregistrée">${ico('clock')}</span>` : p.seat === 'bot' ? `<span class="rk-ico" title="Adversaire simulé">${ico('bot')}</span>` : '');

/** « il y a 2 h » */
function agoText(t) {
  const m = Math.max(1, Math.round((Date.now() - t) / 60_000));
  return m < 60 ? `il y a ${m} min` : `il y a ${Math.round(m / 60)} h`;
}

function rankedEnd() {
  const res = state.ranked?.result;
  if (!res) return `<main class="screen rk-end"><p class="muted">Calcul de ton Lore…</p></main>`;
  const lore = res.lore;
  const d = res.delta;
  const loreLine = !lore ? ''
    : lore.placed
      ? `<span class="cote-l">Lore</span><b class="rk-lore">${fmtRating(lore.rating)}</b>${res.justPlaced ? '<span class="rt-new">débloqué</span>' : Number.isFinite(d) ? `<span class="rk-delta ${d >= 0 ? 'up' : 'down'}">${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d)}</span>` : ''}`
      : `<span class="cote-l">Lore : placement ${lore.progress}/${lore.need} parties</span>`;
  const opp = res.opponents.map((o) => {
    const sub = o.type === 'bot' ? `adversaire simulé · Lore ${fmtRating(o.rating)}` : o.type === 'ghost' ? `${o.playedAt ? `partie d’${agoText(o.playedAt)}` : 'partie enregistrée'} · Lore ${fmtRating(o.rating)}` : `en ligne · Lore ${fmtRating(o.rating)}`;
    const tag = o.s === 1 ? '<span class="rk-res w">battu</span>' : o.s === 0 ? '<span class="rk-res l">devant</span>' : '<span class="rk-res">égalité</span>';
    return `<li>${avatar(o.name)}<span class="grow"><b>${esc(o.name)}</b>${seatIcon({ seat: o.type })}<small>${sub}</small></span>${tag}</li>`;
  }).join('');
  const me = state.players.find((p) => p.id === state.you);
  const note = res.noEffect ? 'Trop de questions revues récemment : cette partie ne change pas ton Lore.'
    : res.uncounted ? `${res.uncounted} question${res.uncounted > 1 ? 's' : ''} revue${res.uncounted > 1 ? 's' : ''} récemment n’${res.uncounted > 1 ? 'ont' : 'a'} pas compté pour ton Lore.` : '';
  return `<main class="screen rk-end">
    <section class="rk-head"><div class="rk-place"><b>${res.place}<sup>${res.place === 1 ? 're' : 'e'}</sup></b><span class="muted">sur ${res.players}</span></div><div class="rk-loreline">${loreLine}</div></section>
    <div class="rk-stats"><div><b>${res.correct}/${res.rounds}</b><small>bonnes</small></div><div><b>${res.beaten}/${res.opponents.length}</b><small>battus</small></div><div><b>${fmtRating(me?.score ?? 0)}</b><small>points</small></div></div>
    <ul class="rk-opps">${opp}</ul>
    ${note ? `<p class="rk-note">${ico('clock')} ${note}</p>` : ''}
    ${state.review?.length ? reviewButton('end') : `<p class="rk-lock">${ico('lock')} Revoir les questions : quand la série sera fermée (6 h au plus)</p>`}
    <div class="rk-btns"><button class="btn primary" data-action="rankedagain">Rejouer</button><button class="btn ghost" data-action="rankedhome">Accueil</button></div>
  </main>`;
}

function rankedStopQueue() {
  rankedUi.queue = null;
  clearInterval(rankedUi.timer);
  rankedUi.timer = null;
}

actions.rankedstart = async () => {
  const name = store.get(NAME_KEY) || account.user?.nickname || account.user?.name;
  if (!name) { toast('Choisis d’abord ton pseudo'); return openSheet('name'); }
  unlockAudio();
  const res = await send('ranked:start', { name });
  if (res.error) return toast(res.error);
  rankedUi.queue = { since: Date.now(), waitMs: res.waitMs ?? 10_000 };
  clearInterval(rankedUi.timer);
  rankedUi.timer = setInterval(render, 250); // compte à rebours de la file
  render();
};
actions.rankedcancel = async () => {
  rankedStopQueue();
  render();
  await send('ranked:cancel');
};
actions.rankedhome = async () => {
  await send('room:leave');
  leaveLocal();
};
actions.rankedagain = async () => {
  await send('room:leave');
  leaveLocal();
  actions.rankedstart();
};

socket.on('ranked:match', (m) => {
  rankedStopQueue();
  ui.sheet = null;
  enterRoom(m);
});
socket.on('ranked:error', ({ error } = {}) => {
  rankedStopQueue();
  render();
  toast(error || 'La partie n’a pas pu commencer');
});

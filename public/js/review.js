// QuizParty — Marque-page pendant la partie, liste « Revoir les questions » à la fin, signalement depuis la liste.
// Script classique (pas un module) : les fichiers de public/js partagent leurs déclarations, voir CLAUDE.md.
'use strict';

// =====================================================================  marque-page
// Pendant la partie, un seul geste : marquer la question (rien ne s'ouvre, rien n'est envoyé au serveur).
// Les questions marquées remontent en tête de la liste de fin. Pas au Défi du jour (anti-triche).
const MARKS_KEY = 'quizparty:marks';
const MARKS_MAX = 300;
const marks = () => new Set(store.get(MARKS_KEY) || []);
/** Identifiant de la manche en cours : le même que celui des lignes de la liste (server/review.js). */
function markKey(r) {
  const d = state.daily;
  if (d?.challenge) return `c:${d.challenge.id}:${r.index}`;
  if (d?.live) return `d:${d.live.id}:${r.index}`;
  return r.id;
}
function markButton() {
  const r = state?.round;
  if (!r || SCREEN || (state.daily && !state.daily.live && !state.daily.challenge)) return '';
  const key = markKey(r), on = marks().has(key);
  return `<button type="button" class="mark-btn ${on ? 'on' : ''}" data-action="mark" data-value="${esc(key)}" aria-pressed="${on}" aria-label="Marquer la question pour la revoir à la fin" title="Marquer pour la revoir à la fin">${ico('bookmark')}</button>`;
}
/** Bout droit de l'en-tête d'une question : le chrono (ou le décompte), puis le marque-page dans le coin. */
function headEnd(html) {
  const mark = markButton();
  return mark ? `<span class="qh-end">${html}${mark}</span>` : html;
}

// =====================================================================  liste de fin de partie
// Salon : sur l'écran de résultat seulement (les lignes arrivent avec l'état, state.review).
// Défi entre potes : dès qu'on l'a joué. Direct : tant que sa tuile est là (invité : gardée sur l'appareil).
const LISTS_KEY = 'quizparty:revues'; // invité : les questions de ses derniers directs, { id du créneau : lignes }
// src : { type: 'end' | 'challenge' | 'live', id }
const revue = { src: null, items: null, admin: false, error: null, loading: false, open: null };

const reviewButton = (type, id = '') =>
  `<button class="btn rq-open" data-action="revoir" data-type="${type}" data-id="${esc(id)}">${ico('bookmark')} Revoir les questions</button>`;
/** Les lignes affichées. */
const reviewData = () => (revue.src?.type === 'end' ? { items: state?.review ?? null, admin: !!state?.admin } : revue);
/** Invité : sa liste d'un direct, gardée à la fin de la partie. */
const liveList = (id) => store.get(LISTS_KEY)?.[id] ?? null;
function rememberLiveList(id, items) {
  const all = { ...(store.get(LISTS_KEY) || {}), [id]: items };
  store.set(LISTS_KEY, Object.fromEntries(Object.keys(all).sort().slice(-3).map((k) => [k, all[k]])));
}
async function loadReview() {
  const src = revue.src;
  if (!src || src.type === 'end' || revue.loading || accountPending()) return;
  revue.loading = true;
  const r = await send('review:get', { type: src.type, id: src.id, device: potesDevice() });
  if (revue.src !== src) return; // une autre liste a été ouverte entre-temps
  revue.loading = false;
  // Direct joué en invité puis connexion : la liste de l'appareil reste lisible
  const local = r.error && src.type === 'live' ? liveList(src.id) : null;
  revue.items = r.error ? local : r.items;
  revue.admin = !r.error && !!r.admin;
  revue.error = r.error && !local ? r.error : null;
  render();
}
/** Compte reconnu ou quitté : la liste sera redemandée. */
const forgetReview = () => Object.assign(revue, { items: null, error: null, loading: false });

function reviewRow(x, marked) {
  const open = revue.open === x.id;
  const m = x.mine;
  const state_ = !m ? 'none' : m.ok === null ? 'self' : m.ok ? 'ok' : 'ko';
  const same = m?.ok && (m.t === null || m.t.toLowerCase() === x.answer.toLowerCase());
  const mine = !m ? 'Pas de réponse' : m.t === null ? (m.ok ? 'Trouvé' : 'Raté') : same ? esc(x.answer) : `Toi : ${esc(m.t)}`;
  const short = x.kind === 'emoji' ? x.emojis : x.pitch || x.prompt;
  return `<li class="rq-item ${marked ? 'marked' : ''} ${open ? 'open' : ''}" data-key="rq:${x.id}">
    <button type="button" class="rq-head" data-action="rqtoggle" data-value="${x.id}" aria-expanded="${open}">
      <span class="rq-n">${x.n}</span>
      <span class="rq-text">
        <span class="rq-mode">${esc(x.mode)}${marked ? `<span class="rq-flagged">${ico('bookmark')} marquée</span>` : ''}</span>
        <span class="rq-q">${esc(short)}</span>
        ${same || x.kind === 'crossword' ? '' : `<span class="rq-a">Réponse : <b>${esc(x.answer)}</b></span>`}
        <span class="rq-mine ${state_}">${state_ === 'ok' ? ico('check') : state_ === 'ko' ? ico('x') : ''}<span>${mine}</span></span>
      </span>
    </button>
    ${open ? reviewDetail(x) : ''}
  </li>`;
}

/** Ligne dépliée : ce qu'on avait sous les yeux (jaquette, emojis, image ; le son n'est pas rejoué), et Signaler. */
function reviewDetail(x) {
  const img = x.image;
  const words = x.words ? `<ul class="rq-words">${x.words.map((w) => `
    <li class="${w.found === false ? 'ko' : w.found ? 'ok' : ''}"><span>${w.num} ${w.dir === 'across' ? '→' : '↓'} ${esc(w.clue)}</span><b>${esc(w.word)}</b></li>`).join('')}</ul>` : '';
  return `<div class="rq-body">
    ${x.pitch ? `<p class="rq-prompt">${esc(x.prompt)}</p>` : ''}
    ${x.emojis ? emojiLine(x.emojis, true) : ''}
    ${x.picture ? gamePicture(x.picture, true) : ''}
    ${img ? `<figure class="rq-img"><img src="${esc(img.url)}" alt="Jaquette" loading="lazy" onerror="this.parentNode.hidden=true">
      <figcaption>Jaquette${img.publisher ? ` © ${esc(img.publisher)}` : ''} · via <a href="${esc(img.pageUrl)}" target="_blank" rel="noopener">${esc(img.source)}</a></figcaption></figure>` : ''}
    ${x.year ? `<p class="rq-info">Sorti en ${x.year}</p>` : ''}
    ${x.mine?.note ? `<p class="rq-info">${esc(x.mine.note)}</p>` : ''}
    ${x.info ? `<p class="rq-info">${esc(x.info)}</p>` : ''}
    ${x.credit ? `<p class="rq-info">${esc(x.credit)}</p>` : ''}
    ${words}
    <button type="button" class="btn small ghost rq-report" data-action="flag" data-value="${x.id}">${ico('flag')} Signaler</button>
  </div>`;
}

function reviewBody() {
  const { items } = reviewData();
  if (!items) {
    if (revue.error) return `<p class="muted d-empty">${esc(revue.error)}</p>`;
    loadReview();
    return '<p class="muted">Chargement…</p>';
  }
  const marked = marks();
  // Les questions marquées d'abord, puis les autres dans l'ordre de la partie
  const list = [...items].sort((a, b) => marked.has(b.key) - marked.has(a.key));
  return `<ol class="rq">${list.map((x) => reviewRow(x, marked.has(x.key))).join('')}</ol>`;
}

// =====================================================================  signalement (depuis la liste)
// Réponse à accepter en plus, bonne réponse fausse, question à supprimer… Les retours sont enregistrés par le
// serveur (data/feedback.jsonl). Accepter une réponse ou supprimer une question est réservé à l'admin.
const report = { open: false, id: null, type: null };
const REPORT_TYPES = [
  ['accept', 'Accepter une autre réponse'],
  ['wrong', 'La bonne réponse est fausse'],
  ['remove', 'Question à supprimer'],
  ['other', 'Autre'],
];
const PLAYER_TYPES = [
  ['wrong', 'Erreur dans la question ou la réponse'],
  ['other', 'Autre souci'],
];
const reportedItem = () => (ui.sheet === 'revue' ? reviewData().items?.find((x) => x.id === report.id) : null);

/** Panneau Signaler, par-dessus la liste. */
function flagOverlay() {
  if (!report.open) return '';
  const x = reportedItem();
  if (!x) { report.open = false; return ''; }
  const types = reviewData().admin ? REPORT_TYPES.filter(([id]) => id !== 'accept' || x.typed) : PLAYER_TYPES;
  if (report.type && !types.some(([id]) => id === report.type)) report.type = null;
  const picks = report.type === 'accept' ? x.picks ?? [] : [];
  return `<div class="pause-overlay flag-overlay" data-key="flag"><form class="pause-card card report" onsubmit="return false">
    <h2>Signaler un souci</h2>
    <p class="muted small">Question ${x.n} : qu'est-ce qui ne va pas ?</p>
    <div class="report-types">${types.map(([id, label]) => `<button type="button" class="rchip ${report.type === id ? 'sel' : ''}" data-action="reportType" data-value="${id}">${label}</button>`).join('')}</div>
    <div class="report-fields" ${report.type ? '' : 'hidden'}>
      <label class="field" ${report.type === 'accept' ? '' : 'hidden'}>Réponse à accepter
        <input id="report-accept" maxlength="120" autocomplete="off" placeholder="Ex. : Zelda BOTW">
      </label>
      ${picks.length ? `<div class="report-picks"><span class="muted small">Réponses des joueurs :</span>${picks.map((t) => `<button type="button" class="rchip small" data-action="reportPick" data-value="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
      <label class="field">${report.type === 'other' ? 'Le souci' : 'Commentaire (facultatif)'}
        <textarea id="report-comment" maxlength="1000" rows="3" placeholder="${report.type === 'wrong' ? 'Ex. : la bonne réponse est…' : 'Précise si besoin'}"></textarea>
      </label>
    </div>
    <div class="report-actions">
      <button type="button" class="btn primary" data-action="reportSend" ${report.type ? '' : 'disabled'}>Envoyer</button>
      <button type="button" class="link" data-action="flagclose">Annuler</button>
    </div>
  </form></div>`;
}

actions.mark = (btn) => {
  const set = marks(), key = btn.dataset.value;
  if (!set.delete(key)) { set.add(key); buzz(30); }
  store.set(MARKS_KEY, [...set].slice(-MARKS_MAX));
  render();
};
actions.revoir = (btn) => {
  const { type, id } = btn.dataset;
  forgetReview();
  revue.src = { type, id };
  revue.open = null;
  revue.admin = false;
  if (type === 'live' && !account.user && !accountPending()) revue.items = liveList(id);
  openSheet('revue');
};
actions.rqtoggle = (btn) => {
  revue.open = revue.open === btn.dataset.value ? null : btn.dataset.value;
  render();
};
actions.flag = (btn) => { report.open = true; report.type = null; report.id = btn.dataset.value; render(); };
actions.flagclose = () => { report.open = false; render(); };
actions.reportType = (btn) => { report.type = btn.dataset.value; render(); };
actions.reportPick = (btn) => {
  const input = $('#report-accept');
  if (input) input.value = btn.dataset.value;
};
actions.reportSend = async (btn) => {
  const x = reportedItem();
  if (!x) return;
  if (!report.type) return toast('Choisis le type de retour');
  const accept = $('#report-accept')?.value.trim() || '';
  const comment = $('#report-comment')?.value.trim() || '';
  if (report.type === 'accept' && !accept) return toast('Écris la réponse à accepter');
  if (report.type === 'other' && !comment) return toast('Décris le souci en quelques mots');
  // Écran de résultat : le salon connaît la question ; sinon on dit de quel défi ou de quel direct elle vient
  const { type: from, id } = revue.src;
  const source = from === 'end' ? { from: 'room' } : { from, id, device: potesDevice(), name: store.get(NAME_KEY) || '' };
  btn.disabled = true;
  const r = await send('review:report', { ...source, round: x.round, type: report.type, accept, comment });
  btn.disabled = false;
  if (r.error) return toast(r.error);
  report.type = null;
  report.open = false;
  toast('Retour enregistré, merci !');
  render();
};

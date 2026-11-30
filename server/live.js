import crypto from 'node:crypto';
import { Room, COUNTDOWN_MS } from './room.js';
import { MODES, KINDS } from './games/index.js';
import { stats, answerRow } from './stats.js';
import { roundKey, priorOf } from './rating.js';
import { cellOf, gridText, refreshImages } from './daily.js';
import { scoreToken, modeOf } from './share.js';
import { store } from './store.js';
import { replyOf, reviewItems, parseJson } from './review.js';

/**
 * Quiz en direct, en solo : à heure fixe (heure de Paris), tout le monde reçoit les mêmes questions au même instant.
 *
 * - Un seul salon par créneau (LiveRoom) : un seul jeu de minuteries, donc un chrono identique pour tous
 *   (startsAt/endsAt en heure serveur, comme les salons). Chacun ne voit que lui-même : jamais les autres
 *   joueurs ni leur nombre (comptage dans les logs seulement).
 * - La salle d'attente ouvre LIVE_OPEN_MS avant l'heure ; on ne peut plus entrer une fois parti (reprise après
 *   une coupure réseau seulement). Pas d'inscription.
 * - Le direct fait bouger la cote (source 'live', poids 1) avec un petit bonus contre les voisins au classement.
 * - Tout est en mémoire : un redémarrage du serveur pendant un direct le coupe.
 */
export const LIVE_TZ = 'Europe/Paris';
export const LIVE_OPEN_MS = Number(process.env.LIVE_OPEN_MS ?? 5 * 60_000); // salle d'attente
const LIVE_MAX_PLAYERS = 1000;
const LIVE_REVEAL_MS = Number(process.env.LIVE_REVEAL_MS ?? 6000); // correction (pas de bouton « Suivant » en direct)
const VERSUS_NEIGHBOURS = 2; // cote : bonus contre les 2 joueurs juste au-dessus et juste en dessous
const NO_REPEAT = 1500; // questions tirées pour les derniers directs (environ une semaine), pas reposées ; en mémoire
const PARTS = ['quiz', 'vraifaux', 'estimation', 'covers', 'pitch', 'emoji']; // pas de sons (réservés)

/**
 * Un créneau par type de joueur. diff : niveau visé (a priori 1-5 de difficulty.json) ;
 * 'ramp' = de plus en plus dur (finale).
 */
export const LIVE_FORMATS = {
  midi: { name: 'Pause déj', tagline: 'Court et grand public, le temps d’un café', about: 'des questions grand public, le temps d’un café', rounds: 10, duration: 15, level: 'easy', diff: 'easy' },
  soir: { name: 'Apéro', tagline: 'Tous les jeux mélangés, difficulté variée', about: 'du simple au corsé, tous les jeux mélangés', rounds: 15, duration: 15, level: 'easy', diff: 'mixed' },
  nuit: { name: 'Hardcore', tagline: 'Les questions les plus dures, pour les vrais', about: 'les questions les plus dures, pour les vrais', rounds: 15, duration: 15, level: 'hard', diff: 'hard' },
  finale: { name: 'La finale', tagline: 'La grande du dimanche, de plus en plus dure', about: 'de plus en plus dure, la plus longue de la semaine', rounds: 20, duration: 15, level: 'hard', diff: 'ramp' },
};

/**
 * Créneaux (heure de Paris) : les mêmes du lundi au samedi ; le dimanche, la finale remplace l’Apéro et le Hardcore.
 * Modifiables par LIVE_SLOTS='{"week":[["12:45","midi"],…]}' (week, sat, sun).
 */
const WEEK_SLOTS = [['12:45', 'midi'], ['18:30', 'soir'], ['22:00', 'nuit']];
const DEFAULT_SLOTS = {
  week: WEEK_SLOTS,
  sat: WEEK_SLOTS,
  sun: [WEEK_SLOTS[0], ['21:00', 'finale']],
};
function slotTable() {
  try { return process.env.LIVE_SLOTS ? { ...DEFAULT_SLOTS, ...JSON.parse(process.env.LIVE_SLOTS) } : DEFAULT_SLOTS; } catch { return DEFAULT_SLOTS; }
}

// ---- heure de Paris
const partsFmt = new Intl.DateTimeFormat('en-GB', { timeZone: LIVE_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function parisParts(t) {
  const o = {};
  for (const { type, value } of partsFmt.formatToParts(new Date(t))) o[type] = Number(value);
  return o;
}
/** Instant (ms) d'une heure de Paris : « 2026-11-27 », 18, 30. Gère les changements d'heure. */
export function parisTime(day, h, m, sec = 0) {
  const [y, mo, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, m, sec);
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = parisParts(t);
    t += guess - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, sec);
  }
  return t;
}
const hmOf = (t) => { const p = parisParts(t); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; };
const dayOf = (t) => { const p = parisParts(t); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; };
const addDay = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
/** « aujourd'hui », « demain » ou le jour de la semaine (calculé ici, à l'heure de Paris du serveur). */
function whenOf(day, t) {
  const today = dayOf(t);
  if (day === today) return 'aujourd’hui';
  if (day === addDay(today, 1)) return 'demain';
  return WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
}

/**
 * Pour tester en local : LIVE_TEST_IN_MINUTES=3 ajoute un direct « Apéro » dans 3 minutes (à la minute pleine,
 * compté depuis le démarrage du serveur). Avec 5 ou moins, la salle d'attente est ouverte tout de suite.
 */
const TEST_SLOT = (() => {
  const n = Number(process.env.LIVE_TEST_IN_MINUTES);
  if (!(n > 0)) return null;
  const t = Math.ceil((Date.now() + n * 60_000) / 60_000) * 60_000;
  return { day: dayOf(t), time: hmOf(t) };
})();

/**
 * Directs exceptionnels (à thème, événements) : LIVE_EVENTS='[{"day":"2026-12-05","time":"20:00","format":"soir","name":"Spécial Zelda","tagline":"…","theme":"zelda"}]'.
 * Ils s'ajoutent aux créneaux habituels de leur jour (event: true, theme dans le créneau public).
 * Pour l'instant seul le cadre existe : les questions suivent le format, le tirage par thème reste à écrire (buildLive).
 */
function eventTable() {
  try { const t = process.env.LIVE_EVENTS ? JSON.parse(process.env.LIVE_EVENTS) : []; return Array.isArray(t) ? t : []; } catch { return []; }
}

/** Créneaux d'une journée (heure de Paris), triés. */
export function slotsOf(day) {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  const table = slotTable();
  const list = [...(wd === 0 ? table.sun : wd === 6 ? table.sat : table.week)].map(([hm, format]) => ({ hm, format }));
  if (TEST_SLOT?.day === day) list.push({ hm: TEST_SLOT.time, format: 'soir' });
  for (const e of eventTable()) {
    if (e?.day === day && typeof e.time === 'string') list.push({ hm: e.time, format: e.format, extra: { name: e.name, tagline: e.tagline, theme: e.theme ?? null, event: true } });
  }
  return list.filter(({ format }) => LIVE_FORMATS[format]).map(({ hm, format, extra }) => {
    const [h, m, sec = 0] = hm.split(':').map(Number); // « 18:30 » (les tests donnent aussi les secondes)
    const startsAt = parisTime(day, h, m, sec);
    return { id: `${day}T${hm}${extra ? '-evt' : ''}`, day, time: hm, format, startsAt, opensAt: startsAt - LIVE_OPEN_MS, ...(extra ? { event: true, name: extra.name, tagline: extra.tagline, theme: extra.theme } : {}) };
  }).sort((a, b) => a.startsAt - b.startsAt);
}
/** Programme de la semaine : une entrée par créneau (format et heure), avec ses jours (0 = dimanche). */
export function weekProgram() {
  const table = slotTable();
  const list = new Map();
  for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
    for (const [hm, id] of (wd === 0 ? table.sun : wd === 6 ? table.sat : table.week)) {
      if (!LIVE_FORMATS[id]) continue;
      const key = `${id}@${hm}`;
      const { name, about, diff, rounds, duration } = formatOf(id);
      if (!list.has(key)) list.set(key, { id, time: hm.slice(0, 5), name, about, diff, rounds, duration, days: [] });
      list.get(key).days.push(wd);
    }
  }
  return [...list.values()];
}
/** Prochain créneau pas encore parti (celui dont la salle d'attente est peut-être ouverte). */
export function nextSlot(t = Date.now()) {
  const day = dayOf(t);
  for (let i = 0; i < 3; i++) {
    const s = slotsOf(addDay(day, i)).find((x) => x.startsAt > t);
    if (s) return s;
  }
  return null;
}
export function publicSlot(s, t = Date.now()) {
  if (!s) return null;
  const f = formatOf(s.format);
  // Fin estimée du direct (questions + corrections) : sert seulement à distinguer « en cours » et « terminé »
  const endsAt = s.startsAt + f.rounds * (f.duration * 1000 + LIVE_REVEAL_MS) + 10_000;
  const status = t < s.opensAt ? 'upcoming' : t < s.startsAt ? 'open' : t < endsAt ? 'running' : 'done';
  return { id: s.id, time: s.time, day: s.day, format: s.format, event: !!s.event, theme: s.theme ?? null, name: s.name || f.name, tagline: s.tagline || f.tagline, rounds: f.rounds, duration: f.duration, startsAt: s.startsAt, opensAt: s.opensAt, endsAt, status, when: whenOf(s.day, t), open: status === 'open' };
}

// ---- questions d'un créneau
// Tests : parties courtes (LIVE_ROUNDS questions de LIVE_DURATION secondes)
function formatOf(id) {
  const f = LIVE_FORMATS[id];
  return { ...f, rounds: Number(process.env.LIVE_ROUNDS) || f.rounds, duration: Number(process.env.LIVE_DURATION) || f.duration };
}

/** Tire les questions selon le niveau visé, en piochant dans un lot 3 fois plus grand. */
export function buildLive(format, used) {
  const f = formatOf(format);
  const pool = MODES.mix.build(f.rounds * 3, used, { mixParts: PARTS, mixInput: 'mixed', level: f.level }, null);
  const prior = (r) => priorOf(roundKey(r, r.mixPart ?? 'mix') ?? '');
  // Niveau choisi jeu par jeu (sinon « dur » ne donnerait que des estimations), puis un de chaque jeu à tour de rôle
  const want = (r) => {
    const p = prior(r) + Math.random() * 0.8;
    return f.diff === 'easy' ? p : f.diff === 'hard' ? -p : Math.random();
  };
  const groups = new Map();
  for (const r of pool) {
    const k = r.mixPart ?? r.kind;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ r, w: want(r) });
  }
  const queues = [...groups.values()].map((g) => g.sort((x, y) => x.w - y.w)).sort(() => Math.random() - 0.5);
  const chosen = [];
  for (let i = 0; chosen.length < f.rounds && queues.some((q) => q.length); i++) {
    const q = queues[i % queues.length];
    if (q.length) chosen.push(q.shift().r);
  }
  // Finale : de plus en plus dur ; sinon l'ordre du tour de rôle (jamais deux fois le même jeu d'affilée)
  if (f.diff === 'ramp') chosen.sort((a, b) => prior(a) - prior(b));
  return chosen.map((r) => (r.kind === 'estimation' ? { ...r, absolute: true } : r));
}

/** Ordre des choix propre à chaque joueur (un « c'est la B » partagé ne sert à rien). */
const shuffled = (n) => {
  const o = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
};
const hasChoices = (r) => r.choices?.length > 2 && Number.isInteger(r.correctIndex) && (r.kind === 'qcm' || r.input === 'choice');

/** Table meta : une ligne par heure de créneau, réécrite le lendemain (la liste ne vaut que le jour même). */
const reviewKey = (slotId) => `direct:${String(slotId).slice(11)}`;
const liveRoundKey = (slotId, i) => `d:${slotId}:${i}`; // identifiant d'une manche (marque-page)

export class LiveRoom extends Room {
  constructor(io, code, slot, rounds, onClose, onFinish) {
    super(io, code);
    this.isLive = true;
    this.slot = slot;
    this.format = formatOf(slot.format);
    this.maxPlayers = LIVE_MAX_PLAYERS;
    this.planned = rounds;
    this.onClose = onClose;
    this.onFinish = onFinish;
    this.settings = { ...this.settings, mode: 'mix', rounds: rounds.length, duration: this.format.duration, mixParts: PARTS, mixInput: 'mixed' };
    this.sessionId = `live-${slot.id}`;
    this.best = 0;
    // Pas d'hôte : personne ne peut passer, mettre en pause, arrêter ni retirer un joueur
    Object.defineProperty(this, 'hostId', { get: () => null, set: () => {}, configurable: true });
    this.schedule(slot.startsAt - COUNTDOWN_MS, () => this.start());
  }

  /** On n'entre que dans la salle d'attente. */
  addPlayer(name, socket) {
    if (this.phase !== 'lobby' || Date.now() >= this.slot.startsAt) throw new Error('Le direct a commencé : rendez-vous au prochain !');
    return super.addPlayer(name, socket);
  }

  start() {
    if (this.phase !== 'lobby') return;
    if (!this.players.size) return this.close();
    console.log(`[direct] ${this.slot.id} (${this.format.name}) : ${this.players.size} joueur(s)`);
    this.rounds = JSON.parse(JSON.stringify(this.planned));
    for (const r of this.rounds) if (hasChoices(r)) r.orders = new Map(); // ordre des choix de chaque joueur
    this.protectMedia();
    this.roundIndex = -1;
    this.nextRound(this.slot.startsAt - COUNTDOWN_MS); // 1re question à l'heure pile, pour tout le monde
  }

  orderOf(r, pid) {
    if (!r?.orders) return null;
    if (!r.orders.has(pid)) r.orders.set(pid, shuffled(r.choices.length));
    return r.orders.get(pid);
  }

  /** Réponse à 4 choix : l'index affiché chez le joueur est converti dans l'ordre du serveur. */
  answer(playerId, payload = {}) {
    const r = this.round;
    const o = r && r.id === payload.roundId ? this.orderOf(r, playerId) : null;
    const answer = o && Number.isInteger(Number(payload.answer)) ? o[Number(payload.answer)] ?? -1 : payload.answer;
    this.quiet = true;
    let res;
    try { res = super.answer(playerId, { ...payload, answer }); } finally { this.quiet = false; }
    this.sendTo(playerId);
    return res;
  }

  /** Durée fixe pour tous : on n'arrête pas la question quand « tout le monde » a répondu. */
  checkAllAnswered() {}

  endQuestion() {
    if (!this.round || !['countdown', 'question'].includes(this.phase)) return;
    this.quiet = true;
    try { super.endQuestion(); } finally { this.quiet = false; }
    // Correction plus courte (pas de « Suivant ») : même heure de fin pour tous
    this.clearTimers();
    this.phaseEndsAt = this.phaseStartedAt + LIVE_REVEAL_MS;
    this.schedule(this.phaseEndsAt, () => this.nextRound());
    for (const p of this.players.values()) this.best = Math.max(this.best, p.score);
    this.broadcast();
  }

  finish() {
    // Réponses des comptes, gardées pour revoir la liste depuis un autre appareil (invité : sur le sien)
    const replies = {};
    for (const p of this.players.values()) {
      if (p.user?.id) replies[p.user.id] = this.rounds.map((r) => replyOf(r, p.id));
    }
    this.onFinish?.({ id: this.slot.id, rounds: this.planned, replies });
    super.finish();
    console.log(`[direct] ${this.slot.id} terminé`);
  }

  reviewEntry(r, i, pid) {
    return r.scored ? { key: liveRoundKey(this.slot.id, i), reply: replyOf(r, pid) } : null;
  }

  // Joueurs qui entrent, partent ou se reconnectent : seul l'intéressé reçoit l'état (les autres ne voient personne)
  attach(player, socket) { this.quiet = true; try { super.attach(player, socket); } finally { this.quiet = false; } this.sendTo(player.id); }
  detach(socket) { this.quiet = true; try { super.detach(socket); } finally { this.quiet = false; } }
  removePlayer(id, reason) {
    if (reason === 'kick') throw new Error('Pas de ça en direct');
    this.quiet = true;
    try { super.removePlayer(id, reason); } finally { this.quiet = false; }
    if (!this.players.size && this.phase !== 'lobby') this.close();
  }
  setUser(...a) { this.quiet = true; try { super.setUser(...a); } finally { this.quiet = false; } this.sendTo(a[0]); }
  setLook(...a) { this.quiet = true; try { super.setLook(...a); } finally { this.quiet = false; } this.sendTo(a[0]); }
  renamePlayer() { throw new Error('Pseudo fixé pendant le direct'); }

  pause() { throw new Error('Pas de pause en direct'); }
  resume() {}
  skip() { throw new Error('Pas de « Passer » en direct'); }
  stop() { throw new Error('Le direct ne s’arrête pas'); }
  updateSettings() { throw new Error('Réglages fixes en direct'); }
  resetTotals() {}
  linkSteam() { throw new Error('Pas de « Ta bande » en direct'); }
  attachScreen() { throw new Error('Pas de mode télé en direct'); }

  broadcast() {
    if (this.quiet) return;
    super.broadcast();
  }

  sendTo(pid) {
    const p = this.players.get(pid);
    if (p?.connected && p.socketId) this.io.to(p.socketId).emit('state', this.view(p.id));
  }

  close() {
    this.destroy();
  }

  destroy() {
    super.destroy();
    this.onClose?.(this);
    this.onClose = null;
  }

  /** Salle d'attente encore vide : gardée jusqu'au départ (le ménage des salons vides ne la touche pas). */
  get waiting() {
    return this.phase === 'lobby' && Date.now() < this.slot.startsAt;
  }

  /** Cote et stats : chaque compte, avec un petit bonus contre ses voisins au classement final. */
  recordStats(players) {
    const accounts = players.filter((p) => p.user?.id);
    if (!accounts.length || !stats.enabled) return;
    const ranked = [...accounts].sort((a, b) => b.score - a.score);
    for (const p of accounts) {
      const answers = [];
      this.rounds.forEach((r, i) => {
        if (!r.scored) return;
        const a = r.answers?.get(p.id);
        answers.push(answerRow({ round: r, roundIndex: i, mode: 'mix', answered: !!a, value: a?.value, result: { ...r.scored.get(p.id), timeMs: a?.timeMs } }));
      });
      const i = ranked.indexOf(p);
      const versus = ranked.slice(Math.max(0, i - VERSUS_NEIGHBOURS), i + VERSUS_NEIGHBOURS + 1)
        .filter((o) => o !== p && o.user.id !== p.user.id)
        .map((o) => ({ userId: o.user.id, score: p.score > o.score ? 1 : p.score < o.score ? 0 : 0.5 }));
      stats.recordGame({ userId: p.user.id, source: 'live', sessionId: this.sessionId, mode: 'live', score: p.score, rank: null, players: 1, won: false, answers, versus })
        .then((game) => { this.showRating(p.id, game); this.sendTo(p.id); });
    }
  }

  showRating(pid, game) {
    this.quiet = true;
    try { super.showRating(pid, game); } finally { this.quiet = false; }
  }

  /** Mes cases (une par manche) : 🟩 vite, 🟨 trouvé, 🟥 raté. */
  cellsOf(pid) {
    return this.planned.map((_, i) => {
      const r = this.rounds[i];
      if (!r?.scored) return i < this.roundIndex || (i === this.roundIndex && this.phase === 'reveal') ? 'miss' : 'none';
      const res = r.scored.get(pid);
      const a = r.answers.get(pid);
      return cellOf(res && { kind: r.kind, correct: !!res.correct, exact: !!res.exact, points: res.points ?? 0, timeMs: a?.timeMs ?? Infinity, durationMs: r.durationMs });
    });
  }

  view(pid) {
    const v = super.view(pid);
    const me = v.players.find((p) => p.id === pid);
    v.players = me ? [me] : [];
    const r = this.round;
    const o = this.orderOf(r, pid);
    if (v.round) {
      delete v.round.answeredCount;
      delete v.round.expected;
      v.round.reported = 0;
      if (o) {
        v.round.choices = o.map((i) => r.choices[i]);
        if (Number.isInteger(v.round.yourAnswer)) v.round.yourAnswer = o.indexOf(v.round.yourAnswer);
      }
    }
    if (v.reveal) {
      const rv = { ...v.reveal };
      delete rv.counts; // combien ont choisi chaque réponse : trahirait le nombre de joueurs
      rv.results = (rv.results ?? []).filter((x) => x.playerId === pid).map((x) => (o && Number.isInteger(x.answer) ? { ...x, answer: o.indexOf(x.answer) } : x));
      if (rv.missed) rv.missed = rv.missed.filter((x) => x.playerId === pid);
      if (o && Number.isInteger(rv.correctIndex)) rv.correctIndex = o.indexOf(rv.correctIndex);
      v.reveal = rv;
    }
    const cells = pid ? this.cellsOf(pid) : [];
    const mine = this.players.get(pid);
    v.daily = {
      live: { ...publicSlot(this.slot), best: this.phase === 'end' ? this.best : null },
      cells,
      grid: gridText(cells.filter((c) => c !== 'none')),
      correct: this.rounds.filter((x) => x.scored?.get(pid)?.correct).length,
      rounds: this.planned.length,
      account: !!mine?.user,
      share: this.phase === 'end' && mine ? scoreToken({
        type: 'direct', id: publicSlot(this.slot).name, at: this.slot.startsAt, score: mine.score,
        correct: this.rounds.filter((x) => x.scored?.get(pid)?.correct).length, cells, modes: this.planned.map(modeOf), name: mine.name,
      }) : null,
    };
    return v;
  }
}

/** Cases et jeton de partage d'un direct enregistré (game : ligne game_results, answers : ses réponses).
 *  Vide tant que toutes les réponses ne sont pas en base. */
function resultDetail(slot, game, answers, name) {
  if (!slot || !game.rounds || answers.length < game.rounds) return {};
  const rows = [...answers].sort((a, b) => a.round_index - b.round_index);
  const { duration } = formatOf(slot.format);
  const cells = rows.map((a) => cellOf({
    kind: a.kind, correct: !!a.correct, points: a.points ?? 0, timeMs: a.time_ms ?? Infinity,
    durationMs: duration * 1000 + (KINDS[a.kind]?.bonusMs?.({ input: a.input }) ?? 0),
  }));
  const share = scoreToken({
    type: 'direct', id: publicSlot(slot).name, at: slot.startsAt, score: game.score, correct: game.correct, cells,
    modes: rows.map((a) => modeOf({ mixPart: a.mode === 'mix' ? undefined : a.mode, kind: a.kind })), name,
  });
  return { grid: gridText(cells), share };
}

/** Les créneaux : salle d'attente ouverte à l'heure, questions tirées une fois, réveil du serveur. */
export class Live {
  constructor(manager) {
    this.manager = manager;
    this.rooms = new Map(); // id du créneau → LiveRoom
    this.used = new Set();
    this.recent = []; // clés posées dans les derniers directs (dans l'ordre)
    this.reviews = new Map(); // clé meta → { id, rounds, replies } : les questions des directs du jour
    this.timer = null;
    const n = nextSlot();
    if (n) console.log(`[direct] prochain : ${n.id} heure de Paris (${formatOf(n.format).name}), dans ${Math.round((n.startsAt - Date.now()) / 60_000)} min`);
    this.plan();
    // Render (offre gratuite) s'endort après 15 min sans visite : on se garde éveillé autour d'un direct
    this.awake = setInterval(() => this.keepAwake(), 4 * 60_000);
    this.awake.unref?.();
  }

  /** Ouvre la salle d'attente du prochain créneau à l'heure (minuterie relancée à chaque créneau). */
  plan() {
    clearTimeout(this.timer);
    const s = nextSlot();
    if (!s) return;
    const wait = Math.min(Math.max(0, s.opensAt - Date.now()), 6 * 3600_000); // re-planifié toutes les 6 h au plus
    this.timer = setTimeout(() => {
      if (Date.now() >= s.opensAt) {
        this.open(s);
        this.manager.push?.notify(publicSlot(s)); // une seule notification par direct (voir push.js)
      }
      setTimeout(() => this.plan(), 1000).unref?.();
    }, wait);
    this.timer.unref?.();
  }

  /** La salle du créneau (créée à l'ouverture, avec ses questions). */
  open(s) {
    if (this.rooms.has(s.id)) return this.rooms.get(s.id);
    if (Date.now() >= s.startsAt || Date.now() < s.opensAt) return null;
    const before = new Set(this.used);
    const rounds = buildLive(s.format, this.used);
    for (const k of this.used) if (!before.has(k)) this.recent.push(k);
    while (this.recent.length > NO_REPEAT) this.used.delete(this.recent.shift());
    let code;
    do code = `D${crypto.randomBytes(6).toString('hex').toUpperCase()}`; while (this.manager.rooms.has(code));
    const room = new LiveRoom(this.manager.io, code, s, rounds, (rm) => {
      this.rooms.delete(s.id);
      if (this.manager.rooms.get(rm.code) === rm) this.manager.rooms.delete(rm.code);
    }, (row) => this.saveReview(row));
    this.rooms.set(s.id, room);
    this.manager.rooms.set(code, room);
    return room;
  }

  /** Questions (et réponses des comptes) d'un direct fini : en mémoire et en base, pour survivre à un redémarrage. */
  saveReview(row) {
    const key = reviewKey(row.id);
    this.reviews.set(key, row);
    store.setMeta(key, JSON.stringify(row)).catch((err) => console.error('[direct] liste :', err.message));
  }

  /** Un direct du jour terminé, tant que sa tuile est visible ; sinon refusé. */
  async finished(slotId, t = Date.now()) {
    const gone = 'La liste de ce direct n’est plus disponible';
    const slot = slotsOf(dayOf(t)).find((s) => s.id === slotId);
    const room = this.rooms.get(slotId);
    if (!slot || publicSlot(slot, t).status !== 'done' || (room && room.phase !== 'end')) throw new Error(gone);
    const key = reviewKey(slotId);
    const row = this.reviews.get(key)?.id === slotId ? this.reviews.get(key) : parseJson(await store.getMeta(key).catch(() => null));
    if (row?.id !== slotId) throw new Error(gone);
    return row;
  }

  /** Liste « Revoir les questions » d'un direct pour un compte qui l'a joué (un invité a la sienne sur son appareil). */
  async review(slotId, userId, t = Date.now()) {
    const row = await this.finished(slotId, t);
    const replies = userId ? row.replies?.[userId] : null;
    if (!replies) throw new Error('Tu n’as pas joué ce direct');
    const items = row.rounds.flatMap((r, i) => reviewItems(refreshImages(structuredClone(r)), { round: i, key: liveRoundKey(slotId, i), mode: 'mix', reply: replies[i] }));
    return { items };
  }

  info(t = Date.now()) {
    const next = nextSlot(t);
    const day = dayOf(t);
    const today = slotsOf(day).map((s) => publicSlot(s, t));
    const upcoming = [...today.filter((s) => s.startsAt > t), ...slotsOf(addDay(day, 1)).map((s) => publicSlot(s, t))].slice(0, 4);
    return { next: publicSlot(next, t), upcoming, today, program: weekProgram() };
  }

  /** Mes directs d'aujourd'hui (compte connecté) : { id du créneau : { score, correct, rounds, grid, share } }.
   *  grid et share (cases et jeton de partage) sont refaits depuis les réponses enregistrées. Rien pour un invité. */
  async mine(userId, name, t = Date.now()) {
    if (!userId || !stats.enabled) return {};
    const slots = slotsOf(dayOf(t));
    if (!slots.length) return {};
    const rows = await stats.gamesOf(userId, 'live', slots.map((s) => `live-${s.id}`));
    const answers = await stats.answersOf(userId, rows.map((r) => r.id));
    const out = {};
    for (const r of rows) {
      const id = String(r.session_id).replace(/^live-/, '');
      const slot = slots.find((s) => s.id === id);
      out[id] = { score: r.score ?? 0, correct: r.correct ?? 0, rounds: r.rounds ?? 0, ...resultDetail(slot, r, answers.filter((a) => a.game_id === r.id), name) };
    }
    return out;
  }

  /** Entrer dans la salle d'attente du créneau ouvert. */
  join(socket, name) {
    const s = nextSlot();
    if (!s || Date.now() < s.opensAt) throw new Error('La salle d’attente n’est pas encore ouverte');
    const room = this.open(s);
    if (!room) throw new Error('Le direct a commencé : rendez-vous au prochain !');
    this.manager.leave(socket);
    const p = room.addPlayer(name, socket);
    return { ok: true, code: room.code, token: p.token, playerId: p.id };
  }

  keepAwake() {
    const url = process.env.RENDER_EXTERNAL_URL;
    if (!url) return;
    const t = Date.now();
    const s = nextSlot(t - 30 * 60_000); // le créneau en cours (fin ≈ 30 min après le départ) ou le prochain
    // Éveillé dès 45 min avant la salle d'attente : la notification doit partir à l'heure, même si GitHub
    // (live-wake.yml) réveille le serveur en avance pour couvrir ses propres retards
    const near = s && t > s.opensAt - 45 * 60_000 && t < s.startsAt + 30 * 60_000;
    if (near || this.rooms.size) fetch(`${url}/health`).catch(() => {});
  }
}

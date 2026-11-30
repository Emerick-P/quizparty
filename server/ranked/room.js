import crypto from 'node:crypto';
import { Room } from '../room.js';
import { refreshImages } from '../daily.js';
import { LORE } from '../lore.js';

/**
 * Partie classée à 6 places (R5, R6, R10) : les vrais joueurs ont une connexion ; fantômes et adversaires
 * simulés n'en ont pas, leurs réponses sont préparées au lancement et posées par le serveur à
 * startsAt + temps enregistré (R6.2). Le moteur de Room fait le reste (chrono, latence, scores).
 * - Une manche se termine quand tous les vrais joueurs connectés ont répondu, ou à endsAt ; les réponses
 *   pas encore tombées sont alors posées d'un coup, avec leur temps (R6.3).
 * - Pas de pause ni de « passer » (R6.4). Partir ou se déconnecter ne retire pas le joueur : il reprend
 *   avec son jeton, la partie compte toujours (R6.5).
 * - Choix dans un ordre propre à chaque vrai joueur (R2.6) : la manche garde l'ordre d'origine de la série,
 *   seule la vue et la réponse reçue sont traduites.
 * L'enregistrement (duels, Lore, base) est fait par ranked/index.js (record).
 */
export class MatchRoom extends Room {
  constructor(io, code, { series, ranked }) {
    super(io, code);
    this.isRanked = true;
    this.maxPlayers = LORE.seats;
    this.series = series;
    this.ranked = ranked;
    this.settings = { ...this.settings, mode: 'mix', rounds: LORE.rounds, duration: LORE.duration, mixInput: 'mixed' };
    this.planned = new Map(); // id d'un fantôme / adversaire simulé → réponses par manche [{ value, timeMs }]
    this.seats = new Map(); // id → { type: 'player' | 'ghost' | 'bot', target, at, userId, lore, rd, counted }
    this.recorded = false;
  }

  // Salle jamais vidée en cours de partie (les absents gardent leur place) ; après la fin, comme un salon
  get emptySince() {
    return this.phase === 'end' ? this._emptySince ?? null : null;
  }
  set emptySince(v) {
    this._emptySince = v;
  }

  /** Vrai joueur (compte connecté) : place, Lore d'avant la partie, questions comptées. */
  addRanked(socket, name, seat) {
    const p = this.addPlayer(name, socket);
    this.seats.set(p.id, { type: 'player', ...seat });
    return p;
  }

  /** Fantôme ou adversaire simulé : une place sans connexion. */
  addSim(name, seat, plan, look = null) {
    const id = crypto.randomBytes(5).toString('hex');
    this.players.set(id, {
      id, token: null, name: this.uniqueName(name), socketId: null, connected: false, sim: true,
      score: 0, lastPoints: 0, total: 0, wins: 0, rtt: 0, timers: {}, steam: null, user: null, look, fromRound: 0,
    });
    this.seats.set(id, seat);
    this.planned.set(id, plan);
    return id;
  }

  get realPlayers() {
    return [...this.players.values()].filter((p) => !p.sim);
  }

  start() {
    if (this.roundIndex >= 0) throw new Error('Partie déjà commencée');
    this.rounds = JSON.parse(JSON.stringify(this.series.rounds)).map((r) => {
      r.origin = true; // choix dans l'ordre d'origine de la série (enregistré tel quel, R2.6)
      return refreshImages(r);
    });
    this.protectMedia();
    // Ordre des choix de chaque vrai joueur (Vrai/Faux garde le sien)
    for (const r of this.rounds) {
      if (!this.isChoice(r) || !(r.choices.length > 2)) continue;
      r.perms = {};
      for (const p of this.realPlayers) r.perms[p.id] = permutation(r.choices.length);
    }
    for (const p of this.players.values()) { p.score = 0; p.lastPoints = 0; }
    this.sessionId = `${this.series.id}-${Date.now().toString(36)}`;
    this.roundIndex = -1;
    this.nextRound();
  }

  isChoice(r) {
    return Array.isArray(r.choices) && r.input !== 'text' && r.kind !== 'typed' && r.kind !== 'estimation';
  }

  nextRound(now = Date.now()) {
    super.nextRound(now);
    const r = this.round;
    if (!r || this.phase !== 'countdown') return;
    const i = this.roundIndex;
    for (const [id, plan] of this.planned) {
      const a = plan[i];
      if (!a || !(a.timeMs <= r.durationMs)) continue;
      this.schedule(r.startsAt + a.timeMs, () => {
        if (this.round !== r || r.answers.has(id) || !['countdown', 'question'].includes(this.phase)) return;
        r.answers.set(id, { value: a.value, timeMs: a.timeMs });
        this.broadcast();
      });
    }
  }

  endQuestion() {
    const r = this.round;
    if (r && ['countdown', 'question'].includes(this.phase)) {
      for (const [id, plan] of this.planned) {
        const a = plan[this.roundIndex];
        if (a && !r.answers.has(id) && a.timeMs <= r.durationMs) r.answers.set(id, { value: a.value, timeMs: a.timeMs });
      }
    }
    super.endQuestion();
  }

  /** Réponse d'un vrai joueur : l'index affiché chez lui est traduit en index d'origine. */
  answer(playerId, payload = {}) {
    const r = this.round;
    const perm = r?.perms?.[playerId];
    if (perm && r.id === payload.roundId) {
      const i = Number(payload.answer);
      if (!Number.isInteger(i) || i < 0 || i >= perm.length) return { error: 'Réponse invalide' };
      return super.answer(playerId, { ...payload, answer: perm[i] });
    }
    return super.answer(playerId, payload);
  }

  view(pid) {
    const v = super.view(pid);
    const r = this.round;
    const perm = r?.perms?.[pid];
    const shown = (i) => (perm && Number.isInteger(i) ? perm.indexOf(i) : i);
    if (perm && v.round) {
      if (v.round.choices) v.round.choices = perm.map((i) => r.choices[i]);
      if (Number.isInteger(v.round.yourAnswer)) v.round.yourAnswer = shown(v.round.yourAnswer);
    }
    if (perm && v.reveal) {
      v.reveal = { ...v.reveal };
      if (Number.isInteger(v.reveal.correctIndex)) v.reveal.correctIndex = shown(v.reveal.correctIndex);
      if (Array.isArray(v.reveal.counts)) v.reveal.counts = perm.map((i) => this.reveal.counts[i]);
      if (v.reveal.results) v.reveal.results = v.reveal.results.map((x) => ({ ...x, answer: shown(x.answer) }));
    }
    // « n / 6 ont répondu » (R10.2) : toutes les places comptent
    if (v.round) v.round.expected = this.players.size;
    // Adversaires (R10.1) : vrai joueur (pseudo), fantôme (pseudo + date de sa partie), adversaire simulé (« Joueur 1600 »)
    v.players = v.players.map((p) => {
      const s = this.seats.get(p.id) ?? {};
      // Fantômes et adversaires simulés : toujours « présents » à l'écran (ils n'ont pas de connexion)
      return { ...p, connected: s.type === 'ghost' || s.type === 'bot' ? true : p.connected, seat: s.type ?? 'player', target: s.type === 'bot' ? s.target : null, playedAt: s.type === 'ghost' ? s.at : null };
    });
    v.ranked = {
      seriesReady: this.phase === 'end' ? this.ranked?.book.reviewReady(this.series.id) ?? false : false,
      result: this.phase === 'end' && pid != null ? this.players.get(pid)?.rankedResult ?? null : null,
    };
    return v;
  }

  /** « Revoir les questions » seulement quand la série est fermée et sa dernière partie finie (R4.6, R10.3). */
  get reviewable() {
    return this.phase === 'end' && !!this.ranked?.book.reviewReady(this.series.id);
  }

  /** Partir pendant la partie ne retire pas le joueur (la partie compte, R6.5) : il est seulement déconnecté. */
  removePlayer(id, reason) {
    const p = this.players.get(id);
    if (p && !p.sim && this.phase !== 'end') {
      const socket = p.socketId && this.io.sockets.sockets.get(p.socketId);
      if (socket) {
        socket.leave(this.channel);
        socket.data = { user: socket.data.user ?? null };
      }
      p.connected = false;
      p.socketId = null;
      this.broadcast();
      this.checkAllAnswered();
      return;
    }
    super.removePlayer(id, reason);
  }

  pause() { throw new Error('Pas de pause en classée'); }
  resume() {}
  skip() { throw new Error('Pas de « Passer » en classée'); }
  updateSettings() { throw new Error('La classée a des réglages fixes'); }
  resetTotals() {}
  linkSteam() { throw new Error('Pas de « Ta bande » en classée'); }
  stop() {}

  /** Fin de partie : duels, Lore et enregistrement (ranked/index.js), une seule fois. */
  recordStats() {
    if (this.recorded) return;
    this.recorded = true;
    this.ranked?.record(this).catch((err) => console.error('[classée] enregistrement :', err.message));
  }

  destroy() {
    if (!this.recorded && this.ranked) this.ranked.abandon(this);
    super.destroy();
  }
}

function permutation(n) {
  const order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

import crypto from 'node:crypto';
import { store as defaultStore } from '../store.js';
import { stats as defaultStats, answerRow } from '../stats.js';
import { roundKey } from '../rating.js';
import { LORE, botTargets, botProfile, duelScore, countedRounds, isSuspect } from '../lore.js';
import { createLoreData } from './data.js';
import { SeriesBook } from './series.js';
import { MatchRoom } from './room.js';
import { cleanName } from '../room.js';
import { planBot, valueFor, shiftFor, botName } from './bots.js';
import { createCalibration } from './calibration.js';

/**
 * Classée 12 questions de l'onglet Lore : file d'attente (R5.1), lancement d'une partie à 6 places
 * (vrais joueurs, fantômes, adversaires simulés), enregistrement (duels, Lore, base) et calibration de nuit.
 * Réservée aux comptes connectés (R1.4). Le Boss du jour réutilisera duels et adversaires simulés.
 */
export const QUEUE = {
  waitMs: Number(process.env.RANKED_QUEUE_MS ?? 10_000), // 10 s au plus (R5.1)
  widenEveryMs: 2000, // écart élargi de 50 toutes les 2 s…
  widenBy: 50,
  maxWidth: 400, // … jusqu'à ±400
  tickMs: 250,
};
const DAY = 86_400_000;

export class Ranked {
  constructor(manager, { store = defaultStore, stats = defaultStats, rng = Math.random } = {}) {
    this.manager = manager;
    this.store = store;
    this.stats = stats;
    this.rng = rng;
    this.data = createLoreData(store);
    this.book = new SeriesBook(store, this.data, { blocked: () => this.blocked(), rng });
    this.calibration = createCalibration({ store, data: this.data });
    this.queue = []; // { socket, user, name, lore, close, since }
    this.lastGhosts = new Map(); // userId → fantômes de sa dernière partie (pas deux de suite, R5.3)
    this.ready = this.book.load();
    this.timer = setInterval(() => this.tick(), QUEUE.tickMs);
    this.timer.unref?.();
    this.sweeper = setInterval(() => this.book.sweep(), 60_000);
    this.sweeper.unref?.();
    this.calibration.schedule(() => this.book.purge());
  }

  get enabled() {
    return this.stats.enabled;
  }

  /**
   * Questions interdites en classée (R2.2) : passées dans un direct ou un Défi du jour depuis 30 jours,
   * et celles du Défi du jour en cours. Cache de 30 min.
   */
  async blocked(now = Date.now()) {
    if (this.blockedCache && now - this.blockedCache.at < 30 * 60_000) return this.blockedCache.set;
    const set = new Set();
    try {
      const rows = await this.data.all('answers', { inList: { source: ['live', 'daily'] }, gte: { created_at: new Date(now - 30 * DAY).toISOString() }, select: 'question_key' }, 10);
      for (const r of rows) if (r.question_key) set.add(r.question_key);
    } catch {}
    try {
      const today = await this.manager?.daily?.challenge();
      for (const r of today?.rounds ?? []) {
        const k = roundKey(r, 'mix');
        if (k) set.add(k);
      }
    } catch {}
    this.blockedCache = { at: now, set };
    return set;
  }

  /** Onglet Lore ouvert : Lore affichable et minimum de séries tenu (R4.2). */
  async info(user) {
    if (!user) return { account: false };
    await this.ready;
    const [pub, lore] = await Promise.all([this.stats.ratingOf(user.id).catch(() => null), this.stats.loreOf(user.id)]);
    this.book.ensure({ userId: user.id, lore: lore.rating }).catch((err) => console.error('[classée] séries :', err.message));
    return { account: true, lore: pub, waiting: this.queue.some((e) => e.user.id === user.id) };
  }

  // ------------------------------------------------------------------ file d'attente (R5.1)

  async enqueue(socket, name) {
    const user = socket.data.user;
    if (!user) throw new Error('Connecte-toi pour jouer en classée');
    if (!this.enabled) throw new Error('Classée indisponible pour le moment');
    await this.ready;
    if (this.queue.some((e) => e.user.id === user.id)) return { ok: true, queued: true };
    const [lore, close] = await Promise.all([this.stats.loreOf(user.id), this.data.close(user.id)]);
    this.queue.push({ socket, user, name, lore, close, since: Date.now() });
    return { ok: true, queued: true, waitMs: QUEUE.waitMs };
  }

  cancel(socket) {
    this.queue = this.queue.filter((e) => e.socket !== socket);
  }

  tick(now = Date.now()) {
    this.queue = this.queue.filter((e) => e.socket.connected !== false);
    const taken = new Set();
    for (const e of [...this.queue].sort((a, b) => a.since - b.since)) {
      if (taken.has(e)) continue;
      const waited = now - e.since;
      const width = Math.min(QUEUE.maxWidth, LORE.band + QUEUE.widenBy * Math.floor(waited / QUEUE.widenEveryMs));
      const group = [e];
      for (const o of this.queue) {
        if (group.length >= LORE.seats) break;
        if (o === e || taken.has(o) || Math.abs(o.lore.rating - e.lore.rating) > width) continue;
        // Deux proches ne sont pas regroupés (ni deux onglets du même compte)
        if (group.some((g) => g.user.id === o.user.id || g.close.has(o.user.id) || o.close.has(g.user.id))) continue;
        group.push(o);
      }
      if (group.length >= LORE.seats || waited >= QUEUE.waitMs) {
        for (const g of group) taken.add(g);
        this.launch(group).catch((err) => {
          console.error('[classée] lancement :', err.message);
          for (const g of group) g.socket.emit('ranked:error', { error: 'La partie n’a pas pu commencer, réessaie' });
        });
      }
    }
    if (taken.size) this.queue = this.queue.filter((e) => !taken.has(e));
  }

  // ------------------------------------------------------------------ lancement

  async launch(group, now = Date.now()) {
    const members = group.map((e) => ({ userId: e.user.id, lore: e.lore.rating }));
    const series = group.length === 1 ? await this.book.pick(members[0], now) : await this.book.forGroup(members, now);
    const center = members.reduce((t, m) => t + m.lore, 0) / members.length;
    const [qMap, excluded] = await Promise.all([this.data.questionRatings(now), this.data.excluded(now)]);
    // Questions comptées de chacun : vues avant cette partie (instantané pris avant de marquer la série vue)
    const seens = await Promise.all(group.map((e) => this.data.seen(e.user.id, now)));

    // Fantômes (R5.3) : ni un membre, ni un proche d'un membre, ni un fantôme de sa partie précédente
    const avoid = new Set(group.flatMap((e) => [e.user.id, ...e.close, ...(this.lastGhosts.get(e.user.id) ?? [])]));
    const ghosts = this.book.ghostsFor(series, { userId: null, close: avoid, excluded })
      .sort((a, b) => Math.abs(a.lore - center) - Math.abs(b.lore - center))
      .slice(0, LORE.seats - group.length);
    const ghostSeats = [];
    for (const g of ghosts) {
      try {
        ghostSeats.push({ g, plan: await this.ghostPlan(series, g.gameId) });
      } catch (err) {
        console.error('[classée] fantôme :', err.message);
      }
    }
    const names = await this.namesOf(ghostSeats.map((x) => x.g.userId));
    const shifts = await this.calibration.shifts();
    const botSeats = [];
    for (const target of botTargets(center, LORE.seats - group.length - ghostSeats.length)) {
      const profile = botProfile(target, { rng: this.rng, shift: shiftFor(shifts, target) });
      botSeats.push({ target, plan: await planBot({ rounds: series.rounds, keys: series.keys, profile, data: this.data, qMap, seriesId: series.id, rng: this.rng }) });
    }

    // Tout est prêt : la partie peut partir (plus aucune attente de la base avant le premier chrono)
    let code;
    do code = `R${crypto.randomBytes(6).toString('hex').toUpperCase()}`; while (this.manager.rooms.has(code));
    const room = new MatchRoom(this.manager.io, code, { series, ranked: this });
    this.manager.rooms.set(code, room);
    group.forEach((e, i) => {
      this.manager.leave(e.socket);
      const counted = countedRounds(series.keys, seens[i], now);
      const p = room.addRanked(e.socket, e.name, { userId: e.user.id, lore: e.lore.rating, rd: e.lore.rd, counted });
      this.book.begin(series, e.user.id, { lore: e.lore.rating, rd: e.lore.rd }, now);
      this.lastGhosts.set(e.user.id, ghostSeats.map((x) => x.g.userId));
      e.socket.emit('ranked:match', { code, token: p.token, playerId: p.id });
    });
    for (const { g, plan } of ghostSeats) {
      const n = names.get(g.userId);
      room.addSim(n?.name ?? 'Joueur', { type: 'ghost', userId: g.userId, lore: g.lore, rd: g.rd, at: g.at }, plan, n?.look ?? null);
    }
    for (const { target, plan } of botSeats) {
      const taken = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
      room.addSim(botName(taken, this.rng), { type: 'bot', target, lore: target, rd: LORE.botRd }, plan);
    }
    room.start();
    return room;
  }

  /** Réponses d'un fantôme (sa partie enregistrée, rejouée à l'identique). */
  async ghostPlan(series, gameId) {
    const rows = await this.store.query('answers', { eq: { game_id: gameId }, limit: 50 });
    const plan = [];
    for (const a of rows) {
      const r = series.rounds[a.round_index];
      if (!r || !a.answered || !Number.isFinite(a.time_ms)) continue;
      let value;
      if (r.kind === 'estimation') value = Number.isFinite(a.choice) ? a.choice : valueFor(r, !!a.correct, { rng: this.rng });
      else if (Number.isInteger(a.choice) && Array.isArray(r.choices) && r.input !== 'text') value = a.choice;
      else value = valueFor(r, !!a.correct, { rng: this.rng });
      plan[a.round_index] = { value, timeMs: a.time_ms };
    }
    return plan;
  }

  async namesOf(ids) {
    const out = new Map();
    if (!ids.length) return out;
    try {
      const rows = await this.store.query('profiles', { inList: { id: ids }, limit: ids.length });
      for (const p of rows) out.set(p.id, { name: p.nickname || p.name || 'Joueur', look: p.avatar_look ?? null });
    } catch {}
    return out;
  }

  // ------------------------------------------------------------------ fin de partie

  /** Duels (R8.2 à R8.7), Lore, enregistrement de la partie, résultat affiché (R10.4). */
  async record(room) {
    const series = room.series;
    const all = [...room.players.values()];
    const pts = new Map(all.map((p) => [p.id, room.rounds.map((r) => r.scored?.get(p.id)?.points ?? 0)]));
    const placeOf = (p) => 1 + all.filter((o) => o.score > p.score).length;
    const qMap = await this.data.questionRatings();
    try {
      for (const p of room.realPlayers) {
        const seat = room.seats.get(p.id);
        const counted = seat.counted ?? [];
        const duels = all.filter((o) => o !== p).map((o) => {
          const s = room.seats.get(o.id) ?? {};
          return { id: o.id, name: o.name, type: s.type, rating: s.lore, rd: s.rd, s: duelScore(pts.get(p.id), pts.get(o.id), counted), target: s.target ?? null, playedAt: s.at ?? null };
        });
        const answers = room.rounds.map((r, i) => {
          const a = r.answers?.get(p.id);
          return answerRow({ round: r, roundIndex: i, mode: 'mix', answered: !!a, value: a?.value, result: { ...r.scored?.get(p.id), timeMs: a?.timeMs } });
        });
        const rows = answers.map((a) => ({ correct: !!a.correct, timeMs: a.timeMs, d: a.questionKey ? this.data.ratingOfKey(qMap, a.questionKey).rating : null }));
        const answered = answers.filter((a) => a.answered).length;
        const suspect = isSuspect(rows.filter((_, i) => answers[i].answered), seat.lore);
        let rating = null;
        try {
          rating = await this.stats.recordDuels({ userId: seat.userId, source: 'ranked', sessionId: room.sessionId, duels, n: counted.length, answers });
        } catch (err) {
          console.error('[classée] Lore :', err.message);
        }
        let gameId = null;
        if (this.enabled) {
          const game = await this.store.insert('game_results', {
            user_id: seat.userId, source: 'ranked', session_id: room.sessionId, mode: 'mix', score: p.score, rank: placeOf(p),
            players: all.length, won: placeOf(p) === 1, rounds: answers.length, correct: answers.filter((a) => a.correct).length,
            series_id: series.id, lore_before: seat.lore, rd_before: seat.rd, answered, counted, suspect,
            opponents: duels.map((d) => ({ type: d.type, rating: Math.round(d.rating), s: d.s, ...(d.type === 'bot' ? {} : { userId: room.seats.get(d.id)?.userId ?? null }) })),
          });
          gameId = game.id;
          await this.store.insertMany('answers', answers.map((a) => ({
            game_id: game.id, user_id: seat.userId, source: 'ranked', session_id: room.sessionId, round_index: a.roundIndex, mode: a.mode,
            kind: a.kind, content_id: a.contentId ?? null, game: a.game ?? null, input: a.input ?? null, answered: a.answered, correct: a.correct ?? null,
            points: a.points ?? 0, time_ms: a.timeMs ?? null, question_key: a.questionKey ?? null, choice: a.choice ?? null,
            rating: Math.round(seat.lore), rd: Math.round(seat.rd),
          })));
        }
        this.book.end(series, seat.userId, { gameId, answered, suspect });
        p.rankedResult = {
          place: placeOf(p),
          players: all.length,
          correct: answers.filter((a) => a.correct).length,
          rounds: answers.length,
          lore: rating?.after ?? null,
          delta: rating?.delta ?? null,
          justPlaced: !!(rating?.after?.placed && !rating?.before?.placed),
          beaten: duels.filter((d) => d.s === 1).length,
          opponents: duels.map((d) => ({ name: d.name, type: d.type, rating: d.type === 'bot' ? d.target : Math.round(d.rating), s: d.s, playedAt: d.playedAt })),
          uncounted: answers.length - counted.length, // « 1 question revue récemment n'a pas compté pour ton Lore »
          noEffect: counted.length < LORE.minCounted,
        };
        // Minimum de séries tenu après chaque partie (R4.2), en tâche de fond
        const lore = rating?.raw?.after?.changed ? rating.raw.after.rating : seat.lore;
        this.book.ensure({ userId: seat.userId, lore }).catch(() => {});
      }
    } finally {
      for (let i = 0; i < room.realPlayers.length; i++) this.book.release(series);
    }
    room.broadcast();
  }

  /** Salle détruite avant la fin (ne devrait pas arriver) : la série ne reste pas « en cours ». */
  abandon(room) {
    for (let i = 0; i < room.realPlayers.length; i++) this.book.release(room.series);
  }

  /** Événements socket de la classée (branchés par rooms.js). */
  events(socket, on) {
    on('ranked:info', async () => ({ ok: true, ...(await this.info(socket.data.user ?? null)) }));
    on('ranked:start', ({ name } = {}) => this.enqueue(socket, cleanName(name || socket.data.user?.nickname || socket.data.user?.name || '') || 'Joueur'));
    on('ranked:cancel', () => {
      this.cancel(socket);
      return { ok: true };
    });
  }

  stop() {
    clearInterval(this.timer);
    clearInterval(this.sweeper);
    this.calibration.stop();
  }
}

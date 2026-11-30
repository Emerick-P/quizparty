import crypto from 'node:crypto';
import { MODES } from '../games/index.js';
import { roundKey } from '../rating.js';
import { LORE } from '../lore.js';

/**
 * Séries de la classée (R2 à R4) : suite figée de 12 questions, créée au niveau d'un joueur, servie 6 h
 * au plus ou 50 parties, jouée une seule fois par joueur. Les séries ouvertes sont tenues en mémoire
 * (une seule instance), avec qui les a jouées ; la base (ranked_series, game_results) permet de les
 * retrouver après un redémarrage.
 */
export const SERIES = {
  parts: ['quiz', 'vraifaux', 'estimation', 'covers', 'pitch', 'emoji'], // modes cotés, sans Sons ni Ta bande (R2.1)
  minEligible: 10, // séries éligibles toujours disponibles par joueur (R4.2)
  openMs: 6 * 3_600_000, // fermeture 6 h après l'ouverture (R4.5)
  maxGames: 50, // … ou après 50 parties commencées
  maxOpen: 5000, // plafond de séries ouvertes (R4.8)
  maxRecent: 2, // au plus 2 questions sur 12 vues depuis moins de 3 jours (R4.1)
  windows: [150, 250, 400, 650, Infinity], // élargissement de la plage de difficulté (R2.5)
  purgeDays: 90, // contenu effacé 90 jours après la fermeture (R4.7)
  blockDays: 30, // pas de question passée dans un direct ou un Défi du jour depuis 30 jours (R2.2)
};
const DAY = 86_400_000;

const shuffled = (list, rng = Math.random) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Manches candidates : plusieurs Mix construits à la suite (facile et difficile), sans doublon. */
export async function buildCandidates(builds) {
  const used = new Set();
  const out = new Map();
  for (let i = 0; i < builds; i++) {
    let rounds = [];
    try {
      rounds = MODES.mix.build(LORE.rounds, used, { mixParts: SERIES.parts, mixInput: 'mixed', level: i % 2 ? 'hard' : 'easy' }, null);
    } catch {}
    for (const r of rounds) {
      const key = roundKey(r, 'mix');
      if (key && !out.has(key)) out.set(key, { key, round: r, mode: r.mixPart ?? r.kind, game: r.slug ?? r.title ?? null });
    }
    await tick(); // la synchro des parties en cours passe avant
  }
  return [...out.values()];
}

/**
 * Choisit 12 questions autour de la cote cible (R2.4, R2.5) : parts égales entre les modes, d'abord des
 * questions jamais vues, puis les plus anciennement vues, jamais une question vue depuis moins de 3 jours
 * tant que l'élargissement de la plage suffit ; un jeu au plus une fois (pas d'indice d'une manche à l'autre).
 * cands : [{ key, round, mode, game, d }] ; seen : clé → heure ; blocked : clés interdites (R2.2).
 */
export function chooseRounds(cands, { target, seen, blocked = new Set(), now = Date.now(), rng = Math.random, n = LORE.rounds }) {
  const recent = (c) => seen.has(c.key) && now - seen.get(c.key) < LORE.seenDays * DAY;
  const usable = cands.filter((c) => !blocked.has(c.key));
  const parts = SERIES.parts.filter((m) => usable.some((c) => c.mode === m));
  const quota = new Map(parts.map((m) => [m, 0]));
  shuffled(parts, rng).forEach((m, i) => quota.set(m, Math.floor(n / parts.length) + (i < n % parts.length ? 1 : 0)));
  const chosen = [];
  const games = new Set();
  const take = (c) => {
    chosen.push(c);
    if (c.game) games.add(c.game);
  };
  // Ordre de préférence : jamais vue (au hasard), puis vue il y a le plus longtemps
  const order = (list) => [...shuffled(list.filter((c) => !seen.has(c.key)), rng), ...list.filter((c) => seen.has(c.key)).sort((a, b) => seen.get(a.key) - seen.get(b.key))];
  const free = (c) => !chosen.includes(c) && !(c.game && games.has(c.game));
  for (const strict of [true, false]) {
    for (const w of SERIES.windows) {
      for (const m of strict ? parts : [null]) {
        const need = strict ? quota.get(m) - chosen.filter((c) => c.mode === m).length : n - chosen.length;
        if (need <= 0) continue;
        const pool = order(usable.filter((c) => (!m || c.mode === m) && free(c) && !recent(c) && Math.abs(c.d - target) <= w));
        for (const c of pool.slice(0, need)) if (free(c)) take(c);
      }
      if (chosen.length >= n) break;
    }
  }
  // Banque épuisée à ce niveau : la question vue il y a le plus longtemps (elle ne comptera pas, R8.6)
  if (chosen.length < n) {
    const pool = usable.filter((c) => free(c)).sort((a, b) => (seen.get(a.key) ?? 0) - (seen.get(b.key) ?? 0));
    for (const c of pool) if (chosen.length < n && free(c)) take(c);
  }
  return shuffled(chosen, rng).slice(0, n);
}

export class SeriesBook {
  /**
   * store : stockage ; data : createLoreData ; options : build (candidats, remplaçable dans les tests),
   * blocked () → Promise<Set> (clés interdites, R2.2), rng.
   */
  constructor(store, data, { build = buildCandidates, blocked = async () => new Set(), rng = Math.random } = {}) {
    this.store = store;
    this.data = data;
    this.build = build;
    this.blocked = blocked;
    this.rng = rng;
    this.open = new Map(); // id → série ouverte
    this.closedLive = new Map(); // id → série fermée dont une partie est encore en cours
    this.creating = new Map(); // userId → Promise (une seule création à la fois par joueur)
  }

  /** Recharge les séries ouvertes et leurs parties (après un redémarrage). */
  async load(now = Date.now()) {
    try {
      const rows = await this.data.all('ranked_series', { gte: { created_at: new Date(now - SERIES.openMs).toISOString() }, select: 'id,created_at,for_user,level,rounds,keys,games,closed_at' }, 6);
      for (const row of rows) if (!row.closed_at && row.rounds) this.open.set(row.id, this.fromRow(row));
      const ids = [...this.open.keys()];
      for (let i = 0; i < ids.length; i += 100) {
        const games = await this.store.query('game_results', { inList: { series_id: ids.slice(i, i + 100) }, limit: 5000 });
        for (const g of games) this.open.get(g.series_id)?.plays.set(g.user_id, playOf(g));
      }
    } catch (err) {
      console.error('[classée] séries :', err.message);
    }
    return this.open.size;
  }

  fromRow(row) {
    return {
      id: row.id,
      forUser: row.for_user ?? null,
      level: row.level,
      rounds: row.rounds,
      keys: row.keys,
      openedAt: Date.parse(row.created_at) || Date.now(),
      games: row.games ?? 0,
      plays: new Map(), // userId → { at, lore, rd, done, answered, suspect, gameId }
      active: 0, // parties en cours
    };
  }

  isOpen(s, now = Date.now()) {
    return this.open.has(s.id) && now - s.openedAt < SERIES.openMs && s.games < SERIES.maxGames;
  }

  /** Ferme les séries arrivées à 6 h (appelé avant chaque choix et toutes les minutes). */
  sweep(now = Date.now()) {
    for (const s of this.open.values()) if (!this.isOpen(s, now)) this.close(s, now);
  }

  close(s, now = Date.now()) {
    if (!this.open.delete(s.id)) return;
    s.closedAt = now;
    if (s.active > 0) this.closedLive.set(s.id, s);
    this.store.update('ranked_series', s.id, { closed_at: new Date(now).toISOString(), games: s.games }).catch((err) => console.error('[classée] fermeture :', err.message));
  }

  /**
   * Série éligible pour un joueur (R4.1, R4.4) : ouverte, jamais jouée par lui, au plus 2 questions vues
   * depuis moins de 3 jours, niveau à ±150 de son Lore (sauf créée pour lui), pas jouée par un proche en 24 h.
   * center : Lore du joueur, ou Lore moyen d'un groupe (R5.2).
   */
  eligibleFor(userId, { center, seen, close, now = Date.now(), forGroup = false }) {
    const out = [];
    for (const s of this.open.values()) {
      if (!this.isOpen(s, now) || s.plays.has(userId)) continue;
      if (!(Math.abs(s.level - center) <= LORE.band || (!forGroup && s.forUser === userId))) continue;
      let recent = 0;
      for (const k of s.keys) if (seen.has(k) && now - seen.get(k) < LORE.seenDays * DAY) recent++;
      if (recent > SERIES.maxRecent) continue;
      let closeplayed = false;
      for (const [uid, p] of s.plays) if (close.has(uid) && now - p.at < DAY) { closeplayed = true; break; }
      if (!closeplayed) out.push(s);
    }
    return out;
  }

  /** Crée une série au niveau target pour ce joueur (null : pour un groupe) et l'enregistre. */
  async create({ forUser = null, target, seen, cands, now = Date.now() }) {
    if (this.open.size >= SERIES.maxOpen) {
      // Plafond : la plus ancienne ouverte est fermée en avance (R4.8)
      const oldest = [...this.open.values()].sort((a, b) => a.openedAt - b.openedAt)[0];
      if (oldest) this.close(oldest, now);
    }
    const qMap = await this.data.questionRatings(now);
    const pool = (cands ?? (await this.build(16))).map((c) => ({ ...c, d: this.data.ratingOfKey(qMap, c.key).rating }));
    const blocked = await this.blocked();
    const chosen = chooseRounds(pool, { target, seen, blocked, now, rng: this.rng });
    if (chosen.length < LORE.rounds) throw new Error('Pas assez de questions pour une série');
    const rounds = chosen.map((c) => JSON.parse(JSON.stringify(c.round)));
    const keys = chosen.map((c) => c.key);
    const level = chosen.reduce((t, c) => t + c.d, 0) / chosen.length;
    const row = { id: `S${crypto.randomBytes(8).toString('hex')}`, created_at: new Date(now).toISOString(), for_user: forUser, level, rounds, keys, games: 0 };
    await this.store.insert('ranked_series', row);
    const s = this.fromRow(row);
    this.open.set(s.id, s);
    if (cands) for (const c of chosen) cands.splice(cands.indexOf(cands.find((x) => x.key === c.key)), 1); // séries suivantes : autres questions
    return s;
  }

  /**
   * Minimum de 10 séries éligibles (R4.2) : crée celles qui manquent pour ce joueur. Rend ses séries éligibles.
   * player : { userId, lore }.
   */
  async ensure({ userId, lore }, now = Date.now()) {
    while (this.creating.has(userId)) await this.creating.get(userId);
    const run = (async () => {
      this.sweep(now);
      const [seen, close] = await Promise.all([this.data.seen(userId, now), this.data.close(userId, now)]);
      let list = this.eligibleFor(userId, { center: lore, seen, close, now });
      const missing = SERIES.minEligible - list.length;
      if (missing > 0) {
        const cands = await this.build(Math.min(24, Math.max(6, 2 * missing + 4)));
        for (let i = 0; i < missing; i++) {
          try {
            list.push(await this.create({ forUser: userId, target: lore, seen, cands, now }));
          } catch (err) {
            console.error('[classée] création de série :', err.message);
            break;
          }
        }
      }
      return list;
    })();
    this.creating.set(userId, run);
    try {
      return await run;
    } finally {
      this.creating.delete(userId);
    }
  }

  /**
   * Pioche (R4.3) : tirage au hasard parmi ses séries éligibles ; poids 2 pour une série qui a un fantôme
   * utilisable par lui à ±150 de son Lore.
   */
  async pick({ userId, lore }, now = Date.now()) {
    const list = await this.ensure({ userId, lore }, now);
    if (!list.length) throw new Error('Aucune série disponible');
    const [close, excluded] = await Promise.all([this.data.close(userId, now), this.data.excluded(now)]);
    const weight = (s) => (this.ghostsFor(s, { userId, close, excluded }).some((g) => Math.abs(g.lore - lore) <= LORE.band) ? 2 : 1);
    const weights = list.map(weight);
    let u = this.rng() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) {
      if (u < weights[i]) return list[i];
      u -= weights[i];
    }
    return list[list.length - 1];
  }

  /** Série d'un groupe de vrais joueurs (R5.2) : éligible pour chacun au niveau moyen, sinon créée. */
  async forGroup(members, now = Date.now()) {
    const center = members.reduce((t, m) => t + m.lore, 0) / members.length;
    const views = await Promise.all(members.map(async (m) => ({ m, seen: await this.data.seen(m.userId, now), close: await this.data.close(m.userId, now) })));
    this.sweep(now);
    const lists = views.map((v) => new Set(this.eligibleFor(v.m.userId, { center, seen: v.seen, close: v.close, now, forGroup: true }).map((s) => s.id)));
    const common = [...lists[0]].filter((id) => lists.every((l) => l.has(id)));
    if (common.length) return this.open.get(common[Math.floor(this.rng() * common.length)]);
    // Questions vues : les plus récentes de tous les membres
    const seen = new Map();
    for (const v of views) for (const [k, at] of v.seen) if (!(seen.get(k) >= at)) seen.set(k, at);
    return this.create({ forUser: null, target: center, seen, now });
  }

  /**
   * Fantômes utilisables d'une série pour un joueur (R5.3) : parties terminées, au moins 80 % de réponses,
   * d'un compte qui n'est ni lui ni un proche, non suspectes, non retirées par l'admin.
   */
  ghostsFor(s, { userId, close = new Set(), excluded = new Set() }) {
    const out = [];
    for (const [uid, p] of s.plays) {
      if (uid === userId || close.has(uid) || excluded.has(uid) || !p.done || p.suspect || !p.gameId) continue;
      if (p.answered < 0.8 * LORE.rounds) continue;
      out.push({ userId: uid, ...p });
    }
    return out;
  }

  /** Une partie commence sur cette série (R3.3, R4.5) : compte dans les 50, la série est consommée. */
  begin(s, userId, { lore, rd }, now = Date.now()) {
    s.plays.set(userId, { at: now, lore, rd, done: false, answered: 0, suspect: false, gameId: null });
    s.games++;
    s.active++;
    this.data.noteSeen(userId, s.keys, now);
    if (s.games >= SERIES.maxGames) this.close(s, now);
    else this.store.update('ranked_series', s.id, { games: s.games }).catch(() => {});
  }

  /** Fin d'une partie : le fantôme devient utilisable ; liste de fin prête si la série est fermée (R4.6). */
  end(s, userId, { gameId, answered, suspect }) {
    const p = s.plays.get(userId);
    if (p) Object.assign(p, { done: true, gameId, answered, suspect });
  }

  release(s) {
    s.active = Math.max(0, s.active - 1);
    if (!s.active) this.closedLive.delete(s.id);
  }

  /** « Revoir les questions » disponible (R4.6, R10.3) : série fermée et plus aucune partie en cours. */
  reviewReady(seriesId) {
    return !this.open.has(seriesId) && !this.closedLive.has(seriesId);
  }

  /** Purge (R4.7) : contenu des séries fermées depuis 90 jours effacé (les parties restent). */
  async purge(now = Date.now()) {
    const before = new Date(now - SERIES.purgeDays * DAY).toISOString();
    let n = 0;
    try {
      const since = new Date(now - (SERIES.purgeDays + 30) * DAY).toISOString(); // la nuit passe tous les jours
      const rows = await this.store.query('ranked_series', { lt: { closed_at: before }, gte: { closed_at: since }, select: 'id,purged_at', limit: 1000 });
      for (const row of rows.filter((r) => !r.purged_at)) {
        await this.store.update('ranked_series', row.id, { rounds: null, purged_at: new Date(now).toISOString() });
        n++;
      }
    } catch (err) {
      console.error('[classée] purge :', err.message);
    }
    return n;
  }
}

/** Ligne game_results → partie d'une série. */
export function playOf(g) {
  return {
    at: Date.parse(g.created_at) || 0,
    lore: g.lore_before ?? 1500,
    rd: g.rd_before ?? 350,
    done: true,
    answered: g.answered ?? g.rounds ?? 0,
    suspect: !!g.suspect,
    gameId: g.id,
  };
}

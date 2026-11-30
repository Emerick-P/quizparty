import { questionStart } from '../rating.js';
import { LORE } from '../lore.js';

/**
 * Lectures en base pour la classée, avec de petits caches en mémoire (une seule instance) :
 * cote des questions, questions vues par un joueur, proches, comptes retirés par l'admin,
 * vrais temps de réponse et vraies erreurs (adversaires simulés, R5.5).
 * Sans Supabase (tests), même chose sur le stockage local.
 */
const DAY = 86_400_000;
const PAGE = 1000; // Supabase rend 1 000 lignes au plus par requête

export function createLoreData(store) {
  const iso = (t) => new Date(t).toISOString();

  /** Toutes les lignes d'une requête, page par page (plafond de sécurité : pages). */
  async function all(table, opts, pages = 10) {
    const out = [];
    for (let p = 0; p < pages; p++) {
      const rows = await store.query(table, { ...opts, limit: PAGE, offset: p * PAGE });
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  }

  // ---- cote des questions (toutes en mémoire, ~3 000 lignes, rechargées toutes les 10 min)
  let qCache = null;
  let qAt = 0;
  async function questionRatings(now = Date.now()) {
    if (!qCache || now - qAt > 10 * 60_000) {
      try {
        qCache = new Map((await all('question_ratings', { select: 'id,rating,rd,n' })).map((q) => [q.id, q]));
        qAt = now;
      } catch (err) {
        console.error('[lore] cote des questions :', err.message);
        qCache ??= new Map();
      }
    }
    return qCache;
  }
  const ratingOfKey = (map, key) => map.get(key) ?? questionStart(key);
  /** Après une partie : la base a bougé, le cache aussi (évite d'attendre le rechargement). */
  const touchQuestions = (rows) => { if (qCache) for (const q of rows) qCache.set(q.id, q); };

  // ---- questions vues par un joueur : clé → heure de la dernière fois (90 derniers jours)
  const seenCache = new Map(); // userId → { at, map }
  async function seen(userId, now = Date.now()) {
    const c = seenCache.get(userId);
    if (c && now - c.at < 5 * 60_000) return c.map;
    const map = new Map();
    try {
      const rows = await all('answers', { eq: { user_id: userId }, gte: { created_at: iso(now - 90 * DAY) }, order: 'created_at.desc', select: 'question_key,created_at' }, 5);
      for (const a of rows) {
        if (!a.question_key) continue;
        const at = Date.parse(a.created_at) || 0;
        if (!(map.get(a.question_key) >= at)) map.set(a.question_key, at);
      }
    } catch (err) {
      console.error('[lore] questions vues :', err.message);
    }
    seenCache.set(userId, { at: now, map });
    return map;
  }
  /** Questions posées maintenant à ce joueur (une partie commencée compte, R6.5). */
  function noteSeen(userId, keys, now = Date.now()) {
    const c = seenCache.get(userId);
    if (c) for (const k of keys) if (k) c.map.set(k, now);
  }

  // ---- proches (R4.4) : même salon ou même défi entre amis dans les dernières 24 h
  const closeCache = new Map();
  async function close(userId, now = Date.now()) {
    const c = closeCache.get(userId);
    if (c && now - c.at < 5 * 60_000) return c.set;
    const set = new Set();
    try {
      const since = iso(now - DAY);
      const mine = await store.query('game_results', { eq: { user_id: userId }, gte: { created_at: since }, select: 'session_id,source', limit: 200 });
      const sessions = [...new Set(mine.filter((g) => g.source === 'party' || g.source === 'challenge').map((g) => g.session_id))];
      if (sessions.length) {
        const others = await store.query('game_results', { inList: { session_id: sessions }, gte: { created_at: since }, select: 'user_id', limit: 1000 });
        for (const g of others) if (g.user_id !== userId) set.add(g.user_id);
      }
    } catch (err) {
      console.error('[lore] proches :', err.message);
    }
    closeCache.set(userId, { at: now, set });
    return set;
  }

  // ---- comptes retirés par l'admin (R9.4)
  let exCache = null;
  let exAt = 0;
  async function excluded(now = Date.now()) {
    if (!exCache || now - exAt > 10 * 60_000) {
      try {
        exCache = new Set((await store.query('profiles', { eq: { lore_excluded: true }, select: 'id', limit: 1000 })).map((p) => p.id));
      } catch {
        exCache ??= new Set();
      }
      exAt = now;
    }
    return exCache;
  }

  // ---- vrais temps de réponse par mode (premières réponses de joueurs stables, 60 jours), rechargés toutes les heures
  const timeCache = new Map(); // mode → { at, rows: [{ rating, correct, time, typed }] }
  async function times(mode, now = Date.now()) {
    const c = timeCache.get(mode);
    if (c && now - c.at < 3_600_000) return c.rows;
    let rows = [];
    try {
      const list = await all('answers', { eq: { mode, answered: true }, gte: { created_at: iso(now - 60 * DAY) }, order: 'created_at.desc', select: 'rating,rd,correct,time_ms,input,source,user_id,game_id' }, 3);
      const ex = await excluded(now);
      rows = list.filter((a) => Number.isFinite(a.rating) && a.rd != null && a.rd <= LORE.stableRd && Number.isFinite(a.time_ms) && !ex.has(a.user_id) && a.source !== 'party' && a.source !== 'challenge')
        .map((a) => ({ rating: a.rating, correct: !!a.correct, time: a.time_ms, typed: a.input === 'text' }));
    } catch (err) {
      console.error('[lore] temps de réponse :', err.message);
    }
    timeCache.set(mode, { at: now, rows });
    return rows;
  }

  // ---- vraies erreurs sur une manche d'une série (choix d'origine) ou sur une question d'Estimation (écarts)
  const wrongCache = new Map();
  async function wrongs(seriesId, roundIndex, questionKey, estimation) {
    const id = estimation ? questionKey : `${seriesId}:${roundIndex}`;
    if (wrongCache.has(id)) return wrongCache.get(id);
    let values = [];
    try {
      if (estimation) {
        const rows = await store.query('answers', { eq: { question_key: questionKey }, select: 'choice,correct,answered', limit: 300 });
        values = rows.filter((a) => a.answered && Number.isFinite(a.choice)).map((a) => a.choice);
      } else {
        const games = await store.query('game_results', { eq: { series_id: seriesId }, select: 'id', limit: 100 });
        if (games.length) {
          const rows = await store.query('answers', { inList: { game_id: games.map((g) => g.id) }, eq: { round_index: roundIndex }, select: 'choice,correct', limit: 300 });
          values = rows.filter((a) => a.correct === false && Number.isInteger(a.choice)).map((a) => a.choice);
        }
      }
    } catch {}
    if (wrongCache.size > 5000) wrongCache.clear();
    wrongCache.set(id, values);
    return values;
  }

  return { all, questionRatings, ratingOfKey, touchQuestions, seen, noteSeen, close, excluded, times, wrongs };
}

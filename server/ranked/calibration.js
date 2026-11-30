import { KINDS } from '../games/index.js';
import { LORE, botProfile, bandOf, duelScore, pCorrect, seeded } from '../lore.js';
import { planBot, valueFor } from './bots.js';

/**
 * Calibration de nuit (R12) : un job du serveur, chaque nuit à 3 h (heure de Paris), avant la tâche
 * nocturne des propositions. Il vérifie qu'un « Joueur 1600 » joue vraiment comme un joueur à 1600.
 * - Rejeu (R12.2) : chaque classée des 7 derniers jours d'un joueur stable, non suspecte, est rejouée par
 *   2 adversaires simulés de son Lore d'avant la partie, sur ses seules questions comptées. Juste = 50 %.
 * - Recalage (R12.3) : par tranche de 150, au moins 1 000 rejeux et 3 points d'écart, 3 nuits de suite dans
 *   le même sens → force corrigée de 10 (100 au plus en tout). Jamais la cote cible affichée.
 * - Contrôles sans recalage (R12.4) et résumé d'une dizaine de lignes (R12.5), écrits dans lore_calibration.
 * La tâche nocturne Claude lit ce résumé ; elle ne change aucun réglage.
 */
export const CALIBRATION = {
  hour: 3, // heure de Paris
  days: 7,
  replays: 2, // adversaires simulés par partie rejouée
  minReplays: 1000,
  deadZone: 3, // points de pourcentage
  nights: 3,
  step: 10,
  max: 100,
  maxGames: 5000, // parties rejouées au plus par nuit (les plus récentes)
};
const DAY = 86_400_000;
const parisDay = (t) => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date(t));
const parisHour = (t) => Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t)));
const pct = (x) => `${(100 * x).toFixed(1).replace('.', ',')} %`;
const nf = (n) => new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/ /g, ' ');
const signed = (n, d = 0) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d).replace('.', ',')}`;

/** Points de deux réponses rejouées sur une manche (score de la manche entre ces deux seuls). */
export function duelPoints(r, mine, theirs) {
  const answers = new Map();
  if (mine) answers.set('a', mine);
  if (theirs) answers.set('b', theirs);
  if (!answers.size) return [0, 0];
  const scored = KINDS[r.kind].score({ ...r, durationMs: r.durationMs ?? (KINDS[r.kind].bonusMs?.(r) ?? 0) + LORE.duration * 1000 }, answers);
  return [scored.get('a')?.points ?? 0, scored.get('b')?.points ?? 0];
}

/**
 * Nouveaux recalages à partir des tranches de la nuit et de l'état de la veille.
 * bands : { [tranche]: { replays, rate } } ; prev : { [tranche]: { shift, streak, dir } }.
 */
export function nextShifts(bands, prev = {}) {
  const out = {};
  const keys = new Set([...Object.keys(bands), ...Object.keys(prev)]);
  for (const k of keys) {
    const b = bands[k] ?? { replays: 0, rate: null };
    const p = prev[k] ?? { shift: 0, streak: 0, dir: 0 };
    const gap = b.rate == null ? 0 : (b.rate - 0.5) * 100;
    const dir = b.replays >= CALIBRATION.minReplays && Math.abs(gap) >= CALIBRATION.deadZone ? Math.sign(gap) : 0;
    const streak = dir && dir === p.dir ? p.streak + 1 : dir ? 1 : 0;
    // Le fantôme gagne trop : l'adversaire simulé est trop faible, on le renforce (et inversement)
    let move = 0;
    if (streak >= CALIBRATION.nights) move = Math.max(-CALIBRATION.max - p.shift, Math.min(CALIBRATION.max - p.shift, dir * CALIBRATION.step));
    out[k] = { ...b, gap, shift: p.shift + move, move, streak, dir, growing: dir !== 0 && dir === p.dir && Math.abs(gap) > Math.abs(p.gap ?? 0) };
  }
  return out;
}

/** Échelle des duels mesurée : facteur a qui rend le mieux les résultats, E = 1 / (1 + 10^(−a·écart/400)). */
export function duelScale(duels) {
  if (duels.length < 50) return null;
  let best = 1;
  let bestLl = -Infinity;
  for (let a = 0.4; a <= 2.0001; a += 0.02) {
    let ll = 0;
    for (const d of duels) {
      const e = Math.min(1 - 1e-6, Math.max(1e-6, 1 / (1 + 10 ** ((-a * d.gap) / 400))));
      ll += d.s * Math.log(e) + (1 - d.s) * Math.log(1 - e);
    }
    if (ll > bestLl) { bestLl = ll; best = a; }
  }
  return best;
}

/** Résumé de nuit au format de l'étude (une dizaine de lignes, toujours dans le même ordre). */
export function summaryText({ day, games, humanShare, bands, humanVsBot, scale, scalePrev, reseen, lore, lorePrev, alerts }) {
  const lines = [];
  const [, m, d] = day.split('-');
  lines.push(`Calibration ${d}/${m} · ${nf(games)} classées sur 7 j · ${Math.round(100 * humanShare)} % des duels contre des humains`);
  lines.push('Tranche  Rejeux  Fantôme gagne  Recalage nuit (total)');
  for (const k of Object.keys(bands).map(Number).sort((a, b) => a - b)) {
    const b = bands[k];
    const rate = b.replays >= CALIBRATION.minReplays ? pct(b.rate).padStart(13) : '            –';
    const tail = b.replays >= CALIBRATION.minReplays
      ? `${b.move ? signed(b.move) : '0'} (${b.shift ? signed(b.shift) : '0'})${b.streak ? `   ${b.streak}e nuit > ${CALIBRATION.deadZone} pts` : ''}`
      : `volume insuffisant${b.shift ? ` (${signed(b.shift)})` : ''}`;
    lines.push(`${String(k).padEnd(6)}  ${nf(b.replays).padStart(6)}  ${rate}   ${tail}`);
  }
  lines.push(humanVsBot.n ? `Humains contre simulés, à écart égal : ${signed(humanVsBot.gap, 1)} pt (seuil 5, ${nf(humanVsBot.n)} duels)` : 'Humains contre simulés, à écart égal : pas encore de duels');
  lines.push(scale != null ? `Échelle des duels mesurée : ${scale.toFixed(2).replace('.', ',')} (1 = juste ; 7 j avant : ${scalePrev != null ? scalePrev.toFixed(2).replace('.', ',') : '–'})` : 'Échelle des duels mesurée : pas assez de duels');
  lines.push(reseen.n ? `Questions revues après 3 j : ${signed(reseen.gap, 1)} pts de réussite (seuil 5, ${nf(reseen.n)} réponses)` : 'Questions revues après 3 j : pas encore de réponses');
  lines.push(lore != null ? `Lore moyen des joueurs stables : ${nf(lore)} (30 j avant : ${lorePrev != null ? nf(lorePrev) : '–'})` : 'Lore moyen des joueurs stables : aucun joueur stable');
  lines.push(`Alertes : ${alerts.length ? alerts.join(' ; ') : 'aucune'}`);
  return lines.join('\n');
}

export function createCalibration({ store, data }) {
  let timer = null;
  let cache = null;

  /** Recalages en vigueur (dernière nuit) : { [tranche]: décalage de force }. */
  async function shifts() {
    if (cache && Date.now() - cache.at < 3_600_000) return cache.map;
    let map = {};
    try {
      const [row] = await store.query('lore_calibration', { order: 'id.desc', limit: 1 });
      for (const [k, b] of Object.entries(row?.data?.bands ?? {})) if (b.shift) map[k] = b.shift;
    } catch {}
    cache = { at: Date.now(), map };
    return map;
  }

  async function nightOf(day) {
    try {
      return await store.get('lore_calibration', day);
    } catch {
      return null;
    }
  }

  /** Le job de la nuit. Rend { summary, alerts, data }. */
  async function run(now = Date.now(), { rng = seeded(now % 2 ** 31) } = {}) {
    const day = parisDay(now);
    const since = new Date(now - CALIBRATION.days * DAY).toISOString();
    const excluded = await data.excluded(now);
    const games = (await data.all('game_results', { eq: { source: 'ranked' }, gte: { created_at: since }, order: 'created_at.desc' }, 10)).filter((g) => !excluded.has(g.user_id));
    const qMap = await data.questionRatings(now);
    const prevRow = await nightOf(parisDay(now - DAY));
    const prev = prevRow?.data?.bands ?? {};
    const shiftNow = Object.fromEntries(Object.entries(prev).map(([k, b]) => [k, b.shift ?? 0]));

    // ---- rejeu des fantômes (R12.2)
    const seriesCache = new Map();
    const seriesOf = async (id) => {
      if (!seriesCache.has(id)) seriesCache.set(id, await store.get('ranked_series', id).catch(() => null));
      return seriesCache.get(id);
    };
    const bandStats = {};
    const replayable = games.filter((g) => !g.suspect && (g.rd_before ?? 999) <= LORE.stableRd && g.series_id && Array.isArray(g.counted) && g.counted.length >= LORE.minCounted).slice(0, CALIBRATION.maxGames);
    for (const g of replayable) {
      const s = await seriesOf(g.series_id);
      if (!s?.rounds) continue;
      const rows = await store.query('answers', { eq: { game_id: g.id }, limit: 50 });
      const mine = [];
      for (const a of rows) {
        const r = s.rounds[a.round_index];
        if (!r || !a.answered || !Number.isFinite(a.time_ms)) continue;
        const value = r.kind === 'estimation' && Number.isFinite(a.choice) ? a.choice : Number.isInteger(a.choice) && r.input !== 'text' ? a.choice : valueFor(r, !!a.correct, { rng });
        mine[a.round_index] = { value, timeMs: a.time_ms };
      }
      const band = bandOf(g.lore_before);
      for (let k = 0; k < CALIBRATION.replays; k++) {
        const profile = botProfile(g.lore_before, { rng, shift: shiftNow[band] ?? 0 });
        const plan = await planBot({ rounds: s.rounds, keys: s.keys, profile, data, qMap, seriesId: s.id, rng });
        const a = [];
        const b = [];
        s.rounds.forEach((r, i) => { [a[i], b[i]] = duelPoints(r, mine[i], plan[i]); });
        const res = duelScore(a, b, g.counted);
        const st = (bandStats[band] ??= { replays: 0, wins: 0 });
        st.replays++;
        st.wins += res;
      }
    }
    const bandsIn = Object.fromEntries(Object.entries(bandStats).map(([k, v]) => [k, { replays: v.replays, rate: v.wins / v.replays }]));
    const bands = nextShifts(bandsIn, prev);

    // ---- contrôles (R12.4)
    const duels = [];
    for (const g of games) for (const o of g.opponents ?? []) duels.push({ human: o.type !== 'bot', gap: (g.lore_before ?? 1500) - o.rating, s: o.s });
    const resid = (list) => list.reduce((t, d) => t + d.s - 1 / (1 + 10 ** (-d.gap / 400)), 0) / Math.max(1, list.length);
    const humans = duels.filter((d) => d.human);
    const bots = duels.filter((d) => !d.human);
    const humanVsBot = { n: Math.min(humans.length, bots.length), gap: humans.length && bots.length ? 100 * (resid(bots) - resid(humans)) : 0 };
    const scale = duelScale(duels);
    const reseen = await reseenGap(games, qMap, now);
    let lore = null;
    try {
      const stable = (await data.all('player_ratings', { gte: { updated_at: new Date(now - 30 * DAY).toISOString() }, select: 'user_id,rating,rd,season' }, 5)).filter((r) => r.rd <= LORE.stableRd);
      const latest = new Map();
      for (const r of stable) if (!(latest.get(r.user_id)?.season >= r.season)) latest.set(r.user_id, r);
      if (latest.size) lore = [...latest.values()].reduce((t, r) => t + r.rating, 0) / latest.size;
    } catch {}
    const week = await nightOf(parisDay(now - 7 * DAY));
    const month = await nightOf(parisDay(now - 30 * DAY));
    const scalePrev = week?.data?.scale ?? null;
    const lorePrev = month?.data?.lore ?? null;

    // ---- alertes
    const alerts = [];
    for (const [k, b] of Object.entries(bands)) {
      if (Math.abs(b.shift) >= CALIBRATION.max) alerts.push(`tranche ${k} au recalage maximal`);
      else if (b.growing && b.streak >= CALIBRATION.nights) alerts.push(`tranche ${k} : écart qui grandit malgré le recalage`);
    }
    if (humanVsBot.n >= 500 && Math.abs(humanVsBot.gap) > 5) alerts.push(`humains contre simulés : ${signed(humanVsBot.gap, 1)} pts`);
    if (scale != null && scalePrev != null && Math.abs(scale - scalePrev) > 0.1) alerts.push('échelle des duels qui bouge de plus de 0,1 en 7 jours');
    if (reseen.n >= 200 && reseen.gap > 5) alerts.push(`questions revues : ${signed(reseen.gap, 1)} pts (passer le délai à 7 jours ?)`);
    if (lore != null && lorePrev != null && Math.abs(lore - lorePrev) > 30) alerts.push(`Lore moyen qui dérive de ${signed(lore - lorePrev)} en 30 jours`);
    if (week?.data?.games >= 20 && games.length < 0.5 * week.data.games) alerts.push('volume de classées en baisse de plus de 50 % sur 7 jours');

    const summary = summaryText({ day, games: games.length, humanShare: duels.length ? humans.length / duels.length : 0, bands, humanVsBot, scale, scalePrev, reseen, lore, lorePrev, alerts });
    const row = { id: day, summary, alerts, data: { bands, games: games.length, scale, lore, humanVsBot, reseen } };
    await store.upsert('lore_calibration', row);
    cache = null;
    return row;
  }

  /**
   * Surplus de réussite sur les questions revues après 3 jours (P4) : réussite observée moins prévue
   * (modèle), revues contre jamais vues, sur les réponses des classées de la semaine.
   */
  async function reseenGap(games, qMap, now) {
    const users = [...new Set(games.map((g) => g.user_id))].slice(0, 300);
    const fresh = [];
    const again = [];
    for (const uid of users) {
      const rows = (await data.all('answers', { eq: { user_id: uid }, gte: { created_at: new Date(now - 97 * DAY).toISOString() }, order: 'created_at.asc', select: 'question_key,created_at,source,correct,answered,input,mode,rating' }, 5).catch(() => []));
      const first = new Map();
      for (const a of rows) {
        if (!a.question_key) continue;
        const at = Date.parse(a.created_at);
        if (a.source === 'ranked' && a.answered && now - at < CALIBRATION.days * DAY && Number.isFinite(a.rating)) {
          const c = a.input === 'text' || a.mode === 'estimation' ? 0 : a.mode === 'vraifaux' ? 0.5 : 0.25;
          const d = data.ratingOfKey(qMap, a.question_key).rating;
          const res = (a.correct ? 1 : 0) - pCorrect(a.rating, d, c);
          if (!first.has(a.question_key)) fresh.push(res);
          else if (at - first.get(a.question_key) >= LORE.seenDays * DAY) again.push(res);
        }
        if (!first.has(a.question_key)) first.set(a.question_key, at);
      }
    }
    const mean = (xs) => xs.reduce((t, x) => t + x, 0) / Math.max(1, xs.length);
    return { n: again.length, gap: again.length && fresh.length ? 100 * (mean(again) - mean(fresh)) : 0 };
  }

  /** Lance le job chaque nuit à 3 h (heure de Paris), une seule fois par jour ; after : purge des séries. */
  function schedule(after = async () => {}) {
    if (process.env.NODE_ENV === 'test' || process.env.LORE_CALIBRATION === '0') return;
    const check = async () => {
      const now = Date.now();
      if (parisHour(now) !== CALIBRATION.hour) return;
      const day = parisDay(now);
      if (await nightOf(day)) return; // déjà passée (redémarrage dans l'heure)
      try {
        const row = await run(now);
        console.log(`[calibration]\n${row.summary}`);
        await after();
      } catch (err) {
        console.error('[calibration] échec :', err.message);
      }
    };
    timer = setInterval(check, 10 * 60_000);
    timer.unref?.();
  }

  return { run, shifts, schedule, stop: () => clearInterval(timer) };
}

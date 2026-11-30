import { KINDS } from '../games/index.js';
import { guessOf } from '../rating.js';
import { LORE, pCorrect, defaultTime, bandOf } from '../lore.js';

/**
 * Adversaires simulés de la classée (R5.5, R5.6) : toutes leurs réponses sont préparées au lancement.
 * - juste ou faux : tiré avec la probabilité du modèle (force du profil contre la cote de la question,
 *   part de hasard comprise), jamais copié d'une vraie réponse ;
 * - temps : tiré parmi de vrais temps à ce mode (joueurs stables à ±150 de la cible, justes ou faux selon
 *   le cas), à défaut tous niveaux, à défaut une valeur par défaut ;
 * - mauvaise réponse : tirée parmi les vraies erreurs (choix d'origine dans la série, écarts en Estimation),
 *   à défaut au hasard.
 */

const pickOne = (list, rng) => list[Math.floor(rng() * list.length)];

/** Valeur juste ou fausse d'une manche, au format de KINDS[kind].validate. */
export function valueFor(r, correct, { rng = Math.random, wrongs = [] } = {}) {
  const kind = KINDS[r.kind];
  if (r.kind === 'estimation') {
    const truth = Number(r.answer);
    const errorOf = (v) => (r.year ? Math.abs(v - truth) / 50 : Math.abs(v - truth) / Math.max(Math.abs(truth), 1e-9));
    // Écarts observés : une bonne réponse a moins de 25 % d'écart (ou 12 ans), une mauvaise plus
    const seen = wrongs.filter((v) => Number.isFinite(v) && (correct ? errorOf(v) < 0.25 : errorOf(v) >= 0.25));
    if (seen.length) return pickOne(seen, rng);
    const err = correct ? rng() * 0.12 : 0.3 + rng() * 0.9;
    const sign = rng() < 0.5 ? -1 : 1;
    const v = r.year ? truth + sign * Math.max(correct ? 0 : 13, Math.round(err * 50)) : truth * (1 + sign * err);
    return r.year ? Math.round(v) : Math.round(v * 1000) / 1000;
  }
  const text = r.input === 'text' || r.kind === 'typed';
  if (!text && Array.isArray(r.choices)) {
    if (correct) return r.correctIndex;
    const seen = wrongs.filter((i) => Number.isInteger(i) && i !== r.correctIndex && i < r.choices.length);
    if (seen.length) return pickOne(seen, rng);
    return pickOne(r.choices.map((_, i) => i).filter((i) => i !== r.correctIndex), rng);
  }
  // Réponse tapée : un titre accepté, ou un titre faux (un des autres choix de la manche)
  const good = [...(r.accepted ?? []), r.title, r.answer].filter((x) => typeof x === 'string' && x && kind.isCorrect?.(r, x));
  if (correct && good.length) return good[0];
  const bad = (r.choices ?? []).filter((x) => typeof x === 'string' && !kind.isCorrect?.(r, x));
  return bad.length ? pickOne(bad, rng) : '…';
}

/** Temps de réponse tiré parmi de vrais temps (ms), ou par défaut. */
export function timeFor(pool, { target, correct, typed, durationMs, rng = Math.random }) {
  const ok = (a) => a.correct === correct && a.typed === typed && a.time < durationMs;
  let list = pool.filter((a) => ok(a) && Math.abs(a.rating - target) <= LORE.band);
  if (list.length < 5) list = pool.filter(ok);
  if (list.length >= 5) return pickOne(list, rng).time;
  return defaultTime(rng, { typed, correct, durationMs });
}

/**
 * Réponses préparées d'un adversaire simulé pour toute la série.
 * rounds : manches de la série (ordre d'origine) ; keys : clés des questions ; profile : botProfile ;
 * data : createLoreData ; qMap : cote des questions. Rend [{ value, timeMs, correct }] par manche.
 */
export async function planBot({ rounds, keys, profile, data, qMap, seriesId, rng = Math.random }) {
  const out = [];
  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i];
    const mode = r.mixPart ?? r.kind;
    const d = data.ratingOfKey(qMap, keys[i]).rating;
    const correct = rng() < pCorrect(profile.strength(mode), d, guessOf(r));
    const typed = r.input === 'text' || r.kind === 'typed' || r.kind === 'estimation';
    const durationMs = (KINDS[r.kind].bonusMs?.(r) ?? 0) + LORE.duration * 1000;
    const [pool, wrongs] = await Promise.all([data.times(mode), data.wrongs(seriesId, i, keys[i], r.kind === 'estimation')]);
    const value = valueFor(r, correct, { rng, wrongs });
    out.push({ value, timeMs: timeFor(pool, { target: profile.target, correct, typed, durationMs, rng }), correct });
  }
  return out;
}

/** Recalage de nuit d'une cote cible (table lore_calibration, dernière nuit) : décalage de force de sa tranche. */
export const shiftFor = (shifts, target) => shifts?.[bandOf(target)] ?? 0;

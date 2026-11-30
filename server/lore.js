import { glicko, RATING } from './rating.js';

/**
 * Lore (cote de savoir) : règles de calcul de la classée et des adversaires simulés, sans aucun accès
 * à la base ni au réseau (fonctions pures, testées par simulation : test/lore-sim-test.js).
 *
 * - Modèle de réponse (IRT 3PL à l'échelle Glicko, la même formule que rating.js) :
 *   P(juste) = c + (1 − c) / (1 + 10^((d − r)/400)), r = cote du joueur, d = cote de la question,
 *   c = part de hasard (1/4 en QCM, 1/2 en Vrai/Faux, 0 quand on tape).
 * - Classée : le Lore ne bouge qu'avec 5 duels (un par adversaire), comparés sur les seules questions
 *   comptées pour le joueur (pas vues depuis moins de 3 jours), avec un facteur k (sinon l'échelle s'étire).
 * - Adversaire simulé : cote cible + forme du jour + écart par mode + recalage de nuit (calibration.js).
 *
 * Étude de référence : lorebound-ranked/etude-ranked.md (règles R1 à R13), v6 du 30/11/2026.
 */
export const LORE = {
  rounds: 12, // questions d'une classée
  duration: Number(process.env.RANKED_DURATION ?? 15), // secondes par question (réglable pour les tests)
  seats: 6, // places d'une partie
  k: 1.5, // facteur de duel pour 12 questions comptées (R8.5)
  weights: { ranked: 1, boss: 0.5 }, // poids d'un duel selon la partie (R8.8)
  botRd: 100, // incertitude d'un adversaire simulé dans un duel (R8.7)
  seenDays: 3, // une question vue depuis moins de 3 jours ne compte pas (R8.6)
  minCounted: 6, // moins de 6 questions comptées : la partie ne change pas le Lore
  band: 150, // écart de niveau d'une série éligible, des fantômes, de la file (R4.1, R5.1)
  spread: 100, // cotes cibles des adversaires simulés de −100 à +100 (R5.4)
  form: 50, // écart-type de la forme du jour d'un adversaire simulé (R5.5)
  modeSpread: 60, // écart-type de son écart par mode
  stableRd: 100, // joueur stable : incertitude au plus 100
  placementGames: 3, // parties de l'onglet avant d'afficher le Lore (R8.11, 3 au lieu de 10 : choix du client)
};

const DAY = 86_400_000;

/** Probabilité de répondre juste (r : joueur, d : question, c : part de hasard). */
export function pCorrect(r, d, c = 0) {
  return c + (1 - c) / (1 + 10 ** ((d - r) / 400));
}

/** Tirage gaussien (Box-Muller) ; rng : générateur uniforme [0, 1[ (Math.random par défaut). */
export function gauss(rng = Math.random) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Générateur pseudo-aléatoire à graine (simulations et tests reproductibles). */
export function seeded(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * Cotes cibles des adversaires simulés : réparties régulièrement de −100 à +100 autour du centre,
 * arrondies à 10 (une place : le centre ; deux : −100, +100 ; trois : −100, 0, +100…).
 */
export function botTargets(center, count) {
  if (count <= 0) return [];
  if (count === 1) return [Math.round(center / 10) * 10];
  return Array.from({ length: count }, (_, i) => Math.round((center - LORE.spread + (2 * LORE.spread * i) / (count - 1)) / 10) * 10);
}

/** Tranche de calibration d'une cote (tranches de 150 : 1350 = [1350, 1500[). */
export const bandOf = (rating) => Math.floor(rating / LORE.band) * LORE.band;

/**
 * Profil d'un adversaire simulé, tiré au lancement : forme du jour et écart par mode (R5.5).
 * shift : recalage de nuit de sa tranche (change la force, jamais la cote cible affichée).
 */
export function botProfile(target, { rng = Math.random, shift = 0 } = {}) {
  const modes = {};
  const form = gauss(rng) * LORE.form;
  return {
    target,
    form,
    shift,
    strength(mode) {
      if (!(mode in modes)) modes[mode] = gauss(rng) * LORE.modeSpread;
      return target + shift + form + modes[mode];
    },
  };
}

/** Facteur de duel pour n questions comptées : k × √(n / 12). */
export const duelFactor = (n) => LORE.k * Math.sqrt(n / LORE.rounds);

/**
 * Résultat d'un duel (R8.4) : somme des points (vitesse comprise) sur les questions comptées du joueur.
 * mine, theirs : points par manche ; counted : index des manches comptées. 1 devant, 0,5 égalité, 0 derrière.
 */
export function duelScore(mine, theirs, counted) {
  let a = 0;
  let b = 0;
  for (const i of counted) {
    a += mine[i] ?? 0;
    b += theirs[i] ?? 0;
  }
  return a > b ? 1 : a < b ? 0 : 0.5;
}

/**
 * Nouveau Lore après une partie à duels (classée, Boss du jour).
 * player : { rating, rd, vol } (rd déjà gonflé par l'absence) ; duels : [{ rating, rd, s }] ;
 * n : questions comptées ; source : 'ranked' | 'boss'. Moins de 6 questions comptées : inchangé.
 */
export function loreAfter(player, duels, { n, source = 'ranked' }) {
  if (n < LORE.minCounted || !duels.length) return { ...player, changed: false };
  const w = (LORE.weights[source] ?? 1) * duelFactor(n);
  const next = glicko(player, duels.map((d) => ({ rating: d.rating, rd: d.rd, s: d.s, c: 0, w })));
  return { rating: next.rating, rd: Math.max(RATING.minRd, Math.min(RATING.maxRd, next.rd)), vol: next.vol, changed: true };
}

/** Questions comptées d'un joueur (R8.6) : index des manches dont la clé n'a pas été vue depuis moins de 3 jours. */
export function countedRounds(keys, lastSeen, now = Date.now()) {
  const out = [];
  keys.forEach((k, i) => {
    const at = k ? lastSeen.get(k) : null;
    if (!at || now - at >= LORE.seenDays * DAY) out.push(i);
  });
  return out;
}

/**
 * Partie suspecte (R9.3) : au moins 80 % de bonnes réponses en moins de 1,5 s en moyenne, ou toutes justes
 * sur des questions dont la cote moyenne dépasse de 300 le Lore du joueur.
 * rows : [{ correct, timeMs, d }] (d : cote de la question).
 */
export function isSuspect(rows, lore) {
  if (!rows.length) return false;
  const good = rows.filter((r) => r.correct);
  if (good.length >= 0.8 * rows.length) {
    const avg = good.reduce((t, r) => t + (r.timeMs ?? 0), 0) / good.length;
    if (avg < 1500) return true;
  }
  if (good.length === rows.length) {
    const ds = rows.filter((r) => Number.isFinite(r.d));
    if (ds.length && ds.reduce((t, r) => t + r.d, 0) / ds.length > lore + 300) return true;
  }
  return false;
}

/** Temps de réponse par défaut (ms) quand aucun vrai temps n'est connu pour ce mode. */
export function defaultTime(rng, { typed = false, correct = true, durationMs = LORE.duration * 1000 }) {
  const median = (typed ? 7000 : 4500) * (correct ? 1 : 1.35);
  const t = median * Math.exp(gauss(rng) * 0.45);
  return Math.round(Math.max(700, Math.min(durationMs - 200, t)));
}

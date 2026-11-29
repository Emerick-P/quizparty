import { MODES, KINDS } from './games/index.js';
import { covers } from './images/index.js';

/**
 * Liste « Revoir les questions » de fin de partie : une ligne par manche (une par grille pour les mots croisés),
 * avec la bonne réponse et la réponse du joueur. C'est de là qu'on signale une question (voir feedback.js).
 * Jamais construite pendant une partie, ni pour le Défi du jour (anti-triche). Les sons n'y sont pas rejoués.
 */

/** Réponses gardées en base (table meta) pour revoir un défi entre potes plus tard. */
export const challengeRepliesKey = (code, playerKey) => `defi:${code}:${playerKey}`;

export function parseJson(text) {
  try { return JSON.parse(text) ?? null; } catch { return null; }
}

/**
 * Réponse d'un joueur à une manche jouée : { t: texte, ok: juste ou non, note }, null s'il n'a rien envoyé.
 * ok null : question sur lui (« Ta bande »), qui ne compte pas.
 */
export function replyOf(r, pid) {
  if (r.kind === 'crossword') return null;
  const a = r.answers?.get(pid);
  const miss = r.misses?.get(pid)?.at(-1); // plusieurs essais, aucun envoyé comme réponse finale
  if (!a && miss === undefined) return null;
  const res = r.scored?.get(pid);
  return {
    t: String(KINDS[r.kind].answerText(r, a ? a.value : miss)),
    ok: res?.self ? null : !!res?.correct,
    ...(res?.errorText && !res.exact ? { note: res.errorText } : {}),
  };
}

/** Saisies ratées de tous les joueurs : proposées à l'admin comme « réponse à accepter ». */
export function wrongTexts(r) {
  if (!(r.kind === 'typed' || r.input === 'text') || !r.answers) return [];
  const seen = new Map();
  const add = (v) => {
    if (KINDS[r.kind].isCorrect?.(r, v)) return;
    const t = String(v).trim();
    if (t) seen.set(t.toLowerCase(), t);
  };
  for (const { value } of r.answers.values()) add(value);
  for (const list of r.misses?.values() ?? []) list.forEach(add);
  return [...seen.values()].slice(0, 12);
}

/** Jaquette montrée à la correction, sauf si elle a été retirée depuis. */
function imageOf(r, image) {
  if (!image || r.banned) return null;
  if (r.slug && covers.blacklist && covers.isBanned(r.slug, covers.index?.[covers.key(r.slug)])) return null;
  return { url: image.url, source: image.source, pageUrl: image.pageUrl || image.sourceUrl, publisher: image.publisher ?? null };
}

/** Mots croisés : les grilles atteintes par le joueur, avec leur solution. */
function crosswordItems(r, round, key, pid) {
  const v = r.answers?.get(pid)?.value;
  const last = v?.grid ?? 0;
  return (r.grids ?? []).slice(0, last + 1).map((g, k) => {
    const done = k < last;
    const found = done ? null : Object.keys(v?.found ?? {}).length;
    return {
      id: `${round}:${k}`, round, n: k + 1, key, kind: 'crossword', mode: MODES.crossword.name,
      prompt: `Grille ${k + 1}`,
      answer: g.words.map((w) => w.word).join(', '),
      words: g.words.map((w) => ({ num: w.num, dir: w.dir, clue: w.clue, word: w.word, found: done ? null : !!v?.found?.[w.id] })),
      mine: v ? { t: done ? 'Grille validée' : `${found} mot${found > 1 ? 's' : ''} sur ${g.words.length}`, ok: done } : null,
    };
  });
}

/**
 * Les lignes d'une manche. round : sa position dans la partie ; key : son identifiant pour le marque-page
 * (le même que côté client) ; mode : mode de la partie (dans un Mix, celui de la manche prime) ;
 * reply : réponse du joueur (replyOf) ; pid : le joueur, pour les mots croisés.
 */
export function reviewItems(r, { round, key, mode, reply = null, pid = null }) {
  if (!KINDS[r.kind]) return [];
  if (r.kind === 'crossword') return crosswordItems(r, round, key, pid);
  const rv = KINDS[r.kind].reveal(r, new Map());
  return [{
    id: `${round}:0`, round, n: round + 1, key, kind: r.kind,
    mode: MODES[r.mixPart ?? mode]?.name ?? '',
    prompt: r.prompt ?? '',
    pitch: r.pitch ?? null,
    emojis: r.emojis ?? null,
    answer: String(rv.correctText ?? ''),
    year: rv.year ?? null,
    image: imageOf(r, rv.image),
    picture: r.revealPicture ?? r.picture ?? null,
    info: r.info ?? rv.why ?? rv.what ?? null,
    credit: rv.credit ?? null,
    typed: r.kind === 'typed' || r.input === 'text', // l'admin peut demander d'accepter une autre écriture
    mine: reply || null,
  }];
}

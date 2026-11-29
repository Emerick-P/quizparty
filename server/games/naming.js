/**
 * Réponses tapées : ce que la question demande, et ce qu'on accepte.
 *
 * - 'jeu'   : l'épisode précis. Valide si la saisie désigne ce jeu sans ambiguïté : titre, titre sans
 *             sous-titre quand le numéro suffit (« Age of Empires 2 »), sous-titre ou sigle listé dans la
 *             banque (champs aliases / short). Le nom de la série seul ne suffit pas ; suivi de « 1 », il désigne
 *             le premier épisode (« Halo 1 », FIRST_EPISODES dans series.js).
 * - 'serie' : la licence suffit (nom ou sigle courant de series.js), un autre de ses épisodes aussi.
 *
 * Banques : `ask: 'jeu' | 'serie'`. Pitchs et emojis : sans `ask`, 'serie' si le jeu appartient à une série,
 * 'jeu' sinon (on ne met 'jeu' que quand l'indice vise un épisode précis). Jaquette : toujours 'jeu'.
 * Quiz « Réponse tapée » : `ask` seulement si la réponse est un jeu ou une série, rien sinon.
 *
 * Aucun sigle n'est deviné pour valider une réponse : seules les écritures des banques comptent. Les initiales
 * calculées ici ne servent qu'au message « Oui, mais écris le nom complet » (wantsFullName).
 */
import { normalize, matches, answersFor, baseTitles, tokensOf } from './fuzzy.js';
import { seriesOf, FIRST_EPISODES, NOT_NUMBER_ONE } from '../data/series.js';
import { COVER_GAMES } from '../data/cover-games.js';
import { EMOJI_PUZZLES } from '../data/emojis.js';

/** Intitulé d'une manche « quel jeu est-ce ? » à réponse tapée. */
export const ASK_PROMPT = { jeu: 'Quel jeu ?', serie: 'Quelle série ?' };

/** Ce que demande un pitch ou une énigme : son champ `ask`, sinon la série dès que le jeu en a une. */
export const askOf = (entry, title) => entry?.ask ?? (seriesOf(title) ? 'serie' : 'jeu');

/**
 * Clé d'un jeu, sans mention d'édition : « Final Fantasy VII Remake » et « Final Fantasy VII » comptent pour
 * le même jeu, comme une extension et son jeu de base.
 */
export const gameKey = (g) => normalize(g.base ?? baseTitles(g.title).at(-1) ?? g.title);

/** Toutes les écritures qui désignent ce jeu précis. `more` : autres titres propres à la manche. */
export const gameAnswers = (game, ...more) => {
  // « titre 1 » : pour un titre sans numéro ni sous-titre ; les autres premiers épisodes sont listés
  const t = game.title ?? '';
  const plain = !NOT_NUMBER_ONE.has(t) && !/\d|:| [-–—] /.test(t) && !tokensOf(t).some((w) => /^\d+$/.test(w));
  const first = [...(FIRST_EPISODES[t] ?? []), ...(plain ? [t] : [])].map((n) => `${n} 1`);
  return answersFor([game.title, ...(game.aliases ?? []), ...(game.short ?? []), game.base, ...first, ...more]);
};

/** Tous les jeux des banques : la liste des jaquettes et les jeux décrits dans les énigmes. */
const BANK = [...COVER_GAMES, ...EMOJI_PUZZLES.filter((p) => !p.slug && p.title)];

/**
 * Écritures acceptées quand la question demande la série de `title` : ses noms (aussi suivis d'un numéro,
 * « Age of Empires 4 ») et tous ses épisodes connus. Liste vide si le jeu n'appartient à aucune série.
 */
export function seriesAnswers(title) {
  const se = seriesOf(title);
  if (!se) return [];
  const numbered = se.names.flatMap((n) => Array.from({ length: 20 }, (_, i) => `${n} ${i + 1}`));
  const episodes = BANK.filter((g) => seriesOf(g.title) === se).flatMap((g) => gameAnswers(g));
  return [...new Set([...se.names, ...numbered, ...episodes])];
}

// ---- « Oui, mais écris le nom complet »

const MINOR = new Set(['the', 'of', 'a', 'an', 'and', 'to', 'in', 'on', 'le', 'la', 'les', 'l', 'de', 'des', 'du', 'd', 'et']);
const compact = (s) => tokensOf(s).join('');

/**
 * Sigles formés sur un titre : initiales du titre entier, de sa partie principale et de son sous-titre, avec
 * et sans les petits mots, les numéros gardés (« Shadow of the Colossus » → « sotc », « sc »…). Trois signes
 * au moins, ou deux avec un chiffre : en dessous, tout et rien se ressemble.
 */
function initialsOf(title) {
  const parts = String(title ?? '').split(/\s*:\s*|\s+[-–—]\s+/);
  const out = new Set();
  for (const part of [parts.join(' '), parts[0], parts.slice(1).join(' ')]) {
    const words = tokensOf(part);
    for (const list of [words, words.filter((w) => !MINOR.has(w))]) {
      const s = list.map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
      if (s.length >= 3 || (s.length === 2 && /\d/.test(s))) out.add(s);
    }
  }
  return out;
}

// Sigle → jeux qui le forment ; écriture acceptée → jeux qu'elle désigne
const INITIALS = new Map();
const WRITINGS = new Map();
const note = (map, key, owner) => map.set(key, [...(map.get(key) ?? []), owner]);
for (const g of BANK) {
  const owner = { key: gameKey(g), se: seriesOf(g.title) };
  for (const s of [...initialsOf(g.title), ...initialsOf(owner.se?.names[0])]) note(INITIALS, s, owner);
  for (const a of gameAnswers(g)) note(WRITINGS, compact(a), owner);
}

/**
 * Vrai si `guess`, refusé pour la manche `r`, est une abréviation qui désigne clairement la bonne réponse :
 * des initiales de son titre (ou de sa série, quand on la demande) qu'aucun autre jeu des banques ne peut
 * former, et qui ne sont pas déjà l'écriture d'un autre jeu. Au moindre doute : faux.
 */
export function wantsFullName(r, guess) {
  if (!r.ask) return false;
  const words = tokensOf(guess);
  const g = words.join('');
  if (g.length < 2 || words.some((w) => w.length > 6) || matches(guess, r.accepted ?? [])) return false;
  const title = r.title ?? r.answer;
  const se = seriesOf(title);
  const key = gameKey({ title, base: r.base });
  const serie = r.ask === 'serie' && !!se;
  const own = new Set([title, r.base, ...(serie ? se.names : [])].flatMap((t) => [...initialsOf(t)]));
  if (!own.has(g)) return false;
  const mine = (o) => (serie ? o.se === se : o.key === key);
  return [...(INITIALS.get(g) ?? []), ...(WRITINGS.get(g) ?? [])].every(mine);
}

/**
 * « Tu es proche » : une saisie libre refusée, mais près du but. Le résultat est un simple oui / non, envoyé
 * au seul joueur qui a tapé : jamais la réponse, ni la raison. En cas de doute on se tait, un « proche »
 * à tort égare plus qu'un silence.
 *
 * Trois cas :
 * - même série que la réponse (autre épisode, nom de la série seul) ;
 * - une partie du titre, ou deux mots marquants en commun ;
 * - quelques fautes de frappe (jamais sur un nombre : « 1994 » n'est pas « proche » de « 1996 »).
 */
import { normalize, answersFor } from './fuzzy.js';
import { SERIES, seriesOf } from '../data/series.js';
import { COVER_GAMES } from '../data/cover-games.js';

/** Mots trop courants pour rapprocher deux titres (« Dead Cells » n'est pas « Dead Space »). */
const COMMON = new Set(('and of in on to for an de du des le la les un une au aux en ' +
  'super new bros world war dead dark final game games edition legend city star day man king space souls tom clancys').split(' '));

const digits = (s) => String(s).replace(/\D/g, '');
const words = (s) => new Set(normalize(s).split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w) && !COMMON.has(w)));

const compact = (s) => normalize(s).replace(/ /g, '');

const SERIES_NAMES = SERIES.flatMap((se) => se.names.map((n) => [normalize(n), se]));
// Écritures qui désignent un jeu de la banque (dont son seul sous-titre, « Ocarina of Time ») → sa série
const KNOWN = new Map(COVER_GAMES.flatMap((g) => {
  const se = seriesOf(g.title);
  const names = [...answersFor([g.title, ...(g.aliases ?? []), ...(g.short ?? [])]), g.title.split(': ')[1]];
  return se ? names.filter(Boolean).map((n) => [compact(n), se]) : [];
}));

/** Séries qu'un texte désigne : par le titre, par un nom de série en tête, ou par un jeu connu. */
function seriesIn(text) {
  const t = `${normalize(text)} `;
  return new Set([
    seriesOf(text),
    ...SERIES_NAMES.filter(([n]) => t.startsWith(`${n} `)).map(([, se]) => se),
    KNOWN.get(compact(text)),
  ].filter(Boolean));
}

/** Deux mots marquants en commun, ou tous ceux d'un côté repris dans l'autre (5 lettres au moins). */
function sharedWords(a, b) {
  const [m, n] = [digits(normalize(a)), digits(normalize(b))];
  if (m && n && m !== n) return false; // « 399 dollars » n'est pas « proche » de « 699 dollars »
  const x = words(a);
  const y = words(b);
  const common = [...x].filter((w) => y.has(w));
  if (common.length >= 2) return true;
  return common.join('').length >= 5 && (common.length === x.size || common.length === y.size);
}

/** Distance d'édition, une inversion de deux lettres voisines comptant pour une seule faute. */
function distance(a, b) {
  let before = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Une à trois fautes de frappe selon la longueur de la réponse. */
function typo(guess, answer) {
  const g = compact(guess);
  const a = compact(answer);
  // Un numéro différent est un autre épisode (traité par la série), pas une faute de frappe
  if (digits(g) !== digits(a) || digits(a) === a) return false;
  const max = a.length < 5 ? 0 : a.length < 9 ? 1 : a.length < 16 ? 2 : 3;
  return max > 0 && distance(g, a) <= max;
}

/**
 * Vrai si `guess`, refusé pour la manche `r` (saisie libre), est près de la réponse.
 * Titre de jeu (r.title) ou réponse du quiz (r.answer), avec toutes les écritures acceptées (r.accepted).
 */
export function isNear(r, guess) {
  const title = r.title ?? r.answer;
  const targets = [title, r.base, ...(r.accepted ?? [])].filter(Boolean);
  const mine = seriesIn(guess);
  if ([...seriesIn(title)].some((se) => mine.has(se))) return true;
  return targets.some((t) => sharedWords(guess, t) || typo(guess, t));
}

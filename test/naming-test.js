// Test des réponses tapées : niveau demandé (jeu ou série) dans les banques, écritures acceptées sans
// ambiguïté, messages « Tu es proche » et « Oui, mais écris le nom complet », puis le moteur.
// Usage : npm test
import assert from 'node:assert/strict';
import { QCM } from '../server/data/questions.js';
import { PITCHES } from '../server/data/pitches.js';
import { EMOJI_PUZZLES } from '../server/data/emojis.js';
import { COVER_GAMES } from '../server/data/cover-games.js';
import { seriesOf, FIRST_EPISODES } from '../server/data/series.js';
import { matches, normalize } from '../server/games/fuzzy.js';
import { isNear } from '../server/games/near.js';
import { ASK_PROMPT, askOf, gameKey, gameAnswers, seriesAnswers, wantsFullName } from '../server/games/naming.js';
import { MODES } from '../server/games/index.js';
import { Room } from '../server/room.js';

// ------------------------------------------------------------------ les banques
const bySlug = new Map(COVER_GAMES.map((g) => [g.slug, g]));
const gameOf = (p) => (p.slug ? bySlug.get(p.slug) : { title: p.title, aliases: p.aliases });
for (const [bank, list] of [['pitch', PITCHES], ['emojis', EMOJI_PUZZLES]]) {
  for (const p of list) {
    const title = gameOf(p).title;
    assert.ok(p.ask === undefined || p.ask === 'jeu' || p.ask === 'serie', `${bank} « ${title} » : ask vaut 'jeu' ou 'serie'`);
    if (p.ask === 'serie') assert.ok(seriesOf(title), `${bank} « ${title} » : demande la série, absente de series.js`);
  }
}
for (const q of QCM.filter((x) => x.ask !== undefined)) {
  assert.ok(q.typed, `« ${q.q} » : ask seulement sur une question jouable en réponse tapée`);
  assert.ok(q.ask === 'jeu' || q.ask === 'serie', `« ${q.q} » : ask vaut 'jeu' ou 'serie'`);
  if (q.ask === 'serie') assert.ok(seriesOf(q.choices[0]), `« ${q.q} » : « ${q.choices[0] } » absent de series.js`);
}
// Une écriture acceptée pour un jeu précis (titre, sous-titre, sigle) ne désigne qu'un jeu
const owner = new Map();
for (const g of [...COVER_GAMES, ...EMOJI_PUZZLES.filter((p) => !p.slug)]) {
  for (const a of gameAnswers(g)) {
    const k = normalize(a).replace(/ /g, '');
    const prev = owner.get(k);
    assert.ok(!prev || prev.id === gameKey(g), `« ${a} » désigne à la fois « ${prev?.title} » et « ${g.title} »`);
    owner.set(k, { id: gameKey(g), title: g.title });
  }
}
console.log('✓ banques : niveaux jeu / série valides, aucune écriture ambiguë');

// ------------------------------------------------------------------ ce qui est accepté
const find = (title) => {
  const g = [...COVER_GAMES, ...EMOJI_PUZZLES.filter((p) => !p.slug)].find((x) => x.title === title);
  assert.ok(g, `« ${title} » absent des banques`);
  return g;
};
const jeu = (title) => ({ kind: 'cover', input: 'text', ask: 'jeu', title, base: find(title).base, accepted: gameAnswers(find(title)) });
const serie = (title) => ({ kind: 'pitch', input: 'text', ask: 'serie', title, accepted: [...gameAnswers(find(title)), ...seriesAnswers(title)] });
const ok = (r, ...guesses) => { for (const g of guesses) assert.ok(matches(g, r.accepted), `« ${g} » devrait être accepté pour ${r.title}`); };
const ko = (r, ...guesses) => { for (const g of guesses) assert.ok(!matches(g, r.accepted), `« ${g} » devrait être refusé pour ${r.title}`); };

const aoe = jeu('Age of Empires II: The Age of Kings');
ok(aoe, 'Age of Empires 2', 'age of empires II', 'The Age of Kings', 'age of kings', 'AoE 2', 'aoe2');
ko(aoe, 'Age of Empires', 'AoE', 'Age of Mythology');
const witcher = jeu('The Witcher 3: Wild Hunt');
ok(witcher, 'Wild Hunt', 'Witcher 3', 'TW3');
ko(witcher, 'The Witcher', 'Witcher');
ok(jeu('World of Warcraft'), 'WoW');
ok(jeu('Final Fantasy VII'), 'FF7', 'ff vii');
ok(jeu('The Legend of Zelda: Breath of the Wild'), 'BotW', 'Breath of the Wild', 'Zelda Breath of the Wild');
ko(jeu('The Legend of Zelda: Breath of the Wild'), 'Zelda', 'TotK');
ko(jeu('Monster Hunter: World'), 'World');
ko(jeu('Dragon Age: Origins'), 'Origins');
// Premier épisode : la licence suivie de « 1 » ; le nom seul seulement quand c'est le titre du jeu
ok(jeu('Halo: Combat Evolved'), 'halo 1', 'Combat Evolved');
ko(jeu('Halo: Combat Evolved'), 'Halo');
ok(jeu('Jak and Daxter: The Precursor Legacy'), 'jak and daxter 1', 'Jak 1');
ko(jeu('Jak and Daxter: The Precursor Legacy'), 'Jak', 'jak and daxter');
ok(jeu("Professeur Layton et l'Étrange Village"), 'Layton 1', 'professeur layton 1');
ko(jeu("Professeur Layton et l'Étrange Village"), 'professeur layton', 'Layton');
ok(jeu('The Legend of Zelda'), 'The Legend of Zelda', 'Zelda 1');
ko(jeu('The Legend of Zelda'), 'Zelda');
ok(jeu('Portal'), 'Portal', 'portal 1');
ok(jeu('Clair Obscur: Expedition 33'), 'Clair Obscur');
for (const [title, guess] of [['Halo: Combat Evolved', 'Halo'], ["Professeur Layton et l'Étrange Village", 'professeur layton'], ['The Legend of Zelda', 'Zelda']]) {
  assert.ok(isNear(jeu(title), guess) && !wantsFullName(jeu(title), guess), `« ${guess} » : « Tu es proche » attendu`);
}
ko(jeu('Portal 2'), 'Portal', 'Portal 1');
ko(jeu('Halo 3'), 'Halo', 'Halo 1');
ko(jeu('Hitman'), 'Hitman 1'); // celui des banques (2016) n'est pas le premier
ok(jeu('Mortal Kombat'), 'Mortal Kombat 1'); // celui de 1992, seul des banques
ok(jeu("Tom Clancy's Rainbow Six Siege"), 'Rainbow Six Siege');
for (const title of Object.keys(FIRST_EPISODES)) find(title); // pas de faute de frappe dans la liste
ok(jeu('Call of Duty: Black Ops'), 'Black Ops 1', 'Call of Duty Black Ops');
ko(jeu('Call of Duty: Black Ops'), 'Black Ops', 'Call of Duty');
ok(jeu('A Plague Tale: Innocence'), 'Innocence', 'A Plague Tale 1');
ok(jeu('Apex Legends'), 'Apex');

// Les règles affichées aux joueurs, vérifiées sur toutes les banques (nouveaux jeux compris)
const bank = [...COVER_GAMES, ...EMOJI_PUZZLES.filter((p) => !p.slug)];
const plain = (t) => normalize(t.replace(/^(tom clancy|sid meier|marvel)['’]?s\s+/i, '')).replace(/ /g, '');
// 1. Le nom d'une licence seul ne suffit pas, sauf si c'est le titre du jeu (ou son sigle)
for (const g of bank) {
  const se = seriesOf(g.title);
  for (const n of se?.names ?? []) {
    if (!matches(n, gameAnswers(g)) || plain(n) === plain(g.title) || /^[A-Z0-9&]+$/.test(n) || n === 'Expedition 33') continue;
    assert.fail(`« ${n} » seul est accepté pour « ${g.title} »`);
  }
}
for (const [title, name] of [['Yakuza 0', 'Yakuza'], ['RollerCoaster Tycoon', 'RollerCoaster'], ['Phoenix Wright: Ace Attorney', 'Phoenix Wright'],
  ['Phoenix Wright: Ace Attorney', 'Ace Attorney'], ['Danganronpa: Trigger Happy Havoc', 'Danganronpa'], ['The Binding of Isaac', 'Isaac']]) {
  ko(jeu(title), name);
  ok(jeu(title), title);
}
// 2. Le sous-titre seul suffit, sauf s'il est repris par une suite (ou un autre jeu)
const SHARED = new Set(['World', 'Origins', 'Modern Warfare', 'Black Ops', 'Red Alert', 'Underground', 'Total War', 'Skylines',
  'Deliverance', 'Torment', 'Bloodlines', 'The Masquerade - Bloodlines', 'Trails in the Sky', 'Soul Reaver', 'Ace Attorney',
  'Knights of the Old Republic', 'Enemy Unknown', 'Final Fantasy VII', 'Veronica']);
for (const g of bank) {
  const sub = g.title.split(/\s*:\s*|\s+[-–—]\s+/).slice(1).join(' - ');
  if (!sub) continue;
  assert.equal(matches(sub, gameAnswers(g)), !SHARED.has(sub), `sous-titre « ${sub} » de « ${g.title} » : ${SHARED.has(sub) ? 'repris ailleurs, à refuser' : 'à ajouter au champ short, ou à la liste SHARED de ce test'}`);
}
// 3. Un premier épisode accepte « 1 »
for (const [title, names] of Object.entries(FIRST_EPISODES)) ok(jeu(title), ...names.map((n) => `${n} 1`));
for (const title of ['Portal', 'Doom', 'God of War', 'Les Sims']) ok(jeu(title), `${title} 1`);

ok(serie('Pac-Man'), 'pacman');
ok(serie('Mario Party'), 'Mario Party');
ok(serie('Bayonetta'), 'Bayonetta 2', 'Bayonetta 3');
ok(serie('God of War'), 'God of War Ragnarok');
ok(serie('Mortal Kombat'), 'mortal kombat 11');
ko(serie('God of War'), 'Gears of War');
ko(serie('Mario Party'), 'Mario', 'Mario Kart');
console.log('✓ jeu : sous-titre seul et sigles listés ; série : la licence suffit');

// ------------------------------------------------------------------ les deux messages
const full = (expected, r, ...guesses) => {
  for (const g of guesses) {
    assert.ok(!matches(g, r.accepted), `« ${g} » est accepté : mauvais exemple`);
    assert.equal(wantsFullName(r, g), expected, `« ${g} » pour ${r.title ?? r.answer} : ${expected ? '« écris le nom complet »' : 'rien'} attendu`);
  }
};
full(true, jeu('Shadow of the Colossus'), 'SotC', 'sotc', 'S.o.t.C');
full(true, jeu("Marvel's Spider-Man"), 'MSM');
full(true, jeu('Day of the Tentacle'), 'DotT');
full(false, jeu('Shadow of the Colossus'), 'Colossus', 'abc', 'so', '');
full(false, jeu('The Legend of Zelda: Breath of the Wild'), 'TLoZ', 'LoZ', 'TotK', 'Zelda'); // la série, ou un autre épisode
full(false, jeu('Final Fantasy X'), 'FF', 'FF7', 'FF XII');
full(false, { ...jeu('Shadow of the Colossus'), ask: undefined }, 'SotC'); // aucun niveau : aucun message
// La série demandée : ses initiales désignent la bonne réponse
full(true, serie('Risk of Rain 2'), 'RoR');
full(false, serie('God of War'), 'GoW'); // God of War ou Gears of War ?
// Bonne série, mauvais épisode : « Tu es proche », pas « écris le nom complet »
assert.ok(isNear(aoe, 'Age of Empires') && !wantsFullName(aoe, 'Age of Empires'));
assert.ok(isNear(jeu('Resident Evil 4'), 'RE') && !wantsFullName(jeu('Resident Evil 4'), 'RE'));
console.log('✓ « Tu es proche » et « Oui, mais écris le nom complet » bien séparés');

// ------------------------------------------------------------------ les manches fabriquées
for (const level of ['easy', 'hard']) {
  for (const [mode, list] of [['pitch', PITCHES], ['emoji', EMOJI_PUZZLES]]) {
    const n = list.filter((p) => p.level === level).length;
    for (const r of MODES[mode].build(n, new Set(), { input: 'text', level })) {
      const p = list.find((x) => (mode === 'pitch' ? x.pitch === r.pitch : x.emojis === r.emojis));
      assert.equal(r.ask, askOf(p, r.title), r.title);
      assert.equal(r.prompt, ASK_PROMPT[r.ask]);
      assert.ok(matches(r.title, r.accepted), `« ${r.title} » : titre accepté`);
      if (r.ask === 'serie') assert.ok(matches(seriesOf(r.title).names[0], r.accepted), `« ${r.title} » : nom de la série accepté`);
    }
    for (const r of MODES[mode].build(10, new Set(), { input: 'choice', level })) {
      assert.equal(r.ask, undefined);
      assert.equal(r.prompt, 'Quel est ce jeu ?');
    }
  }
}
const typed = MODES.quiz.build(QCM.filter((q) => q.typed).length, new Set(), { input: 'text' });
for (const r of typed) {
  const q = QCM.find((x) => x.q === r.prompt);
  assert.equal(r.ask, q.ask, r.prompt);
  assert.ok(matches(r.answer, r.accepted), r.prompt);
}
const quizOf = (answer) => typed.find((r) => r.answer === answer && r.ask && !(answer === 'God of War' && r.ask !== 'serie'));
ok({ ...quizOf('God of War'), title: 'God of War' }, 'God of War Ragnarok');
ok({ ...quizOf('The Elder Scrolls'), title: 'The Elder Scrolls' }, 'TES', 'Skyrim');
ok({ ...quizOf('The Legend of Zelda: Ocarina of Time'), title: 'Ocarina' }, 'OoT', 'Ocarina of Time', 'Zelda Ocarina of Time');
ok({ ...quizOf('Dragon Age: Inquisition'), title: 'Inquisition' }, 'Inquisition');
console.log(`✓ manches : intitulé assorti, ${typed.filter((r) => r.ask).length} questions du quiz demandent un jeu ou une série`);

// ------------------------------------------------------------------ dans le moteur
const room = new Room({}, 'TEST');
room.broadcast = () => {};
room.checkAllAnswered = () => {};
for (const name of ['Ana', 'Bob']) room.players.set(name, { id: name, name, rtt: 0 });
const now = Date.now();
const round = { id: 'm1', ...jeu('Shadow of the Colossus'), kind: 'pitch', startsAt: now, endsAt: now + 20000, durationMs: 20000, answers: new Map(), misses: new Map(), nearTold: new Set(), fullTold: new Set() };
room.round = round;
room.phase = 'question';
const say = (who, answer) => room.answer(who, { roundId: 'm1', answer });
assert.deepEqual(say('Ana', 'SotC'), { wrong: true, triesLeft: 3, full: true }, 'l’essai n’est pas perdu');
assert.equal(round.misses.get('Ana')?.length ?? 0, 0);
assert.deepEqual(say('Ana', 'SotC'), { wrong: true, triesLeft: 2 }, 'une seule fois par manche');
assert.deepEqual(say('Ana', 'Tetris'), { wrong: true, triesLeft: 1 });
assert.equal(say('Ana', 'Shadow of the Colossus').correct, true);
say('Bob', 'Tetris');
say('Bob', 'Pong');
const lastChance = say('Bob', 'SotC');
assert.deepEqual(lastChance, { wrong: true, triesLeft: 1, full: true }, 'même au dernier essai');
assert.ok(!JSON.stringify(lastChance).includes('Colossus'), 'jamais la réponse');
// Le client reçoit le niveau (préfixe de la saisie), jamais les réponses
room.rounds = [round];
room.roundIndex = 0;
const seen = room.view('Bob').round;
assert.equal(seen.ask, 'jeu');
assert.equal(seen.accepted, undefined);
assert.equal(seen.title, undefined);
console.log('✓ moteur : indice sans perdre d’essai, une fois par manche, réponse jamais envoyée');
process.exit(0);

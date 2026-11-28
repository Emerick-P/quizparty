// Test de l'indice « Tu es proche » : la détection, puis le moteur (une seule fois par manche et par joueur,
// jamais au dernier essai, jamais la réponse).
// Usage : npm test
import assert from 'node:assert/strict';
import { isNear } from '../server/games/near.js';
import { answersFor, matches } from '../server/games/fuzzy.js';
import { Room } from '../server/room.js';

const game = (title, ...more) => ({ kind: 'cover', title, accepted: answersFor([title, ...more]) });
const quiz = (answer, ...typed) => ({ kind: 'typed', answer, accepted: [answer, ...typed] });
const check = (expected, r, ...guesses) => {
  for (const g of guesses) {
    assert.ok(!matches(g, r.accepted), `« ${g} » est accepté : mauvais exemple`);
    assert.equal(isNear(r, g), expected, `« ${g} » pour ${r.title ?? r.answer} : ${expected ? 'proche' : 'loin'} attendu`);
  }
};

// Bonne série, mauvais épisode (ou nom de la série seul)
const majora = game("The Legend of Zelda: Majora's Mask");
check(true, majora, 'Zelda Ocarina of Time', 'Ocarina of Time', 'zelda', 'The Legend of Zelda Twilight Princess', 'BOTW');
check(true, game('Dark Souls III'), 'Dark Souls', 'dark souls 2', "Demon's Souls");
check(true, game('Final Fantasy VII', 'FF7'), 'Final Fantasy X', 'FF10', 'final fantasy');
check(true, game('Super Mario Odyssey'), 'Mario', 'super mario galaxy');
// Partie du titre, suite ou dérivé
check(true, game('Hollow Knight: Silksong', 'Hollow Knight Silksong'), 'knight');
check(true, game('Minecraft'), 'Minecraft Dungeons');
check(true, quiz('Le Royaume Champignon'), 'Champignon');
// Fautes de frappe
check(true, game('The Witcher 3: Wild Hunt'), 'Wicther 3 wild hunt');
check(true, game("Assassin's Creed"), 'assasin creed');
check(true, game('Celeste'), 'Celest');
check(true, majora, 'zelda majora mask');
// Loin : la réponse reste à trouver
check(false, majora, 'Metroid Prime', 'Mario', 'masque', 'a', '');
check(false, game('Dead Cells'), 'Dead Space', 'Dead Rising');
check(false, game('Space Invaders'), 'Dead Space');
check(false, game('Dark Souls'), 'Beyond: Two Souls');
check(false, game('Gears of War'), 'God of War', 'World of Warcraft');
check(false, game('Doom'), 'Boom');
check(false, quiz('1994'), '1996', '1995');
check(false, quiz('699 dollars'), '399 dollars', '599 dollars');
check(false, quiz('Agent 47'), 'Agent 13');
check(false, quiz('Naughty Dog'), 'Sucker Punch', 'Insomniac Games');
check(false, quiz('Le Royaume Champignon'), 'Le Royaume Koopa');

// ------------------------------------------------------------------ dans le moteur
const room = new Room({}, 'TEST');
room.broadcast = () => {};
room.checkAllAnswered = () => {};
const players = ['Ana', 'Bob'].map((name) => {
  const p = { id: name, name, rtt: 0 };
  room.players.set(p.id, p);
  return p.id;
});
const now = Date.now();
room.round = { id: 'm1', ...game("The Legend of Zelda: Majora's Mask"), input: 'text', startsAt: now, endsAt: now + 20000, durationMs: 20000, answers: new Map(), misses: new Map(), nearTold: new Set() };
room.phase = 'question';
const say = (who, answer) => room.answer(who, { roundId: 'm1', answer });

assert.deepEqual(say(players[0], 'Zelda Ocarina of Time'), { wrong: true, triesLeft: 2, near: true });
assert.deepEqual(say(players[0], 'Zelda Wind Waker'), { wrong: true, triesLeft: 1 }, 'une seule fois par manche');
assert.deepEqual(say(players[1], 'Tetris'), { wrong: true, triesLeft: 2 });
assert.deepEqual(say(players[1], 'Zelda'), { wrong: true, triesLeft: 1, near: true }, 'chaque joueur a le sien');
const last = say(players[0], 'Zelda Skyward Sword');
assert.ok(last.ok && last.correct === false && !('near' in last), 'rien au dernier essai');
assert.ok(!JSON.stringify(last).includes('Majora'), 'jamais la réponse');

console.log('✓ Indice « Tu es proche » : détection et limite par manche');
process.exit(0);

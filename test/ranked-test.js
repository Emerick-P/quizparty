// Test de la classée (server/ranked/*), dans le processus, sur un stockage local temporaire :
// - file d'attente : seul après l'attente → 5 adversaires simulés (cotes cibles −100 à +100) ; deux joueurs
//   proches de niveau regroupés, deux proches jamais ensemble ;
// - séries : 10 éligibles créées, 12 questions de modes cotés, une série jouée une seule fois ;
// - partie : réponses des adversaires posées à startsAt + temps prévu (synchro serveur), manche finie dès que
//   le vrai joueur a répondu, choix dans un ordre propre au joueur (réponse traduite) ;
// - fin : 5 duels, Lore et parties enregistrés (série, Lore d'avant, choix d'origine), fantôme rejoué
//   à l'identique, proches exclus des fantômes et des séries ;
// - fermeture (50 parties, 6 h), « Revoir les questions » seulement à la fermeture ; calibration de nuit.
// Usage : node test/ranked-test.js (inclus dans npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qp-classee-'));
Object.assign(process.env, { STATS_LOCAL: '1', SUBMISSIONS_DIR: dir, COUNTDOWN_MS: '80', REVEAL_MS: '80', RANKED_DURATION: '2', RANKED_QUEUE_MS: '300', NODE_ENV: 'test' });
const { createStore } = await import('../server/store.js');
const { createStats } = await import('../server/stats.js');
const { Ranked } = await import('../server/ranked/index.js');
const { SERIES } = await import('../server/ranked/series.js');
const { nextShifts, CALIBRATION } = await import('../server/ranked/calibration.js');
const { LORE, botTargets, countedRounds, isSuspect, duelScore } = await import('../server/lore.js');

const store = createStore({ SUBMISSIONS_DIR: dir });
const stats = createStats(store);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error(`Délai dépassé : ${what}`);
}

// ---- faux socket.io : chaque socket garde ce qu'il reçoit
const sockets = new Map();
const io = { to: (id) => ({ emit: (ev, data) => sockets.get(id)?.got.push([ev, data]) }), sockets: { sockets } };
let n = 0;
function sock(user) {
  const s = { id: `s${++n}`, connected: true, data: { user }, got: [], emit(ev, data) { this.got.push([ev, data]); }, timeout: () => ({ emit: (...a) => a.at(-1)?.(null) }), join() {}, leave() {} };
  sockets.set(s.id, s);
  return s;
}
const manager = { io, rooms: new Map(), leave() {}, daily: null };
const ranked = new Ranked(manager, { store, stats });
const U = (id, name) => ({ id, name });
const alice = U('aaaa', 'Alice');
const bruno = U('bbbb', 'Bruno');
const carla = U('cccc', 'Carla');
const dave = U('dddd', 'Dave');
const eve = U('eeee', 'Eve');

/** Joue la partie d'un joueur jusqu'au bout (bonne réponse choisie dans l'ordre qu'il voit, pour vérifier la traduction). */
async function play(room, pid, { right = true, skip = new Set() } = {}) {
  const checks = [];
  let last = -1;
  await until(() => {
    if (room.phase === 'end') return true;
    const r = room.round;
    if (room.phase === 'question' && r && room.roundIndex !== last) {
      last = room.roundIndex;
      if (skip.has(room.roundIndex)) return false;
      const view = room.view(pid);
      let answer;
      if (r.perms?.[pid]) {
        const shown = r.perms[pid].indexOf(r.correctIndex);
        assert.equal(view.round.choices[shown], r.choices[r.correctIndex], 'choix affichés dans l’ordre du joueur');
        answer = right ? shown : (shown + 1) % r.choices.length;
        checks.push(room.roundIndex);
      } else if (r.kind === 'estimation') answer = right ? r.answer : r.answer * 3 + 7;
      else if (Array.isArray(r.choices) && r.input !== 'text') answer = right ? r.correctIndex : (r.correctIndex + 1) % r.choices.length;
      else answer = right ? r.accepted?.[0] ?? r.answer : 'zzzz';
      const res = room.answer(pid, { roundId: r.id, answer });
      assert.ok(res.ok || res.wrong, `réponse refusée : ${JSON.stringify(res)}`);
    }
    return false;
  }, 60_000, 'fin de partie');
  await until(() => room.players.get(pid).rankedResult, 5000, 'résultat de la classée');
  return checks;
}

// ---- règles pures
{
  assert.deepEqual(botTargets(1500, 5), [1400, 1450, 1500, 1550, 1600]);
  assert.deepEqual(botTargets(1503, 1), [1500]);
  assert.deepEqual(botTargets(1500, 2), [1400, 1600]);
  const now = Date.now();
  const seen = new Map([['a', now - 86_400_000], ['b', now - 4 * 86_400_000]]);
  assert.deepEqual(countedRounds(['a', 'b', 'c'], seen, now), [1, 2], 'vue depuis moins de 3 jours : pas comptée');
  assert.equal(duelScore([100, 500, 0], [0, 0, 900], [0, 1]), 1, 'duel sur les seules questions comptées');
  assert.equal(isSuspect(Array.from({ length: 12 }, () => ({ correct: true, timeMs: 900, d: 1500 })), 1500), true, 'trop rapide');
  assert.equal(isSuspect(Array.from({ length: 12 }, () => ({ correct: true, timeMs: 4000, d: 1900 })), 1500), true, 'tout juste bien au-dessus de son niveau');
  assert.equal(isSuspect(Array.from({ length: 12 }, (_, i) => ({ correct: i % 2 === 0, timeMs: 4000, d: 1500 })), 1500), false);
  // Recalage : 3 nuits de suite au-delà de 3 points avec 1 000 rejeux → +10, jamais au-delà de 100
  let st = {};
  for (let night = 1; night <= 3; night++) st = nextShifts({ 1350: { replays: 1200, rate: 0.54 } }, st);
  assert.equal(st[1350].shift, 10, 'recalage après 3 nuits');
  st = nextShifts({ 1350: { replays: 1200, rate: 0.54 } }, st);
  assert.equal(st[1350].shift, 20);
  assert.equal(nextShifts({ 1350: { replays: 500, rate: 0.6 } }, {})[1350].shift, 0, 'volume insuffisant');
  assert.equal(nextShifts({ 1350: { replays: 2000, rate: 0.6 } }, { 1350: { shift: 100, streak: 5, dir: 1 } })[1350].shift, CALIBRATION.max);
  // Adversaires simulés naturels : nombres entiers si la réponse l'est, jamais plus vite que lire + taper
  const { humanNumber, minTime, timeFor, valueFor, BOT_NAMES } = await import('../server/ranked/bots.js');
  for (let i = 0; i < 200; i++) {
    const v = valueFor({ kind: 'estimation', answer: 151, prompt: 'Combien de Pokémon dans la 1re génération ?' }, i % 2 === 0);
    assert.ok(Number.isInteger(v), `nombre à virgule : ${v}`);
  }
  assert.equal(humanNumber(2.437, 2.5, () => 0.9), 2.4, 'précision de la réponse');
  const typed = { kind: 'typed', input: 'text', prompt: 'Quel est ce jeu ?' };
  const floor = minTime(typed, 'The Legend of Zelda', true);
  assert.ok(floor > 4000, `temps de frappe : ${floor}`);
  for (let i = 0; i < 100; i++) assert.ok(timeFor([], { target: 1500, correct: true, typed: true, durationMs: 20000, floor }) >= 0.9 * floor, 'trop rapide pour taper');
  assert.ok(new Set(BOT_NAMES.map((x) => x.toLowerCase())).size === BOT_NAMES.length, 'pseudos uniques');
  console.log('✓ règles : cotes cibles, questions comptées, duels, partie suspecte, recalage, adversaires naturels');
}

// ---- Alice seule : 5 adversaires simulés, synchro des réponses préparées
let aliceSeries;
let aliceRoom;
{
  const s = sock(alice);
  const t0 = Date.now();
  await ranked.enqueue(s, 'Alice');
  const [, match] = await until(() => s.got.find(([ev]) => ev === 'ranked:match'), 5000, 'partie trouvée');
  assert.ok(Date.now() - t0 >= 250, 'seul : on attend la fin de la file');
  const room = manager.rooms.get(match.code);
  aliceRoom = room;
  aliceSeries = room.series;
  assert.equal(room.players.size, 6, '6 places');
  const bots = [...room.seats.values()].filter((x) => x.type === 'bot').map((x) => x.target).sort();
  assert.deepEqual(bots, [1400, 1450, 1500, 1550, 1600], 'cotes cibles autour de 1500');
  assert.equal(room.series.rounds.length, 12);
  assert.ok(room.series.rounds.every((r) => SERIES.parts.includes(r.mixPart)), 'seulement des modes cotés');
  assert.ok(ranked.book.open.size >= SERIES.minEligible, `au moins 10 séries (${ranked.book.open.size})`);
  // Réponses des adversaires : posées à l'heure prévue, avec leur temps
  const firstRound = await until(() => room.phase === 'question' && room.round, 3000, 'première question');
  const planned = [...room.planned.entries()].map(([id, plan]) => [id, plan[0]]).filter(([, a]) => a && a.timeMs <= firstRound.durationMs);
  const checks = await play(room, match.playerId);
  for (const [id, a] of planned) assert.equal(room.rounds[0].answers.get(id)?.timeMs, a.timeMs, 'temps de l’adversaire conservé');
  assert.ok([2000, 7000].includes(room.rounds[0].endsAt - room.rounds[0].startsAt), 'chrono de la classée (plus le temps pour taper)');
  const res = room.players.get(match.playerId).rankedResult;
  assert.equal(res.opponents.length, 5, '5 duels');
  assert.equal(res.rounds, 12);
  assert.ok(res.correct >= 10, `bonnes réponses : ${res.correct}`);
  if (checks.length) for (const i of checks) assert.equal(room.rounds[i].scored.get(match.playerId).correct, true, 'réponse traduite vers l’ordre d’origine');
  const [game] = await store.query('game_results', { eq: { user_id: alice.id, source: 'ranked' } });
  assert.equal(game.series_id, room.series.id);
  assert.equal(game.lore_before, 1500);
  assert.equal(game.counted.length, 12);
  assert.equal(game.opponents.length, 5);
  const rows = await store.query('answers', { eq: { game_id: game.id }, limit: 20 });
  assert.equal(rows.length, 12);
  assert.ok(rows.every((a) => a.rating === 1500 && a.rd === 350), 'Lore au moment de répondre');
  const qcm = rows.find((a) => a.kind === 'qcm' && a.input !== 'text' && a.answered);
  if (qcm) assert.equal(qcm.choice, room.series.rounds[qcm.round_index].correctIndex, 'choix enregistré dans l’ordre d’origine');
  const lore = await stats.loreOf(alice.id);
  assert.notEqual(lore.rating, 1500, 'le Lore a bougé');
  assert.ok(lore.rating > 1500, `presque tout juste : Lore en hausse (${lore.rating})`);
  assert.equal(lore.gamesTotal, 1);
  assert.equal(room.view(match.playerId).review, null, 'pas de liste de fin tant que la série est ouverte');
  console.log(`✓ Alice seule : 5 adversaires simulés, réponses à l’heure, Lore ${Math.round(lore.rating)} après la partie`);
}

// ---- une série ne se rejoue pas ; Bruno joue la série d'Alice : Alice revient en fantôme, à l'identique
{
  const list = await ranked.book.ensure({ userId: alice.id, lore: 1500 });
  assert.ok(!list.includes(aliceSeries), 'série déjà jouée : plus éligible');
  // Réponses instantanées du test (moins de 1,5 s, tout juste) : partie suspecte, donc jamais fantôme (R9.3)
  assert.equal(aliceSeries.plays.get(alice.id).suspect, true, 'partie trop rapide marquée suspecte');
  assert.equal(ranked.book.ghostsFor(aliceSeries, { userId: bruno.id }).length, 0, 'partie suspecte : pas de fantôme');
  aliceSeries.plays.get(alice.id).suspect = false; // levée par l'admin, pour la suite du test
  const pick = ranked.book.pick.bind(ranked.book);
  ranked.book.pick = async () => aliceSeries;
  const s = sock(bruno);
  await ranked.enqueue(s, 'Bruno');
  const [, match] = await until(() => s.got.find(([ev]) => ev === 'ranked:match'), 5000, 'partie de Bruno');
  ranked.book.pick = pick;
  const room = manager.rooms.get(match.code);
  const ghost = [...room.seats.entries()].find(([, x]) => x.type === 'ghost');
  assert.ok(ghost, 'Alice en fantôme');
  assert.equal(ghost[1].userId, alice.id);
  assert.equal(ghost[1].lore, 1500, 'Lore du fantôme : celui d’avant sa partie');
  assert.equal(room.players.size, 6);
  await play(room, match.playerId, { right: false, skip: new Set([0, 1, 2]) });
  room.rounds.forEach((r, i) => {
    const mine = aliceRoom.rounds[i].answers.get([...aliceRoom.players.values()].find((p) => !p.sim).id);
    const g = r.answers.get(ghost[0]);
    if (mine) assert.equal(g?.timeMs, mine.timeMs, `fantôme rejoué à l’identique (manche ${i})`);
  });
  const res = room.players.get(match.playerId).rankedResult;
  assert.ok(res.correct <= 3);
  assert.equal(res.opponents.find((o) => o.type === 'ghost').s, 0, 'Bruno (presque tout faux) perd contre Alice');
  console.log('✓ série jouée une seule fois ; fantôme rejoué à l’identique, Lore d’avant sa partie');
}

// ---- proches : Carla a joué un salon avec Alice → ni sa série, ni son fantôme
{
  await store.insert('game_results', { user_id: alice.id, source: 'party', session_id: 'ABCD-1', created_at: new Date().toISOString() });
  await store.insert('game_results', { user_id: carla.id, source: 'party', session_id: 'ABCD-1', created_at: new Date().toISOString() });
  await store.insert('game_results', { user_id: dave.id, source: 'party', session_id: 'WXYZ-1', created_at: new Date().toISOString() });
  await store.insert('game_results', { user_id: carla.id, source: 'party', session_id: 'WXYZ-1', created_at: new Date().toISOString() });
  const close = await ranked.data.close(carla.id);
  assert.ok(close.has(alice.id) && close.has(dave.id) && !close.has(bruno.id), 'proches de Carla');
  const list = await ranked.book.ensure({ userId: carla.id, lore: 1500 });
  assert.ok(!list.includes(aliceSeries), 'série jouée par une proche : pas éligible');
  const ghosts = ranked.book.ghostsFor(aliceSeries, { userId: carla.id, close });
  assert.ok(!ghosts.some((g) => g.userId === alice.id), 'pas de fantôme d’une proche');
  console.log('✓ proches : ni leurs séries des dernières 24 h, ni leurs fantômes');
}

// ---- file d'attente : Eve et Carla regroupés (même Lore), Bruno (Lore en baisse) à part, Dave (proche de Carla) à part
{
  const sb = sock(eve);
  const sc = sock(carla);
  const sd = sock(dave);
  await Promise.all([ranked.enqueue(sb, 'Eve'), ranked.enqueue(sc, 'Carla'), ranked.enqueue(sd, 'Dave')]);
  const got = await Promise.all([sb, sc, sd].map((s) => until(() => s.got.find(([ev]) => ev === 'ranked:match'), 5000, 'groupe')));
  const [b, c, d] = got.map(([, m]) => m.code);
  assert.equal(b, c, 'Eve et Carla dans la même partie');
  assert.notEqual(c, d, 'Dave, proche de Carla, à part');
  const room = manager.rooms.get(b);
  assert.equal(room.realPlayers.length, 2);
  assert.equal(room.players.size, 6);
  // Chacun voit les choix dans son propre ordre ; la partie part pour les deux à la même heure serveur
  const r = await until(() => room.phase === 'question' && room.round, 3000, 'question du groupe');
  const vb = room.view(got[0][1].playerId);
  const vc = room.view(got[1][1].playerId);
  assert.equal(vb.round.startsAt, vc.round.startsAt);
  if (r.perms) assert.ok(r.perms[got[0][1].playerId] && r.perms[got[1][1].playerId], 'un ordre par joueur');
  await Promise.all([play(room, got[0][1].playerId), play(room, got[1][1].playerId), play(manager.rooms.get(d), got[2][1].playerId)]);
  const res = room.players.get(got[0][1].playerId).rankedResult;
  assert.ok(res.opponents.some((o) => o.type === 'player' && o.name.startsWith('Carla')), 'duel contre un vrai joueur');
  console.log('✓ file : joueurs regroupés, proches séparés, même heure de départ, un ordre de choix par joueur');
}

// ---- fermeture : 50 parties ou 6 h ; liste de fin à la fermeture seulement
{
  const s = aliceSeries;
  assert.equal(ranked.book.reviewReady(s.id), false, 'série ouverte : pas de liste');
  s.openedAt -= SERIES.openMs + 1000;
  ranked.book.sweep();
  assert.ok(!ranked.book.open.has(s.id), 'fermée à 6 h');
  assert.equal(ranked.book.reviewReady(s.id), true, 'série fermée, plus de partie en cours : liste disponible');
  assert.ok(aliceRoom.view([...aliceRoom.players.values()].find((p) => !p.sim).id).review?.length, 'Revoir les questions');
  const other = [...ranked.book.open.values()][0];
  other.games = SERIES.maxGames - 1;
  ranked.book.begin(other, 'zzzz', { lore: 1500, rd: 350 });
  assert.ok(!ranked.book.open.has(other.id), 'fermée à 50 parties');
  assert.equal(ranked.book.reviewReady(other.id), false, 'une partie encore en cours : pas de liste');
  ranked.book.release(other);
  assert.equal(ranked.book.reviewReady(other.id), true);
  console.log('✓ fermeture à 6 h ou 50 parties, liste de fin seulement après la dernière partie');
}

// ---- calibration de nuit : résumé au format, enregistré
{
  // Joueurs « stables » pour le test : leurs classées sont rejouées par 2 adversaires simulés chacune
  const games = await store.query('game_results', { eq: { source: 'ranked' }, limit: 50 });
  for (const g of games) await store.update('game_results', g.id, { rd_before: 80, suspect: false });
  const row = await ranked.calibration.run(Date.now());
  const replays = Object.values(row.data.bands).reduce((t, b) => t + b.replays, 0);
  assert.equal(replays, 2 * games.length, 'chaque partie rejouée deux fois');
  assert.ok(Object.values(row.data.bands).every((b) => b.shift === 0), 'pas de recalage sous 1 000 rejeux');
  const lines = row.summary.split('\n');
  assert.match(lines[0], /^Calibration \d\d\/\d\d · \d+ classées sur 7 j · \d+ % des duels contre des humains$/);
  assert.equal(lines[1], 'Tranche  Rejeux  Fantôme gagne  Recalage nuit (total)');
  assert.match(lines.at(-1), /^Alertes : /);
  assert.ok(await store.get('lore_calibration', row.id), 'résumé enregistré');
  console.log(`✓ calibration de nuit :\n${row.summary}`);
}

ranked.stop();
for (const room of manager.rooms.values()) room.destroy();
fs.rmSync(dir, { recursive: true, force: true });
console.log('✓ classée : tout est bon');
process.exit(0);

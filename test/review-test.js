// Test de la liste « Revoir les questions » d'un salon et du signalement depuis cette liste.
// Vérifie : rien pendant la partie ; à la fin, une ligne par question jouée avec la bonne réponse et MA réponse
// (essais ratés compris), identifiée comme la manche en cours (marque-page) ; saisies des autres pour le seul admin
// (sans comptes : l'hôte) ; signalement ouvert à tous, enregistré avec la question ; mots croisés : les grilles ;
// retour au salon : plus de liste.
// Usage : npm test
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const PORT = 3983;
const URL = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qp-review-'));
const FEEDBACK_FILE = path.join(tmp, 'feedback.jsonl');
const server = spawn(process.execPath, ['server/index.js'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    SUPABASE_URL: '', // jamais la vraie base pendant les tests (même si .env la définit)
    COUNTDOWN_MS: '150',
    REVEAL_MS: '60000',
    TWITCH_CLIENT_ID: '',
    TWITCH_CLIENT_SECRET: '',
    IMAGE_CACHE_DIR: tmp,
    BLACKLIST_FILE: path.join(tmp, 'blacklist.json'),
    FEEDBACK_FILE,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve) => server.stdout.on('data', (d) => d.toString().includes('prêt') && resolve()));

function client(label) {
  const socket = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { label, socket, state: null, waiters: [] };
  socket.on('state', (s) => {
    c.state = s;
    c.waiters = c.waiters.filter((w) => !(w.pred(s) && (w.resolve(s), true)));
  });
  socket.on('srv:ping', (_t, ack) => ack());
  c.emit = (ev, payload = {}) => new Promise((r) => socket.emit(ev, payload, r));
  c.waitFor = (pred, ms = 8000) =>
    c.state && pred(c.state)
      ? Promise.resolve(c.state)
      : new Promise((resolve, reject) => {
          c.waiters.push({ pred, resolve });
          setTimeout(() => reject(new Error(`${label}: timeout en attente d'un état`)), ms);
        });
  c.connected = new Promise((r) => socket.on('connect', r));
  return c;
}
const lines = () => (fs.existsSync(FEEDBACK_FILE) ? fs.readFileSync(FEEDBACK_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

let failed = false;
const A = client('A'), B = client('B');
try {
  await Promise.all([A.connected, B.connected]);
  const { code } = await A.emit('room:create', { name: 'Alice' });
  await B.emit('room:join', { code, name: 'Bob' });
  await A.emit('room:settings', { mode: 'quiz' });
  await A.emit('room:settings', { input: 'text' });
  await A.emit('room:settings', { rounds: 5 });
  await A.emit('game:start');

  // ---- La partie : Bob rate ses 3 essais, puis un seul essai, puis ne répond plus
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const s = await B.waitFor((st) => st.phase === 'question' && st.round.index === i);
    ids.push(s.round.id);
    assert.equal(s.review, null, 'pas de liste pendant la partie');
    assert.match((await B.emit('review:report', { from: 'room', type: 'wrong', round: 0 })).error, /fin de la partie/);
    const tries = i === 0 ? ['zzz un', 'zzz deux', 'zzz trois'] : i === 1 ? ['zzz seul'] : [];
    for (const answer of tries) await B.emit('game:answer', { roundId: s.round.id, answer });
    await A.emit('game:skip'); // correction
    const r = await B.waitFor((st) => st.phase === 'reveal' && st.round.index === i);
    assert.equal(r.review, null, 'ni pendant la correction');
    await A.emit('game:skip');
  }
  const endB = await B.waitFor((st) => st.phase === 'end');
  const endA = await A.waitFor((st) => st.phase === 'end');
  assert.equal(endB.review.length, 5);
  assert.deepEqual(endB.review.map((x) => x.key), ids, 'chaque ligne porte l’identifiant de sa manche (marque-page)');
  assert.deepEqual(endB.review.map((x) => x.n), [1, 2, 3, 4, 5]);
  assert.ok(endB.review.every((x) => x.prompt && x.answer && /Quiz/.test(x.mode)), 'question, bonne réponse, mode');
  assert.deepEqual(endB.review[0].mine, { t: 'zzz trois', ok: false });
  assert.deepEqual(endB.review[1].mine, { t: 'zzz seul', ok: false }, 'essai raté sans réponse finale');
  assert.equal(endB.review[2].mine, null, 'pas de réponse');
  assert.equal(endA.review[0].mine, null, 'chacun ses réponses');
  assert.ok(!('picks' in endB.review[0]), 'saisies des autres : pas pour un joueur');
  assert.deepEqual(endA.review[0].picks.sort(), ['zzz deux', 'zzz trois', 'zzz un'], 'proposées à l’admin (ici l’hôte)');
  console.log('✓ liste à la fin de la partie : questions, bonnes réponses, mes réponses');

  // ---- Signalement depuis la liste
  assert.match((await B.emit('review:report', { from: 'room', type: 'remove', round: 0 })).error, /admin/);
  assert.match((await B.emit('review:report', { from: 'room', type: 'nimporte', round: 0 })).error, /type de retour/);
  assert.match((await B.emit('review:report', { from: 'room', type: 'wrong', round: 12 })).error, /introuvable/);
  assert.match((await A.emit('review:report', { from: 'room', type: 'accept', round: 0 })).error, /accepter/);
  assert.ok((await B.emit('review:report', { from: 'room', type: 'wrong', comment: 'Réponse discutable', round: 1 })).ok);
  assert.ok((await A.emit('review:report', { from: 'room', type: 'accept', accept: 'zzz un', round: 0 })).ok);
  const fb = lines();
  assert.deepEqual(fb.map((e) => [e.type, e.by, e.phase, e.question.prompt]), [
    ['wrong', 'Bob', 'end', endB.review[1].prompt],
    ['accept', 'Alice', 'end', endB.review[0].prompt],
  ]);
  assert.ok(fb[1].answers.some((a) => a.name === 'Bob' && a.answer === 'zzz un'), 'réponses des joueurs enregistrées');
  assert.ok(!('answers' in fb[0].question) && !('startsAt' in fb[0].question));
  console.log('✓ signalement depuis la liste, enregistré avec la question');

  // ---- Nouvelle partie : la liste disparaît ; mots croisés : les grilles et leur solution
  await A.emit('game:stop');
  const lobby = await B.waitFor((st) => st.phase === 'lobby');
  assert.equal(lobby.review, null);
  assert.match((await B.emit('review:report', { from: 'room', type: 'wrong', round: 0 })).error, /fin de la partie/);
  await A.emit('room:settings', { mode: 'crossword' });
  await A.emit('game:start');
  const cw = await B.waitFor((st) => st.phase === 'question' && st.round.kind === 'crossword');
  await A.emit('game:skip');
  await B.waitFor((st) => st.phase === 'reveal');
  await A.emit('game:skip');
  const end = await B.waitFor((st) => st.phase === 'end');
  assert.equal(end.review.length, 1);
  assert.equal(end.review[0].key, cw.round.id);
  assert.ok(end.review[0].words.length >= 5 && end.review[0].words.every((w) => w.word && w.clue));
  assert.ok((await B.emit('review:report', { from: 'room', type: 'wrong', round: end.review[0].round })).ok);
  console.log('✓ retour au salon : plus de liste ; mots croisés : les grilles');
  console.log('✓ liste de fin : tout est bon');
} catch (err) {
  failed = true;
  console.error('✗', err);
} finally {
  for (const c of [A, B]) c.socket.close();
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

// Simulation de la classée (étude v6, R4 à R8) avec les vraies fonctions de server/lore.js et rating.js :
// joueurs virtuels de vrai niveau connu, banque de questions de vraie difficulté connue, séries partagées
// (fermées à 6 h ou 50 parties), fantômes, adversaires simulés, Lore par 5 duels, cote des questions
// mise à jour par les premières réponses. On compare le Lore obtenu au vrai niveau.
// Vérifie : écart moyen après 10 et 40 parties, échelle non étirée, et qu'un « Joueur 1600 » joue
// comme un vrai joueur à 1600 (un humain de même vrai niveau le bat une fois sur deux).
// Usage : node test/lore-sim-test.js [--long] (inclus dans npm test, version courte)
import assert from 'node:assert/strict';
import { LORE, pCorrect, gauss, seeded, botTargets, botProfile, duelScore, loreAfter, defaultTime } from '../server/lore.js';
import { RATING, questionAfter } from '../server/rating.js';

const LONG = process.argv.includes('--long');

function simulate({ players: N = 300, days = 30, seed = 7, perDay = [1, 6], k = LORE.k, botsOnly = false } = {}) {
  const rng = seeded(seed);
  const savedK = LORE.k;
  LORE.k = k;
  // ---- banque : 2 832 questions, modes et parts de hasard proches de la vraie banque
  const MODES = [['quiz', 0.4, [0.25, 0]], ['vraifaux', 0.15, [0.5]], ['estimation', 0.1, [0]], ['covers', 0.15, [0.25, 0]], ['pitch', 0.1, [0.25, 0]], ['emoji', 0.1, [0.25, 0]]];
  const bank = [];
  for (let i = 0; i < 2832; i++) {
    let u = rng();
    let m = MODES[0];
    for (const x of MODES) { if (u < x[1]) { m = x; break; } u -= x[1]; }
    const d = 1500 + gauss(rng) * 300;
    const level = Math.min(5, Math.max(1, Math.round((d - 1500) / 150 + 3 + gauss(rng) * 0.8)));
    bank.push({ i, mode: m[0], c: m[2][Math.floor(rng() * m[2].length)], d, q: { id: i, rating: RATING.start + (level - 3) * RATING.question.step, rd: RATING.question.rd, n: 0, score: 0 } });
  }
  // ---- joueurs
  const people = Array.from({ length: N }, (_, id) => ({
    id, skill: 1500 + gauss(rng) * 250, modes: Object.fromEntries(MODES.map(([m]) => [m, gauss(rng) * 60])),
    lore: { rating: RATING.start, rd: RATING.rd, vol: RATING.vol }, games: 0, seen: new Set(), err: [],
  }));
  const series = [];
  const stats = { botDuels: [], humanDuels: 0, allDuels: 0 };
  const HOUR = 1 / 24;

  function makeSeries(p, now) {
    const t = p.lore.rating;
    const picked = [];
    for (const w of [150, 250, 400, 700, Infinity]) {
      const pool = bank.filter((b) => !p.seen.has(b.i) && !picked.includes(b) && Math.abs(b.q.rating - t) <= w);
      while (picked.length < LORE.rounds && pool.length) picked.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
      if (picked.length >= LORE.rounds) break;
    }
    const s = { level: picked.reduce((a, b) => a + b.q.rating, 0) / picked.length, qs: picked, opened: now, plays: [], forId: p.id };
    series.push(s);
    return s;
  }

  for (let day = 0; day < days; day++) {
    const events = [];
    for (const p of people) {
      const n = perDay[0] + Math.floor(rng() * (perDay[1] - perDay[0] + 1));
      for (let g = 0; g < n; g++) events.push({ p, at: day + rng() });
    }
    events.sort((a, b) => a.at - b.at);
    const forms = new Map(people.map((p) => [p.id, gauss(rng) * LORE.form]));
    for (const { p, at } of events) {
      const lore = p.lore.rating;
      // séries éligibles (R4.1) : ouvertes, pas jouées par lui, niveau à ±150 (ou créées pour lui)
      const open = series.filter((s) => at - s.opened < 6 * HOUR && s.plays.length < 50);
      let elig = open.filter((s) => !s.plays.some((x) => x.pid === p.id) && (s.forId === p.id || Math.abs(s.level - lore) <= LORE.band));
      while (elig.length < 10) elig.push(makeSeries(p, at));
      const weights = elig.map((s) => (s.plays.some((x) => x.pid !== p.id && Math.abs(x.lore - lore) <= LORE.band) ? 2 : 1));
      let u = rng() * weights.reduce((a, b) => a + b, 0);
      let s = elig[elig.length - 1];
      for (let i = 0; i < elig.length; i++) { if (u < weights[i]) { s = elig[i]; break; } u -= weights[i]; }
      // réponses du joueur (vrai niveau + forme du jour + mode fort)
      const points = s.qs.map((b) => {
        const ok = rng() < pCorrect(p.skill + forms.get(p.id) + p.modes[b.mode], b.d, b.c);
        const t = defaultTime(rng, { typed: b.c === 0, correct: ok });
        return ok ? Math.round(1000 - 500 * (t / 15000)) : 0;
      });
      // adversaires : fantômes les plus proches de son Lore, puis adversaires simulés
      const ghosts = botsOnly ? [] : s.plays.filter((x) => x.pid !== p.id).sort((a, b) => Math.abs(a.lore - lore) - Math.abs(b.lore - lore)).slice(0, LORE.seats - 1);
      const opp = ghosts.map((g) => ({ rating: g.lore, rd: g.rd, points: g.points, human: true, skill: people[g.pid].skill }));
      for (const target of botTargets(lore, LORE.seats - 1 - opp.length)) {
        const prof = botProfile(target, { rng });
        const pts = s.qs.map((b) => {
          const ok = rng() < pCorrect(prof.strength(b.mode), b.q.rating, b.c);
          const t = defaultTime(rng, { typed: b.c === 0, correct: ok });
          return ok ? Math.round(1000 - 500 * (t / 15000)) : 0;
        });
        opp.push({ rating: target, rd: LORE.botRd, points: pts, human: false });
      }
      const all = [...Array(LORE.rounds).keys()];
      const duels = opp.map((o) => ({ ...o, s: duelScore(points, o.points, all) }));
      for (const d of duels) {
        stats.allDuels++;
        if (d.human) stats.humanDuels++;
        else stats.botDuels.push({ gap: p.skill - d.rating, s: d.s });
      }
      const before = { ...p.lore };
      p.lore = loreAfter(p.lore, duels, { n: LORE.rounds });
      p.games++;
      if (p.games === 10 || p.games === 40) p.err[p.games] = Math.abs(p.lore.rating - p.skill);
      s.plays.push({ pid: p.id, lore: before.rating, rd: before.rd, points });
      // cote des questions : première réponse de ce joueur, contre son Lore d'avant la partie
      s.qs.forEach((b, i) => {
        if (p.seen.has(b.i)) return;
        p.seen.add(b.i);
        b.q = questionAfter(b.q, before, points[i] > 0 ? 1 : 0, b.c);
      });
    }
  }
  LORE.k = savedK;
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const at = (g) => people.map((p) => p.err[g]).filter((x) => x != null);
  const placed = people.filter((p) => p.games >= 10);
  const mt = mean(placed.map((p) => p.skill));
  const ml = mean(placed.map((p) => p.lore.rating));
  const slope = placed.reduce((a, p) => a + (p.skill - mt) * (p.lore.rating - ml), 0) / placed.reduce((a, p) => a + (p.skill - mt) ** 2, 0);
  // Adversaires simulés justes : contre un humain de même vrai niveau (écart < 40), une victoire sur deux
  const close = stats.botDuels.filter((d) => Math.abs(d.gap) < 40);
  return {
    err10: mean(at(10)), err40: mean(at(40)), n40: at(40).length, slope,
    botWin: mean(close.map((d) => d.s)), botN: close.length,
    humanShare: stats.humanDuels / stats.allDuels, series: series.length,
  };
}

const fmt = (r) => `écart moyen ${r.err10.toFixed(0)} après 10 parties, ${r.err40.toFixed(0)} après 40 (${r.n40} joueurs) · étirement ${r.slope.toFixed(2)} · humain contre adversaire simulé de son niveau : ${(100 * r.botWin).toFixed(1)} % (${r.botN} duels) · duels contre humains ${(100 * r.humanShare).toFixed(0)} %`;

const t0 = Date.now();
const main = simulate(LONG ? {} : { players: 150, days: 20 });
console.log(`Retenu (k = 1,5) : ${fmt(main)}`);
assert.ok(main.err10 < 75, 'écart après 10 parties');
assert.ok(main.err40 < 65, 'écart après 40 parties');
assert.ok(main.slope > 0.9 && main.slope < 1.12, `échelle étirée ou tassée : ${main.slope}`);
assert.ok(Math.abs(main.botWin - 0.5) < 0.04, `adversaire simulé mal calibré : ${main.botWin}`);
console.log('✓ Lore proche du vrai niveau, échelle juste, adversaires simulés calibrés');

const few = simulate({ players: 20, days: LONG ? 60 : 40, seed: 3 });
console.log(`20 joueurs : ${fmt(few)}`);
assert.ok(few.err10 < 85 && Math.abs(few.botWin - 0.5) < 0.06, 'peu de joueurs');
console.log('✓ avec peu de joueurs (surtout des adversaires simulés), la cote tient');

if (LONG) {
  const k1 = simulate({ k: 1 });
  console.log(`Sans facteur de duel (k = 1) : ${fmt(k1)}`);
}
console.log(`✓ simulation du Lore : tout est bon (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

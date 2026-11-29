// Écran d'accueil des nouveaux visiteurs : la question d'essai est bien celle de la banque (si elle est
// corrigée ou retirée, ce test le signale), et la page charge ses fichiers.
// Usage : node test/landing-test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { QCM } from '../server/data/questions.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const line = /^const ESSAI = (\{.*\});/m.exec(read('public/js/landing.js'));
assert.ok(line, 'question d’essai introuvable dans landing.js');
const essai = new Function(`return ${line[1]}`)();

const q = QCM.find((x) => x.q === essai.q);
assert.ok(q, `question d’essai absente de la banque : « ${essai.q} »`);
assert.deepEqual([...essai.choices].sort(), [...q.choices].sort(), 'mêmes propositions que la banque');
assert.equal(essai.choices[essai.good], q.choices[0], 'même bonne réponse que la banque');

const index = read('public/index.html');
assert.ok(index.indexOf('/js/landing.js') < index.indexOf('/js/views.js'), 'landing.js se charge avant views.js');
assert.ok(index.includes('/landing.css'), 'feuille de style chargée');
assert.ok(fs.existsSync(new URL('../public/mascotte-relief.svg', import.meta.url)), 'mascotte présente');

console.log('✓ écran d’accueil : question d’essai conforme à la banque');

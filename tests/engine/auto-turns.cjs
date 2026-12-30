// Run with: node tests/engine/auto-turns.cjs
// Auto judges every question on its own, except short follow-ups, which keep the weight of the question before.
const path = require('node:path');
const models = require(path.join(__dirname, '..', '..', 'electron', 'models.cjs'));
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const hard = 'Compare these two pricing strategies, analyse the trade-offs step by step and recommend one.';

const simple = models.analyseTurn({ text: 'Hi, how are you?', previous: hard });
check('a new simple question is judged on its own', simple.complexity === 0 && !simple.reasoning);
const follow = models.analyseTurn({ text: 'and what about the risks?', previous: hard });
check('"and what about…" keeps the weight of the hard question', follow.complexity >= 2 && follow.reasoning && follow.reasons.includes('a follow-up to the previous question'), JSON.stringify(follow));
const why = models.analyseTurn({ text: 'Why?', previous: hard });
check('"Why?" keeps it too', why.complexity >= 2);
const afterSimple = models.analyseTurn({ text: 'and you?', previous: 'Hi, how are you?' });
check('a follow-up to a simple question stays simple', afterSimple.complexity === 0 && !afterSimple.reasons.includes('a follow-up to the previous question'));
const long = models.analyseTurn({ text: 'And now something different: write me a short poem about the sea, with four lines that rhyme and a calm mood throughout the whole thing please.', previous: hard });
check('a long new request is judged on its own', !long.reasons.includes('a follow-up to the previous question'));
const code = models.analyseTurn({ text: 'also make it faster', previous: 'Fix this Python function that sorts a list' });
check('a follow-up to a code question keeps "code"', code.code === true);
const image = models.analyseTurn({ text: 'and this one?', previous: hard, images: 1 });
check('an image still needs vision', image.needs.includes('vision'));
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);

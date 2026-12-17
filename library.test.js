// node library.test.js
const assert = require('assert'), { libraryText, unsourced, safeUrl, ANGLES } = require('./library.js');

assert.deepStrictEqual(libraryText('Heat slows enzymes [1][2].\n\nPressure does not [3].'),
  [['Heat slows enzymes ', { n: 1 }, { n: 2 }, '.'], ['Pressure does not ', { n: 3 }, '.']], 'paragraphs and source numbers');
assert.deepStrictEqual(libraryText('A\n  \nB'), [['A'], ['B']], 'a blank line with spaces still splits');
assert.deepStrictEqual(libraryText('One line\nnext line'), [['One line\nnext line']], 'a single line break stays in its paragraph');
assert.deepStrictEqual(libraryText('A range [1-2] and [x] stay text'), [['A range [1-2] and [x] stay text']], 'only [number] is a source');
assert.deepStrictEqual(libraryText(null), [], 'no text, no paragraphs');
// the same angles, in any order, as the database allows (the newest migration that sets the angle check)
const fs = require('fs'), dir = require('path').join(__dirname, '../backend/db/migrations');
const sql = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort().map(f => fs.readFileSync(`${dir}/${f}`, 'utf8'))
  .filter(t => /angle IN \(/.test(t) && /ingredient_notes/.test(t)).pop();
const allowed = sql.match(/angle IN \(([^)]*)\)/)[1].match(/'(\w+)'/g).map(s => s.slice(1, -1));
assert.deepStrictEqual(ANGLES.map(a => a[0]).sort(), allowed.sort(), 'the page and the database list the same angles');
assert.deepStrictEqual(unsourced('A [1] b [3] c [3] d [7].', [1, 2, 3]), [7], 'a number with no source is reported once');
assert.deepStrictEqual(unsourced('', [1]), [], 'an empty text has none');
assert.ok(safeUrl('https://doi.org/10.1/x') && safeUrl('http://a.b') && !safeUrl('javascript:alert(1)') && !safeUrl(undefined), 'only web addresses are links');
console.log('library ok');

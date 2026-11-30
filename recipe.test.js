// node recipe.test.js
const assert = require('assert'), { recipeBatch, unitFamily, DROPS_PER_ML } = require('./recipe.js');
const lines = [{ amount: '500', drops: '20' }, { amount: '1500', drops: null }];
const full = recipeBatch(lines, 10, 110, 5);
assert.deepStrictEqual([full.net, full.batch], [1100, 1155]);
assert.deepStrictEqual(full.lines.map(l => [l.need, l.drops]), [[866.25, null], [288.75, 12]]); // largest first
assert.strictEqual(recipeBatch(lines, 5, 110, 5).batch, 577.5);
assert.strictEqual(recipeBatch(lines, 10, 110, 0).batch, 1100);
assert.deepStrictEqual(['kg', 'g', 'l', 'ml', 'unit', null].map(unitFamily), ['g', 'g', 'ml', 'ml', null, null]);
const oil = recipeBatch([{ amount: 140 / DROPS_PER_ML, drops: 140 }], 10, 10, 5).lines[0];
assert.deepStrictEqual([oil.need, oil.drops], [105, 105 * DROPS_PER_ML]); // drops stay 20 to the ml after scaling
console.log('recipe sums ok');

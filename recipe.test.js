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

// ---------- plans ----------
const { planBlock, planItem, planScale, planRatio, planReset, planTotals } = require('./recipe.js');
const refs = {
  products: [{ id: 'p', waste_pct: '5', category_id: 'c' }],
  skus: [{ sku: 'a', product_id: 'p', size_value: '110', size_unit: 'g' }, { sku: 'm', product_id: 'p', size_value: '100', size_unit: 'ml' }],
  recipes: [{ sku: 'a', units_per_batch: '10', jar_ingredient_id: 3, lid_ingredient_id: 4, label_ingredient_id: null, labels_per_unit: '2', labour_minutes_per_batch: '30', notes: 'Warm gently' },
    { sku: 'm', units_per_batch: '10', jar_ingredient_id: null, label_ingredient_id: 5, labels_per_unit: 1 }],
  lines: [{ product_id: 'p', ingredient_id: 1, amount: '500', drops: '20' }, { product_id: 'p', ingredient_id: 2, amount: '1500', drops: null }],
  ingredients: [[1, 'Oil', 'g'], [2, 'Honey', 'kg'], [3, 'Jar', 'unit'], [4, 'Lid', 'unit'], [5, 'Label', 'unit']].map(([id, name, pack_unit]) => ({ id, name, pack_unit })),
  categories: [{ id: 'c', label_ingredient_id: 5 }],
};
assert.deepStrictEqual(planBlock('a', refs), []); // label taken from the category
assert.deepStrictEqual(planBlock('nope', refs), ['a recipe']);
assert.deepStrictEqual(planBlock('m', refs), ['a container', 'unit mismatch: Honey, Oil not measured in ml']);
assert.deepStrictEqual(planBlock('a', { ...refs, lines: [] }), ['a recipe on the product']);

const item = planItem('a', 'Nectar (110 g)', 10, refs, 'item-0001');
assert.deepStrictEqual([item.id, item.sku, item.name, item.units, item.waste_pct, item.labour_minutes, item.recipe_notes, item.notes, item.maker_notes],
  ['item-0001', 'a', 'Nectar (110 g)', 10, 5, 30, 'Warm gently', '', '']);
const view = it => it.lines.map(l => [l.kind, l.name, l.unit, +l.amount.toFixed(4), l.drops == null ? null : +l.drops.toFixed(4)]);
assert.deepStrictEqual(view(item), [['ingredient', 'Honey', 'g', 866.25, null], ['ingredient', 'Oil', 'g', 288.75, 11.55],
  ['container', 'Jar', 'unit', 10, null], ['lid', 'Lid', 'unit', 10, null], ['label', 'Label', 'unit', 20, null]]);

assert.strictEqual(planScale(item, 'units', '20'), true);
assert.deepStrictEqual([item.units, item.labour_minutes], [20, 60]);
assert.deepStrictEqual(item.lines.map(l => +l.amount.toFixed(4)), [1732.5, 577.5, 20, 20, 40]);
item.lines[0].amount = 1000; // a hand edit
planScale(item, 'waste_pct', '10');
assert.deepStrictEqual(item.lines.map(l => +l.amount.toFixed(4)), [+(1000 * 110 / 105).toFixed(4), 605, 20, 20, 40]);
assert.strictEqual(+item.lines[1].drops.toFixed(4), 24.2);
assert.strictEqual(item.labour_minutes, 60); // waste changes ingredients only
const kept = JSON.stringify(item);
for (const [k, v] of [['units', ''], ['units', '0'], ['units', '0.5'], ['units', '10001'], ['units', 'x'], ['waste_pct', ''], ['waste_pct', '-1'], ['waste_pct', '100']])
  assert.strictEqual(planScale(item, k, v), false, `${k}=${v}`);
assert.strictEqual(JSON.stringify(item), kept);

const one = planItem('a', 'A', 10, refs, 'item-0002'), two = planItem('a', 'A', 10, refs, 'item-0003');
two.made = { stock_batch_id: 1 };
const totals = planTotals([one, two]);
assert.deepStrictEqual(totals.rows.map(r => [r.name, r.unit, +r.total.toFixed(2), +r.todo.toFixed(2)]), [['Honey', 'g', 1732.5, 866.25], ['Oil', 'g', 577.5, 288.75],
  ['Jar', 'unit', 20, 10], ['Label', 'unit', 40, 20], ['Lid', 'unit', 20, 10]]);
assert.deepStrictEqual(totals.labour, { total: 60, todo: 30 });
// part jars: ingredients for 10.2, packaging for 10
const tester = planItem('a', 'A', 10.2, refs, 'item-0004');
assert.deepStrictEqual(tester.lines.map(l => +l.amount.toFixed(4)), [883.575, 294.525, 10, 10, 20]);
assert.strictEqual(planScale(tester, 'units', '20.4'), true);
assert.deepStrictEqual(tester.lines.map(l => +l.amount.toFixed(4)), [1767.15, 589.05, 20, 20, 40]);

// lock ratios
const locked = planItem('a', 'A', 10, refs, 'item-0005'), amounts = () => locked.lines.map(l => +l.amount.toFixed(4));
assert.strictEqual(planRatio(locked, locked.lines[0], 'amount', '1732.5'), true);
assert.deepStrictEqual(amounts(), [1732.5, 577.5, 20, 20, 40]);
assert.deepStrictEqual([locked.units, locked.labour_minutes], [20, 60]);
assert.strictEqual(+locked.lines[1].drops.toFixed(4), 23.1);
assert.strictEqual(planRatio(locked, locked.lines[1], 'drops', '11.55'), true);
assert.deepStrictEqual(amounts(), [866.25, 288.75, 10, 10, 20]);
assert.strictEqual(locked.units, 10);
assert.strictEqual(planRatio(locked, locked.lines[0], 'amount', '883.575'), true); // 2% more honey
assert.deepStrictEqual([locked.units, amounts()], [10.2, [883.575, 294.525, 10, 10, 20]]);
assert.strictEqual(planRatio(locked, locked.lines[0], 'amount', '866.25'), true);
assert.strictEqual(locked.units, 10);
for (const v of ['', '0', '-1', 'x', '1e9', '50']) assert.strictEqual(planRatio(locked, locked.lines[0], 'amount', v), false, v); // 50 g is under one unit
assert.deepStrictEqual(amounts(), [866.25, 288.75, 10, 10, 20]);
// reset ratios: the recipe again for this batch's units and waste; packaging and labour stay
const reset = planItem('a', 'A', 10, refs, 'item-0006'), recipe = JSON.stringify(reset);
reset.lines[0].amount = 1; reset.lines[1].drops = 99;
assert.strictEqual(planReset(reset, refs), true);
assert.strictEqual(JSON.stringify(reset), recipe);
planScale(reset, 'units', '20'); planScale(reset, 'waste_pct', '10'); reset.lines[2].amount = 25; reset.lines[0].amount = 1;
planReset(reset, refs);
assert.deepStrictEqual([reset.units, reset.waste_pct, reset.lines.map(l => +l.amount.toFixed(4))], [20, 10, [1815, 605, 25, 20, 40]]);
assert.strictEqual(planReset(reset, { ...refs, lines: [] }), false);
console.log('plan sums ok');

const { lastToMake } = require('./recipe.js');
assert.strictEqual(lastToMake([{ id: 'a' }, { id: 'b', made: {} }], 'a'), true);
assert.strictEqual(lastToMake([{ id: 'a' }, { id: 'b' }], 'a'), false);
assert.strictEqual(lastToMake([{ id: 'a' }], 'a'), true); // a plan of one batch
assert.strictEqual(lastToMake([{ id: 'a', made: {} }], 'a'), false);
console.log('last to make ok');

const { salesOf } = require('./recipe.js');
const line = (sale_id, date, quantity, line_total) => ({ sale_id, date, channel: 'Market', quantity, line_total });
assert.deepStrictEqual(salesOf([line('S-1', '2026-12-01', 2, 0.1), line('S-2', '2026-12-02', 1, null), line('S-1', '2026-12-01', 1, '0.2')]), [
  { sale_id: 'S-2', date: '2026-12-02', channel: 'Market', items: 1, total: 0 }, // newest first; no price counts as 0
  { sale_id: 'S-1', date: '2026-12-01', channel: 'Market', items: 3, total: 0.3 }]);
assert.deepStrictEqual(salesOf([]), []);
console.log('sales list ok');

// ---------- label ingredient list ----------
const { labelOrder } = require('./recipe.js');
assert.deepStrictEqual(labelOrder([{ ingredient_id: '3', amount: '35' }, { ingredient_id: 1, amount: 1000 }, { ingredient_id: '', amount: 9 }, { ingredient_id: 2, amount: 200 }]), [1, 2, 3]); // largest first, blank rows skipped
assert.deepStrictEqual(labelOrder([{ ingredient_id: 5, amount: 10 }, { ingredient_id: 6, amount: 30 }, { ingredient_id: 5, amount: 25 }]), [5, 6]); // listed once, amounts added up
assert.deepStrictEqual(labelOrder([]), []);
console.log('label order ok');

// ordered lists are replaced whole, never renumbered in place: offline sync drops a second write to the same field
const { replaceList } = require('./recipe.js');
const had = [{ id: 101, ingredient_id: 1, position: 1 }, { id: 102, ingredient_id: 2, position: 2 }];
const page = list => replaceList(list, had, 'ingredient_id', 'position');
assert.deepStrictEqual(page([{ id: '101', ingredient_id: 1 }, { id: '102', ingredient_id: 2 }]), { remove: [], add: [] }); // untouched: no writes
assert.deepStrictEqual(page([{ id: '101', ingredient_id: 1 }, { id: '102', ingredient_id: 2 }, { id: '', ingredient_id: null }]), { remove: [], add: [] }); // an empty new line is ignored
assert.deepStrictEqual(page([{ id: '102', ingredient_id: 2 }, { id: '101', ingredient_id: 1 }]), { remove: [101, 102], add: [{ ingredient_id: 2, position: 1 }, { ingredient_id: 1, position: 2 }] });
assert.deepStrictEqual(page([]), { remove: [101, 102], add: [] });
assert.throws(() => page([{ id: '101', ingredient_id: null }]), /no ingredient/); // refused before anything is deleted
console.log('ordered list ok');

// profit of one sale line: paid less materials; "after" also less labour. A gift only costs; unknown stays unknown
const { lineProfit } = require('./recipe.js');
const cost = { quantity: 2, materials: 1.5, labour: 0.5 };
assert.deepStrictEqual(lineProfit(cost, 10), { materials: 3, profit: 7, after: 6 });
assert.deepStrictEqual(lineProfit({ ...cost, gift: true }, null), { materials: 3, profit: -3, after: -4 });
assert.strictEqual(lineProfit(cost, null), null); // sold without a price
assert.strictEqual(lineProfit({ ...cost, materials: null }, 10), null); // incomplete recipe
console.log('line profit ok');

// SKUs read as product and size; two that would read alike keep their codes apart
const { skuNames } = require('./recipe.js');
assert.deepStrictEqual(skuNames([{ sku: 'a', product_id: 'p', size_value: '50.0', size_unit: 'g' }, { sku: 'b', product_id: 'p', size_value: 300, size_unit: 'ml' }, { sku: 'c', product_id: 'p', size_value: 300, size_unit: 'ml' }, { sku: 'd', product_id: 'x' }],
  [{ product_id: 'p', name: 'Coffee' }]), { a: 'Coffee (50 g)', b: 'Coffee (300 ml) · b', c: 'Coffee (300 ml) · c', d: 'd' });
// a picker never offers two SKUs under the same words: the discontinued 106 ml jar holds 110 g, like the 110 g one
{
  const { skuChoices } = require('./recipe.js');
  const rows = [{ sku: 'a-106ml', status: 'discontinued', size: '110 g' }, { sku: 'a-110g', status: 'live', size: '110 g' },
    { sku: 'b-1', status: 'live', size: '50 g' }, { sku: 'b-2', status: 'live', size: '50 g' }];
  assert.deepStrictEqual(skuChoices(rows, s => `${s.sku[0]} (${s.size})`), [['a-110g', 'a (110 g)'],
    ['b-1', 'b (50 g) · b-1'], ['b-2', 'b (50 g) · b-2'], ['a-106ml', 'a (110 g) · discontinued']]);
}

console.log('sku names ok');

'use strict';
// The batch sums, the same as the recipe_lines_effective view.
// lines: the product's recipe [{ amount, drops }] for any reference batch. size: one unit of the SKU, in g or ml.
function recipeBatch(lines, units, size, waste) {
  const total = lines.reduce((a, l) => a + Number(l.amount), 0), net = units * size, batch = net * (100 + waste) / 100;
  return { net, batch, lines: lines.map(l => ({ ...l, share: Number(l.amount) / total, need: Number(l.amount) * batch / total,
    drops: l.drops == null ? null : Math.round(Number(l.drops) * batch / total) })).sort((a, b) => b.share - a.share) };
}
const DROPS_PER_ML = 20; // the same rule as the recipe_drops_apply trigger
// g and ml are never converted into each other; anything else matches neither
const unitFamily = u => u === 'kg' || u === 'g' ? 'g' : u === 'l' || u === 'ml' ? 'ml' : null;
if (typeof module !== 'undefined') module.exports = { recipeBatch, unitFamily, DROPS_PER_ML };

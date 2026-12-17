'use strict';
// The batch sums, the same as the recipe_lines_effective view.
// lines: the product's recipe [{ amount, drops }] for any reference batch. size: one unit of the SKU, in g or ml.
function recipeBatch(lines, units, size, waste) {
  const total = lines.reduce((a, l) => a + Number(l.amount), 0), net = units * size, batch = net * (100 + waste) / 100;
  return { net, batch, lines: lines.map(l => {
    const exactDrops = l.drops == null ? null : Number(l.drops) * batch / total;
    return { ...l, share: Number(l.amount) / total, need: Number(l.amount) * batch / total, exactDrops, drops: exactDrops == null ? null : Math.round(exactDrops) };
  }).sort((a, b) => b.share - a.share) };
}
const DROPS_PER_ML = 20; // the same rule as the recipe_drops_apply trigger
// g and ml are never converted into each other; anything else matches neither
const unitFamily = u => u === 'kg' || u === 'g' ? 'g' : u === 'l' || u === 'ml' ? 'ml' : null;
// ---------- plans ----------
// refs: { recipes, products, skus, lines (product_recipe_lines), ingredients, categories }, rows as the API returns them
function planParts(sku, refs) {
  const k = refs.skus.find(x => x.sku === sku), prod = refs.products.find(p => p.id === k?.product_id), r = refs.recipes.find(x => x.sku === sku);
  return { k, prod, r, mine: refs.lines.filter(l => l.product_id === prod?.id), ing: id => refs.ingredients.find(i => i.id === id),
    label: r?.label_ingredient_id || refs.categories.find(c => c.id === prod?.category_id)?.label_ingredient_id };
}
// What is missing before a SKU can be made: the same rule as make_batch(). Empty = nothing.
function planBlock(sku, refs) {
  const { k, r, mine, ing, label } = planParts(sku, refs);
  if (!k || !r) return ['a recipe'];
  const u = k.size_unit, sized = (u === 'g' || u === 'ml') && Number(k.size_value) > 0;
  const wrong = sized ? mine.filter(l => unitFamily(ing(l.ingredient_id)?.pack_unit) !== u).map(l => ing(l.ingredient_id)?.name).sort() : [];
  return [!mine.length && 'a recipe on the product', !sized && 'a size in g or ml on the SKU', !(Number(r.units_per_batch) > 0) && 'units per batch',
    !r.jar_ingredient_id && 'a container', !label && 'a label', wrong.length && `unit mismatch: ${wrong.join(', ')} not measured in ${u}`].filter(Boolean);
}
// One batch of a plan: a copy of today's numbers, unrounded. Only for a SKU with nothing blocked.
function planItem(sku, name, units, refs, id) {
  const { k, prod, r, mine, ing, label } = planParts(sku, refs);
  const jars = Math.floor(units); // the .2 of 10.2 is for testers: ingredients, but no jar, lid or label
  const waste = Number(prod.waste_pct) || 0, b = recipeBatch(mine, units, Number(k.size_value), waste);
  const pack = (kind, i, amount) => (i && amount > 0 ? [{ ingredient_id: i, name: ing(i)?.name ?? String(i), unit: 'unit', amount, drops: null, kind }] : []);
  return { id, sku, name, units, waste_pct: waste, labour_minutes: (Number(r.labour_minutes_per_batch) || 0) * units / Number(r.units_per_batch),
    recipe_notes: r.notes || '', notes: '', maker_notes: '',
    lines: [...b.lines.map(l => ({ ingredient_id: l.ingredient_id, name: ing(l.ingredient_id).name, unit: k.size_unit, amount: l.need,
      drops: l.exactDrops, kind: 'ingredient' })),
    ...pack('container', r.jar_ingredient_id, jars), ...pack('lid', r.lid_ingredient_id, jars), ...pack('label', label, jars * (Number(r.labels_per_unit) || 0))] };
}
// Changes units or waste % and rescales the batch from its current numbers, so hand edits keep their proportion.
function planScale(item, key, value) {
  const n = String(value).trim() === '' ? NaN : Number(value), units = key === 'units';
  if (units ? !(n >= 1 && n <= 10000) : !(n >= 0 && n < 100)) return false;
  const f = units ? n / item.units : (100 + n) / (100 + item.waste_pct);
  const jars = units ? Math.floor(n) / Math.floor(item.units) : 1; // packaging follows whole jars only
  for (const l of item.lines) if (units || l.kind === 'ingredient') { const by = l.kind === 'ingredient' ? f : jars; l.amount *= by; if (l.drops != null) l.drops *= by; }
  if (units) item.labour_minutes *= f;
  item[key] = n;
  return true;
}
// Lock ratios: sets one ingredient's amount or drops; the units and everything that goes with them move by the same factor.
function planRatio(item, line, key, value) {
  const n = String(value).trim() === '' ? NaN : Number(value), f = n / line[key];
  const units = Math.round(item.units * f * 100) / 100; // 2 decimals, as shown: 10.999999 must not count as 10 jars
  if (!(n > 0 && line[key] > 0 && units >= 1 && units <= 10000) || item.lines.some(l => !((l.drops ?? 0) * f <= 1e7 && l.amount * f <= 1e7))) return false;
  const jars = Math.floor(units) / Math.floor(item.units);
  for (const l of item.lines) { const by = l.kind === 'ingredient' ? f : jars; l.amount *= by; if (l.drops != null) l.drops *= by; }
  line[key] = n; // exactly what was typed
  item.units = units; item.labour_minutes *= f;
  return true;
}
// Reset ratios: the ingredient amounts of today's recipe, for the batch's units and waste %. Packaging and labour stay.
function planReset(item, refs) {
  if (planBlock(item.sku, refs).length) return false;
  const fresh = planItem(item.sku, item.name, item.units, refs, item.id), f = (100 + item.waste_pct) / (100 + fresh.waste_pct);
  const mine = fresh.lines.filter(l => l.kind === 'ingredient').map(l => ({ ...l, amount: l.amount * f, drops: l.drops == null ? null : l.drops * f }));
  item.lines = [...mine, ...item.lines.filter(l => l.kind !== 'ingredient')];
  return true;
}
// Materials added up across batches. todo leaves out the batches already made.
function planTotals(items) {
  const rows = new Map(), labour = { total: 0, todo: 0 };
  for (const it of items) {
    labour.total += it.labour_minutes; if (!it.made) labour.todo += it.labour_minutes;
    for (const l of it.lines) {
      const key = l.ingredient_id + l.unit;
      if (!rows.has(key)) rows.set(key, { ingredient_id: l.ingredient_id, name: l.name, unit: l.unit, kind: l.kind, total: 0, todo: 0 });
      const row = rows.get(key);
      row.total += l.amount; if (!it.made) row.todo += l.amount;
    }
  }
  const rank = r => (r.kind === 'ingredient' ? 0 : 1);
  return { rows: [...rows.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)), labour };
}
// true when marking this batch as made leaves nothing else to make
function lastToMake(items, id) { return items.every(i => (i.id === id) !== !!i.made); }
// report lines (oldest first) as one row per sale, newest first
function salesOf(rows) {
  const sales = new Map();
  for (const r of rows) {
    const s = sales.get(r.sale_id) || { sale_id: r.sale_id, date: r.date, channel: r.channel, items: 0, total: 0 };
    s.items += r.quantity; s.total = Math.round((s.total + Number(r.line_total || 0)) * 100) / 100;
    sales.set(r.sale_id, s);
  }
  return [...sales.values()].reverse();
}
// the ingredient list for a label: each ingredient of the recipe once, largest amount first
// What one line of a saved sale made (a gift only costs). null when it cannot be known: its recipe is incomplete, or it has no price.
function lineProfit(l, total) {
  if (l.materials == null || l.labour == null || (!l.gift && total == null)) return null;
  const materials = l.quantity * l.materials, profit = (total || 0) - materials;
  return { materials, profit, after: profit - l.quantity * l.labour };
}
// "Dandelion coffee (50 g)" for each SKU; two that would read the same also show their code, so a list can tell them apart.
function skuNames(skus, products) {
  const product = Object.fromEntries(products.map(p => [p.product_id, p.name]));
  const label = k => product[k.product_id] ? `${product[k.product_id]}${k.size_unit && k.size_value != null ? ` (${Number(k.size_value)} ${k.size_unit})` : ''}` : k.sku;
  const seen = {};
  for (const k of skus) seen[label(k)] = (seen[label(k)] || 0) + 1;
  return Object.fromEntries(skus.map(k => [k.sku, seen[label(k)] > 1 ? `${label(k)} · ${k.sku}` : label(k)]));
}
// What a SKU picker offers: live ones first, the others say what they are, and two that would read the same keep their codes.
function skuChoices(rows, label) {
  const text = s => label(s) + (s.status === 'live' ? '' : ` · ${s.status}`), seen = {};
  for (const s of rows) seen[text(s)] = (seen[text(s)] || 0) + 1;
  return [...rows].sort((a, b) => (a.status !== 'live') - (b.status !== 'live')).map(s => [s.sku, seen[text(s)] > 1 ? `${text(s)} · ${s.sku}` : text(s)]);
}
// shortcut: grams and millilitres are compared as plain numbers (never converted), so the list stays editable
function labelOrder(lines) {
  const sum = new Map();
  for (const l of lines) if (l.ingredient_id) sum.set(Number(l.ingredient_id), (sum.get(Number(l.ingredient_id)) || 0) + (Number(l.amount) || 0));
  return [...sum].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
// What to delete and create so an ordered list (unique positions) ends up as on the page. A changed list is replaced whole,
// never renumbered in place: that takes two writes to one field, and offline sync drops the second.
function replaceList(rows, existing, key, order) {
  const empty = r => r[key] == null || r[key] === '';
  if (rows.some(r => r.id && empty(r))) throw new Error('A line has no ingredient: choose one or remove the line');
  const want = rows.filter(r => !empty(r)).map(({ id, ...r }, i) => ({ id, row: { ...r, [order]: i + 1 } }));
  const same = want.length === existing.length && want.every((w, i) => String(w.id) === String(existing[i].id)
    && Object.entries(w.row).every(([k, v]) => String(v) === String(existing[i][k])));
  return same ? { remove: [], add: [] } : { remove: existing.map(e => e.id), add: want.map(w => w.row) };
}
if (typeof module !== 'undefined') module.exports = { skuNames, skuChoices, lineProfit, replaceList, labelOrder, salesOf, lastToMake, recipeBatch, unitFamily, DROPS_PER_ML, planBlock, planItem, planScale, planRatio, planReset, planTotals };

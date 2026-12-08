// node search.test.js
const assert = require('assert'), fs = require('fs');
const { SECTIONS, searchRank } = require('./search.js');

const entries = [{ label: 'Stock', sub: 'Page' }, { label: 'Low on stock', sub: 'Overview' }, { label: 'Crème rose (50 g)', sub: 'creme-rose-50g' }, { label: 'Restock', sub: 'x' }];
const found = q => searchRank(entries, q).map(e => e.label);
assert.deepStrictEqual(found('stock'), ['Stock', 'Low on stock', 'Restock']); // starts with it, then a word does, then inside a word
assert.deepStrictEqual(found('  CREME 50 '), ['Crème rose (50 g)']); // any case, no accents, every word
assert.deepStrictEqual(found('rose-50g'), ['Crème rose (50 g)']); // by SKU code
assert.deepStrictEqual(found('overview low'), ['Low on stock']); // the page name narrows it
assert.deepStrictEqual(found(''), []);
assert.deepStrictEqual(found('zzz'), []);

// every listed section is still a heading somewhere in the code
const code = ['app.js', 'sell.js', 'plans.js', 'website.js'].map(f => fs.readFileSync(`${__dirname}/${f}`, 'utf8')).join('\n');
for (const [page, title] of SECTIONS) assert.ok(code.includes(`'${title}'`), `search lists "${title}" (${page}), which is no longer a heading: update SECTIONS in search.js`);
console.log('search ok');

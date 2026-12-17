// Each form lists a field once: the save builds its payload from the fields, so a repeated one lets the last box silently win.
const src = require('fs').readFileSync(require('path').join(__dirname, 'app.js'), 'utf8');
const bad = [];
for (const m of src.matchAll(/fields: \[/g)) {
  let depth = 1, i = m.index + m[0].length;
  while (depth && i < src.length) { const c = src[i++]; depth += c === '[' ? 1 : c === ']' ? -1 : 0; }
  const keys = [...src.slice(m.index, i).matchAll(/\bf\('([a-z_]+)'/g)].map(x => x[1]);
  const dup = keys.filter((k, n) => keys.indexOf(k) !== n);
  if (dup.length) bad.push(dup.join(', '));
}
if (bad.length) { console.error('a form lists a field twice: ' + bad.join(' | ')); process.exit(1); }
console.log('forms ok');

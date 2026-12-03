'use strict';
// Price cards, browser side: lays the cards out in millimetres and prints only them.
(function () {
  // black on white whatever the theme; the print rules apply only while this page is shown
  const CSS = `
    .pc-sheet { display: flex; flex-wrap: wrap; align-content: flex-start; width: 190mm; gap: 0; background: #fff; color: #1d1a16;
      font-family: 'Cormorant Garamond', 'EB Garamond', Garamond, 'Hoefler Text', Georgia, serif; }
    .pc-card { box-sizing: border-box; border: 0.2mm dashed #bbb; display: flex; flex-direction: column; align-items: center;
      padding-bottom: 3mm; break-inside: avoid; overflow: hidden; }
    .pc-name { font-size: 11pt; letter-spacing: .08em; text-transform: uppercase; text-align: center; padding: 0 2mm; }
    .pc-price { font-size: 26pt; line-height: 1.15; font-variant-numeric: lining-nums; }
    .pc-slash { font-weight: 300; padding: 0 .25em; color: #8a8378; }
    .pc-euro { font-size: .5em; margin-left: .25em; }
    .pc-title { font-size: 30pt; font-style: italic; line-height: 1.2; }
    @media print {
      @page { size: A4; margin: 10mm; }
      body:has(.pc-sheet) { background: #fff; }
      body:has(.pc-sheet) :is(nav, #msg, .pc-noprint) { display: none !important; }
      body:has(.pc-sheet) :is(.shell, main) { display: block; margin: 0; padding: 0; max-width: none; min-height: 0; }
    }`;
  const money = n => n.toLocaleString('fr-FR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

  Saulaya.registerPlugin('price-cards', { pages: { async cards(ctx) {
    const h = ctx.h, d = await ctx.api('/cards');
    if (!document.getElementById('pc-style')) document.head.append(h('style', { id: 'pc-style' }, CSS));
    const card = (width, ...kids) => h('div', { class: 'pc-card', style: `width:${width}mm;padding-top:${d.restMm}mm` }, kids);
    const price = c => h('div', { class: 'pc-price' }, money(c.small), h('span', { class: 'pc-slash' }, '/'), money(c.large), h('span', { class: 'pc-euro' }, '\u20ac'));
    const old = d.cards.flatMap(c => c.old);
    return [h('div', { class: 'pc-noprint' }, h('h2', {}, 'Price cards'),
      h('p', { class: 'muted' }, 'Print on A4 at 100% (actual size), or choose Save as PDF. Size, title and category are under Plugins.'),
      old.length ? h('p', { class: 'warnText' }, 'Priced from a discontinued SKU, check it: ' + old.join(', ')) : '',
      d.cards.length ? '' : h('p', { class: 'warnText' }, `No product in "${d.category}" has prices for both jar sizes.`),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: () => print() }, 'Print / Save as PDF'))),
    h('div', { class: 'pc-sheet' },
      d.title ? card(Math.min(190, d.widthMm * 2), h('div', { class: 'pc-title' }, d.title)) : '',
      h('div', { style: 'flex-basis:100%;height:0' }),
      d.cards.map(c => card(d.widthMm, d.showName ? h('div', { class: 'pc-name' }, c.name) : '', price(c))))];
  } } });
})();

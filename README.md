# Saulaya dashboard

Plain HTML, CSS and JavaScript: no build step, nothing to install. It talks to the API in `../backend` through `/api/`.

| File | What it is |
|---|---|
| `index.html` | The page; loads the scripts below |
| `config.js` | Where the API is (`/api` = same address) |
| `app.js` | Login, menu by role, the generic list/edit screens for purchases, recipes, products and so on, Overview, Costs, History |
| `sell.js` | The sales calculator: **Sell** (Sale and Today screens, with Quick sell), a sale's page, **Report**, **Stock** (Add stock, Adjust stock), **Make a batch** |
| `users.js` | The **Users** page |
| `plans.js` | **Plan batch** (button on Stock) and the **Plans** page |
| `recipe.js` | The recipe and plan sums; `node recipe.test.js` checks them |
| `style.css`, `sortable.min.js` | Look, and drag-to-reorder |
| `deploy/` | nginx: `sales.saulaya.com.conf.example` for the server, `dev-nginx.conf` for the local preview |

## What each role sees

| Role | Menu |
|---|---|
| Admin, Editor | Everything: Overview, Sell, Report, Stock, Sales, Plans, Purchases, Adjustments, Recipes, Ingredients, Costs, Products, SKUs, Categories, Users, Settings |
| Analyst | Overview (sales and stock only), Report, Stock (list only) |
| Clerk | Sell |
| Maker | Plans (read, own notes, mark as made), Stock (list only, no prices) |

This only hides things. The API refuses anything a role may not do (see `../backend/README.md`).

## Website screens

Pages, posts, menus and the site's look, for admins and editors (`website.js`). The writing box is `editor.bundle.js`, built from `../website/editor`: do not edit it by hand. Pictures are shrunk in the browser before upload. See [`../website/README.md`](../website/README.md).

## Local preview

`cd ../backend && docker compose --profile dev up -d`, then http://localhost:8080. Edit the files and refresh; there is nothing to rebuild.

## Putting it on sales.saulaya.com

1. Copy the files of this folder to the server, **without hidden folders (`.git` and the like), `deploy/` and this README**, into the folder nginx serves for the site:
   `rsync -av --exclude '.*' --exclude graft --exclude deploy --exclude assets --exclude README.md --exclude recipe.test.js ./ you@server:/var/www/sales.saulaya.com/`
2. Merge the parts of `deploy/sales.saulaya.com.conf.example` into the existing `sales.saulaya.com` server block (your ssl lines stay). It serves the files, passes `/api/` to the API container on `127.0.0.1:8055`, rate-limits the login, blocks Directus' own admin screen and sets security headers.
3. `sudo nginx -t && sudo systemctl reload nginx`.
4. Open https://sales.saulaya.com and log in.

Updating later is step 1 again. The files are not fingerprinted; the nginx example sends `Cache-Control: no-cache` so browsers pick up changes straight away.

**Separate API address instead:** set `api` in `config.js` to e.g. `https://api.saulaya.com`, give that address its own nginx block and certificate, and in the API's `.env` set `CORS_ENABLED=true` and `CORS_ORIGIN=https://sales.saulaya.com`, and add the API address to `connect-src` in the nginx CSP. The same-address setup is simpler and needs no CORS.

## Notes

- Logins are kept in the browser (local storage), so a refresh or a closed tab does not log you out; they end after the API's refresh-token lifetime (7 days by default) or on Log out. Sales waiting to be sent are kept in the browser (local storage) until the server confirms them, so a dropped connection at the market does not lose a sale.
- **Plans:** units may have decimals (10.2 = ten jars and some for testers: ingredients for 10.2; jars, lids, labels and stock for 10). **Lock ratios** is ticked on every batch: changing one ingredient scales the others, the units (e.g. to 10.2) and labour; jars, lids and labels follow the whole units. **Reset ratios** puts the ingredients back to today's recipe for the batch's units and waste %.
- **Finishing a plan:** **Mark as made** on each batch (it locks; **Edit batch info** corrects the record), then **Complete plan**. Completed plans are dimmed in the list and locked until **Reopen**. Every batch made is listed under **Make a batch**.
- **Batch ref:** one pattern under **Settings**, offered at **Mark as made** and used on labels.
- **Pending:** a purchase is pending until **Received** is ticked (its cost and prices count at once, its stock only then). A sale ticked as an order stays pending until **Mark done** (stock held at once; it counts in sales figures from the day it is marked done).
- Sales are made and changed only in **Sell**; **Sales** lists them and opens each read-only, with Edit in Sell and Delete. Sell has two screens: **Sale** (product types, product, size, units, price, then the cart) and **Today** (your sales today, plus your sales of the last 24 hours with Edit and Delete). **Add to cart** and **Quick sell** stay at the bottom of the screen (after adding, the item is deselected and one **Sell** button takes their place); with something in the cart, Quick sell sells the cart together with the picked item, using the cart's discount, date, channel and notes. A clerk can change or delete those; editors and admins can change any.

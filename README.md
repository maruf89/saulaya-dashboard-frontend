# Saulaya dashboard

Plain HTML, CSS and JavaScript: no build step, nothing to install. It talks to the API in `../backend` through `/api/`.

| File | What it is |
|---|---|
| `index.html` | The page; loads the scripts below |
| `config.js` | Where the API is (`/api` = same address) |
| `app.js` | Login, menu by role, the generic list/edit screens for purchases, recipes, products and so on, Overview, Costs, History |
| `sell.js` | The sales calculator: **Sell** (Sale and Today screens, with Quick sell), a sale's page, **Report**, **Stock** (Add stock, Adjust stock), the make-a-batch form |
| `users.js` | The **Users** page |
| `library.js` | The **Library**: what we know about each ingredient, one text per angle (heat, absorption, life in honey…) with numbered sources; `node library.test.js` checks the text and source numbers |
| `website.js`, `media.js` | Website: pages, posts, menus, the look, and product pictures (`website.js`); the **Media** library, the picture chooser and **Social** posting (`media.js`) |
| `plans.js` | The **Batches** page (plans, one-off batches, batches made) and **Plan batch** (also on Stock) |
| `recipe.js` | The recipe and plan sums; `node recipe.test.js` checks them |
| `offline-core.js`, `outbox.js`, `offline.js`, `offline-ui.js` | Working offline: helpers, the queue of changes made offline, the data cache and the writes (`offline.js`), the status bar and sync list (`offline-ui.js`). `node offline-core.test.js`, `node outbox.test.js`, `node offline.test.js` check them |
| `sw.js`, `manifest.webmanifest`, `icons/` | The installable app: the worker keeps the page files for offline, the manifest and icons make it installable. The icons are the emblem from `website/assets/logo.svg` (without the wordmark) in white on the app's gold; to change them, re-render the three PNGs (192, 512 and the 180 `apple-touch-icon`) |
| `style.css`, `sortable.min.js` | Look, and drag-to-reorder |
| `deploy/` | nginx: `app.saulaya.com.conf.example` for the server, `dev-nginx.conf` for the local preview |

## What each role sees

| Role | Menu |
|---|---|
| Admin, Editor | Everything: Overview, Sell, Stock, Batches, Purchases, Report, Recipes, Ingredients, Library, Supplies, Suppliers, Costs, Products, Categories, Website, Users, History (admin only), Settings, Plugins. Sales open from Report, adjustments from Stock, SKUs from their product |
| Analyst | Overview (sales and stock only), Report, Stock (list only) |
| Clerk | Sell |
| Maker | Batches (read, own notes, mark as made, complete a plan), Stock (list only, no prices) |

This only hides things. The API refuses anything a role may not do (see `../backend/README.md`).

## Website screens

Pages, posts, menus and the site's look, for admins and editors (`website.js`). The writing box is `editor.bundle.js`, built from `../website/editor`: do not edit it by hand. Pictures are shrunk in the browser before upload.

**Media** (`media.js`) is the library of every picture and video: search, add several at once, a file's name and description, and where it is used. A file still used by a product, page, post or social post cannot be deleted. Everywhere a picture is needed (the editor's Image button, covers, product galleries, social posts) opens the same chooser, so nothing is uploaded twice. **Social** writes a post once and sends it to Instagram and Facebook now or later (set-up steps in [`../backend/README.md`](../backend/README.md)). See also [`../website/README.md`](../website/README.md).

## Local preview

`cd ../backend && docker compose --profile dev up -d`, then http://localhost:8080. Edit the files and refresh; there is nothing to rebuild.

## Putting it on app.saulaya.com

1. Copy the files of this folder to the server, **without hidden folders (`.git` and the like), `deploy/` and this README**, into the folder nginx serves for the site:
   `rsync -av --exclude '.*' --exclude graft --exclude deploy --exclude assets --exclude README.md --exclude '*.test.js' ./ you@server:/var/www/app.saulaya.com/`
2. Merge the parts of `deploy/app.saulaya.com.conf.example` into the existing `app.saulaya.com` server block (your ssl lines stay). It serves the files, passes `/api/` to the API container on `127.0.0.1:8055`, rate-limits the login, blocks Directus' own admin screen and sets security headers.
3. `sudo nginx -t && sudo systemctl reload nginx`.
4. Open https://app.saulaya.com and log in.

Updating later is step 1 again. If the nginx example changed, compare it with the file in `/etc/nginx`: the offline app needs its `manifest.webmanifest` location and the `\.test\.js` block rule. The files are not fingerprinted; the nginx example sends `Cache-Control: no-cache` so browsers pick up changes straight away.

**Separate API address instead:** set `api` in `config.js` to e.g. `https://api.saulaya.com`, give that address its own nginx block and certificate, and in the API's `.env` set `CORS_ENABLED=true` and `CORS_ORIGIN=https://app.saulaya.com`, and add the API address to `connect-src` in the nginx CSP. The same-address setup is simpler and needs no CORS.

## Notes

- Logins are kept in the browser (local storage), so a refresh or a closed tab does not log you out; they end after the API's refresh-token lifetime (7 days by default) or on Log out. Sales waiting to be sent are kept in the browser (local storage) until the server confirms them, so a dropped connection at the market does not lose a sale.
- **Plans:** units may have decimals (10.2 = ten jars and some for testers: ingredients for 10.2; jars, lids, labels and stock for 10). **Lock ratios** is ticked on every batch: changing one ingredient scales the others, the units (e.g. to 10.2) and labour; jars, lids and labels follow the whole units. **Reset ratios** puts the ingredients back to today's recipe for the batch's units and waste %.
- **Finishing a plan:** **Mark as made** on each batch (it locks; **Edit batch info** corrects the record), then **Complete plan**. Marking the last batch asks whether to complete the plan. Completed plans fold away on **Batches** and are locked until an editor **Reopens** them. Every batch made is listed on **Batches**.
- **Batch ref:** one pattern under **Settings**, offered at **Mark as made** and used on labels.
- **Pending:** a purchase is pending until **Received** is ticked (its cost and prices count at once, its stock only then). A sale ticked as an order stays pending until **Mark done** (stock held at once; it counts in sales figures from the day it is marked done).
- Sales are made and changed only in **Sell**; **Sales** lists them and opens each read-only, with Edit in Sell and Delete. Sell has two screens: **Sale** (product types, product, size, units, price, then the cart) and **Today** (your sales today, plus your sales of the last 24 hours with Edit and Delete). **Add to cart** and **Quick sell** stay at the bottom of the screen (after adding, the item is deselected and one **Sell** button takes their place); with something in the cart, Quick sell sells the cart together with the picked item, using the cart's discount, date, channel and notes. A clerk can change or delete those; editors and admins can change any.

## Installing on a phone, and working offline

The dashboard is an installable web app: no app store, no registration. **Android (Chrome):** open the site, menu, "Install app". **iPhone (Safari):** open the site, Share, "Add to Home Screen". It then opens full screen with its own icon.

- **Opened before, or fetched after login:** every list, the stock, Sell's products and the views are saved on the phone when you log in; a record page (a recipe, an ingredient) is saved once you have opened it. A grey bar at the top says "Offline" and how old the data on screen is.
- **Changes made offline** (editing, adding or deleting a record, a stock count, a sale in Sell) wait on the phone and are sent by themselves when the connection is back. The bar counts them; tap it for the list. **Newest wins by the time the change was made:** if someone changed the same field after you did, their value stays and the list says so (and History › Revert can put either back). A stock count is added as a difference against the stock when it syncs, and its note says when it was counted.
- **Not offline:** picture uploads, the website screens (pages, Media, Social), new plans, one-off batches and "Mark as made", users, Label Layout, Report, and the Sell page's edit/delete/mark-done on an old sale. They say "Needs a connection".
- **Logging out** with changes waiting asks first; they stay on the phone, under that login, and are sent after the next login.
- The cache is removed on logout, and never shared between logins on the same phone.

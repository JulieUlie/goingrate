# Putting the extension in the Chrome Web Store and Edge Add-ons

Prepared on 30 December 2026 for extension 1.18.0, updated on 1 January 2027 for 1.19.0. The store rules were read that day in Google's and Microsoft's own documentation. This folder is not published with the site (only `site/` is).

- [listing.md](listing.md): every text and answer to copy
- `images/`: the pictures, all with an invented property site and invented homes
- Package to upload: `site/downloads/going-rate-immoweb.zip`

## First, for both stores

1. **Read the privacy policy** at https://goingrate.julietous.workers.dev/privacy/ (live since 30 December 2026). You sign for it. After a later change to the site, deploy before you submit.
2. **Check Cloudflare:** Workers & Pages › goingrate › Settings › Observability. Workers Logs should be off, because the policy says requests are not written to a log.

## Chrome Web Store

1. Go to https://chrome.google.com/webstore/devconsole and register with the Google account you want to keep: its email address cannot be changed later. There is a one-time fee, shown on screen.
2. In the account settings, fill in and verify the contact email and answer the trader question. That is a legal statement about you; Google explains the terms there.
3. **Add new item** and upload the zip.
4. **Store listing:** paste the English description, choose the category and language, then switch the language of the listing to Dutch and to French and paste those descriptions, and upload `icon-store-128.png`, screenshots 1 to 5 and `promo-440x280.png` (small promo tile). Fill in the website and support address.
5. **Privacy:** paste the single purpose and the reason for each permission, answer "No" to remote code, tick the data, read and tick the three statements, and paste the privacy policy address.
6. **Distribution:** free, public, and the regions.
7. **Test instructions:** paste the notes for the reviewer.
8. **Submit for review.** This usually takes a few days and can take a few weeks. After three weeks without an answer, contact their support.

## Microsoft Edge Add-ons

1. Go to https://partner.microsoft.com/dashboard/microsoftedge and register for the Edge program as an individual. There is no fee. Microsoft may check who you are.
2. **Create new extension** and upload the same zip.
3. **Availability:** public, and the markets.
4. **Properties:** category, the answer that personal information is handled (yes: facts from the page are sent), the privacy policy address, website and support address.
5. **Privacy**, if the form shows it: the same answers as for Chrome.
6. **Store listings:** paste the English description, then add Dutch and French with their own text. For each language upload `logo-edge-300.png`, the screenshots, `promo-440x280.png` and the search terms.
7. **Submit**, and paste the notes for certification. This takes up to seven working days.

## After approval

- Change the download steps on the guide to the store links.
- People who installed the zip by hand have to remove that copy, or they see two panels. Their watchlist does not move along; they can export it as CSV first.
- For each new version: raise the version in `extension/manifest.json`, run `node scripts/pack-extension.mjs`, upload the zip in both stores. If the extension sends something new, change the privacy policy first.

## Making the pictures again

From `apps/goingrate` (or the root of the repository):

```bash
STORE_SHOTS=1 npx playwright test --project=extension -g "store screenshots"
node scripts/store-images.mjs
```

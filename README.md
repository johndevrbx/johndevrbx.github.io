# JohnDev portfolio

Static site for https://johndevrbx.github.io with no build service and no server.

- `content/portfolio.json`, `content/settings.json`: all works, categories and profile data.
- `assets/render.js`: templates that turn the content into HTML.
- `studio/`: the owner's control panel at `/studio/`. It publishes through the GitHub API with the owner's own fine-grained key, which is stored only in their browser, encrypted.
- `index.html`, `<category>/`, `work/`, `404.html`, `sitemap.xml`: generated, do not edit by hand.

After changing `assets/render.js` or the JSON files by hand, run `node tools/build.mjs`.
Bump `ASSET_VERSION` in `assets/render.js` when `site.css` or `site.js` change.

This repository is public. Never commit keys, drafts or source files such as `.rbxl`, `.blend` or `.fbx`.

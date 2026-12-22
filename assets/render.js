// Turns the content JSON into the site's HTML pages.
// Pure functions with no DOM access: shared by the Studio panel (publish and
// live preview) and by tools/build.mjs.

const ASSET_VERSION = '3';
export const RESERVED_PATHS = ['assets', 'content', 'studio', 'tools', 'work'];

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Accepts web links and files of this site, and nothing else (no javascript: or data:).
export function safeUrl(value) {
  if (typeof value !== 'string') return '';
  if (/^\/(?!\/)[\w\-./]*$/.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

export function youtubeId(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^(www|m)\./, '');
    const id = host === 'youtu.be'
      ? url.pathname.slice(1)
      : host === 'youtube.com' ? url.searchParams.get('v') || url.pathname.split('/').filter(Boolean).pop() : '';
    return /^[\w-]{11}$/.test(id || '') ? id : '';
  } catch {
    return '';
  }
}

export function sketchfabId(value) {
  try {
    const url = new URL(value);
    if (url.hostname.replace(/^www\./, '') !== 'sketchfab.com') return '';
    return url.pathname.match(/([0-9a-f]{32})/)?.[1] || '';
  } catch {
    return '';
  }
}

export const slugify = (text) =>
  String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

export const isGame = (project) => project.type === 'game';
export const projectPath = (project) => `/work/${project.id}/`;

const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
const publicProjects = (portfolio) => list(portfolio.projects).filter((p) => !p.draft && p.id && p.title);
const categoryNames = (project, settings) =>
  list(settings.categories).filter((c) => list(project.categories).includes(c.id)).map((c) => c.name);

function accentStyle(settings) {
  const accent = /^#[0-9a-f]{6}$/i.test(settings.accent) ? settings.accent : '#f5b82e';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
  const onAccent = (r * 299 + g * 587 + b * 114) / 1000 > 140 ? '#121116' : '#ffffff';
  return `--accent:${accent};--on-accent:${onAccent}`;
}

const SOCIAL_ICONS = {
  'youtube.com': '<rect x="2" y="5" width="20" height="14" rx="4" fill="currentColor"/><path d="m10 9 6 3-6 3Z" fill="var(--ground)"/>',
  'roblox.com': '<path fill="currentColor" fill-rule="evenodd" d="M5 1 23 6 18 23 1 18Zm5 8-1 5 5 1 1-5Z"/>',
  'x.com': '<path d="M3 3h5l13 18h-5ZM21 3 3 21" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  'artstation.com': '<path d="m9 3 3 5-5 9H1Zm3-1h6l6 11h-6ZM8 19h16l-3 4H6Z" fill="currentColor"/>',
  'builtbybit.com': '<path d="m12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5m-9 5L3 7m9 5v10" fill="none" stroke="currentColor" stroke-width="1.7"/>',
};
const DEFAULT_ICON = '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 12h18M12 3c6 6 6 12 0 18-6-6-6-12 0-18" fill="none" stroke="currentColor" stroke-width="1.7"/>';

function socialLinks(settings) {
  return list(settings.socials).map(({ label, url }) => {
    const href = safeUrl(url);
    if (!href || !label) return '';
    const host = href.startsWith('/') ? '' : new URL(href).hostname.replace(/^www\./, '');
    return `<li><a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true">${SOCIAL_ICONS[host] || DEFAULT_ICON}</svg>${escapeHtml(label)}</a></li>`;
  }).join('');
}

// Plain text to HTML: blank lines split paragraphs, "- " starts a bullet, links become clickable.
function richText(text) {
  const inline = (line) => escapeHtml(line).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  return String(text ?? '').trim().split(/\n\s*\n/).filter(Boolean).map((block) => {
    let html = '';
    let bullets = [];
    let lines = [];
    const flush = () => {
      if (lines.length) html += `<p>${lines.map(inline).join('<br>')}</p>`;
      if (bullets.length) html += `<ul>${bullets.map((b) => `<li>${inline(b)}</li>`).join('')}</ul>`;
      lines = [];
      bullets = [];
    };
    for (const line of block.split('\n')) {
      const bullet = line.match(/^\s*[-•*]\s+(.*)/);
      if (bullet) {
        if (lines.length) flush();
        bullets.push(bullet[1]);
      } else {
        if (bullets.length) flush();
        lines.push(line);
      }
    }
    flush();
    return html;
  }).join('');
}

function layout({ title, description, path, image, body, settings, preview, noindex }) {
  const site = String(settings.siteUrl || '').replace(/\/$/, '');
  const absolute = (url) => (url.startsWith('/') ? site + url : url);
  const local = preview ? "'self' blob:" : "'self'";
  const csp = `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src ${local} https://i.ytimg.com; media-src ${local}; frame-src https://www.youtube-nocookie.com https://sketchfab.com; base-uri 'none'; form-action 'none'`;
  const name = escapeHtml(settings.name);
  const avatar = safeUrl(settings.avatar);
  return `<!doctype html>
<html lang="en" data-theme="${settings.theme === 'light' ? 'light' : 'dark'}" style="${accentStyle(settings)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${escapeHtml(site + path)}">`}
<meta property="og:site_name" content="${name}">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(site + path)}">
${image ? `<meta property="og:image" content="${escapeHtml(absolute(image))}">\n<meta name="twitter:card" content="summary_large_image">` : ''}
<link rel="icon" href="/assets/favicon.svg">
<link rel="preload" href="/assets/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_VERSION}">
<script type="module" src="/assets/site.js?v=${ASSET_VERSION}"></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
<a class="brand" href="/">${avatar ? `<img src="${escapeHtml(avatar)}" alt="" width="36" height="36">` : ''}${name}</a>
<nav aria-label="Main"><a href="/">Work</a><a href="#services">Services</a><a class="button" href="#contact">Contact</a></nav>
</header>
<main id="main">
${body}
</main>
${footer(settings)}
</body>
</html>
`;
}

function footer(settings) {
  const items = (values) => list(values).map((v) => `<li>${escapeHtml(v)}</li>`).join('');
  const discord = escapeHtml(settings.discord);
  return `<footer class="foot">
<section id="services"><h2>Services</h2><ul class="services">${items(settings.services)}</ul>
${list(settings.payments).length ? `<h3>Payment</h3><ul class="payments">${items(settings.payments)}</ul>` : ''}</section>
<section id="contact"><h2>Contact</h2><p>${escapeHtml(settings.contactText)}</p>
${discord ? `<div class="discord"><div><span>Discord</span><strong>${discord}</strong></div><button class="button" type="button" data-copy="${discord}">Copy username</button></div>` : ''}
<ul class="socials">${socialLinks(settings)}</ul></section>
<p class="legal">© ${new Date().getFullYear()} ${escapeHtml(settings.name)}. All rights reserved. Copying, reusing or redistributing any work on this site is not allowed.</p>
</footer>`;
}

const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7Z" fill="currentColor"/></svg>';

function mediaSummary(project) {
  const media = list(project.media);
  const videos = media.filter((m) => m.type === 'video' || m.type === 'youtube').length;
  if (videos) return `<span class="badge">${PLAY_ICON}${videos > 1 ? videos : ''}<span class="sr">video</span></span>`;
  return media.length > 1 ? `<span class="badge">${media.length}<span class="sr"> images</span></span>` : '';
}

function tile(project, settings, { eager = false } = {}) {
  const names = categoryNames(project, settings);
  const cover = safeUrl(project.cover);
  const clip = list(project.media).find((m) => m.type === 'video');
  const position = /^\d{1,3}% \d{1,3}%$/.test(project.coverPosition) ? ` style="object-position:${project.coverPosition}"` : '';
  const search = [project.title, project.summary, project.role, project.tools, ...names, ...list(project.tags)].filter(Boolean).join(' ').toLowerCase();
  const classes = ['tile', project.featured && 'featured', isGame(project) && 'game'].filter(Boolean).join(' ');
  return `<li class="${classes}" data-categories="${escapeHtml(list(project.categories).join(' '))}" data-search="${escapeHtml(search)}"><a href="${projectPath(project)}">
<span class="picture"${clip ? ` data-clip="${escapeHtml(safeUrl(clip.url))}"` : ''}>${cover ? `<img src="${escapeHtml(cover)}" alt="" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"${position}>` : ''}${mediaSummary(project)}</span>
<strong>${escapeHtml(project.title)}</strong><span class="meta">${escapeHtml(isGame(project) && project.role ? project.role : names.join(', '))}</span></a></li>`;
}

function listingPage(portfolio, settings, category, preview) {
  const projects = publicProjects(portfolio);
  // Featured first, otherwise the order chosen in Studio.
  const ordered = [...projects.filter((p) => p.featured), ...projects.filter((p) => !p.featured)];
  const used = list(settings.categories).map((c) => ({ ...c, count: projects.filter((p) => list(p.categories).includes(c.id)).length })).filter((c) => c.count);
  const tab = (id, name, count, description, href) =>
    `<a href="${href}" data-filter="${escapeHtml(id)}" data-description="${escapeHtml(description)}"${(category?.id || '') === id ? ' aria-current="page"' : ''}>${escapeHtml(name)} <span>${count}</span></a>`;
  const avatar = safeUrl(settings.avatar);
  const image = safeUrl(settings.heroImage) || avatar;
  const title = category ? `${category.name} by ${settings.name}` : `${settings.name}, ${settings.role}`;
  const tiles = ordered.map((p, i) => tile(p, settings, { eager: i < 4 })).join('\n');
  return layout({
    title,
    description: category?.description || settings.intro,
    path: category ? `/${category.id}/` : '/',
    image: safeUrl(ordered.find((p) => !category || list(p.categories).includes(category.id))?.cover) || image,
    settings,
    preview,
    noindex: Boolean(category) && !used.some((c) => c.id === category.id),
    body: `<section class="intro">
<div><h1>${escapeHtml(settings.name)}</h1><p class="role">${escapeHtml(settings.role)}</p><p>${escapeHtml(settings.intro)}</p></div>
${image ? `<img src="${escapeHtml(image)}" alt="" fetchpriority="high">` : ''}
</section>
<section class="work" data-name="${escapeHtml(settings.name)}" data-home-title="${escapeHtml(`${settings.name}, ${settings.role}`)}" data-active="${escapeHtml(category?.id || '')}">
<div class="filters"><nav aria-label="Categories">${tab('', 'All work', projects.length, '', '/')}${used.map((c) => tab(c.id, c.name, c.count, c.description || '', `/${c.id}/`)).join('')}</nav>
<input type="search" id="search" placeholder="Search work" aria-label="Search work"></div>
<p class="category-description"${category?.description ? '' : ' hidden'}>${escapeHtml(category?.description)}</p>
<ul class="grid">
${tiles}
</ul>
<p class="nothing" role="status" hidden>No work matches this search.</p>
</section>`,
  });
}

function mediaFigure(item, project, index) {
  const caption = escapeHtml(item.caption);
  const label = escapeHtml(item.caption || `${project.title}, ${index + 1}`);
  const size = item.width && item.height ? ` width="${Number(item.width)}" height="${Number(item.height)}"` : '';
  const ratio = item.width && item.height ? ` style="aspect-ratio:${Number(item.width)}/${Number(item.height)}"` : '';
  const url = escapeHtml(safeUrl(item.url));
  const lazy = index ? ' loading="lazy"' : '';
  let content = '';
  if (item.type === 'image' && url) {
    content = `<button type="button" class="zoom" data-zoom="${url}" aria-label="Enlarge: ${label}"><img src="${url}" alt="${label}"${size}${lazy} decoding="async"></button>`;
  } else if (item.type === 'video' && url) {
    const poster = escapeHtml(safeUrl(item.poster));
    content = `<video src="${url}"${poster ? ` poster="${poster}"` : ''}${size}${ratio} controls ${item.loop ? 'loop muted autoplay ' : ''}playsinline preload="${poster ? 'none' : 'metadata'}" aria-label="${label}"></video>`;
  } else if (item.type === 'youtube' && youtubeId(item.url)) {
    const id = youtubeId(item.url);
    content = `<button type="button" class="embed" data-embed="https://www.youtube-nocookie.com/embed/${id}?autoplay=1" data-title="${label}" aria-label="Play video: ${label}"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt=""${lazy}><span>${PLAY_ICON}</span></button>`;
  } else if (item.type === 'sketchfab' && sketchfabId(item.url)) {
    content = `<iframe src="https://sketchfab.com/models/${sketchfabId(item.url)}/embed" title="${label}" allow="fullscreen; xr-spatial-tracking" allowfullscreen loading="lazy"></iframe>`;
  }
  return content && `<figure>${content}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
}

function mediaThumb(item) {
  const id = item.type === 'youtube' && youtubeId(item.url);
  const image = item.type === 'image' ? safeUrl(item.url) : id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : safeUrl(item.poster);
  const mark = item.type === 'sketchfab' ? '<span>3D</span>' : item.type === 'image' ? '' : `<span>${PLAY_ICON}</span>`;
  return `${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy">` : ''}${mark}`;
}

function gallery(project) {
  const items = list(project.media).map((m, i) => ({ item: m, html: mediaFigure(m, project, i) })).filter((m) => m.html);
  if (!items.length) return '';
  const figures = items.map((m) => m.html).join('\n');
  if ((project.layout || (isGame(project) ? 'carousel' : 'stack')) !== 'carousel' || items.length === 1) return `<div class="media stack">${figures}</div>`;
  return `<div class="media carousel"><div class="slides" tabindex="0" aria-label="Media carousel">${figures}</div>
<div class="thumbs">${items.map((m, i) => `<button type="button" aria-label="Show item ${i + 1} of ${items.length}"${i ? '' : ' aria-current="true"'}>${mediaThumb(m.item)}</button>`).join('')}</div></div>`;
}

function projectPage(project, portfolio, settings, preview) {
  const projects = publicProjects(portfolio);
  const names = categoryNames(project, settings);
  const fact = (label, value) => (value ? `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>` : '');
  const facts = [
    fact('Role', project.role), fact('Status', project.status), fact('Genre', project.genre), fact('Team', project.team),
    fact('Date', project.period), fact('Tools', project.tools), ...list(project.facts).map((f) => fact(f.label, f.value)),
  ].join('');
  const link = safeUrl(project.link);
  const game = projects.find((p) => p.id === project.gameId && isGame(p) && p.id !== project.id);
  const duties = list(project.responsibilities);
  const summary = project.summary || '';
  const description = project.description && project.description !== summary ? richText(project.description) : '';
  const parts = isGame(project) ? projects.filter((p) => p.gameId === project.id) : [];
  const related = projects.filter((p) => p.id !== project.id && !parts.includes(p) && list(p.categories).some((c) => list(project.categories).includes(c))).slice(0, 4);
  const position = projects.findIndex((p) => p.id === project.id);
  const previous = projects[position - 1];
  const next = projects[position + 1];
  const row = (title, items) => (items.length ? `<section class="more"><h2>${title}</h2><ul class="grid">${items.map((p) => tile({ ...p, featured: false }, settings)).join('')}</ul></section>` : '');
  const categoryLinks = list(settings.categories).filter((c) => list(project.categories).includes(c.id)).map((c) => `<a href="/${c.id}/">${escapeHtml(c.name)}</a>`).join('');
  return layout({
    title: `${project.title} by ${settings.name}`,
    description: summary || [names.join(', '), `by ${settings.name}`].filter(Boolean).join(' '),
    path: projectPath(project),
    image: safeUrl(project.cover),
    settings,
    preview,
    body: `<article class="project${isGame(project) ? ' is-game' : ''}">
<header><nav aria-label="Categories"><a href="/" data-back>All work</a>${categoryLinks}</nav><h1>${escapeHtml(project.title)}</h1>${summary ? `<p>${escapeHtml(summary)}</p>` : ''}</header>
${gallery(project)}
<aside>
${link ? `<a class="button wide" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(project.linkLabel || (isGame(project) ? 'Play on Roblox' : 'View project'))}</a>` : ''}
${facts ? `<dl>${facts}</dl>` : ''}
${duties.length ? `<h2>What I did</h2><ul class="duties">${duties.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>` : ''}
${description ? `<div class="text">${description}</div>` : ''}
${game ? `<p>Made for <a href="${projectPath(game)}">${escapeHtml(game.title)}</a></p>` : ''}
${list(project.tags).length ? `<h2>Includes</h2><ul class="tags">${list(project.tags).map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : ''}
<p class="hire">Want something like this? <a href="#contact">Message me on Discord</a></p>
</aside>
</article>
<nav class="pager" aria-label="Other work">${previous ? `<a href="${projectPath(previous)}" rel="prev"><span>Previous</span>${escapeHtml(previous.title)}</a>` : ''}${next ? `<a href="${projectPath(next)}" rel="next"><span>Next</span>${escapeHtml(next.title)}</a>` : ''}</nav>
${row('My work on this game', parts)}${row('Related work', related)}`,
  });
}

export function renderHome(portfolio, settings) {
  return listingPage(portfolio, settings, null, true);
}

export function renderProject(project, portfolio, settings) {
  return projectPage(project, portfolio, settings, true);
}

// Every generated file of the site: { 'path/index.html': html }.
export function renderSite(portfolio, settings) {
  const files = { 'index.html': listingPage(portfolio, settings) };
  for (const category of list(settings.categories)) files[`${category.id}/index.html`] = listingPage(portfolio, settings, category);
  for (const project of publicProjects(portfolio)) files[`work/${project.id}/index.html`] = projectPage(project, portfolio, settings);
  files['404.html'] = layout({
    title: `Page not found, ${settings.name}`, description: settings.intro, path: '/', settings, noindex: true,
    body: '<section class="missing"><h1>This page does not exist</h1><p>The work may have been moved or removed.</p><a class="button" href="/">See all work</a></section>',
  });
  const site = String(settings.siteUrl || '').replace(/\/$/, '');
  const paths = ['/', ...list(settings.categories).filter((c) => publicProjects(portfolio).some((p) => list(p.categories).includes(c.id))).map((c) => `/${c.id}/`), ...publicProjects(portfolio).map(projectPath)];
  files['sitemap.xml'] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `<url><loc>${escapeHtml(site + p)}</loc></url>`).join('\n')}\n</urlset>\n`;
  return files;
}

// True for files that only renderSite writes, so stale ones can be removed.
export const isGeneratedPage = (path) =>
  /^work\/[^/]+\/index\.html$/.test(path) || (/^[^/]+\/index\.html$/.test(path) && !RESERVED_PATHS.includes(path.split('/')[0]));

// Files under /assets/uploads that the content points to.
export function referencedUploads(projects, settings) {
  const urls = [settings?.avatar, settings?.heroImage];
  for (const p of list(projects)) urls.push(p.cover, ...list(p.media).flatMap((m) => [m.url, m.poster]));
  return new Set(urls.filter((u) => typeof u === 'string' && u.startsWith('/assets/uploads/')).map((u) => u.slice(1)));
}

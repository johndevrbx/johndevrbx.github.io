// Public site behaviour. Every page already works as plain HTML; this adds
// instant filtering, search, clip previews, the carousel and the lightbox.

const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function setupListing(work) {
  const tabs = $$('.filters [data-filter]');
  const tiles = $$('.tile', work);
  const search = $('#search');
  const description = $('.category-description');

  function apply() {
    const active = work.dataset.active;
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const tile of tiles) {
      const visible = (!active || tile.dataset.categories.split(' ').includes(active)) && words.every((w) => tile.dataset.search.includes(w));
      tile.hidden = !visible;
      if (visible) shown += 1;
    }
    // Large featured tiles only make sense in the full, unfiltered list.
    work.toggleAttribute('data-filtered', Boolean(active || words.length));
    $('.nothing').hidden = shown > 0;
  }

  function select(id) {
    const tab = tabs.find((t) => t.dataset.filter === id) || tabs[0];
    work.dataset.active = tab.dataset.filter;
    for (const t of tabs) t.toggleAttribute('aria-current', t === tab);
    tab.setAttribute('aria-current', 'page');
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    description.textContent = tab.dataset.description;
    description.hidden = !tab.dataset.description;
    const name = tab.firstChild.textContent.trim();
    document.title = tab.dataset.filter ? `${name} by ${work.dataset.name}` : work.dataset.homeTitle;
    apply();
  }

  for (const tab of tabs) {
    tab.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || location.protocol === 'about:') return;
      event.preventDefault();
      history.pushState(null, '', tab.href);
      select(tab.dataset.filter);
    });
  }
  addEventListener('popstate', () => select(location.pathname.split('/')[1] || ''));
  search.addEventListener('input', apply);
  apply();
}

// Plays the first clip of a work while the pointer rests on its tile.
function setupClipPreviews() {
  if (reducedMotion || !matchMedia('(hover: hover)').matches) return;
  for (const picture of $$('[data-clip]')) {
    const link = picture.closest('a');
    let timer;
    let video;
    link.addEventListener('pointerenter', () => {
      timer = setTimeout(() => {
        video = Object.assign(document.createElement('video'), { src: picture.dataset.clip, muted: true, loop: true, playsInline: true });
        video.addEventListener('playing', () => picture.append(video), { once: true });
        video.play().catch(() => {});
      }, 180);
    });
    link.addEventListener('pointerleave', () => {
      clearTimeout(timer);
      if (!video) return;
      video.pause();
      video.remove();
      video.removeAttribute('src');
      video.load();
      video = null;
    });
  }
}

function setupCarousel(carousel) {
  const slides = $('.slides', carousel);
  const thumbs = $$('.thumbs button', carousel);
  let current = 0;
  const go = (index) => slides.scrollTo({ left: index * slides.clientWidth, behavior: reducedMotion ? 'auto' : 'smooth' });
  thumbs.forEach((thumb, i) => thumb.addEventListener('click', () => go(i)));
  slides.addEventListener('keydown', (event) => {
    if (event.target !== slides || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    go(Math.min(thumbs.length - 1, Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1))));
  });
  slides.addEventListener('scroll', () => {
    const index = Math.round(slides.scrollLeft / slides.clientWidth);
    if (index === current) return;
    current = index;
    for (const video of $$('video', slides)) video.pause();
    thumbs.forEach((thumb, i) => (i === index ? thumb.setAttribute('aria-current', 'true') : thumb.removeAttribute('aria-current')));
    const strip = $('.thumbs', carousel);
    strip.scrollTo({ left: thumbs[index].offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + 58, behavior: 'smooth' });
  }, { passive: true });
}

function setupLightbox() {
  const triggers = $$('[data-zoom]');
  if (!triggers.length) return;
  const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const dialog = document.createElement('dialog');
  dialog.className = 'lightbox';
  dialog.innerHTML = `<img alt=""><button class="close" type="button" aria-label="Close">${icon('M5 5l14 14M19 5 5 19')}</button><button class="prev" type="button" aria-label="Previous image">${icon('M15 5l-7 7 7 7')}</button><button class="next" type="button" aria-label="Next image">${icon('M9 5l7 7-7 7')}</button>`;
  document.body.append(dialog);
  let index = 0;
  const show = (i) => {
    index = (i + triggers.length) % triggers.length;
    const image = $('img', dialog);
    image.src = triggers[index].dataset.zoom;
    image.alt = $('img', triggers[index]).alt;
  };
  triggers.forEach((trigger, i) => trigger.addEventListener('click', () => {
    show(i);
    dialog.showModal();
  }));
  $('.prev', dialog).hidden = $('.next', dialog).hidden = triggers.length < 2;
  $('.prev', dialog).addEventListener('click', () => show(index - 1));
  $('.next', dialog).addEventListener('click', () => show(index + 1));
  dialog.addEventListener('click', (event) => {
    if (!event.target.closest('button') || event.target.closest('.close')) dialog.close();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') show(index - 1);
    if (event.key === 'ArrowRight') show(index + 1);
  });
}

// YouTube loads only after a click, so pages stay fast and private.
for (const button of $$('[data-embed]')) {
  button.addEventListener('click', () => {
    const frame = document.createElement('iframe');
    Object.assign(frame, { src: button.dataset.embed, title: button.dataset.title, allow: 'autoplay; fullscreen; picture-in-picture', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' });
    button.replaceWith(frame);
  });
}

for (const button of $$('[data-copy]')) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied';
    } catch {
      button.textContent = button.dataset.copy;
    }
    setTimeout(() => (button.textContent = label), 2000);
  });
}

// Returning to the list keeps the filter and scroll position the visitor had.
$('[data-back]')?.addEventListener('click', (event) => {
  if (!document.referrer.startsWith(location.origin) || new URL(document.referrer).pathname.startsWith('/work/') || history.length < 2) return;
  event.preventDefault();
  history.back();
});

const work = $('.work');
if (work) setupListing(work);
setupClipPreviews();
$$('.carousel').forEach(setupCarousel);
setupLightbox();

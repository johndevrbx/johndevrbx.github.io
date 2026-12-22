// Studio: the owner's control panel. Edits stay in this browser until "Publicar",
// which sends everything to GitHub as one commit.
import { isGame, isGeneratedPage, referencedUploads, renderHome, renderProject, renderSite, RESERVED_PATHS, safeUrl, sketchfabId, slugify, youtubeId } from '../assets/render.js';
import { REPO } from './config.js';
import { GitHub } from './github.js';
import { isMediaFile, isVideoFile, makeCover, processImage, processVideo, youtubeCover } from './media.js';
import * as store from './store.js';
import { button, dialog, droppedFiles, h, pickedFiles, sortable, toast } from './ui.js';

const app = document.getElementById('app');
const clone = (value) => structuredClone(value);
const NEW_KEY_URL = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent('Portfolio Studio')}&description=${encodeURIComponent('Edits my portfolio site')}&target_name=${REPO.owner}&expires_in=365&contents=write`;

let github;
let state; // { portfolio, settings, base: { portfolio, settings, version } }
let view = { screen: 'work', filter: '', search: '', selected: new Set() };
const localUrls = new Map(); // upload path -> object URL, for files not on the site yet
const queue = { total: 0, done: 0, label: '' };

/* ---------- Access ---------- */

function accessScreen(title, ...content) {
  app.replaceChildren(h('main', { class: 'access' }, h('h1', {}, title), content));
}

function connectScreen() {
  const key = h('input', { id: 'key', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'github_pat_…' });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'new-password', minlength: 8 });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary' }, 'Conectar');
  accessScreen('Conectar ao GitHub',
    h('p', {}, 'Só quem tem uma chave da sua conta do GitHub consegue entrar e publicar. Isso é feito uma vez por computador.'),
    h('ol', {},
      h('li', {}, h('a', { href: NEW_KEY_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Abra a criação de chave no GitHub'), ' (nome e permissão já vêm preenchidos).'),
      h('li', {}, 'Em Repository access, marque ', h('strong', {}, 'Only select repositories'), ' e escolha ', h('strong', {}, REPO.name), '.'),
      h('li', {}, 'Em Permissions, confira se ', h('strong', {}, 'Contents'), ' está em ', h('strong', {}, 'Read and write'), '.'),
      h('li', {}, 'Clique em Generate token, copie e cole aqui.')),
    h('form', { onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = '';
      const token = key.value.trim();
      if (!token.startsWith('github_pat_')) return void (error.textContent = 'Use uma chave do tipo fine-grained, que começa com github_pat_. As antigas (ghp_) dão acesso à conta inteira.');
      if (password.value.length < 8) return void (error.textContent = 'A senha precisa de pelo menos 8 caracteres.');
      submit.disabled = true;
      try {
        const client = new GitHub(token);
        await client.checkAccess();
        await store.lockToken(token, password.value);
        await start(token);
      } catch (problem) {
        error.textContent = problem.message;
        submit.disabled = false;
      }
    } },
      h('label', { for: 'key' }, 'Chave do GitHub'), key,
      h('label', { for: 'password' }, 'Crie uma senha para este painel'), password,
      h('small', {}, 'A chave fica guardada só neste navegador, criptografada com essa senha. Nunca envie a chave para ninguém.'),
      error, submit));
}

function unlockScreen() {
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password' });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary' }, 'Entrar');
  accessScreen('Studio',
    h('form', { onsubmit: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      error.textContent = '';
      let token;
      try {
        token = await store.unlockToken(password.value);
      } catch {
        error.textContent = 'Senha incorreta.';
      }
      try {
        if (token) await start(token);
      } catch (problem) {
        error.textContent = problem.message;
      }
      submit.disabled = false;
    } }, h('label', { for: 'password' }, 'Senha do painel'), password, error, submit),
    button('Esqueci a senha ou quero trocar a chave', () => { store.forgetKey(); connectScreen(); }, 'link'));
  password.focus();
}

async function start(token) {
  github = new GitHub(token);
  const remote = await github.loadContent();
  store.session.set(token);
  await restore(remote);
  navigator.storage?.persist?.();
  render();
}

/* ---------- State ---------- */

const published = (portfolio) => portfolio.projects.filter((p) => !p.draft);
const cleanProject = (project) => {
  const copy = { ...project, media: (project.media || []).filter((m) => !m.pending) };
  for (const [key, value] of Object.entries(copy)) if (value === '' || value === undefined || value === false || (Array.isArray(value) && !value.length && key !== 'media')) delete copy[key];
  return copy;
};
const cleanState = () => ({ ...state, portfolio: { ...state.portfolio, projects: state.portfolio.projects.map(cleanProject) } });

async function restore(remote) {
  const base = { portfolio: remote.portfolio, settings: remote.settings, version: remote.version };
  const saved = await store.readState();
  const fresh = () => ({
    portfolio: { projects: [...clone(remote.portfolio.projects), ...(saved?.portfolio.projects.filter((p) => p.draft) || [])] },
    settings: clone(remote.settings),
    base,
  });
  if (!saved) state = fresh();
  else if (saved.base.version === remote.version) state = saved;
  else {
    state = saved;
    const mine = changes().total > 0 && await dialog('O site mudou em outro lugar', h('p', {}, 'Você tem alterações não publicadas aqui, e o site foi atualizado por fora deste navegador. Qual versão quer continuar editando?'), [
      { label: 'Manter as minhas', value: true, kind: 'primary' }, { label: 'Usar a do site', value: false },
    ]);
    if (mine) state.base = base;
    else state = fresh();
  }
  // A work lives in a single category, so it never shows up twice on the site.
  for (const p of state.portfolio.projects) if (p.categories?.length > 1) p.categories = p.categories.slice(0, 1);
  const referenced = referencedUploads(state.portfolio.projects, state.settings);
  const drafts = referencedUploads(state.portfolio.projects.filter((p) => p.draft), {});
  for (const path of await store.listFiles()) {
    if (!referenced.has(path) || (remote.paths.has(path) && !drafts.has(path))) await store.deleteFile(path);
    else localUrls.set(path, URL.createObjectURL(await store.readFile(path)));
  }
  await store.writeState(cleanState());
}

function changes() {
  const before = new Map(state.base.portfolio.projects.map((p) => [p.id, JSON.stringify(cleanProject(p))]));
  const now = published(state.portfolio);
  const added = now.filter((p) => !before.has(p.id));
  const edited = now.filter((p) => before.has(p.id) && before.get(p.id) !== JSON.stringify(cleanProject(p)));
  const kept = new Set(now.map((p) => p.id));
  const removed = state.base.portfolio.projects.filter((p) => !kept.has(p.id));
  const order = (projects) => projects.map((p) => p.id).filter((id) => kept.has(id) && before.has(id)).join();
  const reordered = order(now) !== order(state.base.portfolio.projects);
  const settings = JSON.stringify(state.settings) !== JSON.stringify(state.base.settings);
  return { added, edited, removed, reordered, settings, total: added.length + edited.length + removed.length + Number(reordered) + Number(settings) };
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  return store.writeState(cleanState()).catch(() => toast('Não consegui salvar neste navegador. Verifique o espaço em disco.', { error: true }));
}

function touch() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    save();
    updateBar();
    updatePreview();
  }, 350);
}

const isPublished = (project) => state.base.portfolio.projects.some((p) => p.id === project.id);

// The address follows the title until the first publish, then stays fixed so links keep working.
function rename(project) {
  if (isPublished(project)) return;
  const wanted = slugify(project.title) || 'work';
  const taken = new Set([...state.portfolio.projects.filter((p) => p !== project), ...state.base.portfolio.projects].map((p) => p.id));
  let id = wanted;
  for (let n = 2; taken.has(id); n += 1) id = `${wanted}-${n}`;
  for (const p of state.portfolio.projects) if (p.gameId === project.id) p.gameId = id;
  project.id = id;
}

function createProject(type, values = {}) {
  const project = { id: '', type, title: '', categories: type === 'game' ? ['games'] : [], summary: '', description: '', cover: '', media: [], ...values };
  if (type === 'game' && !state.settings.categories.some((c) => c.id === 'games')) project.categories = [];
  rename(project);
  state.portfolio.projects.unshift(project);
  return project;
}

const localUrl = (url) => localUrls.get(url?.slice(1)) || safeUrl(url);

async function keepFile({ path, blob }) {
  await store.writeFile(path.slice(1), blob);
  if (!localUrls.has(path.slice(1))) localUrls.set(path.slice(1), URL.createObjectURL(blob));
  return path;
}

/* ---------- Media ---------- */

let working = Promise.resolve();
function enqueue(label, job) {
  queue.total += 1;
  updateBar();
  const result = working.then(async () => {
    queue.label = label;
    queue.progress = 0;
    updateBar();
    try {
      return await job();
    } catch (error) {
      console.error(error);
      toast(`${label}: ${error.message}`, { error: true });
      return null;
    } finally {
      queue.done += 1;
      if (queue.done === queue.total) queue.done = queue.total = 0;
      updateBar();
    }
  });
  working = result;
  return result;
}

const watermark = () => (state.settings.watermark?.on ? state.settings.watermark.text : '');

async function setCover(project, item) {
  if (item.type === 'youtube') project.cover = await youtubeCover(youtubeId(item.url));
  else if (item.type === 'video') project.cover = item.poster;
  else if (item.type === 'image') {
    const blob = await store.readFile(item.url.slice(1)) || await (await fetch(item.url)).blob();
    project.cover = await keepFile(await makeCover(blob));
  }
  delete project.coverPosition;
}

function addFiles(project, files) {
  for (const file of files) {
    if (!isMediaFile(file)) {
      toast(`${file.name}: não é imagem nem vídeo.`, { error: true });
      continue;
    }
    const item = { type: isVideoFile(file) ? 'video' : 'image', pending: file.name };
    project.media.push(item);
    enqueue(file.name, async () => {
      try {
        if (item.type === 'video') {
          const video = await processVideo(file, (p) => { queue.progress = p; updateBar(); });
          Object.assign(item, { url: await keepFile(video), poster: await keepFile(video.poster), width: video.width, height: video.height });
          if (video.lostAudio) toast(`${file.name}: o vídeo entrou sem som, porque o navegador não converte esse formato de áudio.`, { error: true });
        } else {
          const image = await processImage(file, { watermark: watermark() });
          Object.assign(item, { url: await keepFile(image), width: image.width, height: image.height });
        }
        delete item.pending;
        if (!project.cover) await setCover(project, item);
      } finally {
        if (item.pending) project.media.splice(project.media.indexOf(item), 1);
        touch();
        if (view.project === project) renderMedia();
        else if (view.screen === 'work' && !view.project) renderList();
      }
    });
  }
}

const prettyName = (name) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
const matchCategory = (name) => {
  const slug = slugify(name);
  return state.settings.categories.find((c) => [c.id, slugify(c.name)].some((s) => s === slug || s === `${slug}s` || `${s}s` === slug))?.id;
};

// Many files at once: each folder becomes one work; loose files can be split or grouped.
async function importFiles(found) {
  const media = found.filter((f) => isMediaFile(f.file));
  if (!media.length) return toast('Não achei imagens nem vídeos aí.', { error: true });
  const groups = new Map();
  const loose = [];
  for (const entry of media) {
    const folder = entry.folders.at(-1);
    const category = entry.folders.map(matchCategory).filter(Boolean).at(-1);
    if (!folder || matchCategory(folder)) loose.push({ ...entry, category });
    else {
      const key = entry.folders.join('/');
      if (!groups.has(key)) groups.set(key, { title: prettyName(`${folder}.x`), category, files: [] });
      groups.get(key).files.push(entry.file);
    }
  }
  const category = h('select', { id: 'import-category' }, h('option', { value: '' }, 'Escolher depois'), state.settings.categories.map((c) => h('option', { value: c.id }, c.name)));
  category.value = view.filter || '';
  const split = h('input', { type: 'radio', name: 'split', checked: true });
  const joined = h('input', { type: 'radio', name: 'split' });
  const text = [groups.size && `${groups.size} ${groups.size === 1 ? 'pasta vira 1 trabalho' : 'pastas viram um trabalho cada'}, com o nome da pasta como título.`, loose.length && `${loose.length} ${loose.length === 1 ? 'arquivo solto' : 'arquivos soltos'}.`].filter(Boolean).join(' ');
  const ok = await dialog('Criar trabalhos', h('div', { class: 'form' }, h('p', {}, text),
    loose.length > 1 && h('fieldset', {}, h('legend', {}, 'Arquivos soltos'), h('label', { class: 'check' }, split, 'Um trabalho para cada arquivo'), h('label', { class: 'check' }, joined, 'Um trabalho só, com todos')),
    h('label', { for: 'import-category' }, 'Categoria'), category), [{ label: 'Criar', value: true, kind: 'primary' }, { label: 'Cancelar', value: false }]);
  if (!ok) return;
  const works = [...groups.values()];
  if (joined.checked && loose.length > 1) works.push({ title: 'New work', category: loose[0].category, files: loose.map((l) => l.file) });
  else works.push(...loose.map((l) => ({ title: prettyName(l.file.name), category: l.category, files: [l.file] })));
  // createProject puts each one first, so add them backwards to keep the order.
  const created = works.reverse().map((w) => {
    const chosen = w.category || category.value;
    return [createProject(chosen === 'games' ? 'game' : 'work', { title: w.title, categories: chosen ? [chosen] : [] }), w.files];
  }).reverse();
  for (const [project, files] of created) addFiles(project, files);
  touch();
  if (created.length === 1) openProject(created[0][0]);
  else renderList();
}

/* ---------- Publishing ---------- */

function problems() {
  const found = [];
  for (const p of published(state.portfolio)) {
    if (!p.title?.trim()) found.push([p, 'sem título']);
    else if (!p.categories?.length) found.push([p, 'sem categoria']);
    else if (!p.media?.length && !p.cover) found.push([p, 'sem imagem ou vídeo']);
  }
  return found;
}

async function publish() {
  const change = changes();
  const names = (projects) => projects.map((p) => p.title || 'Sem título').join(', ');
  const broken = problems();
  if (broken.length) {
    const open = await dialog('Falta completar', h('div', {}, h('p', {}, 'Complete estes trabalhos ou marque como rascunho para publicar o resto:'),
      h('ul', {}, broken.map(([p, why]) => h('li', {}, `${p.title || 'Sem título'}: ${why}`)))), [{ label: `Abrir ${broken[0][0].title || 'o primeiro'}`, value: true, kind: 'primary' }, { label: 'Fechar', value: false }]);
    if (open) openProject(broken[0][0]);
    return;
  }
  const row = (label, value) => value && h('li', {}, h('strong', {}, `${label}: `), value);
  const confirmed = await dialog('Publicar no site', h('ul', {},
    row('Novos', names(change.added)), row('Alterados', names(change.edited)), row('Removidos', names(change.removed)),
    change.reordered && h('li', {}, 'Nova ordem dos trabalhos'), change.settings && h('li', {}, 'Perfil, categorias ou aparência')), [{ label: 'Publicar', value: true, kind: 'primary' }, { label: 'Cancelar', value: false }]);
  if (!confirmed) return;

  const status = h('p', { role: 'status' }, 'Preparando…');
  const bar = h('progress', { max: 1 });
  const box = h('dialog', { 'aria-label': 'Publicando', oncancel: (e) => e.preventDefault() }, h('h2', {}, 'Publicando'), status, bar);
  document.body.append(box);
  box.showModal();
  try {
    await save();
    const clean = cleanState();
    const portfolio = { updatedAt: new Date().toISOString(), projects: published(clean.portfolio) };
    const settings = clone(state.settings);
    const files = new Map(Object.entries(renderSite(portfolio, settings)));
    files.set('content/portfolio.json', `${JSON.stringify(portfolio, null, 2)}\n`);
    files.set('content/settings.json', `${JSON.stringify(settings, null, 2)}\n`);
    const used = referencedUploads(portfolio.projects, settings);
    const drafts = referencedUploads(clean.portfolio.projects.filter((p) => p.draft), {});
    const local = new Set(await store.listFiles());
    const version = await github.publish({
      files,
      uploads: new Map([...used].filter((p) => local.has(p)).map((p) => [p, () => store.readFile(p)])),
      staleFiles: (paths) => paths.filter((p) => (isGeneratedPage(p) && !files.has(p)) || (p.startsWith('assets/uploads/') && !used.has(p))),
      // A work that went back to draft leaves the public repository, so keep its files here.
      beforeDelete: async (path, sha) => {
        if (!drafts.has(path) || local.has(path)) return;
        const type = { webp: 'image/webp', mp4: 'video/mp4', jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webm: 'video/webm' }[path.split('.').pop()] || '';
        await keepFile({ path: `/${path}`, blob: new Blob([await github.readBlob(sha)], { type }) });
      },
      baseVersion: state.base.version,
      message: `Update portfolio: ${[change.added.length && `${change.added.length} added`, change.edited.length && `${change.edited.length} edited`, change.removed.length && `${change.removed.length} removed`].filter(Boolean).join(', ') || 'settings'}`,
      onProgress: (done, total) => {
        bar.value = total ? done / total : 1;
        status.textContent = total ? `Enviando arquivos: ${done} de ${total}` : 'Atualizando as páginas…';
      },
    });
    state.base = { portfolio, settings, version };
    await store.writeState(cleanState());
    box.close();
    render();
    waitUntilLive(portfolio.updatedAt);
  } catch (error) {
    box.close();
    if (error.status === 409) {
      const remote = await github.loadContent().catch(() => null);
      if (remote) {
        await restore(remote);
        view.project = null;
        render();
        toast('O site tinha mudado por fora. Confira e clique em Publicar de novo.');
        return;
      }
    }
    toast(`Não publicou: ${error.message} Nada foi perdido, é só tentar de novo.`, { error: true });
  } finally {
    box.remove();
  }
}

// GitHub Pages takes about a minute to serve a new version.
async function waitUntilLive(updatedAt) {
  view.deploying = true;
  updateBar();
  let live = false;
  for (let i = 0; i < 60 && !live; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    live = await fetch(`/content/portfolio.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()).then((p) => p.updatedAt >= updatedAt, () => false);
  }
  view.deploying = false;
  updateBar();
  toast(live ? 'Pronto, as mudanças já estão no ar.' : 'Publicado. O GitHub está demorando para atualizar o site, confira em alguns minutos.', live ? { action: 'Ver site', onaction: () => window.open(`/?v=${Date.now()}`, '_blank', 'noopener') } : {});
}

/* ---------- Screens ---------- */

const SCREENS = [['work', 'Trabalhos'], ['categories', 'Categorias'], ['site', 'Perfil e aparência'], ['help', 'Ajuda']];

function go(screen) {
  view = { ...view, screen, project: null };
  render();
}

function render() {
  const main = h('main', { id: 'main' });
  app.replaceChildren(h('header', { class: 'bar' },
    h('nav', {}, SCREENS.map(([id, name]) => h('button', { type: 'button', 'aria-current': view.screen === id && 'page', onclick: () => go(id) }, name))),
    h('p', { id: 'status', role: 'status' }),
    h('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Ver site'),
    button('Sair', logout),
    h('button', { type: 'button', id: 'publish', class: 'primary', onclick: publish }, 'Publicar')), main);
  if (view.project) renderEditor(main);
  else ({ work: renderWork, categories: renderCategories, site: renderSettings, help: renderHelp })[view.screen](main);
  updateBar();
  scrollTo(0, 0);
}

function updateBar() {
  const status = document.getElementById('status');
  if (!status || !state) return;
  const { total } = changes();
  if (queue.total) {
    const percent = queue.progress ? ` (${Math.round(queue.progress * 100)}%)` : '';
    status.textContent = `Preparando ${Math.min(queue.done + 1, queue.total)} de ${queue.total}: ${queue.label}${percent}`;
  } else if (view.deploying) status.textContent = 'Publicado, atualizando o site…';
  else status.textContent = total ? `${total} ${total === 1 ? 'alteração não publicada' : 'alterações não publicadas'}` : 'Tudo publicado';
  document.getElementById('publish').disabled = !total || queue.total > 0;
}

async function logout() {
  if (state) await save();
  store.session.clear();
  location.reload();
}

function renderWork(main) {
  const files = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*,.mov,.mkv', hidden: true, onchange: () => importFiles(pickedFiles(files)) });
  const folder = h('input', { type: 'file', webkitdirectory: true, hidden: true, onchange: () => importFiles(pickedFiles(folder)) });
  const search = h('input', { type: 'search', id: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar trabalho', value: view.search, oninput: () => { view.search = search.value; renderList(); } });
  const filter = h('select', { id: 'filter', 'aria-label': 'Filtrar', onchange: () => { view.filter = filter.value; renderList(); } },
    h('option', { value: '' }, 'Todas as categorias'), state.settings.categories.map((c) => h('option', { value: c.id }, c.name)), h('option', { value: ':draft' }, 'Rascunhos'));
  filter.value = view.filter;
  const create = (type) => {
    const project = createProject(type);
    if (type === 'work' && view.filter && !view.filter.startsWith(':') && view.filter !== 'games') project.categories = [view.filter];
    openProject(project);
  };
  main.append(
    h('div', { class: 'tools' }, button('Novo trabalho', () => create('work'), 'primary'), button('Novo jogo', () => create('game'), 'primary'), search, filter),
    h('div', { class: 'drop' }, h('strong', {}, 'Arraste imagens, vídeos ou pastas para cá'), h('p', {}, 'Cada pasta vira um trabalho. Coloque dentro de uma pasta com o nome da categoria e ela já vem marcada.'),
      h('div', {}, button('Escolher arquivos', () => files.click()), button('Escolher pasta', () => folder.click())), files, folder),
    h('div', { id: 'selection' }), h('ul', { id: 'list', class: 'cards' }));
  renderList();
}

function renderList() {
  const container = document.getElementById('list');
  if (!container) return;
  const all = state.portfolio.projects;
  const words = view.search.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = all.filter((p) => (view.filter === ':draft' ? p.draft : !view.filter || p.categories?.includes(view.filter)) && words.every((w) => `${p.title} ${p.summary}`.toLowerCase().includes(w)));
  const base = new Set(state.base.portfolio.projects.map((p) => p.id));
  const { edited } = changes();
  container.replaceChildren(...visible.map((p) => {
    const tag = p.draft ? 'Rascunho' : !base.has(p.id) ? 'Novo' : edited.includes(p) ? 'Alterado' : '';
    const names = state.settings.categories.filter((c) => p.categories?.includes(c.id)).map((c) => c.name).join(', ');
    const cover = localUrl(p.cover);
    const select = h('input', { type: 'checkbox', 'aria-label': `Selecionar ${p.title}`, checked: view.selected.has(p), onchange: () => { view.selected[select.checked ? 'add' : 'delete'](p); renderSelection(); } });
    return h('li', {}, select, h('button', { type: 'button', onclick: () => openProject(p) },
      h('span', { class: 'thumb' }, cover && h('img', { src: cover, alt: '', loading: 'lazy', draggable: 'false' }), tag && h('em', {}, tag)),
      h('strong', {}, p.title || 'Sem título'), h('small', {}, names || 'Sem categoria')),
    h('button', { type: 'button', class: 'star', 'aria-pressed': String(Boolean(p.featured)), title: 'Destaque: aparece maior e no começo', onclick: () => { p.featured = !p.featured; touch(); renderList(); } }, 'Destaque'));
  }));
  if (!visible.length) container.append(h('li', { class: 'empty' }, all.length ? 'Nada com esse filtro.' : 'Nenhum trabalho ainda. Arraste arquivos acima para começar.'));
  else {
    // Reordering a filtered list moves items only among the places they already occupy.
    const places = visible.map((p) => all.indexOf(p));
    sortable(container, visible, () => { places.forEach((place, i) => { all[place] = visible[i]; }); touch(); renderList(); });
  }
  renderSelection();
}

function renderSelection() {
  const box = document.getElementById('selection');
  const chosen = [...view.selected].filter((p) => state.portfolio.projects.includes(p));
  view.selected = new Set(chosen);
  if (!chosen.length) return box.replaceChildren();
  const each = (action) => { chosen.forEach(action); view.selected.clear(); touch(); renderList(); };
  const category = h('select', { 'aria-label': 'Mover para a categoria', onchange: () => category.value && each((p) => { p.categories = [category.value]; }) },
    h('option', { value: '' }, 'Mover para a categoria…'), state.settings.categories.map((c) => h('option', { value: c.id }, c.name)));
  box.replaceChildren(h('div', { class: 'tools selected' }, h('strong', {}, `${chosen.length} ${chosen.length === 1 ? 'selecionado' : 'selecionados'}`), category,
    button('Virar rascunho', () => each((p) => { p.draft = true; })), button('Tirar de rascunho', () => each((p) => { delete p.draft; })),
    button('Excluir', () => removeProjects(chosen), 'danger'), button('Limpar seleção', () => { view.selected.clear(); renderList(); })));
}

function removeProjects(projects) {
  const before = [...state.portfolio.projects];
  state.portfolio.projects = before.filter((p) => !projects.includes(p));
  view.selected.clear();
  touch();
  go('work');
  toast(projects.length === 1 ? `"${projects[0].title || 'Sem título'}" excluído. Só sai do site quando você publicar.` : `${projects.length} trabalhos excluídos. Só saem do site quando você publicar.`, { action: 'Desfazer', onaction: () => { state.portfolio.projects = before; touch(); render(); } });
}

function openProject(project) {
  view = { ...view, screen: 'work', project };
  render();
}

/* ---------- Form fields ---------- */

let fieldCount = 0;
function field(object, key, label, { type = 'text', hint, rows, options, placeholder, parse = (v) => v, format = (v) => v ?? '', onchange } = {}) {
  const id = `field-${fieldCount += 1}`;
  const props = { id, placeholder, value: format(object[key]), oninput: () => { object[key] = parse(input.value); onchange?.(); touch(); } };
  const listId = options && `${id}-list`;
  const input = rows ? h('textarea', { ...props, rows }) : h('input', { ...props, type, list: listId });
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, options && h('datalist', { id: listId }, options.map((o) => h('option', { value: o }))), hint && h('small', {}, hint));
}
const lines = { parse: (v) => v.split('\n').map((l) => l.trim()).filter(Boolean), format: (v) => (v || []).join('\n') };
const commas = { parse: (v) => v.split(',').map((l) => l.trim()).filter(Boolean), format: (v) => (v || []).join(', ') };
const pairs = {
  parse: (v) => v.split('\n').filter((l) => l.includes(':')).map((l) => ({ label: l.slice(0, l.indexOf(':')).trim(), value: l.slice(l.indexOf(':') + 1).trim() })).filter((f) => f.label && f.value),
  format: (v) => (v || []).map((f) => `${f.label}: ${f.value}`).join('\n'),
};
const check = (label, checked, onchange, hint) => {
  const input = h('input', { type: 'checkbox', checked, onchange: () => { onchange(input.checked); touch(); } });
  return h('label', { class: 'check' }, input, h('span', {}, label, hint && h('small', {}, hint)));
};

/* ---------- Work editor ---------- */

function renderEditor(main) {
  const project = view.project;
  const game = isGame(project);
  const others = state.portfolio.projects.filter((p) => isGame(p) && p !== project);
  const files = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*,.mov,.mkv', hidden: true, onchange: () => { addFiles(project, pickedFiles(files).map((f) => f.file)); files.value = ''; renderMedia(); } });
  const link = h('input', { type: 'url', id: 'media-link', placeholder: 'Link do YouTube ou Sketchfab', 'aria-label': 'Link do YouTube ou Sketchfab', onkeydown: (e) => { if (e.key === 'Enter') addLink(); } });
  const addLink = async () => {
    const url = link.value.trim();
    const type = youtubeId(url) ? 'youtube' : sketchfabId(url) ? 'sketchfab' : '';
    if (!type) return toast('Esse link não parece ser do YouTube nem de um modelo do Sketchfab.', { error: true });
    const item = { type, url };
    project.media.push(item);
    link.value = '';
    if (!project.cover && type === 'youtube') await setCover(project, item);
    touch();
    renderMedia();
  };
  const layout = h('select', { id: 'layout', onchange: () => { project.layout = layout.value; touch(); } },
    h('option', { value: '' }, game ? 'Automático (carrossel)' : 'Automático (uma abaixo da outra)'), h('option', { value: 'carousel' }, 'Carrossel'), h('option', { value: 'stack' }, 'Uma abaixo da outra'));
  layout.value = project.layout || '';
  const gameSelect = h('select', { id: 'game', onchange: () => { project.gameId = gameSelect.value; touch(); } }, h('option', { value: '' }, 'Nenhum'), others.map((g) => h('option', { value: g.id }, g.title || 'Sem título')));
  gameSelect.value = project.gameId || '';

  const form = h('div', { class: 'form' },
    h('div', { class: 'tools' }, button('Voltar', () => go('work')), button('Excluir', () => removeProjects([project]), 'danger')),
    field(project, 'title', game ? 'Nome do jogo' : 'Título', { onchange: () => rename(project) }),
    h('fieldset', {}, h('legend', {}, 'Categoria principal'), h('div', { class: 'chips' }, state.settings.categories.map((c) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: 'category', checked: project.categories?.includes(c.id), onchange: () => { project.categories = [c.id]; touch(); } }), c.name)))),
    h('section', { class: 'drop', id: 'media-drop' }, h('strong', {}, 'Arraste imagens e vídeos, ou cole com Ctrl+V'),
      h('div', {}, button('Escolher arquivos', () => files.click()), files), h('div', { class: 'join' }, link, button('Adicionar link', addLink))),
    h('div', { id: 'media' }),
    game && field(project, 'role', 'Seu cargo', { placeholder: 'Lead developer', options: ['Owner', 'Lead developer', 'Scripter', 'Builder', '3D modeler', 'Animator', 'VFX artist', 'Game designer'] }),
    game && field(project, 'responsibilities', 'O que você fez', { rows: 5, hint: 'Um item por linha.', placeholder: 'Combat system\nMap building', ...lines }),
    game && field(project, 'link', 'Link do jogo no Roblox', { type: 'url', placeholder: 'https://www.roblox.com/games/…' }),
    field(project, 'summary', 'Resumo', { hint: 'Uma frase, aparece embaixo do título.' }),
    field(project, 'description', 'Descrição', { rows: 6, hint: 'Linhas que começam com "- " viram lista.' }),
    game && h('div', { class: 'pair' }, field(project, 'status', 'Situação', { options: ['Released', 'In development', 'Beta', 'Discontinued'] }), field(project, 'genre', 'Gênero', { placeholder: 'Simulator' })),
    h('div', { class: 'pair' }, field(project, 'period', 'Data ou período', { placeholder: '2026' }), game ? field(project, 'team', 'Equipe ou estúdio') : field(project, 'tools', 'Ferramentas', { placeholder: 'Blender, Roblox Studio' })),
    field(project, 'facts', 'Outras informações', { rows: 3, hint: 'Uma por linha, no formato "Nome: valor".', placeholder: game ? 'Visits: 1.2M' : 'Triangles: 3,400', ...pairs }),
    field(project, 'tags', 'O que inclui', { placeholder: 'VFX, Animation, Scripting', hint: 'Separe por vírgula. Use para as outras áreas do trabalho: aparecem na página dele e na busca, sem repetir em outra categoria.', ...commas }),
    !game && field(project, 'link', 'Link externo', { type: 'url', placeholder: 'https://…' }),
    field(project, 'linkLabel', 'Texto do botão do link', { placeholder: game ? 'Play on Roblox' : 'View project' }),
    !game && others.length > 0 && h('div', { class: 'field' }, h('label', { for: 'game' }, 'Feito para qual jogo'), gameSelect),
    h('div', { class: 'field' }, h('label', { for: 'layout' }, 'Como mostrar as mídias'), layout),
    check('Destaque', project.featured, (on) => { project.featured = on; }, 'Aparece maior e no começo do site.'),
    check('Rascunho', project.draft, (on) => { if (on) project.draft = true; else delete project.draft; }, 'Fica só neste navegador. Nada dele vai para o site nem para o GitHub.'));

  main.classList.add('editor');
  main.append(form, previewPane());
  renderMedia();
  updatePreview();
}

function renderMedia() {
  const box = document.getElementById('media');
  if (!box) return;
  const project = view.project;
  const cover = localUrl(project.cover);
  const coverFile = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => enqueue('Capa', async () => {
    project.cover = await keepFile(await makeCover(coverFile.files[0]));
    delete project.coverPosition;
    touch();
    renderMedia();
  }) });
  const image = cover && h('img', { src: cover, alt: 'Capa atual', style: `object-position:${project.coverPosition || '50% 50%'}` });
  const grid = h('ul', { class: 'media' }, project.media.map((item, index) => {
    const url = item.type === 'image' ? localUrl(item.url) : item.type === 'youtube' ? `https://i.ytimg.com/vi/${youtubeId(item.url)}/mqdefault.jpg` : localUrl(item.poster);
    const move = (step) => { project.media.splice(index, 1); project.media.splice(index + step, 0, item); touch(); renderMedia(); };
    const names = { video: 'Vídeo', youtube: 'YouTube', sketchfab: 'Sketchfab 3D' };
    if (item.pending) return h('li', { class: 'waiting' }, h('span', { class: 'thumb' }, 'Preparando…'), h('small', {}, item.pending));
    return h('li', {}, h('span', { class: 'thumb' }, url && h('img', { src: url, alt: '', draggable: 'false' }), names[item.type] && h('em', {}, names[item.type])),
      h('input', { type: 'text', placeholder: 'Legenda (opcional)', 'aria-label': `Legenda da mídia ${index + 1}`, value: item.caption || '', oninput: (e) => { item.caption = e.target.value; touch(); } }),
      item.type === 'video' && check('Tocar em loop, sem som', item.loop, (on) => { if (on) item.loop = true; else delete item.loop; }),
      h('div', { class: 'row' },
        h('button', { type: 'button', 'aria-label': 'Mover para antes', disabled: index === 0, onclick: () => move(-1) }, '←'),
        h('button', { type: 'button', 'aria-label': 'Mover para depois', disabled: index === project.media.length - 1, onclick: () => move(1) }, '→'),
        item.type !== 'sketchfab' && button('Usar de capa', () => enqueue('Capa', async () => { await setCover(project, item); touch(); renderMedia(); })),
        button('Remover', () => { project.media.splice(index, 1); touch(); renderMedia(); toast('Mídia removida.', { action: 'Desfazer', onaction: () => { project.media.splice(index, 0, item); touch(); renderMedia(); } }); })));
  }));
  box.replaceChildren(h('div', { class: 'cover' },
    h('button', { type: 'button', class: 'thumb', title: 'Clique no ponto que deve ficar no centro', disabled: !cover, onclick: (event) => {
      const area = event.currentTarget.getBoundingClientRect();
      const percent = (value) => Math.round(Math.min(1, Math.max(0, value)) * 100);
      project.coverPosition = `${percent((event.clientX - area.left) / area.width)}% ${percent((event.clientY - area.top) / area.height)}%`;
      touch();
      renderMedia();
    } }, image || 'Sem capa'),
    h('div', {}, h('strong', {}, 'Capa'), h('p', {}, 'A primeira mídia vira capa sozinha. Clique na imagem para escolher o ponto que fica no centro.'), button('Enviar outra capa', () => coverFile.click()), coverFile)), grid);
  if (project.media.length > 1) sortable(grid, project.media, () => { touch(); renderMedia(); });
  updatePreview();
}

/* ---------- Live preview ---------- */

function previewPane() {
  const frame = h('iframe', { id: 'preview', title: 'Prévia da página' });
  const size = (mobile) => { view.mobile = mobile; fitPreview(); };
  return h('aside', { class: 'preview' }, h('div', { class: 'tools' }, h('strong', {}, 'Prévia'), button('Computador', () => size(false)), button('Celular', () => size(true))), h('div', { class: 'frame' }, frame));
}

function fitPreview() {
  const frame = document.getElementById('preview');
  if (!frame) return;
  const { clientWidth, clientHeight } = frame.parentElement;
  const width = view.mobile ? 390 : 1280;
  const scale = Math.min(1, clientWidth / width);
  frame.style.cssText = `width:${width}px;height:${clientHeight / scale}px;transform:scale(${scale});margin-left:${Math.max(0, (clientWidth - width * scale) / 2)}px`;
}
addEventListener('resize', fitPreview);

let previewTimer;
function updatePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    const frame = document.getElementById('preview');
    if (!frame) return;
    fitPreview();
    const clean = cleanState();
    let html = view.project ? renderProject(cleanProject(view.project), clean.portfolio, clean.settings) : renderHome(clean.portfolio, clean.settings);
    for (const [path, url] of localUrls) html = html.replaceAll(`"/${path}"`, `"${url}"`);
    const top = frame.contentWindow?.scrollY || 0;
    frame.addEventListener('load', () => frame.contentWindow.scrollTo({ top, behavior: 'instant' }), { once: true });
    frame.srcdoc = html;
  }, 150);
}

/* ---------- Categories and settings ---------- */

function renderCategories(main) {
  const { categories } = state.settings;
  const name = h('input', { id: 'new-category', placeholder: 'UI Design' });
  const add = () => {
    const id = slugify(name.value);
    if (!id || RESERVED_PATHS.includes(id) || categories.some((c) => c.id === id)) return toast('Escolha um nome diferente.', { error: true });
    categories.push({ id, name: name.value.trim(), description: '' });
    touch();
    go('categories');
  };
  const items = h('ul', { class: 'rows' }, categories.map((c) => {
    const count = state.portfolio.projects.filter((p) => p.categories?.includes(c.id)).length;
    return h('li', {}, field(c, 'name', 'Nome'), field(c, 'description', 'Descrição'), h('small', {}, `${count} ${count === 1 ? 'trabalho' : 'trabalhos'}`),
      button('Excluir', async () => {
        if (count && !await dialog(`Excluir ${c.name}`, h('p', {}, `Os ${count} trabalhos continuam existindo, só saem desta categoria.`), [{ label: 'Excluir categoria', value: true, kind: 'danger' }, { label: 'Cancelar', value: false }])) return;
        categories.splice(categories.indexOf(c), 1);
        for (const p of state.portfolio.projects) p.categories = p.categories?.filter((id) => id !== c.id);
        touch();
        go('categories');
      }, 'danger'));
  }));
  main.append(h('div', { class: 'form' }, h('h1', {}, 'Categorias'), h('p', {}, 'Arraste para mudar a ordem no site. Uma categoria só aparece para os visitantes quando tem pelo menos um trabalho publicado.'), items,
    h('div', { class: 'join' }, name, button('Criar categoria', add, 'primary'))));
  name.setAttribute('aria-label', 'Nome da nova categoria');
  sortable(items, categories, () => { touch(); go('categories'); });
}

function imageField(key, label, hint, width) {
  const { settings } = state;
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => enqueue(label, async () => {
    settings[key] = await keepFile(await processImage(file.files[0], { maxWidth: width }));
    touch();
    go('site');
  }) });
  const url = localUrl(settings[key]);
  return h('div', { class: 'cover' }, h('span', { class: 'thumb' }, url ? h('img', { src: url, alt: '' }) : 'Nenhuma'),
    h('div', {}, h('strong', {}, label), h('p', {}, hint), button('Trocar', () => file.click()), url && key !== 'avatar' && button('Remover', () => { settings[key] = ''; touch(); go('site'); }), file));
}

function renderSettings(main) {
  const { settings } = state;
  const theme = h('select', { id: 'theme', onchange: () => { settings.theme = theme.value; touch(); } }, h('option', { value: 'dark' }, 'Escuro'), h('option', { value: 'light' }, 'Claro'));
  theme.value = settings.theme;
  const socials = h('ul', { class: 'rows' }, settings.socials.map((s) => h('li', {}, field(s, 'label', 'Nome'), field(s, 'url', 'Link', { type: 'url' }), button('Remover', () => { settings.socials.splice(settings.socials.indexOf(s), 1); touch(); go('site'); }, 'danger'))));
  main.classList.add('editor');
  main.append(h('div', { class: 'form' }, h('h1', {}, 'Perfil e aparência'),
    imageField('avatar', 'Foto', 'Aparece no topo do site.', 1254), imageField('heroImage', 'Imagem do banner', 'Opcional. Sem ela, o banner usa a sua foto.', 1920),
    field(settings, 'name', 'Nome'), field(settings, 'role', 'O que você é', { placeholder: 'Roblox creator' }), field(settings, 'intro', 'Apresentação', { rows: 2 }),
    h('div', { class: 'pair' }, field(settings, 'accent', 'Cor de destaque', { type: 'color' }), h('div', { class: 'field' }, h('label', { for: 'theme' }, 'Tema'), theme)),
    field(settings, 'discord', 'Usuário do Discord'), field(settings, 'contactText', 'Texto do contato'),
    field(settings, 'services', 'Serviços', { rows: 6, hint: 'Um por linha.', ...lines }), field(settings, 'payments', 'Formas de pagamento', { rows: 3, hint: 'Uma por linha.', ...lines }),
    h('h2', {}, 'Redes sociais'), socials, button('Adicionar rede', () => { settings.socials.push({ label: '', url: '' }); go('site'); }),
    h('h2', {}, 'Proteção das imagens'), check('Colocar marca d\'água nas próximas imagens', settings.watermark.on, (on) => { settings.watermark.on = on; }, 'Vale para o que você enviar a partir de agora. Não muda as que já estão no site.'),
    field(settings.watermark, 'text', 'Texto da marca d\'água')), previewPane());
  sortable(socials, settings.socials, () => { touch(); go('site'); });
  updatePreview();
}

function renderHelp(main) {
  const item = (title, ...text) => [h('h2', {}, title), ...text.map((t) => h('p', {}, t))];
  main.append(h('div', { class: 'form help' }, h('h1', {}, 'Ajuda'),
    item('Subir muita coisa de uma vez', 'No PC, monte pastas assim: 3D Models / Dragon Sword / imagens. Arraste a pasta 3D Models inteira para a tela Trabalhos. Cada pasta de dentro vira um trabalho, com título e categoria preenchidos.', 'Você pode fechar a aba no meio: o que já foi preparado fica salvo neste navegador.'),
    item('Publicar', 'Nada aparece no site até você clicar em Publicar. Junte quantas mudanças quiser e publique uma vez. O site atualiza em cerca de 1 minuto, e o painel avisa quando estiver no ar.'),
    item('Vídeos', 'Clipes curtos podem ser enviados direto: o painel comprime em até 1080p. Vídeos longos vão melhor pelo YouTube (pode ser não listado), colando o link.', 'Use o Chrome ou o Edge no computador para converter vídeos.'),
    item('Rascunhos', 'Ficam só neste navegador. Se você limpar os dados do navegador, eles somem.'),
    item('O que é público', 'O site e o repositório são públicos: qualquer pessoa pode ver e baixar o que foi publicado, mas só quem tem a sua chave consegue alterar. Nunca envie arquivos .rbxl, .blend ou .fbx originais para o repositório.', 'Excluir um trabalho tira ele do site, mas versões antigas continuam no histórico do GitHub.'),
    item('Segurança', 'Se achar que alguém viu a sua chave, apague ela no GitHub em Settings, Developer settings, Personal access tokens. Ela para de funcionar na hora.'),
    button('Descartar alterações não publicadas', async () => {
      if (!await dialog('Descartar alterações', h('p', {}, 'Tudo volta a ficar igual ao site. Seus rascunhos são mantidos.'), [{ label: 'Descartar', value: true, kind: 'danger' }, { label: 'Cancelar', value: false }])) return;
      const { base } = state;
      const taken = new Set(base.portfolio.projects.map((p) => p.id));
      state = { portfolio: { projects: [...clone(base.portfolio.projects), ...state.portfolio.projects.filter((p) => p.draft && !taken.has(p.id))] }, settings: clone(base.settings), base };
      touch();
      go('work');
    }, 'danger'),
    button('Remover a chave deste computador', () => { store.forgetKey(); logout(); }, 'danger')));
}

/* ---------- Global input ---------- */

const hasFiles = (event) => event.dataTransfer?.types.includes('Files');
addEventListener('dragover', (event) => { if (hasFiles(event)) { event.preventDefault(); document.body.classList.toggle('dropping', Boolean(state)); } });
addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', async (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  document.body.classList.remove('dropping');
  if (!state || document.querySelector('dialog')) return;
  const found = await droppedFiles(event.dataTransfer);
  if (view.project) {
    addFiles(view.project, found.map((f) => f.file));
    renderMedia();
  } else if (view.screen === 'work') importFiles(found);
});
addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files || [])];
  if (!files.length || !view.project || document.querySelector('dialog')) return;
  event.preventDefault();
  addFiles(view.project, files);
  renderMedia();
});
addEventListener('beforeunload', (event) => { if (queue.total) event.preventDefault(); });

/* ---------- Boot ---------- */

async function boot() {
  // Never run inside another site's frame.
  if (window.top !== window.self) return void app.replaceChildren();
  const token = store.session.get();
  if (token) {
    try {
      return await start(token);
    } catch (error) {
      store.session.clear();
      toast(error.message, { error: true });
    }
  }
  if (store.hasVault()) unlockScreen();
  else connectScreen();
}
boot();

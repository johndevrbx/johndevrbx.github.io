// Small DOM helpers shared by the Studio screens.

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'checked') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export const button = (label, onclick, kind = '') => h('button', { type: 'button', class: kind, onclick }, label);

// Shows a dialog and resolves with the chosen action's value (null when dismissed).
export function dialog(title, content, actions) {
  return new Promise((resolve) => {
    let result = null;
    const box = h('dialog', { 'aria-label': title, onclose: () => { box.remove(); resolve(result); } },
      h('h2', {}, title), content,
      h('div', { class: 'actions' }, actions.map(({ label, value, kind }) => button(label, () => {
        result = typeof value === 'function' ? value() : value;
        box.close();
      }, kind))));
    document.body.append(box);
    box.showModal();
  });
}

export function toast(message, { action, onaction, error } = {}) {
  let stack = document.querySelector('.toasts');
  if (!stack) document.body.append(stack = h('div', { class: 'toasts', role: 'status' }));
  const item = h('div', { class: error ? 'toast error' : 'toast' }, h('span', {}, message),
    action && button(action, () => { item.remove(); onaction(); }),
    button('Fechar', () => item.remove()));
  stack.append(item);
  if (!error) setTimeout(() => item.remove(), 8000);
}

// Drag to reorder. Children of `container` must match `items` one to one.
export function sortable(container, items, onchange) {
  let from = -1;
  [...container.children].forEach((child, index) => {
    child.draggable = true;
    child.addEventListener('dragstart', (event) => {
      if (event.target.closest('input, textarea')) return event.preventDefault();
      from = index;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', '');
      child.classList.add('dragging');
    });
    child.addEventListener('dragend', () => { from = -1; child.classList.remove('dragging'); });
    child.addEventListener('dragover', (event) => {
      if (from < 0) return;
      event.preventDefault();
      child.classList.add('over');
    });
    child.addEventListener('dragleave', () => child.classList.remove('over'));
    child.addEventListener('drop', (event) => {
      if (from < 0 || from === index) return;
      event.preventDefault();
      const target = items[index];
      const [moved] = items.splice(from, 1);
      items.splice(items.indexOf(target) + (from < index ? 1 : 0), 0, moved);
      onchange();
    });
  });
}

// Every media file in a drop, with the folders it came from.
export async function droppedFiles(dataTransfer) {
  const entries = [...dataTransfer.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.() || i.getAsFile());
  const found = [];
  async function walk(entry, folders) {
    if (entry instanceof File) return found.push({ file: entry, folders });
    if (entry.isFile) return found.push({ file: await new Promise((ok, no) => entry.file(ok, no)), folders });
    const reader = entry.createReader();
    // readEntries answers in batches of up to 100 until it returns none.
    for (;;) {
      const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) break;
      for (const child of batch) await walk(child, [...folders, entry.name]);
    }
  }
  for (const entry of entries) if (entry) await walk(entry, []);
  return byName(found);
}

export const pickedFiles = (input) => byName([...input.files].map((file) => ({ file, folders: (file.webkitRelativePath || '').split('/').slice(0, -1) })));

const byName = (files) => files.sort((a, b) => [...a.folders, a.file.name].join('/').localeCompare([...b.folders, b.file.name].join('/'), undefined, { numeric: true }));

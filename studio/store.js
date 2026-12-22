// Browser-side storage: work in progress and unpublished files (IndexedDB),
// plus the GitHub key, which is only ever saved encrypted with the owner's password.

const open = new Promise((resolve, reject) => {
  const request = indexedDB.open('studio', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('state');
    request.result.createObjectStore('files');
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function run(store, mode, action) {
  const transaction = (await open).transaction(store, mode);
  const request = action(transaction.objectStore(store));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

export const readState = () => run('state', 'readonly', (s) => s.get('current'));
export const writeState = (value) => run('state', 'readwrite', (s) => s.put(value, 'current'));
export const readFile = (path) => run('files', 'readonly', (s) => s.get(path));
export const writeFile = (path, blob) => run('files', 'readwrite', (s) => s.put(blob, path));
export const deleteFile = (path) => run('files', 'readwrite', (s) => s.delete(path));
export const listFiles = () => run('files', 'readonly', (s) => s.getAllKeys());

const VAULT = 'studio-key';
const SESSION = 'studio-session';
const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const text = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export const hasVault = () => Boolean(localStorage.getItem(VAULT));

export async function lockToken(token, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(password, salt), new TextEncoder().encode(token));
  localStorage.setItem(VAULT, JSON.stringify({ salt: text(salt), iv: text(iv), data: text(data) }));
}

// Throws when the password is wrong.
export async function unlockToken(password) {
  const { salt, iv, data } = JSON.parse(localStorage.getItem(VAULT));
  const token = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, await deriveKey(password, bytes(salt)), bytes(data));
  return new TextDecoder().decode(token);
}

// The open key lives only in this tab and disappears when the tab closes.
export const session = {
  get: () => sessionStorage.getItem(SESSION),
  set: (token) => sessionStorage.setItem(SESSION, token),
  clear: () => sessionStorage.removeItem(SESSION),
};
export const forgetKey = () => localStorage.removeItem(VAULT);

// Minimal GitHub REST client: reads the repository and publishes any number of
// files as a single commit, so one publish means one deploy.
import { COMMIT_AUTHOR, REPO } from './config.js';

const API = `https://api.github.com/repos/${REPO.owner}/${REPO.name}`;
const CONTENT = ['content/portfolio.json', 'content/settings.json'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// The id Git gives to a file's content; lets us skip files that did not change.
async function gitSha(text) {
  const { size } = new Blob([text]);
  const digest = await crypto.subtle.digest('SHA-1', await new Blob([`blob ${size}\0`, text]).arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class GitHub {
  #token;

  constructor(token) {
    this.#token = token;
  }

  async #request(path, { method = 'GET', body, raw = false } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await fetch(API + path, {
          method,
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          headers: {
            Authorization: `Bearer ${this.#token}`,
            Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          },
          body: body && JSON.stringify(body),
        });
      } catch {
        if (attempt < 3) {
          await sleep(1500 * 2 ** attempt);
          continue;
        }
        throw new GitHubError('Sem conexão com o GitHub. Confira a internet e tente de novo.', 0);
      }
      if (response.ok) return raw ? response.blob() : response.json();
      const message = (await response.json().catch(() => ({}))).message || '';
      const limited = response.status === 429 || (response.status === 403 && /rate limit|abuse/i.test(message));
      if ((limited || response.status >= 500) && attempt < 5) {
        await sleep(Number(response.headers.get('retry-after')) * 1000 || (limited ? 20000 : 1500) * (attempt + 1));
        continue;
      }
      if (response.status === 401) throw new GitHubError('A chave do GitHub é inválida ou expirou. Saia e conecte com uma chave nova.', 401);
      if (response.status === 403 || response.status === 404) throw new GitHubError('A chave não tem permissão neste repositório. Crie outra com acesso a ele e "Contents: Read and write".', response.status);
      throw new GitHubError(`O GitHub respondeu com erro ${response.status}. ${message}`, response.status);
    }
  }

  // Reads work on public repositories with any key, so test a real (unattached) write.
  async checkAccess() {
    await this.#request('/git/blobs', { method: 'POST', body: { content: 'studio access check', encoding: 'utf-8' } });
  }

  async #snapshot() {
    const ref = await this.#request(`/git/ref/heads/${REPO.branch}`);
    const commit = await this.#request(`/git/commits/${ref.object.sha}`);
    const tree = await this.#request(`/git/trees/${commit.tree.sha}?recursive=1`);
    return {
      commit: ref.object.sha,
      tree: commit.tree.sha,
      files: new Map(tree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha])),
    };
  }

  readBlob(sha) {
    return this.#request(`/git/blobs/${sha}`, { raw: true });
  }

  async loadContent() {
    const { files } = await this.#snapshot();
    const [portfolio, settings] = await Promise.all(CONTENT.map(async (n) => JSON.parse(await (await this.readBlob(files.get(n))).text())));
    return { portfolio, settings, version: CONTENT.map((n) => files.get(n)).join(), paths: new Set(files.keys()) };
  }

  /**
   * files: Map path -> text. uploads: Map path -> function returning a Blob.
   * staleFiles(paths): paths to delete. beforeDelete(path, sha): last chance to keep a copy.
   * Returns the new content version.
   * Rejects with status 409 when the content changed elsewhere since baseVersion.
   */
  async publish({ files, uploads, staleFiles, beforeDelete, baseVersion, message, onProgress }) {
    const snapshot = await this.#snapshot();
    const version = CONTENT.map((n) => snapshot.files.get(n)).join();
    if (version !== baseVersion) throw new GitHubError('O site foi alterado em outro lugar desde que este painel abriu.', 409);

    const entries = [];
    const pending = [...uploads].filter(([path]) => !snapshot.files.has(path));
    let done = 0;
    onProgress(0, pending.length);
    const worker = async () => {
      for (let next = pending.shift(); next; next = pending.shift()) {
        const [path, read] = next;
        const { sha } = await this.#request('/git/blobs', { method: 'POST', body: { content: await toBase64(await read()), encoding: 'base64' } });
        entries.push({ path, mode: '100644', type: 'blob', sha });
        done += 1;
        onProgress(done, done + pending.length);
      }
    };
    await Promise.all([worker(), worker(), worker()]);

    for (const [path, content] of files) {
      if ((await gitSha(content)) !== snapshot.files.get(path)) entries.push({ path, mode: '100644', type: 'blob', content });
    }
    for (const path of staleFiles([...snapshot.files.keys()])) {
      await beforeDelete(path, snapshot.files.get(path));
      entries.push({ path, mode: '100644', type: 'blob', sha: null });
    }
    const tree = await this.#request('/git/trees', { method: 'POST', body: { base_tree: snapshot.tree, tree: entries } });
    const author = { ...COMMIT_AUTHOR, date: new Date().toISOString() };
    const commit = await this.#request('/git/commits', { method: 'POST', body: { message, tree: tree.sha, parents: [snapshot.commit], author, committer: author } });
    try {
      await this.#request(`/git/refs/heads/${REPO.branch}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
    } catch (error) {
      if (error.status === 422) throw new GitHubError('O site foi alterado em outro lugar durante a publicação.', 409);
      throw error;
    }
    return (await Promise.all(CONTENT.map((n) => gitSha(files.get(n))))).join();
  }
}

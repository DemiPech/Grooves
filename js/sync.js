/**
 * Synchronisation par un depot GitHub prive. Le depot peut servir a plusieurs apps : chacune
 * n'ecrit que dans son dossier. La fusion se fait groove par groove (voir Store.merge) :
 * deux appareils peuvent donc changer des grooves differents sans se gener.
 */
import { readFile, writeFile } from './bridge.js';
import { decodeLibrary, encodeLibrary } from './store.js';

const CONFIG = 'sync.json'; // contient la cle : exclu des sauvegardes d'Android
const PATH = 'grooves/library.json';
const API = 'https://api.github.com';
const DELAY = 2500; // ms apres un changement : une rafale ne fait qu'un envoi
const RETRIES = 4;

/** `temporary` : pas de reseau ou GitHub indisponible ; inutile d'alerter, on reessaiera. */
export class SyncError extends Error {
  constructor(message, { temporary = false } = {}) {
    super(message);
    this.temporary = temporary;
  }
}

const REFUSED = 'La clé est refusée : elle a peut-être expiré ou été supprimée.';
const MISSING = 'Dépôt introuvable : vérifie son nom, et que la clé y donne accès.';
const READ_ONLY = 'La clé ne permet pas d’écrire : il lui faut « Contents » en « Read and write » sur ce dépôt.';

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const fromBase64 = (data) => new TextDecoder().decode(Uint8Array.from(atob(data.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

/** « proprietaire/nom », ou l'adresse du depot collee telle quelle ; null sinon. */
export function parseRepo(text) {
  const match = text.trim().match(/^(?:https?:\/\/github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return match && `${match[1]}/${match[2]}`;
}

export class Sync {
  /** `applied` : appele quand des grooves viennent d'un autre appareil. */
  constructor(store, { request = (...args) => fetch(...args), delay = DELAY } = {}) {
    this.store = store;
    this.request = request;
    this.delay = delay;
    this.applied = () => {};
    this.changed = () => {}; // etat affiche
    this.error = null;
    this.running = null;
    try {
      this.config = JSON.parse(readFile(CONFIG) || 'null');
    } catch {
      this.config = null;
    }
    store.onCommit = () => this.schedule();
  }

  get enabled() {
    return !!(this.config?.repo && this.config?.token);
  }

  saveConfig(config) {
    this.config = config;
    return writeFile(CONFIG, JSON.stringify(config));
  }

  async call(path, options = {}, config = this.config) {
    let response;
    try {
      response = await this.request(`${API}/repos/${config.repo}${path}`, {
        cache: 'no-store', // sinon le navigateur ressert une reponse d'il y a une minute
        ...options,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${config.token}` },
      });
    } catch {
      throw new SyncError('Pas de connexion.', { temporary: true });
    }
    if (response.status === 401) throw new SyncError(REFUSED);
    const limited = response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0';
    if (response.status >= 500 || response.status === 429 || limited) throw new SyncError('GitHub est indisponible pour le moment.', { temporary: true });
    return response;
  }

  /** Verifie le depot et la cle, synchronise une premiere fois, puis seulement les retient. */
  async connect(repo, token) {
    await this.running?.catch(() => {});
    clearTimeout(this.timer);
    const config = { repo, token };
    const response = await this.call('', {}, config);
    if (!response.ok) throw new SyncError(MISSING);
    if ((await response.json()).private !== true) throw new SyncError('Ce dépôt est public : tout le monde verrait tes grooves. Choisis un dépôt privé.');
    const previous = this.config;
    this.config = config;
    try {
      await this.run();
    } catch (error) {
      this.config = previous;
      this.error = null;
      throw error;
    }
    if (!this.saveConfig(this.config)) throw new SyncError('La clé n’a pas pu être enregistrée sur cet appareil.');
  }

  /** Oublie la cle ; les grooves restent, ici et dans le depot. */
  disconnect() {
    clearTimeout(this.timer);
    this.pending = false;
    this.error = null;
    this.saveConfig(null);
    this.changed();
  }

  schedule() {
    if (!this.enabled) return;
    this.pending = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run().catch(() => {}), this.delay);
  }

  /** Synchronise maintenant. Un appel pendant un echange attend la fin de celui-ci, puis recommence. */
  run() {
    if (!this.enabled) return Promise.resolve();
    clearTimeout(this.timer);
    if (this.running) {
      this.again ??= this.running.catch(() => {}).then(() => ((this.again = null), this.run()));
      return this.again;
    }
    this.pending = false;
    const config = this.config;
    this.running = this.exchange(config)
      .then(
        () => {
          this.error = null;
          if (this.config === config) this.saveConfig(Object.assign(config, { last: Date.now() }));
        },
        (error) => {
          this.pending = true;
          this.error = error instanceof SyncError ? error : new SyncError('La synchronisation a échoué.');
          throw this.error;
        },
      )
      .finally(() => {
        this.running = null;
        this.changed();
      });
    this.changed();
    return this.running;
  }

  async exchange(config) {
    for (let i = 0; i < RETRIES; i++) {
      const remote = await this.pull(config);
      if (this.config !== config) return; // deconnecte entre-temps
      const { ids, ok } = this.store.merge(remote.library);
      if (!ok) throw new SyncError('Échec de l’enregistrement sur cet appareil : mémoire pleine ?');
      if (ids.length) this.applied(ids);
      const text = encodeLibrary(this.store);
      if (text === remote.text) return;
      if (await this.push(config, text, remote.sha)) return;
      // Un autre appareil vient d'ecrire : relire, refusionner.
    }
    throw new SyncError('Un autre appareil synchronise en même temps.', { temporary: true });
  }

  async pull(config) {
    const response = await this.call(`/contents/${PATH}`, {}, config);
    if (response.status === 404) {
      // Fichier pas encore cree, ou depot devenu inaccessible ?
      if (!(await this.call('', {}, config)).ok) throw new SyncError(MISSING);
      return { library: { grooves: [], deleted: {} }, text: null };
    }
    if (!response.ok) throw new SyncError(MISSING);
    const file = await response.json();
    let { content, encoding } = file;
    if (encoding !== 'base64') {
      // Au-dela de 1 Mo, le contenu se demande a part.
      const blob = await this.call(`/git/blobs/${file.sha}`, {}, config);
      if (!blob.ok) throw new SyncError('Le fichier du dépôt n’a pas pu être lu.', { temporary: true });
      ({ content } = await blob.json());
    }
    const text = fromBase64(content);
    // Illisible ou d'une version a venir : surtout ne pas l'ecraser.
    const library = decodeLibrary(text);
    if (library === 'newer') throw new SyncError('Tes grooves viennent d’une version plus récente de l’app : mets celle-ci à jour.');
    if (!library) throw new SyncError(`Le fichier ${PATH} du dépôt est illisible. Rien n’a été modifié.`);
    return { library, text, sha: file.sha };
  }

  /** @returns {Promise<boolean>} faux si le fichier a change depuis la lecture. */
  async push(config, text, sha) {
    const body = JSON.stringify({ message: 'Grooves : synchronisation', content: toBase64(text), sha });
    const response = await this.call(`/contents/${PATH}`, { method: 'PUT', body }, config);
    if (response.ok) return true;
    if (response.status === 409 || response.status === 422) return false;
    throw new SyncError(READ_ONLY);
  }
}

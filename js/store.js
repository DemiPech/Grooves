/** Bibliotheque, brouillon et reglages : gardes en memoire, ecrits dans les fichiers de l'app. */
import { normalize } from './model.js';
import { readFile, writeFile } from './bridge.js';

const LIBRARY = 'library.json';
const DRAFT = 'draft.json';
const SETTINGS = 'settings.json';

/** Dernier changement d'un groove, rangement compris (`updated` ne suit que son contenu). */
const stamp = (g) => Math.max(g.updated ?? 0, g.changed ?? 0);

export class Store {
  constructor() {
    /** Grooves supprimes : id -> instant. Sans cela, un autre appareil les ramenerait. */
    this.deleted = {};
    this.onCommit = () => {}; // la bibliotheque vient de changer sur cet appareil
    /** Vrai si la bibliotheque etait illisible : elle a ete mise de cote, pas ecrasee. */
    this.recovered = false;
    this.grooves = this.loadLibrary();
    this.settings = this.parse(SETTINGS) ?? {};
  }

  parse(name) {
    try {
      return JSON.parse(readFile(name) || 'null');
    } catch {
      return null;
    }
  }

  loadLibrary() {
    const text = readFile(LIBRARY);
    if (!text) return [];
    try {
      const { grooves: list, deleted } = JSON.parse(text);
      this.deleted = readDeleted(deleted);
      const good = list.map(normalize).filter(Boolean);
      if (good.length === list.length) return good;
      this.setAside(text);
      return good;
    } catch {
      this.setAside(text);
      return [];
    }
  }

  setAside(text) {
    this.recovered = true;
    writeFile(`library-illisible-${Date.now()}.json`, text);
  }

  get(id) {
    return this.grooves.find((g) => g.id === id) ?? null;
  }

  /** Applique un changement a la liste ; en cas d'echec d'ecriture, rien ne change. */
  commit(grooves, deleted = this.deleted, { quiet = false } = {}) {
    if (!writeFile(LIBRARY, serialize(grooves, deleted))) return false;
    this.grooves = grooves;
    this.deleted = deleted;
    if (!quiet) this.onCommit();
    return true;
  }

  /** L'instant d'un changement : toujours apres celui qu'il remplace, meme si une horloge avance. */
  after(id) {
    return Math.max(Date.now(), (this.deleted[id] ?? 0) + 1, stamp(this.get(id) ?? {}) + 1);
  }

  save(groove) {
    const now = this.after(groove.id);
    const copy = structuredClone(groove);
    copy.created ??= this.get(copy.id)?.created ?? now;
    copy.updated = now;
    return this.commit([copy, ...this.grooves.filter((g) => g.id !== copy.id)]);
  }

  /** Change un champ de rangement (favori, titre, tags) sans toucher a la date affichee. */
  patch(id, fields) {
    return this.commit(this.grooves.map((g) => (g.id === id ? { ...g, ...fields, changed: this.after(id) } : g)));
  }

  /** @returns {(() => boolean)|null} de quoi annuler la suppression. */
  remove(id) {
    const at = this.grooves.findIndex((g) => g.id === id);
    if (at < 0) return null;
    const groove = this.grooves[at];
    const deleted = { ...this.deleted, [id]: this.after(id) };
    if (!this.commit(this.grooves.filter((g) => g.id !== id), deleted)) return null;
    return () => this.commit([...this.grooves.slice(0, at), { ...groove, changed: this.after(id) }, ...this.grooves.slice(at)]);
  }

  /**
   * Ajoute les grooves d'une sauvegarde. Un groove deja present n'est remplace que
   * par une version plus recente. @returns {{added, updated, skipped}|null}
   */
  importBackup(text) {
    let list;
    try {
      list = JSON.parse(text)?.grooves;
    } catch {
      return null;
    }
    if (!Array.isArray(list)) return null;
    const result = { added: 0, updated: 0, skipped: 0 };
    const merged = new Map(this.grooves.map((g) => [g.id, g]));
    for (const raw of list) {
      const g = normalize(raw);
      const mine = g && merged.get(g.id);
      if (!g || (mine && stamp(mine) >= stamp(g))) {
        result.skipped++;
        continue;
      }
      // Supprime depuis la sauvegarde : le restaurer est un nouveau choix.
      merged.set(g.id, stamp(g) > (this.deleted[g.id] ?? 0) ? g : { ...g, changed: this.after(g.id) });
      result[mine ? 'updated' : 'added']++;
    }
    return this.commit([...merged.values()]) ? result : null;
  }

  /**
   * Fusionne la bibliotheque d'un autre appareil : pour chaque groove, le dernier
   * changement gagne, suppression comprise. Le resultat est le meme dans les deux sens.
   * @returns {{ ids: string[], ok: boolean }} grooves changes ici
   */
  merge({ grooves, deleted }) {
    const graves = { ...this.deleted };
    for (const [id, at] of Object.entries(deleted)) graves[id] = Math.max(at, graves[id] ?? 0);
    const alive = (g) => stamp(g) > (graves[g.id] ?? -1);
    const ids = new Set();
    const merged = new Map(this.grooves.map((g) => [g.id, g]));
    for (const g of grooves) {
      const mine = merged.get(g.id);
      if (!alive(g) || (mine && !beats(g, mine))) continue;
      merged.set(g.id, g);
      ids.add(g.id);
    }
    for (const g of [...merged.values()]) {
      if (alive(g)) continue;
      merged.delete(g.id);
      ids.add(g.id);
    }
    const same = !ids.size && sorted(graves) === sorted(this.deleted);
    return { ids: [...ids], ok: same || this.commit([...merged.values()], graves, { quiet: true }) };
  }

  backup() {
    return serialize(this.grooves);
  }

  loadDraft() {
    const raw = this.parse(DRAFT);
    const groove = normalize(raw?.groove);
    return groove && { groove, base: typeof raw.base === 'string' ? raw.base : '' };
  }

  saveDraft(groove, base) {
    return writeFile(DRAFT, JSON.stringify({ groove, base }));
  }

  saveSettings(fields) {
    Object.assign(this.settings, fields);
    writeFile(SETTINGS, JSON.stringify(this.settings));
  }
}

const VERSION = 1;
const serialize = (grooves, deleted) => JSON.stringify({ app: 'grooves', version: VERSION, grooves, deleted });

const readDeleted = (raw) => Object.fromEntries(Object.entries(raw ?? {}).filter(([, at]) => Number.isFinite(at)));
const sorted = (deleted) => JSON.stringify(Object.entries(deleted).sort(([a], [b]) => (a < b ? -1 : 1)));

/** `a` remplace-t-il `b` ? A egalite d'instant, un ordre fixe : tous les appareils tranchent pareil. */
function beats(a, b) {
  if (stamp(a) !== stamp(b)) return stamp(a) > stamp(b);
  return JSON.stringify(normalize(a)) > JSON.stringify(normalize(b));
}

/** Ecriture unique d'une bibliotheque, quel que soit l'appareil : meme contenu, meme texte. */
export function encodeLibrary({ grooves, deleted }) {
  const list = grooves.map(normalize).sort((a, b) => (a.id < b.id ? -1 : 1));
  const graves = Object.fromEntries(Object.entries(deleted).sort(([a], [b]) => (a < b ? -1 : 1)));
  // Un groove par ligne : l'historique du depot reste lisible.
  return `{"app":"grooves","version":${VERSION},"deleted":${JSON.stringify(graves)},"grooves":[\n${list.map((g) => JSON.stringify(g)).join(',\n')}\n]}\n`;
}

/** @returns {{grooves, deleted}|'newer'|null} null si une partie est illisible. */
export function decodeLibrary(text) {
  try {
    const { app, version, grooves, deleted } = JSON.parse(text);
    if (version > VERSION) return 'newer';
    const list = grooves.map(normalize);
    if (app !== 'grooves' || !list.every(Boolean)) return null;
    return { grooves: list, deleted: readDeleted(deleted) };
  } catch {
    return null;
  }
}

/** Empreinte du contenu musical et du titre : sert a savoir s'il reste a enregistrer. */
export function contentKey(g) {
  const { title, author, comments, tags, tempo, swing, beats, unit, div, lanes, measures } = g;
  return JSON.stringify([title, author, comments, tags, tempo, swing, beats, unit, div, [...lanes].sort(), measures]);
}

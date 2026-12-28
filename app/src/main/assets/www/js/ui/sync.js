/** Reglage et etat de la synchronisation (menu de "Mes grooves"). */
import { contentKey } from '../store.js';
import { Sync, parseRepo } from '../sync.js';
import { $, h, openSheet, toast } from './dom.js';
import { renderLibrary } from './library.js';
import { session, store } from './session.js';

const STALE = 60_000; // au retour sur l'app, ne pas relire avant ce delai
export const NEW_KEY =
  'https://github.com/settings/personal-access-tokens/new?name=Synchro+de+mes+apps&description=Grooves&contents=write';

export const sync = new Sync(store);

function when(time) {
  const date = new Date(time);
  const hour = date.toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? `à ${hour}` : `le ${date.toLocaleDateString('fr')} à ${hour}`;
}

export function syncStatus() {
  if (!sync.enabled) return 'Retrouver les mêmes grooves sur téléphone et ordinateur';
  if (sync.running) return 'Synchronisation en cours…';
  if (sync.error) return sync.error.message;
  return sync.config.last ? `À jour ${when(sync.config.last)}` : 'Pas encore synchronisé';
}

/** Des grooves viennent d'arriver : l'ecran suit, sans toucher a un travail en cours. */
sync.applied = (ids) => {
  const { groove, base, measure } = session;
  if (ids.includes(groove.id)) {
    const fresh = store.get(groove.id);
    if (!fresh) {
      session.base = ''; // supprime ailleurs : il redevient un groove a enregistrer
      session.flushDraft();
    } else if (base && !session.dirty()) {
      if (contentKey(fresh) !== base) {
        session.open(fresh, { saved: true });
        session.measure = Math.min(measure, fresh.measures.length - 1);
      } else groove.fav = fresh.fav;
    }
  }
  if (!$('#library').hidden) renderLibrary();
  session.notify();
};
sync.changed = () => {
  if ($('#sync-status')) $('#sync-status').textContent = syncStatus();
};

function connectSheet() {
  const repo = h('input', { id: 'sync-repo', type: 'text', placeholder: 'compte/app-data', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const token = h('input', { id: 'sync-token', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off' });
  const submit = h('button', { class: 'primary', type: 'submit', id: 'sync-connect' }, 'Connecter');
  const problem = h('p', { class: 'hint problem', id: 'sync-problem', role: 'alert' });
  const connect = async (event) => {
    event.preventDefault();
    const name = parseRepo(repo.value);
    if (!name) return (problem.textContent = 'Écris le dépôt sous la forme compte/nom.');
    if (!token.value.trim()) return (problem.textContent = 'Colle la clé d’accès.');
    problem.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Connexion…';
    try {
      await sync.connect(name, token.value.trim());
      toast('Synchronisation activée');
      if (submit.isConnected) syncSheet();
    } catch (error) {
      problem.textContent = error.message;
      submit.disabled = false;
      submit.textContent = 'Connecter';
    }
  };
  openSheet('Synchronisation', [
    h('form', { class: 'form', onsubmit: connect },
      h('p', { class: 'hint' }, 'Tes grooves sont gardés dans un dépôt GitHub privé, à toi. Connecte chaque appareil au même dépôt.'),
      h('label', {}, 'Dépôt privé', repo),
      h('label', {}, 'Clé d’accès', token),
      h('p', { class: 'hint' },
        h('a', { href: NEW_KEY, target: '_blank', rel: 'noopener', id: 'sync-new-key' }, 'Créer une clé sur GitHub'),
        ' : choisis « Only select repositories » et ce seul dépôt. Elle reste sur cet appareil.'),
      problem,
      submit),
  ]);
}

export function syncSheet() {
  if (!sync.enabled) return connectSheet();
  openSheet('Synchronisation', [
    h('div', { class: 'row' }, h('span', {}, sync.config.repo, h('small', { id: 'sync-status' }, syncStatus()))),
    h('div', { class: 'actions' },
      h('button', { class: 'pill', id: 'sync-off', onclick: () => (sync.disconnect(), connectSheet(), toast('Synchronisation arrêtée. Tes grooves restent sur cet appareil.')) }, 'Déconnecter'),
      h('button', { class: 'pill main', id: 'sync-now', onclick: () => sync.run().catch(() => {}) }, 'Synchroniser')),
    h('p', { class: 'hint' }, 'Se fait aussi tout seul, à l’ouverture et après chaque enregistrement. Si un groove a changé sur deux appareils, la version la plus récente est gardée.'),
  ]);
}

export function setupSync() {
  const quietly = () => sync.run().catch(() => {});
  sync.run().catch((error) => {
    if (!error.temporary) toast(`Synchronisation : ${error.message}`);
  });
  window.addEventListener('online', quietly);
  document.addEventListener('visibilitychange', () => {
    // En partant, envoyer ce qui attend ; en revenant, prendre ce qui a change ailleurs.
    if (document.visibilityState === 'hidden' ? sync.pending : Date.now() - (sync.config?.last ?? 0) > STALE) quietly();
  });
}

/** Partager et exporter : lien Groove Scribe, image, PDF, MIDI, sauvegarde. */
import { grooveToUrl } from '../gs-url.js';
import { RATE, renderLoop } from '../loop.js';
import { grooveToMidi } from '../midi.js';
import { loopToMp3 } from '../mp3.js';
import { engrave } from '../notation.js';
import * as bridge from '../bridge.js';
import { $, openMenu, toast } from './dom.js';

const fileName = (g, ext, detail = '') => `${(g.title || 'groove').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 60) || 'groove'}${detail}.${ext}`;

async function toPng(g) {
  const SCALE = 2;
  const MARGIN = 24;
  const { svg, width, height } = engrave(g, { width: 760, title: true });
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace('fill="currentColor"', 'fill="#111"'))}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = (width + MARGIN * 2) * SCALE;
  canvas.height = (height + MARGIN * 2) * SCALE;
  const draw = canvas.getContext('2d');
  draw.fillStyle = '#fff';
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, MARGIN * SCALE, MARGIN * SCALE, width * SCALE, height * SCALE);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

let mixing = false;
async function saveMp3(g, player) {
  if (mixing) return;
  mixing = true;
  toast('Préparation du MP3…');
  try {
    // Une copie : le groove peut etre modifie pendant le calcul.
    const copy = structuredClone(g);
    const mp3 = await loopToMp3(await renderLoop(copy, player), RATE);
    bridge.saveDocument(fileName(copy, 'mp3', ` - ${copy.tempo} BPM`), 'audio/mpeg', mp3);
  } catch {
    toast("Le MP3 n'a pas pu être créé");
  } finally {
    mixing = false;
  }
}

export function shareMenu(g, player) {
  const title = g.title || 'Groove';
  openMenu(`Partager « ${title} »`, [
    bridge.canShare() && ['Envoyer le lien', () => bridge.shareText(title, grooveToUrl(g)), { detail: "S'ouvre dans Groove Scribe ou dans cette app" }],
    ['Copier le lien', () => (bridge.copyText(grooveToUrl(g)), toast('Lien copié')), { id: 'share-copy', detail: 'Lien Groove Scribe' }],
    ['Imprimer ou enregistrer en PDF', () => {
      $('#print').innerHTML = engrave(g, { width: 760, title: true }).svg;
      bridge.print(title);
    }, { id: 'share-print' }],
    ['Image de la partition', async () => {
      try {
        bridge.saveDocument(fileName(g, 'png'), 'image/png', await toPng(g));
      } catch {
        toast("L'image n'a pas pu être créée");
      }
    }, { id: 'share-png', detail: 'PNG' }],
    ['MP3 à jouer en boucle', () => saveMp3(g, player), { id: 'share-mp3', detail: 'Sans coupure, avec le kit et les volumes de l’app' }],
    ['MIDI pour Superior Drummer 3', () => bridge.saveDocument(fileName(g, 'mid', ` - ${g.tempo} BPM - SD3`), 'audio/midi', grooveToMidi(g, 'sd3')), { id: 'share-sd3' }],
    ['MIDI standard', () => bridge.saveDocument(fileName(g, 'mid'), 'audio/midi', grooveToMidi(g)), { id: 'share-midi', detail: 'General MIDI, pour les autres logiciels' }],
  ]);
}

export function saveBackup(text) {
  const day = new Date().toLocaleDateString('sv-SE');
  bridge.saveDocument(`grooves-${day}.json`, 'application/json', new TextEncoder().encode(text));
}

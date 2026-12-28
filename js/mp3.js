/**
 * MP3 qui tourne en boucle sans trou.
 *
 * Un MP3 commence et finit toujours par un peu de son en trop : l'encodeur travaille par
 * trames de 1152 echantillons. La trame d'en-tete (`Info`, convention LAME) dit aux lecteurs
 * combien en retirer de chaque cote. Et ce qui est retire n'est pas du silence mais la suite
 * de la boucle : le son est donc deja en regime au premier echantillon garde, sans attaque
 * ramollie ni clic a la jointure.
 */
import { createEncoder } from './vendor/mp3-encoder.js';

const FRAME = 1152;
const ENCODER_DELAY = 576; // retard de LAME
const DECODER_DELAY = 529; // retard de tout decodeur, que les lecteurs ajoutent d'eux-memes
const KBPS = 320;
const DELAY = ENCODER_DELAY + FRAME; // une trame entiere de prelude

let ready;
const encoder = () =>
  (ready ??= fetch(new URL('./vendor/mp3.wasm', import.meta.url))
    .then((response) => response.arrayBuffer())
    .then((wasm) => createEncoder('audio/mpeg', wasm))
    .catch((error) => {
      ready = null;
      throw error;
    }));

function crc16(bytes, crc = 0) {
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

/** Trame d'en-tete : muette, elle porte le nombre de trames et ce qu'il faut couper. */
function infoFrame(audio, size, frames, padding) {
  const tag = new Uint8Array(size);
  const view = new DataView(tag.buffer);
  const text = (at, value) => [...value].forEach((c, i) => (tag[at + i] = c.charCodeAt(0)));
  tag.set(audio.subarray(0, 4));
  text(36, 'Info');
  view.setUint32(40, 0xf); // trames, octets, table et qualite presents
  view.setUint32(44, frames);
  view.setUint32(48, audio.length + size);
  for (let i = 0; i < 100; i++) tag[52 + i] = Math.floor((i * 256) / 100);
  view.setUint32(152, 100);
  text(156, 'LAME3.100');
  tag[165] = 1; // debit constant
  tag[166] = 200; // passe-bas, en centaines de Hz
  tag[176] = 255; // debit : 255 et plus
  tag[177] = DELAY >> 4;
  tag[178] = ((DELAY & 15) << 4) | (padding >> 8);
  tag[179] = padding & 255;
  view.setUint32(184, audio.length + size);
  view.setUint16(188, crc16(audio));
  view.setUint16(190, crc16(tag.subarray(0, 190)));
  return tag;
}

/**
 * @param {Float32Array[]} channels gauche et droite : exactement un tour de boucle
 * @returns {Promise<Uint8Array>}
 */
export async function loopToMp3(channels, rate) {
  const length = channels[0].length;
  const frames = Math.ceil((DELAY + length + DECODER_DELAY) / FRAME);
  const padding = frames * FRAME - DELAY - length;
  // Le prelude est la fin de la boucle, la suite son debut.
  const total = (frames + 3) * FRAME;
  const wrapped = channels.map((channel) => {
    const out = new Float32Array(total);
    for (let i = 0; i < total; i++) out[i] = channel[(((i - FRAME) % length) + length) % length];
    return out;
  });

  const lame = await encoder();
  lame.configure({ sampleRate: rate, channels: 2, bitrate: KBPS, outputSampleRate: rate });
  const size = (144 * KBPS * 1000) / rate; // toutes les trames ont la meme taille a 32 ou 48 kHz
  const audio = new Uint8Array(frames * size);
  let filled = 0;
  const add = (bytes) => {
    const part = bytes.subarray(0, audio.length - filled);
    audio.set(part, filled);
    filled += part.length;
  };
  for (let at = 0; at < total; at += FRAME * 40) add(lame.encode(wrapped.map((channel) => channel.subarray(at, at + FRAME * 40))));
  add(lame.finalize());
  if (filled < audio.length || audio[0] !== 0xff) throw new Error('MP3 incomplet');

  const mp3 = new Uint8Array(size + audio.length);
  mp3.set(infoFrame(audio, size, frames, padding));
  mp3.set(audio, size);
  return mp3;
}

/**
 * Un tour de groove en audio, pret a boucler : ce qui resonne encore a la fin s'entend au
 * debut, comme si la boucle tournait depuis toujours. Memes sons, memes volumes et memes
 * pistes coupees que la lecture dans l'app, sans le metronome.
 */
import { TICKS, measureTicks } from './model.js';
import { Player } from './player.js';
import { notesAt, tickSeconds } from './timing.js';

export const RATE = 48000; // celle des sons du kit : rien n'est reechantillonne
const LEAD = 6; // secondes jouees avant : le plus long son en dure 4
const LOOKAHEAD = 0.006; // retard du limiteur, le meme dans tous les navigateurs
const PEAK = 0.89; // -1 dB

/** Duree exacte d'un tour, en echantillons. */
export const loopLength = (g, rate = RATE) => Math.round(((g.measures.length * measureTicks(g)) / TICKS) * (60 / g.tempo) * rate);

/** @returns {Promise<Float32Array[]>} gauche et droite */
export async function renderLoop(g, player) {
  await player.load();
  const length = loopLength(g);
  const start = LEAD * RATE + Math.round(LOOKAHEAD * RATE);
  const ctx = new OfflineAudioContext(2, start + length, RATE);
  const mix = new Player();
  mix.connect(ctx);
  Object.assign(mix, { sounds: player.sounds, volumes: player.volumes, muted: player.muted });
  // Des tours tous identiques, jusqu'au suivant : les flas du premier temps debordent sur la fin.
  for (let turn = -Math.ceil((LEAD * RATE) / length); turn <= 1; turn++) {
    mix.turns = {};
    let time = LEAD + (turn * length) / RATE;
    g.measures.forEach((_, m) => {
      for (let tick = 0; tick < measureTicks(g); tick++) {
        for (const [lane, char] of notesAt(g, m, tick) ?? []) mix.strike(lane, char, time);
        time += tickSeconds(g, tick);
      }
    });
  }
  const buffer = await ctx.startRendering();
  const channels = [0, 1].map((c) => buffer.getChannelData(c).slice(start, start + length));
  let peak = 0;
  for (const channel of channels) for (const v of channel) peak = Math.max(peak, Math.abs(v));
  if (peak) for (const channel of channels) for (let i = 0; i < length; i++) channel[i] *= PEAK / peak;
  return channels;
}

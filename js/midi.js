/**
 * Export MIDI : un fichier standard (format 0), percussions sur le canal 10. Deux cibles :
 * General MIDI, lisible partout, et Superior Drummer 3.
 */
import { measureTicks } from './model.js';
import { notesAt, tickStretch } from './timing.js';

const PPQ = 480;
const NORMAL = 88;
const ACCENT = 120;

/** piste + frappe -> [[note GM, velocite, decalage en tics MIDI], ...] */
const GM = {
  hh: {
    x: [[42, NORMAL]], X: [[42, ACCENT]], o: [[46, NORMAL]], '+': [[42, NORMAL]], r: [[51, NORMAL]], b: [[53, NORMAL]],
    c: [[49, ACCENT]], s: [[52, NORMAL]], m: [[56, NORMAL]], n: [[77, NORMAL]], N: [[76, ACCENT]],
  },
  t1: { o: [[48, NORMAL]] },
  t2: { o: [[47, NORMAL]] },
  t3: { o: [[45, NORMAL]] },
  t4: { o: [[43, NORMAL]] },
  s: {
    o: [[38, NORMAL]], O: [[38, ACCENT]], g: [[38, 32]], x: [[37, NORMAL]],
    f: [[38, 40, -30], [38, ACCENT]],
    d: [[38, 36, -60], [38, 40, -30], [38, NORMAL]],
    b: [[38, 80], [38, 60, 30], [38, 46, 60], [38, 34, 90]],
  },
  k: { o: [[36, NORMAL + 10]], x: [[44, NORMAL]], X: [[36, NORMAL + 10], [44, NORMAL]] },
};

/**
 * Superior Drummer 3, mapping d'origine : [note, velocite, decalage en millisecondes].
 * Charley accentue sur le bord (22), china en 52. Flas et ras sont joues coup par coup,
 * a vitesse de main quel que soit le tempo : tous les kits n'ont pas les frappes toutes
 * faites. Le clic n'est pas de la batterie : il est laisse de cote.
 */
const SD3 = {
  hh: {
    x: [[42, 86]], X: [[22, 116]], o: [[46, 100]], '+': [[42, 86]], r: [[51, 92]], b: [[53, 104]],
    c: [[49, 118]], s: [[52, 116]], m: [[56, 100]], n: [], N: [],
  },
  t1: { o: [[48, 110]] },
  t2: { o: [[47, 110]] },
  t3: { o: [[45, 110]] },
  t4: { o: [[43, 112]] },
  s: {
    o: [[38, 102]], O: [[38, 123]], g: [[38, 30]], x: [[37, 96]],
    f: [[38, 48, -32], [38, 120]],
    d: [[38, 40, -58], [38, 46, -29], [38, 106]],
    b: [[38, 84], [38, 58, 32], [38, 46, 64], [38, 36, 96]],
  },
  k: { o: [[36, 114]], x: [[44, 84]], X: [[36, 114], [44, 84]] },
};
/** D'un coup a l'autre, la main ne frappe jamais tout a fait pareil. */
const HAND = [0, -5, 2, -3];

function varLength(value) {
  const bytes = [value & 0x7f];
  while ((value >>= 7)) bytes.unshift((value & 0x7f) | 0x80);
  return bytes;
}

const u16 = (v) => [(v >> 8) & 255, v & 255];
const u32 = (v) => [...u16(v >>> 16), ...u16(v & 0xffff)];

/**
 * @param {'gm' | 'sd3'} target
 * @returns {Uint8Array}
 */
export function grooveToMidi(g, target = 'gm') {
  const sd3 = target === 'sd3';
  const total = (g.measures.length * measureTicks(g) * PPQ) / 24;
  const hits = {}; // piste -> frappes deja ecrites
  const events = []; // [instant, ordre, octets]
  let now = 0;
  g.measures.forEach((_, m) => {
    for (let tick = 0; tick < measureTicks(g); tick++) {
      for (const [lane, char] of notesAt(g, m, tick) ?? []) {
        const hand = sd3 ? HAND[(hits[lane] = (hits[lane] ?? -1) + 1) % HAND.length] : 0;
        for (const [note, force, shift = 0] of (sd3 ? SD3 : GM)[lane][char]) {
          const velocity = force + hand;
          let at = Math.round(now + (sd3 ? (shift / 60000) * g.tempo * PPQ : shift));
          // La petite note d'un fla sur le premier temps : a la fin, donc juste avant le tour suivant.
          if (at < 0) at = sd3 ? at + total : 0;
          events.push([at, 1, [0x99, note, velocity]], [Math.min(at + 24, total), 0, [0x89, note, 0]]);
        }
      }
      now += (PPQ / 24) * tickStretch(g, tick);
    }
  });
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const name = [...new TextEncoder().encode(g.title || 'Groove')].slice(0, 120);
  const usPerQuarter = Math.round(60e6 / g.tempo);
  const track = [
    0, 0xff, 0x03, name.length, ...name,
    0, 0xff, 0x51, 3, ...u32(usPerQuarter).slice(1),
    0, 0xff, 0x58, 4, g.beats, Math.log2(g.unit), 24, 8,
  ];
  let last = 0;
  for (const [at, , bytes] of events) {
    track.push(...varLength(at - last), ...bytes);
    last = at;
  }
  track.push(...varLength(Math.max(0, Math.round(now) - last)), 0xff, 0x2f, 0);
  const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
  return new Uint8Array([
    ...ascii('MThd'), ...u32(6), ...u16(0), ...u16(1), ...u16(PPQ),
    ...ascii('MTrk'), ...u32(track.length), ...track,
  ]);
}

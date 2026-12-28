// wasm-media-encoders 0.7.0 (MIT), extrait par esbuild. Voir LICENSE.txt dans ce dossier.
var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

var A = { mimeType: "audio/mpeg", parseParams: function(A3) {
  switch (A3.bitrate) {
    case void 0:
    case 8:
    case 16:
    case 24:
    case 32:
    case 40:
    case 48:
    case 64:
    case 80:
    case 96:
    case 112:
    case 128:
    case 160:
    case 192:
    case 224:
    case 256:
    case 320:
      break;
    default:
      throw Error(`Invalid constant bitrate ${A3.bitrate}`);
  }
  switch (A3.outputSampleRate) {
    case void 0:
    case 8e3:
    case 11025:
    case 12e3:
    case 16e3:
    case 22050:
    case 24e3:
    case 32e3:
    case 44100:
    case 48e3:
      break;
    default:
      throw Error(`Invalid output sample rate ${A3.outputSampleRate}`);
  }
  if (void 0 !== A3.vbrQuality && (A3.vbrQuality < 0 || A3.vbrQuality >= 10)) throw Error(`Invalid VBR quality: ${A3.vbrQuality}`);
  let C2 = new Int32Array(3);
  return C2[0] = A3.bitrate ?? 0, new Float32Array(C2.buffer)[1] = A3.vbrQuality ?? (void 0 !== A3.bitrate ? -1 : 4), C2[2] = A3.outputSampleRate ?? 0, C2;
} };
var C = { mimeType: "audio/ogg", parseParams: function(A3) {
  let C2 = A3.vbrQuality ?? 3, Q2 = void 0 !== A3.oggSerialNo ? Math.min(Math.max(Math.floor(A3.oggSerialNo), -2147483648), 2147483647) : Math.floor(4294967296 * Math.random()) + -2147483648;
  if (C2 < -1 || C2 > 10) throw Error(`Invalid VBR quality ${C2}`);
  let g2 = new Int32Array(2);
  return new Float32Array(g2.buffer)[0] = C2, g2[1] = Q2, g2;
} };
async function Q(A3) {
  let C2 = { wasi_snapshot_preview1: { proc_exit: (A4) => {
    throw Error(`fatal error exit(${A4})`);
  } }, env: { emscripten_notify_memory_growth: () => {
  } } };
  "string" != typeof A3 || WebAssembly.instantiateStreaming || (A3 = "undefined" == typeof fetch ? await (function(A4) {
    let C3 = A4.split(",");
    if (2 !== C3.length || false === /^data:application\/(octet-stream|wasm);base64$/.test(C3[0])) throw Error("Passed non-data URI");
    return Buffer.from(C3[1], "base64");
  })(A3) : await (await fetch(A3)).arrayBuffer());
  let Q2 = await ("string" == typeof A3 ? WebAssembly.instantiateStreaming(fetch(A3), C2) : WebAssembly.instantiate(A3, C2)), g2 = { ...(Q2.instance || Q2).exports, module: Q2.module || A3, getInt32Array(A4, C3) {
    return new Int32Array(this.memory.buffer, A4, C3);
  }, getFloat32Array(A4, C3) {
    return new Float32Array(this.memory.buffer, A4, C3);
  }, getUint8Array(A4, C3) {
    return new Uint8Array(this.memory.buffer, A4, C3);
  }, getString(A4) {
    let C3 = this.getUint8Array(A4), Q3 = C3.indexOf(0);
    return String.fromCharCode(...C3.slice(0, Q3));
  } };
  return g2._initialize(), g2;
}
var g = { [A.mimeType]: A, [C.mimeType]: C };
var D = class A2 {
  constructor(A3, C2, Q2, g2) {
    __publicField(this, "mimeType");
    __publicField(this, "module");
    __publicField(this, "parseParams");
    __publicField(this, "ref");
    __publicField(this, "channelCount");
    this.mimeType = A3, this.module = C2, this.parseParams = Q2;
    let D2 = this.module.version ? this.module.getString(this.module.version()) : "unknown (< 0.7.0)", w2 = this.module.getString(this.module.mime_type()), E = B();
    if (null == g2 || g2(C2.module, D2, w2), E != D2) throw Error(`JS and WASM version mismatch. JS version: ${E} WASM version: ${D2}`);
    if (A3 != w2) throw Error(`Loaded incorrect WASM for MIME type. JS expected ${A3}, WASM is ${w2}`);
  }
  get_pcm(A3) {
    let C2 = this.module.enc_get_pcm(this.ref, A3);
    if (!C2) throw Error("PCM buffer allocation failed");
    let Q2 = this.module.getInt32Array(C2, this.channelCount);
    return Array.from({ length: this.channelCount }, (C3, g2) => this.module.getFloat32Array(Q2[g2], A3));
  }
  get_out_buf(A3) {
    let C2 = this.module.enc_get_out_buf(this.ref);
    return this.module.getUint8Array(C2, A3);
  }
  get_common_params(A3) {
    switch (A3.channels) {
      case 1:
      case 2:
        break;
      default:
        throw Error(`Invalid channel count: ${A3.channels}. ${this.mimeType} supports 1 or 2 channels.`);
    }
    if ("number" != typeof A3.sampleRate) throw Error(`Invalid sample rate: ${A3.sampleRate}`);
    return new Uint32Array([A3.channels, A3.sampleRate]);
  }
  static async create(C2, D2, w2) {
    return new A2(C2, await Q(D2), g[C2].parseParams, w2);
  }
  configure(A3) {
    this.ref && (this.module.enc_free(this.ref), this.ref = 0);
    let C2 = this.get_common_params(A3), Q2 = this.parseParams(A3), g2 = this.module.malloc(C2.byteLength + Q2.byteLength);
    if (!g2) throw Error("Failed to allocate parameter buffer");
    this.module.getInt32Array(g2, C2.length).set(C2), this.module.getInt32Array(g2 + C2.byteLength, Q2.length).set(Q2), this.channelCount = A3.channels;
    try {
      if (this.ref = this.module.enc_init(g2), !this.ref) throw Error("Encoder initialization failed");
    } finally {
      this.module.free(g2);
    }
  }
  encode(A3) {
    if (A3.length !== this.channelCount) throw Error(`encode must be called with channel number (${this.channelCount}) of Float32Arrays`);
    let C2 = this.get_pcm(A3[0].length);
    C2.forEach((C3, Q3) => C3.set(A3[Q3]));
    let Q2 = this.module.enc_encode(this.ref, C2[0].length);
    if (Q2 < 0) throw Error(`Error while encoding: ${Q2}`);
    return this.get_out_buf(Q2);
  }
  finalize() {
    let A3 = this.module.enc_flush(this.ref);
    if (A3 < 0) throw Error(`Error while encoding: ${A3}`);
    return this.get_out_buf(A3);
  }
};
var w = D.create;
var B = function() {
  return "wasm-media-encoders-0.7.0";
};
export {
  w as createEncoder
};

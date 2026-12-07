// Pure-TypeScript runtime for our slip reader (CNN + bidirectional GRU + CTC), no dependencies, so it can run inside a
// Cloudflare Worker. Weights come from lab/pod/export_reader.py (BatchNorm folded). Preprocessing mirrors the Python
// reader (Pillow): threshold light pixels to white, autocontrast, bilinear resize with Pillow's resampling, invert.

export interface Header {
  chars: string; H: number; W: number;
  convs: { w: T; b: T }[];
  gru: Record<"fwd" | "bwd", { weight_ih: T; weight_hh: T; bias_ih: T; bias_hh: T }>;
  out: { w: T; b: T };
}
interface T { name: string; offset: number; shape: number[] }

export interface Gray { width: number; height: number; data: Uint8Array } // 8-bit luminance, row-major

export class Reader {
  private f: Float32Array;
  private h: Header;
  constructor(h: Header, blob: ArrayBuffer) { this.h = h; this.f = new Float32Array(blob); }
  private t(x: T) { const n = x.shape.reduce((a, b) => a * b, 1); return this.f.subarray(x.offset, x.offset + n); }

  // ---------- preprocessing (matches reader_own.py / train_reader.prep) ----------
  static crop(img: Gray, x0: number, y0: number, x1: number, y1: number): Gray {
    const w = x1 - x0, h = y1 - y0, d = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = x0 + x, sy = y0 + y;
      d[y * w + x] = sx >= 0 && sy >= 0 && sx < img.width && sy < img.height ? img.data[sy * img.width + sx] : 0; // Pillow pads crops with 0
    }
    return { width: w, height: h, data: d };
  }
  prep(c: Gray): Float32Array {
    const d = Uint8Array.from(c.data, (v) => (v > 150 ? 255 : v));
    let lo = 255, hi = 0;
    for (const v of d) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi > lo) { const s = 255 / (hi - lo), o = -lo * s; for (let i = 0; i < d.length; i++) d[i] = Math.max(0, Math.min(255, Math.trunc(d[i] * s + o))); }
    const r = resizeBilinear({ width: c.width, height: c.height, data: d }, this.h.W, this.h.H);
    return Float32Array.from(r.data, (v) => 1 - v / 255);
  }

  // ---------- forward ----------
  forward(x: Float32Array): Float32Array { // returns T x n probabilities
    let C = 1, H = this.h.H, W = this.h.W, a = x;
    const pools: [number, number][] = [[2, 2], [2, 2], [2, 1], [4, 1]];
    this.h.convs.forEach((cv, i) => {
      const Co = cv.w.shape[0];
      a = conv3x3relu(a, C, H, W, this.t(cv.w), this.t(cv.b), Co); C = Co;
      const [ph, pw] = pools[i]; a = maxpool(a, C, H, W, ph, pw); H = Math.floor(H / ph); W = Math.floor(W / pw);
    });
    // H == 1: sequence of W steps, each C features
    const Tn = W, seq: Float32Array[] = [];
    for (let t = 0; t < Tn; t++) { const v = new Float32Array(C); for (let c = 0; c < C; c++) v[c] = a[c * W + t]; seq.push(v); }
    const fw = this.gru(seq, "fwd"), bw = this.gru([...seq].reverse(), "bwd").reverse();
    const ow = this.t(this.h.out.w), ob = this.t(this.h.out.b), n = ob.length, hid = fw[0].length;
    const out = new Float32Array(Tn * n);
    for (let t = 0; t < Tn; t++) {
      let mx = -Infinity; const z = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        let s = ob[k];
        for (let j = 0; j < hid; j++) s += ow[k * 2 * hid + j] * fw[t][j] + ow[k * 2 * hid + hid + j] * bw[t][j];
        z[k] = s; if (s > mx) mx = s;
      }
      let sum = 0; for (let k = 0; k < n; k++) { z[k] = Math.exp(z[k] - mx); sum += z[k]; }
      for (let k = 0; k < n; k++) out[t * n + k] = z[k] / sum;
    }
    return out;
  }
  private gru(seq: Float32Array[], dir: "fwd" | "bwd"): Float32Array[] {
    const g = this.h.gru[dir], Wih = this.t(g.weight_ih), Whh = this.t(g.weight_hh), bih = this.t(g.bias_ih), bhh = this.t(g.bias_hh);
    const Hd = g.weight_hh.shape[1], In = g.weight_ih.shape[1];
    let h = new Float32Array(Hd); const outs: Float32Array[] = [];
    const sig = (v: number) => 1 / (1 + Math.exp(-v));
    for (const x of seq) {
      const gi = new Float32Array(3 * Hd), gh = new Float32Array(3 * Hd);
      for (let r = 0; r < 3 * Hd; r++) {
        let s = bih[r]; for (let j = 0; j < In; j++) s += Wih[r * In + j] * x[j]; gi[r] = s;
        let u = bhh[r]; for (let j = 0; j < Hd; j++) u += Whh[r * Hd + j] * h[j]; gh[r] = u;
      }
      const nh = new Float32Array(Hd);
      for (let j = 0; j < Hd; j++) {
        const rr = sig(gi[j] + gh[j]), zz = sig(gi[Hd + j] + gh[Hd + j]);
        const nn = Math.tanh(gi[2 * Hd + j] + rr * gh[2 * Hd + j]);
        nh[j] = (1 - zz) * nn + zz * h[j];
      }
      h = nh; outs.push(nh);
    }
    return outs;
  }

  // ---------- decode ----------
  read(crop: Gray): { text: string; conf: number } {
    const p = this.forward(this.prep(crop)), n = this.h.chars.length + 1, Tn = p.length / n;
    let s = "", prev = -1; const ps: number[] = [];
    for (let t = 0; t < Tn; t++) {
      let best = 0; for (let k = 1; k < n; k++) if (p[t * n + k] > p[t * n + best]) best = k;
      if (best !== prev && best !== n - 1) { s += this.h.chars[best]; ps.push(p[t * n + best]); }
      prev = best;
    }
    return { text: s, conf: ps.length ? (100 * ps.reduce((a, b) => a + b, 0)) / ps.length : -1 };
  }
}

function conv3x3relu(a: Float32Array, C: number, H: number, W: number, w: Float32Array, b: Float32Array, Co: number) {
  const o = new Float32Array(Co * H * W);
  for (let co = 0; co < Co; co++) {
    const base = co * H * W;
    for (let i = 0; i < H * W; i++) o[base + i] = b[co];
    for (let ci = 0; ci < C; ci++) {
      const ab = ci * H * W, wb = (co * C + ci) * 9;
      for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) {
        const wv = w[wb + ky * 3 + kx]; if (wv === 0) continue;
        for (let y = 0; y < H; y++) {
          const sy = y + ky - 1; if (sy < 0 || sy >= H) continue;
          const orow = base + y * W, arow = ab + sy * W;
          const xs = Math.max(0, 1 - kx), xe = Math.min(W, W + 1 - kx);
          for (let x = xs; x < xe; x++) o[orow + x] += wv * a[arow + x + kx - 1];
        }
      }
    }
    for (let i = 0; i < H * W; i++) if (o[base + i] < 0) o[base + i] = 0;
  }
  return o;
}
function maxpool(a: Float32Array, C: number, H: number, W: number, ph: number, pw: number) {
  const Ho = Math.floor(H / ph), Wo = Math.floor(W / pw), o = new Float32Array(C * Ho * Wo);
  for (let c = 0; c < C; c++) for (let y = 0; y < Ho; y++) for (let x = 0; x < Wo; x++) {
    let m = -Infinity;
    for (let dy = 0; dy < ph; dy++) for (let dx = 0; dx < pw; dx++) m = Math.max(m, a[c * H * W + (y * ph + dy) * W + x * pw + dx]);
    o[c * Ho * Wo + y * Wo + x] = m;
  }
  return o;
}

// Pillow-compatible separable resampling (triangle filter, support scaled when downsampling; fixed-point rounding).
function coeffs(inSize: number, outSize: number) {
  const scale = inSize / outSize, fs = Math.max(scale, 1), support = 1 * fs;
  const ks: { start: number; w: number[] }[] = [];
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5); if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5); if (xmax > inSize) xmax = inSize;
    const w: number[] = []; let ww = 0;
    for (let x = xmin; x < xmax; x++) { const t = Math.abs((x - center + 0.5) / fs); const v = t < 1 ? 1 - t : 0; w.push(v); ww += v; }
    ks.push({ start: xmin, w: w.map((v) => (ww ? v / ww : 0)) });
  }
  return ks;
}
const PREC = 22;
function resizeBilinear(img: Gray, W: number, H: number): Gray {
  const kx = coeffs(img.width, W), ky = coeffs(img.height, H);
  const fix = (k: { start: number; w: number[] }) => k.w.map((v) => Math.round(v * (1 << PREC)) | 0);
  const mid = new Uint8Array(W * img.height);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < W; x++) {
    const k = kx[x], wf = fix(k); let ss = 1 << (PREC - 1);
    for (let i = 0; i < wf.length; i++) ss += img.data[y * img.width + k.start + i] * wf[i];
    mid[y * W + x] = Math.max(0, Math.min(255, Math.floor(ss / (1 << PREC))));
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const k = ky[y], wf = fix(k);
    for (let x = 0; x < W; x++) {
      let ss = 1 << (PREC - 1);
      for (let i = 0; i < wf.length; i++) ss += mid[(k.start + i) * W + x] * wf[i];
      out[y * W + x] = Math.max(0, Math.min(255, Math.floor(ss / (1 << PREC))));
    }
  }
  return { width: W, height: H, data: out };
}

// Read a whole slip with the TS runtime: same fields and rules as lab/pod/reader_own.py (count-mode blank-box test).
import { Reader, type Gray } from "./reader.js";

const SKUS = ["refill-19l", "bottle-6l", "case-1_5l", "case-500ml"];
export const NUM_FIELDS = ["total", "cash", "credit", "recovery", "cheque_amt", ...SKUS.map((s) => `qty:${s}`), ...SKUS.map((s) => `empties:${s}`)];
export type Layout = Record<string, [number, number, number, number]>;

export function inkCount(img: Gray, b: [number, number, number, number], pad = 6) {
  const c = Reader.crop(img, b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad);
  let n = 0; for (const v of c.data) if (v < 140) n++; return n;
}
function inkRatioInset(img: Gray, b: [number, number, number, number]) {
  const c = Reader.crop(img, b[0] + 6, b[1] + 6, b[2] - 6, b[3] - 6);
  let n = 0; for (const v of c.data) if (v < 140) n++; return n / c.data.length;
}

export function readSlip(r: Reader, img: Gray, L: Layout, inkMin = 25) {
  const fields: Record<string, unknown> = {}, conf: Record<string, number> = {};
  for (const f of ["slip_no", ...NUM_FIELDS, "cheque_no"]) {
    if (f !== "slip_no" && inkCount(img, L[f]) < inkMin) { fields[f] = f === "cheque_no" ? "" : 0; conf[f] = 99; continue; }
    const b = L[f], { text, conf: c } = r.read(Reader.crop(img, b[0] - 6, b[1] - 6, b[2] + 6, b[3] + 6));
    const d = text.replace(/\D/g, "");
    fields[f] = f === "cheque_no" ? (d ? `CHQ${d}` : null) : f === "slip_no" ? d : d ? Number(d) : null;
    conf[f] = Math.round(c * 10) / 10;
  }
  const s = inkRatioInset(img, L.signature);
  fields.signature = s > 0.01; conf.signature = s > 0.03 || s < 0.003 ? 99 : 50;
  return { fields, conf };
}

import { Reader, type Gray, type Header } from './reader.js';
import { readSlip, type Layout } from './slip.js';

export type { Gray, Header, Layout };
export interface ReaderEnv {
  /** The bundled 1.3 MB model, supplied as a binary module by the Worker. */
  READER_WEIGHTS: ArrayBuffer;
  READER_HEADER: Header;
  AI?: { run(model: string, input: unknown): Promise<unknown> };
}
export interface Image { gray: Gray; encoded?: string }
export interface ReadResult {
  outcome: 'ok' | 'hold';
  fields: Record<string, unknown>;
  conf: Record<string, number>;
  escalated: string[];
  holds: string[];
}

const confidenceFloor = 85;
const apiName = (key: string) => key.replace(/[^A-Za-z0-9_]/g, '_');
const valid = (key: string, value: unknown) => key === 'signature' ? typeof value === 'boolean'
  : key === 'cheque_no' ? typeof value === 'string'
  : key === 'slip_no' ? typeof value === 'string' && /^\d+$/.test(value)
  : typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Read a slip locally; escalate uncertain fields; hold anything still unresolved. */
export async function read(env: ReaderEnv, image: Image, layout: Layout): Promise<ReadResult> {
  const local = readSlip(new Reader(env.READER_HEADER, env.READER_WEIGHTS), image.gray, layout);
  const fields = {...local.fields}, conf = {...local.conf};
  const escalated = Object.keys(fields).filter(key => !valid(key, fields[key]) || conf[key] < confidenceFloor);
  const holds: string[] = [];
  if (escalated.length) {
    if (!env.AI || !image.encoded) holds.push(...escalated.map(key => `person:${key}`));
    else {
      try {
        const requested = Object.fromEntries(escalated.map(key => [apiName(key), {
          type: key === 'signature' ? 'boolean' : 'number', decimals: 0,
          instructions: `Read the ${key} box; an empty box is zero.`
        }]));
        const raw = await env.AI.run('@cf/cloudflare/clairic-flash', {
          model: 'clairic-flash', state: 'Delivery slip: printed form and handwritten numbers. An empty box is zero.',
          images: [image.encoded], fields: requested
        }) as {model?: string; answers?: Record<string,{value: unknown; confidence?: number}>};
        if (raw.model !== 'clairic-flash') throw new Error('model mismatch');
        for (const key of escalated) {
          const answer = raw.answers?.[apiName(key)];
          let value = answer?.value;
          if (value === null) value = key === 'signature' ? false : 0;
          if (key === 'slip_no' && typeof value === 'number') value = String(value);
          if (key === 'cheque_no' && typeof value === 'number') value = value ? `CHQ${value}` : '';
          const score = Math.round((answer?.confidence ?? 0) * 100);
          if (score >= confidenceFloor && valid(key, value)) { fields[key] = value; conf[key] = score; }
          else holds.push(`person:${key}`);
        }
      } catch { holds.push(...escalated.map(key => `person:${key}`)); }
    }
  }
  if (fields.signature === false) holds.push('no_signature');
  return {outcome: holds.length ? 'hold' : 'ok', fields, conf, escalated, holds: [...new Set(holds)]};
}

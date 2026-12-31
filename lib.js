// Reine Funktionen ohne Browser-Zustand, damit sie sich mit Node testen lassen.
export const YEAR = 2027;
export const FIRST = `${YEAR - 1}-12-31`; // Tag 0, der Probelauf
export const LAST = `${YEAR}-12-31`;
export const CLIP_SECONDS = 10;

const pad = (n) => String(n).padStart(2, '0');
const utc = (day) => Date.parse(`${day}T00:00:00Z`);

export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayNumber = (day) => Math.round((utc(day) - utc(FIRST)) / 864e5);
export const inFilm = (day) => day >= FIRST && day <= LAST;

export function daysOfMonth(month) {
  const count = new Date(Date.UTC(YEAR, month, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${YEAR}-${pad(month)}-${pad(i + 1)}`);
}

export function formatLength(seconds) {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function fileName({ day, type, start = 0 }) {
  const ext = type.includes('mp4') ? 'mp4' : type.includes('quicktime') ? 'mov' : 'webm';
  return `${day}${start ? `_ab${start.toFixed(1)}` : ''}.${ext}`;
}

export function parseFileName(name) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:_ab(\d+(?:\.\d+)?))?(?: ?\(\d+\))?\.(mp4|mov|webm|m4v)$/i.exec(name);
  if (!m || !inFilm(m[1]) || Number.isNaN(utc(m[1]))) return null;
  if (new Date(utc(m[1])).toISOString().slice(0, 10) !== m[1]) return null;
  return { day: m[1], start: Number(m[2] || 0) };
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ZIP ohne Kompression: Videos sind schon komprimiert.
export async function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, blob } of files) {
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const n = new TextEncoder().encode(name);
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(8, 0x21, true); // 1.1.1980, das Datum steht im Namen
    common.setUint32(10, crc, true);
    common.setUint32(14, blob.size, true);
    common.setUint32(18, blob.size, true);
    common.setUint16(22, n.length, true);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    parts.push(new Uint8Array([80, 75, 3, 4]), common, n, blob);
    central.push(new Uint8Array([80, 75, 1, 2, 20, 0]), common, tail, n);
    offset += 30 + n.length + blob.size;
    if (offset > 0xffffffff) throw new Error('Dieser Monat ist grösser als 4 GB und passt nicht in eine ZIP-Datei.');
  }
  const size = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

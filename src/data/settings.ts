import type { FileAdapter } from '../platform';

/**
 * Settings, kept in the same file and format as the Kotlin app (an Android DataStore "PreferenceMap"
 * protobuf), so backups carry them both ways. Settings this version doesn't know are kept untouched.
 */

const KINDS = {
  theme: 'string',
  dynamic_color: 'boolean',
  hidden_calendars: 'string',
  finger_drawing: 'boolean',
  calendar_month_view: 'boolean',
  weather_mode: 'string',
  weather_place: 'string',
  weather_fahrenheit: 'boolean',
  user_name: 'string',
  onboarded_v2: 'boolean',
  today_layout: 'string',
  markdown_folder: 'string',
  markdown_synced_at: 'number',
  backup_folder: 'string',
  last_backup_at: 'number',
  onedrive_backup: 'boolean',
} as const;

type Types = { string: string; boolean: boolean; number: number };
export type SettingKey = keyof typeof KINDS;
export type SettingValue<K extends SettingKey> = Types[(typeof KINDS)[K]];

export interface Settings {
  /** Null when the person hasn't chosen yet. */
  get<K extends SettingKey>(key: K): SettingValue<K> | null;
  /** Null goes back to "not chosen". */
  set<K extends SettingKey>(key: K, value: SettingValue<K> | null): Promise<void>;
}

const DIR = 'settings';
const FILE = 'settings.preferences_pb';
const NEW_FILE = `${FILE}.new`;

export async function loadSettings(files: FileAdapter): Promise<Settings> {
  const names = await files.list(DIR);
  // The new file only stands alone if the app stopped between removing the old one and renaming it.
  const name = [FILE, NEW_FILE].find((n) => names.includes(n));
  const values = name ? decodePreferences(await files.read(`${DIR}/${name}`)) : new Map<string, Uint8Array>();
  let saving: Promise<void> = Promise.resolve();

  return {
    get<K extends SettingKey>(key: K) {
      const raw = values.get(key);
      return raw ? (decodeValue(raw, KINDS[key]) as SettingValue<K> | null) : null;
    },
    set(key, value) {
      if (value === null) values.delete(key);
      else values.set(key, encodeValue(value));
      const bytes = encodePreferences(values);
      const save = saving.then(async () => {
        await files.write(`${DIR}/${NEW_FILE}`, bytes);
        await files.move(`${DIR}/${NEW_FILE}`, `${DIR}/${FILE}`);
      });
      saving = save.catch(() => undefined);
      return save;
    },
  };
}

// ---------- Protobuf: map<string, Value> preferences = 1, where Value holds one of
// bool = 1, float = 2, int32 = 3, int64 = 4, string = 5, string set = 6, double = 7, bytes = 8.

const BOOL = 1;
const INT64 = 4;
const STRING = 5;

interface Field {
  number: number;
  varint: bigint;
  bytes: Uint8Array;
}

function* readFields(data: Uint8Array): Generator<Field> {
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      const byte = data[at++];
      if (byte === undefined || shift > 63n) throw new Error('The settings file is damaged.');
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
  };
  while (at < data.length) {
    const tag = Number(varint());
    const wire = tag & 7;
    const field: Field = { number: tag >>> 3, varint: 0n, bytes: new Uint8Array(0) };
    if (wire === 0) field.varint = varint();
    else {
      const length = wire === 1 ? 8 : wire === 5 ? 4 : wire === 2 ? Number(varint()) : Infinity;
      if (at + length > data.length) throw new Error('The settings file is damaged.');
      field.bytes = data.slice(at, at + length);
      at += length;
    }
    yield field;
  }
}

export function decodePreferences(data: Uint8Array): Map<string, Uint8Array> {
  const values = new Map<string, Uint8Array>();
  for (const entry of readFields(data)) {
    if (entry.number !== 1) continue;
    const parts = [...readFields(entry.bytes)];
    const key = parts.find((p) => p.number === 1);
    const value = parts.find((p) => p.number === 2);
    if (key && value) values.set(new TextDecoder().decode(key.bytes), value.bytes);
  }
  return values;
}

export function encodePreferences(values: Map<string, Uint8Array>): Uint8Array {
  return concat(
    [...values].map(([key, value]) => lengthField(1, concat([lengthField(1, new TextEncoder().encode(key)), lengthField(2, value)]))),
  );
}

function decodeValue(raw: Uint8Array, kind: keyof Types): string | boolean | number | null {
  const [field] = readFields(raw);
  if (kind === 'string' && field?.number === STRING) return new TextDecoder().decode(field.bytes);
  if (kind === 'boolean' && field?.number === BOOL) return field.varint !== 0n;
  if (kind === 'number' && field?.number === INT64) return Number(BigInt.asIntN(64, field.varint));
  return null;
}

function encodeValue(value: string | boolean | number): Uint8Array {
  if (typeof value === 'string') return lengthField(STRING, new TextEncoder().encode(value));
  if (typeof value === 'boolean') return concat([encodeVarint(BigInt(BOOL << 3)), encodeVarint(value ? 1n : 0n)]);
  return concat([encodeVarint(BigInt(INT64 << 3)), encodeVarint(BigInt.asUintN(64, BigInt(Math.trunc(value))))]);
}

const lengthField = (number: number, bytes: Uint8Array) =>
  concat([encodeVarint(BigInt((number << 3) | 2)), encodeVarint(BigInt(bytes.length)), bytes]);

function encodeVarint(value: bigint): Uint8Array {
  const out: number[] = [];
  for (; value > 0x7fn; value >>= 7n) out.push(Number(value & 0x7fn) | 0x80);
  return Uint8Array.from([...out, Number(value)]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

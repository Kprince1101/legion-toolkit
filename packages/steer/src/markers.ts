import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type MarkerStatus = 'checked' | 'deferred' | 'started';

export interface Marker {
  status: MarkerStatus;
  at: number;
  original: string;
  head?: string;
}

export interface MarkerKeySource {
  tool_use_id?: string;
  session_id?: string;
  tool_name?: string;
  tool_input?: unknown;
}

const userSuffix = (): string => {
  const uid = process.getuid?.();
  if (uid === undefined) return '';
  return `-${uid}`;
};

export const STATE_DIR = join(tmpdir(), `legion-steer${userSuffix()}`);

const PRIVATE = 0o700;

export const ownStateDir = (): boolean => {
  mkdirSync(STATE_DIR, { recursive: true, mode: PRIVATE });
  const stat = lstatSync(STATE_DIR);
  if (!stat.isDirectory()) return false;
  const uid = process.getuid?.();
  if (uid !== undefined && stat.uid !== uid) return false;
  if ((stat.mode & 0o077) !== 0) chmodSync(STATE_DIR, PRIVATE);
  return true;
};

export const markerKey = (source: MarkerKeySource): string => {
  if (source.tool_use_id !== undefined && source.tool_use_id.length > 0) {
    return source.tool_use_id.replace(/[^A-Za-z0-9_-]/g, '_');
  }
  return createHash('sha256')
    .update(
      JSON.stringify([
        source.session_id ?? '',
        source.tool_name ?? '',
        source.tool_input ?? null,
      ]),
    )
    .digest('hex');
};

const markerPath = (source: MarkerKeySource): string =>
  join(STATE_DIR, `${markerKey(source)}.json`);

export const writeMarker = (
  source: MarkerKeySource,
  marker: Marker,
): boolean => {
  try {
    if (!ownStateDir()) return false;
    writeFileSync(markerPath(source), JSON.stringify(marker), {
      mode: 0o600,
    });
    return true;
  } catch {
    return false;
  }
};

const safeToRead = (path: string): boolean => {
  try {
    return ownStateDir() && existsSync(path) && lstatSync(path).isFile();
  } catch {
    return false;
  }
};

export const takeMarker = (source: MarkerKeySource): Marker | null => {
  const path = markerPath(source);
  if (!safeToRead(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Marker;
  } catch {
    return null;
  } finally {
    rmSync(path, { force: true });
  }
};

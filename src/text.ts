/**
 * Character and token measurement. No policy lives here, only counting.
 *
 * Everything downstream reads these numbers instead of re-scanning the
 * string, which matters because the probes disagree about what counts as
 * evidence and must not disagree about what is in the text.
 */

export type ScriptName =
  | 'latin'
  | 'greek'
  | 'cyrillic'
  | 'hebrew'
  | 'arabic'
  | 'devanagari'
  | 'han'
  | 'kana'
  | 'hangul'
  | 'other';

export interface CharCensus {
  chars: number;
  letters: number;
  digits: number;
  spaces: number;
  newlines: number;
  punctuation: number;
  /** U+FFFD, emitted when a decoder gave up on a byte sequence. */
  replacement: number;
  /** Private Use Area code points, which no font-independent reader can name. */
  privateUse: number;
  /** C0 and C1 controls other than tab, newline and carriage return. */
  controls: number;
  /** Soft hyphens, zero-width joiners, bidi overrides, byte order marks. */
  formatMarks: number;
  /** Latin letters in the ASCII range. */
  asciiLetters: number;
  /** Latin letters carrying diacritics or coming from Latin Extended blocks. */
  extendedLatinLetters: number;
  scripts: Record<ScriptName, number>;
}

const FORMAT_MARKS = new Set<number>([
  0x00ad, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d,
  0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff,
]);

const LETTER = /\p{L}/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;

function scriptOf(code: number): ScriptName {
  if ((code >= 0x0041 && code <= 0x005a) || (code >= 0x0061 && code <= 0x007a)) return 'latin';
  if (code >= 0x00c0 && code <= 0x024f) return 'latin';
  if (code >= 0x1e00 && code <= 0x1eff) return 'latin';
  if ((code >= 0x0370 && code <= 0x03ff) || (code >= 0x1f00 && code <= 0x1fff)) return 'greek';
  if (code >= 0x0400 && code <= 0x052f) return 'cyrillic';
  if (code >= 0x0590 && code <= 0x05ff) return 'hebrew';
  if ((code >= 0x0600 && code <= 0x06ff) || (code >= 0x0750 && code <= 0x077f)) return 'arabic';
  if (code >= 0x0900 && code <= 0x097f) return 'devanagari';
  if ((code >= 0x3400 && code <= 0x4dbf) || (code >= 0x4e00 && code <= 0x9fff)) return 'han';
  if (code >= 0x3040 && code <= 0x30ff) return 'kana';
  if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff)) return 'hangul';
  return 'other';
}

function isPrivateUse(code: number): boolean {
  return (
    (code >= 0xe000 && code <= 0xf8ff) ||
    (code >= 0xf0000 && code <= 0xffffd) ||
    (code >= 0x100000 && code <= 0x10fffd)
  );
}

export function census(text: string): CharCensus {
  const scripts: Record<ScriptName, number> = {
    latin: 0,
    greek: 0,
    cyrillic: 0,
    hebrew: 0,
    arabic: 0,
    devanagari: 0,
    han: 0,
    kana: 0,
    hangul: 0,
    other: 0,
  };
  const out: CharCensus = {
    chars: 0,
    letters: 0,
    digits: 0,
    spaces: 0,
    newlines: 0,
    punctuation: 0,
    replacement: 0,
    privateUse: 0,
    controls: 0,
    formatMarks: 0,
    asciiLetters: 0,
    extendedLatinLetters: 0,
    scripts,
  };

  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    out.chars += 1;

    if (code === 0xfffd) {
      out.replacement += 1;
      continue;
    }
    if (isPrivateUse(code)) {
      out.privateUse += 1;
      continue;
    }
    if (FORMAT_MARKS.has(code)) {
      out.formatMarks += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      out.newlines += 1;
      out.spaces += 1;
      continue;
    }
    if (ch === '\t' || ch === ' ' || /\s/u.test(ch)) {
      out.spaces += 1;
      continue;
    }
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      out.controls += 1;
      continue;
    }
    if (code >= 0x30 && code <= 0x39) {
      out.digits += 1;
      continue;
    }
    if (LETTER.test(ch)) {
      out.letters += 1;
      const script = scriptOf(code);
      scripts[script] += 1;
      if (script === 'latin') {
        if (code < 0x80) out.asciiLetters += 1;
        else out.extendedLatinLetters += 1;
      }
      continue;
    }
    if (PUNCTUATION.test(ch)) {
      out.punctuation += 1;
      continue;
    }
    out.punctuation += 1;
  }

  return out;
}

/**
 * Rejoin words a page layout broke across a line, and drop the invisible
 * marks that survive extraction.
 *
 * WHY this runs before tokenising: a 300 page document breaks a few thousand
 * words at the right margin. Left alone, each one becomes two fragments that
 * miss in the lexicon, which drags the hit rate down by several points on a
 * document that is perfectly fine. The probe that has to notice a collapse
 * from 85 percent to under 1 percent cannot also be spending its margin on
 * typesetting artefacts.
 */
export function normalise(text: string): string {
  let out = text.replace(/­/gu, '');
  out = out.replace(/(\p{L})[-‐‑]\r?\n[ \t]*(\p{L})/gu, '$1$2');
  out = out.replace(/\r\n?/gu, '\n');
  return out;
}

const TOKEN = /\p{L}[\p{L}'’]*/gu;

/** Lowercased alphabetic tokens with trailing possessives removed. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const word = match[0].toLowerCase().replace(/['’]s$/u, '').replace(/['’]/gu, '');
    if (word.length > 0) out.push(word);
  }
  return out;
}

/**
 * Suffix stripping, tried only after an exact lookup fails.
 *
 * Deliberately shallow. A real stemmer would raise the hit rate on English
 * by a point or two and would also start turning nonsense into lexicon hits,
 * which is the one error this module cannot afford.
 */
export function lexiconHit(word: string, lexicon: ReadonlySet<string>): boolean {
  if (lexicon.has(word)) return true;
  if (word.length < 4) return false;

  const candidates: string[] = [];
  if (word.endsWith('s')) candidates.push(word.slice(0, -1));
  if (word.endsWith('es')) candidates.push(word.slice(0, -2));
  if (word.endsWith('ies')) candidates.push(`${word.slice(0, -3)}y`);
  if (word.endsWith('ed')) {
    candidates.push(word.slice(0, -2), word.slice(0, -1));
  }
  if (word.endsWith('ing')) {
    candidates.push(word.slice(0, -3), `${word.slice(0, -3)}e`);
  }
  if (word.endsWith('ly')) candidates.push(word.slice(0, -2));
  if (word.endsWith('er') || word.endsWith('or')) candidates.push(word.slice(0, -2));
  if (word.endsWith('ion')) candidates.push(`${word.slice(0, -3)}e`);

  for (const candidate of candidates) {
    if (candidate.length >= 2 && lexicon.has(candidate)) return true;
  }
  return false;
}

/** Non-empty lines with trailing whitespace removed. */
export function splitLines(text: string): string[] {
  return text.split('\n').map((line) => line.trim());
}

const PROSE_LINE_CHARS = 30;

/**
 * Share of the body that sits on long lines made mostly of letters and spaces.
 *
 * Computed once and shared, because three probes need the same answer to the
 * same question and must not reach different conclusions about it. Tables,
 * indexes, bibliographies and figure captions score low here for entirely
 * legitimate reasons, and the probes that assume prose stand down rather than
 * condemn content they were never designed to read.
 */
export function proseRatio(lines: readonly string[]): number {
  let proseChars = 0;
  let bodyChars = 0;
  for (const line of lines) {
    if (line.length === 0) continue;
    bodyChars += line.length;
    if (line.length < PROSE_LINE_CHARS) continue;
    let wordish = 0;
    for (const ch of line) {
      if (ch === ' ' || /\p{L}/u.test(ch)) wordish += 1;
    }
    if (wordish / line.length >= 0.7) proseChars += line.length;
  }
  return bodyChars === 0 ? 0 : proseChars / bodyChars;
}

/** Frequency of a through z as a 26 entry distribution summing to 1. */
export function letterProfile(text: string): { profile: number[]; letters: number } {
  const counts = new Array<number>(26).fill(0);
  let letters = 0;
  for (const ch of text.toLowerCase()) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x61 && code <= 0x7a) {
      const index = code - 0x61;
      counts[index] = (counts[index] ?? 0) + 1;
      letters += 1;
    }
  }
  if (letters === 0) return { profile: counts, letters: 0 };
  return { profile: counts.map((count) => count / letters), letters };
}

/** Half the sum of absolute differences: 0 for identical, 1 for disjoint. */
export function totalVariation(a: readonly number[], b: readonly number[]): number {
  const length = Math.max(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  }
  return sum / 2;
}

/** Shannon entropy in bits of a distribution that already sums to 1. */
export function entropyBits(distribution: readonly number[]): number {
  let bits = 0;
  for (const p of distribution) {
    if (p > 0) bits -= p * Math.log2(p);
  }
  return bits;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** Maps a measurement onto 0..1 where `floor` scores 0 and `ceiling` scores 1. */
export function scoreUp(value: number, floor: number, ceiling: number): number {
  if (ceiling === floor) return value >= ceiling ? 1 : 0;
  return clamp01((value - floor) / (ceiling - floor));
}

/** Maps a measurement onto 0..1 where `best` scores 1 and `worst` scores 0. */
export function scoreDown(value: number, best: number, worst: number): number {
  if (worst === best) return value <= best ? 1 : 0;
  return clamp01((worst - value) / (worst - best));
}

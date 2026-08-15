/**
 * extraction-assay: decide whether an extraction is plausibly the document.
 *
 * The obvious gate is a length threshold. Forty thousand characters came out
 * of a three hundred page contract, so the extraction worked, so index it.
 * That gate is one line long and there is a failure it structurally cannot
 * see.
 *
 * A PDF's embedded fonts are usually subsets, carrying only the glyphs the
 * document actually uses. A subset needs a ToUnicode CMap to say which
 * character each glyph index means. When that table is missing, an extractor
 * has nothing to map through and falls back to emitting the glyph indices
 * themselves. If the subset was built in order of first use, which is the
 * common case, the fallback is a stable one to one substitution: every
 * occurrence of "the" in the file becomes the same nonsense word, on page 1
 * and on page 300.
 *
 * What comes out of that file is forty two thousand characters with correct
 * spaces, correct sentence lengths, correct word length distribution, correct
 * punctuation placement, and a Latin script. Every measurement of quantity
 * and every measurement of shape scores full marks. One thing moves:
 * dictionary hit rate goes from about 85 percent to about 0.3 percent, and
 * unigram entropy drifts roughly 0.4 bits above English.
 *
 * The naive implementation measures how much text came out and never whether
 * it is words, so three hundred pages of unreadable output is filed under a
 * green extraction-succeeded. The symptom arrives much later and in the wrong
 * place: that document never wins a retrieval, which looks exactly like a
 * relevance problem, and the investigation goes to the ranker instead of to
 * the parser.
 *
 * So this module runs five probes and combines them with a MEET, never a
 * mean. The worst probe decides. Averaging is not a stylistic choice here, it
 * is the bug: four perfect scores and one zero average to 0.8, and the one
 * probe that can see the failure is exactly the one an average silences.
 *
 *   quantity     how much text, and how much per page      veto only
 *   coverage     are the glyphs nameable, one script       veto only
 *   structure    spacing, word lengths, punctuation        veto only
 *   repetition   vocabulary diversity, repeated lines      veto only
 *   lexicality   is this made of words                     the only accept
 *
 * A probe that cannot form an opinion says so, and an opinionless probe never
 * votes accept. "I could not check" and "I checked and it is fine" are
 * different claims, and only one of them earns a green light.
 */

import {
  probeCoverage,
  probeLexicality,
  probeQuantity,
  probeRepetition,
  probeStructure,
  type Sample,
} from './probes.js';
import { ENGLISH_FUNCTION_WORDS, ENGLISH_LEXICON } from './lexicon.js';
import { census, normalise, proseRatio, splitLines, tokenize } from './text.js';
import {
  COUNT_THRESHOLD_KEYS,
  DEFAULT_THRESHOLDS,
  meet,
  type Diagnosis,
  type ProbeName,
  type ProbeResult,
  type Thresholds,
  type Verdict,
} from './types.js';

export type { Diagnosis, ProbeName, ProbeResult, Thresholds, Verdict } from './types.js';
export type { CharCensus, ScriptName } from './text.js';
export type { Sample, LexicalityContext } from './probes.js';
export { DEFAULT_THRESHOLDS, meet } from './types.js';
export {
  ENGLISH_FUNCTION_WORDS,
  ENGLISH_LEXICON,
  ENGLISH_LETTER_FREQUENCY,
  ENGLISH_WORD_LENGTH_PROFILE,
} from './lexicon.js';
export { probeCoverage, probeLexicality, probeQuantity, probeRepetition, probeStructure } from './probes.js';

export class AssayError extends Error {
  constructor(
    message: string,
    readonly code: 'badInput' | 'badOptions',
  ) {
    super(message);
    this.name = 'AssayError';
  }
}

export interface AssayOptions {
  /**
   * Page count of the source document, when known.
   *
   * Worth supplying. Characters per page is the only measurement here that
   * can tell a scanned document with no text layer from a short one, because
   * the text itself looks identical in both cases.
   */
  pages?: number;
  /**
   * Replaces the bundled English vocabulary. Must be given together with
   * `functionWords`.
   */
  lexicon?: Iterable<string>;
  /**
   * Replaces the bundled English closed-class list. Must be given together
   * with `lexicon`.
   */
  functionWords?: Iterable<string>;
  /** Overrides for individual tuning constants. See `DEFAULT_THRESHOLDS`. */
  thresholds?: Partial<Thresholds>;
}

export interface Assay {
  /** The meet of every probe. The worst one wins, with no compensation. */
  verdict: Verdict;
  /** The specific fault, or `plausible` when every probe accepted. */
  diagnosis: Diagnosis;
  /** Full sentence explanations from every probe that did not accept. */
  reasons: string[];
  probes: Record<ProbeName, ProbeResult>;
}

/**
 * The order a fault is reported in when several probes fail at once.
 *
 * Root causes first. An extraction full of U+FFFD will also fail lexicality,
 * but "the decoder gave up" is the finding that leads somewhere and "these
 * are not words" is a consequence of it.
 */
const DIAGNOSIS_PRIORITY: readonly ProbeName[] = [
  'quantity',
  'coverage',
  'structure',
  'repetition',
  'lexicality',
];

/**
 * Assay an extracted text and return accept, degrade or refuse with reasons.
 *
 * Throws `AssayError` on input or configuration this module cannot interpret,
 * rather than assaying something it had to guess at. A wrong verdict here is
 * expensive in both directions: accepting garbage poisons an index silently,
 * and refusing a good document drops it out of retrieval entirely.
 */
export function assayExtraction(text: string, options: AssayOptions = {}): Assay {
  if (typeof text !== 'string') {
    throw new AssayError(
      `The text to assay must be a string, but a value of type ${typeof text} was passed. This module measures characters and tokens and has no defensible interpretation of any other type, so it refuses rather than coercing. If you are holding a Buffer, decode it with a known encoding first, because guessing the encoding here would be the very failure this module exists to detect.`,
      'badInput',
    );
  }

  const thresholds = resolveThresholds(options.thresholds);
  const { lexicon, functionWords } = resolveLexicon(options);

  const normalised = normalise(text);
  const lines = splitLines(normalised);
  const counts = census(normalised);
  const sample: Sample = {
    text: normalised,
    census: counts,
    tokens: tokenize(normalised),
    lines,
    proseRatio: proseRatio(lines),
    latinShare: counts.letters === 0 ? 0 : counts.scripts.latin / counts.letters,
    bundledEnglish: options.lexicon === undefined && options.functionWords === undefined,
    pages: resolvePages(options.pages),
  };

  const quantity = probeQuantity(sample, thresholds);
  const coverage = probeCoverage(sample, thresholds);
  const structure = probeStructure(sample, thresholds);
  const repetition = probeRepetition(sample, thresholds);

  // Shape, not volume. The glyph-index finding is "everything about the text
  // looks right except the words", and how many characters came out is not a
  // statement about shape, so a thin extraction must not suppress the
  // diagnosis that explains why it is thin.
  const shapeIntact =
    coverage.verdict === 'accept' &&
    structure.verdict === 'accept' &&
    repetition.verdict === 'accept';

  const lexicality = probeLexicality(sample, thresholds, lexicon, functionWords, { shapeIntact });

  const probes: Record<ProbeName, ProbeResult> = {
    quantity,
    coverage,
    structure,
    repetition,
    lexicality,
  };

  let verdict: Verdict = 'accept';
  for (const name of DIAGNOSIS_PRIORITY) {
    verdict = meet(verdict, probes[name].verdict);
  }

  const diagnosis = pickDiagnosis(probes, verdict);
  const reasons: string[] = [];
  for (const name of DIAGNOSIS_PRIORITY) {
    for (const note of probes[name].notes) {
      if (!reasons.includes(note)) reasons.push(note);
    }
  }

  return { verdict, diagnosis, reasons, probes };
}

function pickDiagnosis(probes: Record<ProbeName, ProbeResult>, verdict: Verdict): Diagnosis {
  if (verdict === 'accept') return 'plausible';
  for (const name of DIAGNOSIS_PRIORITY) {
    const probe = probes[name];
    if (probe.verdict === verdict && probe.cause !== undefined) return probe.cause;
  }
  for (const name of DIAGNOSIS_PRIORITY) {
    const cause = probes[name].cause;
    if (cause !== undefined) return cause;
  }
  return 'malformed-prose';
}

/** A one screen summary suitable for a log line followed by the detail. */
export function explain(assay: Assay): string {
  const head = `${assay.verdict.toUpperCase()} (${assay.diagnosis})`;
  const scores = (['quantity', 'coverage', 'structure', 'repetition', 'lexicality'] as const)
    .map((name) => {
      const probe = assay.probes[name];
      const mark = probe.applicable ? '' : ' [not assessable]';
      return `  ${name.padEnd(11)} ${probe.verdict.padEnd(8)} ${probe.score.toFixed(3)}${mark}`;
    })
    .join('\n');
  if (assay.reasons.length === 0) return `${head}\n${scores}`;
  return `${head}\n${scores}\n\n${assay.reasons.map((reason) => `- ${reason}`).join('\n\n')}`;
}

function resolvePages(pages: number | undefined): number | undefined {
  if (pages === undefined) return undefined;
  if (typeof pages !== 'number' || !Number.isFinite(pages) || !Number.isInteger(pages) || pages < 1) {
    throw new AssayError(
      `\`pages\` must be a positive whole number when it is supplied, but ${String(pages)} was passed. The quantity probe divides the character count by it, and a zero, a fraction or a NaN would turn every comparison against the characters-per-page floor into a silent pass. Omit the option entirely if the page count is unknown.`,
      'badOptions',
    );
  }
  return pages;
}

/**
 * Both word lists move together or neither does.
 *
 * Supplying a Spanish lexicon while leaving the English function words in
 * place would score Spanish prose at a high hit rate and a near zero function
 * word rate, which is the exact fingerprint of substituted text. The module
 * would then refuse a perfectly good document and blame the extractor. There
 * is no safe way to infer the missing half, so this is an error.
 */
function resolveLexicon(options: AssayOptions): {
  lexicon: ReadonlySet<string>;
  functionWords: ReadonlySet<string>;
} {
  const hasLexicon = options.lexicon !== undefined;
  const hasFunctionWords = options.functionWords !== undefined;

  if (hasLexicon !== hasFunctionWords) {
    const supplied = hasLexicon ? 'lexicon' : 'functionWords';
    const missing = hasLexicon ? 'functionWords' : 'lexicon';
    throw new AssayError(
      `\`${supplied}\` was supplied without \`${missing}\`. The two are measured against the same tokens and a mismatched pair produces a confident wrong answer: a document in one language scored against another language's closed-class words looks exactly like text whose characters were substituted, so the module would refuse a good extraction and send you to debug the parser. Supply both lists for the same language, or neither to use the bundled English pair.`,
      'badOptions',
    );
  }

  if (!hasLexicon || !hasFunctionWords) {
    return { lexicon: bundledLexicon(), functionWords: bundledFunctionWords() };
  }

  const functionWords = toWordSet(options.functionWords, 'functionWords');
  const lexicon = toWordSet(options.lexicon, 'lexicon');
  // The hit rate must never be able to fall below the function word rate, or
  // the two bands contradict each other on text that is genuinely fine.
  for (const word of functionWords) lexicon.add(word);
  return { lexicon, functionWords };
}

let bundledLexiconCache: ReadonlySet<string> | undefined;
let bundledFunctionWordsCache: ReadonlySet<string> | undefined;

function bundledLexicon(): ReadonlySet<string> {
  if (bundledLexiconCache === undefined) bundledLexiconCache = new Set(ENGLISH_LEXICON);
  return bundledLexiconCache;
}

function bundledFunctionWords(): ReadonlySet<string> {
  if (bundledFunctionWordsCache === undefined) {
    bundledFunctionWordsCache = new Set(ENGLISH_FUNCTION_WORDS);
  }
  return bundledFunctionWordsCache;
}

function toWordSet(words: Iterable<string> | undefined, label: string): Set<string> {
  const out = new Set<string>();
  if (words === undefined) return out;
  if (typeof (words as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function') {
    throw new AssayError(
      `\`${label}\` must be iterable, for example an array or a Set of strings, but the value passed is not. Nothing sensible can be measured against a non-iterable word list, so this is an error rather than an empty list quietly standing in for a real one.`,
      'badOptions',
    );
  }
  for (const word of words) {
    if (typeof word !== 'string') {
      throw new AssayError(
        `\`${label}\` contains an entry of type ${typeof word}. Every entry must be a string, because a single stray value would silently shrink the effective word list and drag down the hit rate of every document assayed against it.`,
        'badOptions',
      );
    }
    const normalisedWord = word.trim().toLowerCase();
    if (normalisedWord.length === 0) continue;
    out.add(normalisedWord);
  }
  if (out.size === 0) {
    throw new AssayError(
      `\`${label}\` is empty once blank entries are removed. An empty word list scores every document at a zero hit rate, so every extraction would be refused and the refusals would all name the extractor rather than the configuration. Supply the words, or omit the option to use the bundled English lists.`,
      'badOptions',
    );
  }
  return out;
}

function resolveThresholds(overrides: Partial<Thresholds> | undefined): Thresholds {
  const resolved: Thresholds = { ...DEFAULT_THRESHOLDS };
  if (overrides === undefined) return resolved;

  if (typeof overrides !== 'object' || overrides === null) {
    throw new AssayError(
      `\`thresholds\` must be an object of overrides when it is supplied, but a value of type ${typeof overrides} was passed. See \`DEFAULT_THRESHOLDS\` for the available keys and their defaults.`,
      'badOptions',
    );
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue;
    if (!(key in DEFAULT_THRESHOLDS)) {
      throw new AssayError(
        `\`thresholds.${key}\` is not a known threshold. A misspelled key would otherwise be accepted and ignored, leaving you with the default value and the belief that you had changed it. The valid keys are listed on \`DEFAULT_THRESHOLDS\`.`,
        'badOptions',
      );
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new AssayError(
        `\`thresholds.${key}\` must be a finite number that is zero or greater, but ${String(value)} was passed. A NaN in particular is dangerous here, because every comparison against it is false, so the threshold would never fire and the probe would report a clean pass on text it had not checked.`,
        'badOptions',
      );
    }
    if (!COUNT_THRESHOLD_KEYS.has(key) && value > 1) {
      throw new AssayError(
        `\`thresholds.${key}\` is a rate and must be between 0 and 1, but ${value} was passed. A rate above 1 can never be reached, so the check it governs would be permanently disabled while still appearing in the configuration.`,
        'badOptions',
      );
    }
    (resolved as unknown as Record<string, number>)[key] = value;
  }

  assertOrdered(resolved.functionWordRateAccept, resolved.functionWordRateRefuse, 'functionWordRate');
  assertOrdered(resolved.lexiconHitRateAccept, resolved.lexiconHitRateRefuse, 'lexiconHitRate');
  assertOrdered(resolved.typeTokenRatioDegrade, resolved.typeTokenRatioRefuse, 'typeTokenRatio');
  assertOrdered(resolved.spaceRateDegrade, resolved.spaceRateRefuse, 'spaceRate');
  assertOrdered(resolved.charsPerPageDegrade, resolved.charsPerPageRefuse, 'charsPerPage');
  assertOrdered(
    resolved.meanTokenLengthMax,
    resolved.meanTokenLengthMin,
    'meanTokenLength',
    'Max',
    'Min',
  );
  assertOrdered(
    resolved.wordLengthDivergenceRefuse,
    resolved.wordLengthDivergenceDegrade,
    'wordLengthDivergence',
    'Refuse',
    'Degrade',
  );

  return resolved;
}

function assertOrdered(
  upper: number,
  lower: number,
  family: string,
  upperName = 'Accept',
  lowerName = 'Refuse',
): void {
  if (upper < lower) {
    throw new AssayError(
      `\`thresholds.${family}${upperName}\` is ${upper} and \`thresholds.${family}${lowerName}\` is ${lower}, which puts them in the wrong order and leaves the band between them empty or inverted. With the bounds crossed the probe cannot express a degrade at all and will jump straight from accept to refuse, or the other way around, on a hair's difference in the measurement.`,
      'badOptions',
    );
  }
}

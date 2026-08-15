/**
 * The verdict lattice, the probe contract and the tuning constants.
 *
 * The lattice is the whole argument of this module, so it is worth stating
 * plainly before any probe runs. Three values ordered refuse below degrade
 * below accept, and probes are combined with the meet, which is to say the
 * worst one wins outright. There is no weighted average anywhere in this
 * package, and adding one would reintroduce the exact bug this module exists
 * to prevent: four probes scoring a perfect 1.0 and a fifth scoring 0.00 has
 * a mean of 0.8, and 0.8 of anything is a green light.
 */

export type Verdict = 'accept' | 'degrade' | 'refuse';

const RANK: Record<Verdict, number> = { refuse: 0, degrade: 1, accept: 2 };

/** Greatest lower bound. The worse of the two verdicts, with no compensation. */
export function meet(a: Verdict, b: Verdict): Verdict {
  return RANK[a] <= RANK[b] ? a : b;
}

export type ProbeName = 'quantity' | 'coverage' | 'structure' | 'repetition' | 'lexicality';

/**
 * Why an extraction was not accepted, chosen so that the caller can route the
 * document without reading the prose. The names describe the fault in the
 * extraction, not the score that detected it.
 */
export type Diagnosis =
  | 'plausible'
  | 'empty-extraction'
  | 'sample-too-small'
  | 'image-only-pages'
  | 'decode-failure'
  | 'unmapped-glyph-codes'
  | 'mixed-script-tokens'
  | 'unsupported-script'
  | 'no-word-boundaries'
  | 'spurious-word-boundaries'
  | 'malformed-prose'
  | 'non-prose-content'
  | 'degenerate-repetition'
  | 'glyph-index-text'
  | 'partial-lexical-collapse'
  | 'lexicon-language-mismatch'
  | 'not-lexical';

export interface ProbeResult {
  name: ProbeName;
  verdict: Verdict;
  /**
   * 0 to 1, for logging and dashboards only.
   *
   * Nothing in this module reads it back. It is reported because operators
   * want a trend line, and it is never combined because combining it is the
   * failure mode described at the top of this file.
   */
  score: number;
  /**
   * False when the probe could not form an opinion on this input.
   *
   * An inapplicable probe never votes accept. It caps the result at degrade,
   * because "I could not check" and "I checked and it is fine" are different
   * claims and only one of them justifies a green light.
   */
  applicable: boolean;
  /** The raw numbers behind the verdict, for logs and for tests. */
  measurements: Readonly<Record<string, number>>;
  /** Full sentence explanations, present only when the verdict is not accept. */
  notes: string[];
  /** Set when the probe has a specific fault to name. */
  cause?: Diagnosis;
}

export interface Thresholds {
  /** Below this many characters, lexicality and letter statistics are noise. */
  minAssayChars: number;
  minLexicalityTokens: number;
  minSignatureLetters: number;
  /** Characters per page below which the pages are almost certainly images. */
  charsPerPageRefuse: number;
  charsPerPageDegrade: number;
  replacementRateRefuse: number;
  replacementRateDegrade: number;
  privateUseRateRefuse: number;
  privateUseRateDegrade: number;
  controlRateRefuse: number;
  controlRateDegrade: number;
  cidMarkerRateRefuse: number;
  cidMarkerRateDegrade: number;
  mojibakeRateRefuse: number;
  mojibakeRateDegrade: number;
  mixedScriptRateRefuse: number;
  mixedScriptRateDegrade: number;
  /** Share of letters that must be Latin before the bundled lexicon applies. */
  latinShareRequired: number;
  spaceRateRefuse: number;
  spaceRateDegrade: number;
  meanTokenLengthMin: number;
  meanTokenLengthMax: number;
  wordLengthDivergenceRefuse: number;
  wordLengthDivergenceDegrade: number;
  proseRatioRequired: number;
  typeTokenRatioRefuse: number;
  typeTokenRatioDegrade: number;
  topLineShareRefuse: number;
  topLineShareDegrade: number;
  trigramShareRefuse: number;
  trigramShareDegrade: number;
  functionWordRateAccept: number;
  functionWordRateRefuse: number;
  lexiconHitRateAccept: number;
  lexiconHitRateRefuse: number;
  /** Share of token windows allowed to fail lexicality before refusing. */
  lexicalWindowFailureRefuse: number;
  lexicalWindowFailureDegrade: number;
  /** Above this, the frequency curve no longer has an English shape. */
  sortedLetterDivergenceMax: number;
  /** Above this, the letters are not where English puts them. */
  profileLetterDivergenceMin: number;
  /** Diacritic share that argues for a real language over a glyph remapping. */
  diacriticRateForeign: number;
}

export const DEFAULT_THRESHOLDS: Readonly<Thresholds> = Object.freeze({
  minAssayChars: 200,
  minLexicalityTokens: 40,
  minSignatureLetters: 400,
  charsPerPageRefuse: 50,
  charsPerPageDegrade: 200,
  replacementRateRefuse: 0.002,
  replacementRateDegrade: 0.0002,
  privateUseRateRefuse: 0.005,
  privateUseRateDegrade: 0.0005,
  controlRateRefuse: 0.002,
  controlRateDegrade: 0.0002,
  cidMarkerRateRefuse: 0.01,
  cidMarkerRateDegrade: 0.0005,
  mojibakeRateRefuse: 0.002,
  mojibakeRateDegrade: 0.0002,
  mixedScriptRateRefuse: 0.05,
  mixedScriptRateDegrade: 0.005,
  latinShareRequired: 0.6,
  spaceRateRefuse: 0.02,
  spaceRateDegrade: 0.06,
  meanTokenLengthMin: 2.4,
  meanTokenLengthMax: 9,
  wordLengthDivergenceRefuse: 0.55,
  wordLengthDivergenceDegrade: 0.3,
  proseRatioRequired: 0.4,
  typeTokenRatioRefuse: 0.12,
  typeTokenRatioDegrade: 0.26,
  topLineShareRefuse: 0.6,
  topLineShareDegrade: 0.3,
  trigramShareRefuse: 0.25,
  trigramShareDegrade: 0.08,
  functionWordRateAccept: 0.2,
  functionWordRateRefuse: 0.1,
  lexiconHitRateAccept: 0.4,
  lexiconHitRateRefuse: 0.18,
  lexicalWindowFailureRefuse: 0.25,
  lexicalWindowFailureDegrade: 0.05,
  sortedLetterDivergenceMax: 0.15,
  profileLetterDivergenceMin: 0.25,
  diacriticRateForeign: 0.005,
});

/** Keys that are counts rather than rates, so they are not capped at 1. */
export const COUNT_THRESHOLD_KEYS: ReadonlySet<string> = new Set([
  'minAssayChars',
  'minLexicalityTokens',
  'minSignatureLetters',
  'charsPerPageRefuse',
  'charsPerPageDegrade',
  'meanTokenLengthMin',
  'meanTokenLengthMax',
]);

/** Higher is better: at or above `acceptAt` accept, below `refuseBelow` refuse. */
export function bandUp(value: number, refuseBelow: number, acceptAt: number): Verdict {
  if (value < refuseBelow) return 'refuse';
  if (value < acceptAt) return 'degrade';
  return 'accept';
}

/** Lower is better: at or below `acceptAt` accept, above `refuseAbove` refuse. */
export function bandDown(value: number, refuseAbove: number, acceptAt: number): Verdict {
  if (value > refuseAbove) return 'refuse';
  if (value > acceptAt) return 'degrade';
  return 'accept';
}

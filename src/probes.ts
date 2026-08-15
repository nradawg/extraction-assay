/**
 * The five probes.
 *
 * Four of them measure the SHAPE of the text: how much came out, whether the
 * glyphs are nameable, whether the spacing and punctuation look like writing,
 * whether anything is stuck in a loop. One of them, lexicality, measures
 * whether the text is WORDS.
 *
 * They are not peers, and the code does not pretend they are. The shape
 * probes exist to catch failures lexicality cannot see: a scanned page with
 * no text layer, a decoder that emitted U+FFFD for a third of the file, an
 * extractor that dropped every space, a header repeated until it drowned the
 * body. None of them can catch the failure this module was written for, and
 * three of them return an identical, perfect score on it, which is precisely
 * why their scores are never allowed to add up to an accept on their own.
 */

import { ENGLISH_LETTER_FREQUENCY, ENGLISH_LETTER_FREQUENCY_SORTED, ENGLISH_WORD_LENGTH_PROFILE } from './lexicon.js';
import {
  bandDown,
  bandUp,
  meet,
  type Diagnosis,
  type ProbeResult,
  type Thresholds,
  type Verdict,
} from './types.js';
import {
  entropyBits,
  letterProfile,
  lexiconHit,
  scoreDown,
  scoreUp,
  totalVariation,
  type CharCensus,
} from './text.js';

export interface Sample {
  /** Dehyphenated, with carriage returns folded and line hyphens rejoined. */
  text: string;
  census: CharCensus;
  tokens: string[];
  lines: string[];
  /** Shared prose share, so probes cannot disagree about what prose is. */
  proseRatio: number;
  /** Share of letters that are Latin script. */
  latinShare: number;
  /**
   * True when the bundled English word lists are in use.
   *
   * The English word length profile ships with the English lexicon and is
   * meaningless without it, so the checks that depend on it stand down when
   * the caller has told us the document is in another language.
   */
  bundledEnglish: boolean;
  pages?: number | undefined;
}

/** What lexicality needs to know about the probes that ran before it. */
export interface LexicalityContext {
  /** True when coverage, structure and repetition all said accept. */
  shapeIntact: boolean;
}

const IDEAL_TOKEN_LENGTH = 4.6;
const TTR_WINDOW = 500;

function probe(
  name: ProbeResult['name'],
  verdict: Verdict,
  score: number,
  applicable: boolean,
  measurements: Record<string, number>,
  notes: string[],
  cause?: Diagnosis,
): ProbeResult {
  const result: ProbeResult = { name, verdict, score, applicable, measurements, notes };
  if (cause !== undefined) result.cause = cause;
  return result;
}

/**
 * How much text came out, and how much came out per page.
 *
 * This is the probe the naive implementation ships on its own. It is kept
 * because it is genuinely necessary: a scanned contract with no text layer
 * yields a few dozen characters of page furniture and nothing else, and no
 * amount of lexical analysis of forty characters will tell you that a three
 * hundred page document failed to extract. It is also, on its own, worthless
 * against the case this module exists for, so it is wired to veto and never
 * to approve.
 */
export function probeQuantity(sample: Sample, t: Thresholds): ProbeResult {
  const c = sample.census;
  const chars = c.chars;
  // Length is not content. Zero-width joiners, byte order marks and bidi
  // overrides all have a string length and none of them are a document, so
  // the count that matters here is of characters that carry meaning.
  const substantive = c.letters + c.digits + c.punctuation + c.replacement + c.privateUse;
  const measurements: Record<string, number> = { chars, substantiveChars: substantive };

  if (substantive === 0) {
    const invisible = chars > 0;
    return probe(
      'quantity',
      'refuse',
      0,
      true,
      measurements,
      [
        invisible
          ? `The extraction is ${chars} characters long and not one of them carries meaning: it is whitespace and invisible formatting marks such as zero width joiners and byte order marks. A length check passes this, which is exactly the problem, because the document is then indexed with no content and simply never wins a retrieval. Re-run the extractor and check whether the pages carry a text layer at all.`
          : 'The extraction produced no characters at all. An empty result cannot be assayed and must never be indexed as a successful extraction, because a document present in the index with no content is indistinguishable from a document that is simply never relevant. Re-run the extractor, and if the source is a PDF, check whether its pages carry a text layer before reaching for OCR.',
      ],
      'empty-extraction',
    );
  }

  const pages = sample.pages;
  if (pages !== undefined) {
    const perPage = chars / pages;
    measurements['charsPerPage'] = perPage;
    if (perPage < t.charsPerPageRefuse) {
      return probe(
        'quantity',
        'refuse',
        scoreUp(perPage, 0, t.charsPerPageDegrade),
        true,
        measurements,
        [
          `The extraction yielded ${perPage.toFixed(1)} characters per page across ${pages} pages, which is below the floor of ${t.charsPerPageRefuse}. Pages that thin are almost always images with no text layer, so what came out is page furniture such as headers and stamped page numbers rather than the document. Route this file to OCR instead of to the index, and do not treat the characters you did get as a sample of the content.`,
        ],
        'image-only-pages',
      );
    }
    if (perPage < t.charsPerPageDegrade) {
      return probe(
        'quantity',
        'degrade',
        scoreUp(perPage, t.charsPerPageRefuse, t.charsPerPageDegrade * 2),
        true,
        measurements,
        [
          `The extraction yielded ${perPage.toFixed(1)} characters per page across ${pages} pages, which is thin enough that most of the document is probably missing even though something came out. Compare the result against a rendered page before indexing, and consider OCR for the pages that came back nearly empty.`,
        ],
        'image-only-pages',
      );
    }
  }

  if (chars < t.minAssayChars) {
    return probe(
      'quantity',
      'degrade',
      scoreUp(chars, 0, t.minAssayChars),
      false,
      measurements,
      [
        `The extraction is ${chars} characters long, below the ${t.minAssayChars} character floor this module needs before its lexical and statistical probes mean anything. Below that length a nonsense result and a short legitimate one produce the same numbers, so this result is reported as unverified rather than as good. Supply the page count so the quantity probe has something to compare against, or assay a larger portion of the document.`,
      ],
      'sample-too-small',
    );
  }

  const score = pages === undefined ? 1 : scoreUp(chars / pages, 0, t.charsPerPageDegrade * 2);
  return probe('quantity', 'accept', score, true, measurements, []);
}

const CID_MARKER = /\(cid:\d+\)/gu;
/** UTF-8 bytes displayed as Latin-1: the visible residue of a double decode. */
const MOJIBAKE = /[\u00C3\u00C2][\u0080-\u00BF]|\u00E2\u0080[\u0090-\u009F]/gu;

/**
 * Are the characters nameable, and do they belong to one script.
 *
 * This is the honest half of the missing-ToUnicode problem. When an extractor
 * knows it cannot name a glyph it says so, either with U+FFFD, or with a
 * Private Use code point, or with a literal (cid:NN) marker. Those are easy
 * and this probe catches them outright. The dangerous variant is the one
 * where the extractor does not know it has failed and hands back ordinary
 * ASCII letters, and nothing in this probe will ever see it.
 */
export function probeCoverage(sample: Sample, t: Thresholds): ProbeResult {
  const c = sample.census;
  const chars = Math.max(1, c.chars);
  const tokens = Math.max(1, sample.tokens.length);

  const replacementRate = c.replacement / chars;
  const privateUseRate = c.privateUse / chars;
  const controlRate = c.controls / chars;
  const cidRate = (sample.text.match(CID_MARKER) ?? []).length / tokens;
  const mojibakeRate = (sample.text.match(MOJIBAKE) ?? []).length / chars;

  let mixedScriptTokens = 0;
  for (const token of sample.tokens) {
    if (isMixedScript(token)) mixedScriptTokens += 1;
  }
  const mixedScriptRate = mixedScriptTokens / tokens;

  const latinShare = sample.latinShare;

  const measurements: Record<string, number> = {
    replacementRate,
    privateUseRate,
    controlRate,
    cidMarkerRate: cidRate,
    mojibakeRate,
    mixedScriptRate,
    latinShare,
    formatMarks: c.formatMarks,
  };

  const notes: string[] = [];
  let verdict: Verdict = 'accept';
  let cause: Diagnosis | undefined;

  const record = (v: Verdict, note: string, why: Diagnosis): void => {
    if (v === 'accept') return;
    notes.push(note);
    if (cause === undefined || (v === 'refuse' && verdict !== 'refuse')) cause = why;
    verdict = meet(verdict, v);
  };

  record(
    bandDown(replacementRate, t.replacementRateRefuse, t.replacementRateDegrade),
    `${(replacementRate * 100).toFixed(3)} percent of the characters are U+FFFD, the replacement character a decoder emits when it gives up on a byte sequence. Those positions held content that is now gone, so any index built on this text is missing words it will never be able to match. Re-extract with the source encoding stated explicitly rather than guessed.`,
    'decode-failure',
  );
  record(
    bandDown(privateUseRate, t.privateUseRateRefuse, t.privateUseRateDegrade),
    `${(privateUseRate * 100).toFixed(3)} percent of the characters fall in a Unicode Private Use Area, which means the font assigned them a meaning that only that font knows. No reader downstream can recover the intended letters from a Private Use code point. This normally means the embedded font has no usable ToUnicode mapping, so fix the extraction rather than the text.`,
    'unmapped-glyph-codes',
  );
  record(
    bandDown(controlRate, t.controlRateRefuse, t.controlRateDegrade),
    `${(controlRate * 100).toFixed(3)} percent of the characters are C0 or C1 control codes, which do not occur in extracted prose and normally mean binary content was read as text. Check that the extractor was pointed at a text stream and not at a compressed or encrypted object.`,
    'decode-failure',
  );
  record(
    bandDown(cidRate, t.cidMarkerRateRefuse, t.cidMarkerRateDegrade),
    `The text contains literal (cid:NN) markers, which is an extractor telling you in plain language that it could not map a glyph index to a character. Every marker is a lost character. The embedded fonts need a ToUnicode CMap, or the file needs OCR, and no amount of cleanup after the fact will restore what the markers replaced.`,
    'unmapped-glyph-codes',
  );
  record(
    bandDown(mojibakeRate, t.mojibakeRateRefuse, t.mojibakeRateDegrade),
    `The text contains sequences such as the ones produced when UTF-8 bytes are read as Latin-1, so a decode step ran twice or ran with the wrong assumption. The underlying characters are recoverable, but only by fixing the decode: leaving them in place corrupts every token that contained a non-ASCII character.`,
    'decode-failure',
  );
  record(
    bandDown(mixedScriptRate, t.mixedScriptRateRefuse, t.mixedScriptRateDegrade),
    `${(mixedScriptRate * 100).toFixed(2)} percent of tokens mix letters from more than one script, for example Latin and Cyrillic inside a single word. Genuine text does this rarely, and an extraction that does it often is pulling characters from more than one broken font mapping. Those tokens will never match a query typed in either script.`,
    'mixed-script-tokens',
  );

  const score = Math.min(
    scoreDown(replacementRate, t.replacementRateDegrade, t.replacementRateRefuse),
    scoreDown(privateUseRate, t.privateUseRateDegrade, t.privateUseRateRefuse),
    scoreDown(controlRate, t.controlRateDegrade, t.controlRateRefuse),
    scoreDown(cidRate, t.cidMarkerRateDegrade, t.cidMarkerRateRefuse),
    scoreDown(mojibakeRate, t.mojibakeRateDegrade, t.mojibakeRateRefuse),
    scoreDown(mixedScriptRate, t.mixedScriptRateDegrade, t.mixedScriptRateRefuse),
  );

  return probe('coverage', verdict, score, true, measurements, notes, cause);
}

function isMixedScript(token: string): boolean {
  let sawLatin = false;
  let sawOther = false;
  for (const ch of token) {
    const code = ch.codePointAt(0) ?? 0;
    const latin =
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0xc0 && code <= 0x24f) ||
      (code >= 0x1e00 && code <= 0x1eff);
    if (latin) sawLatin = true;
    else sawOther = true;
    if (sawLatin && sawOther) return true;
  }
  return false;
}

/**
 * Spacing, word lengths, line shape and punctuation placement.
 *
 * Every quantity here is preserved exactly by a glyph reindexing, so this
 * probe returns the same numbers for a clean document and for the same
 * document rendered unreadable. That is not a defect in the probe, it is the
 * reason the combiner refuses to average: a measurement that is invariant
 * under the failure you care about carries no information about it, and
 * averaging it in dilutes the one measurement that does.
 */
export function probeStructure(sample: Sample, t: Thresholds): ProbeResult {
  const c = sample.census;
  const chars = Math.max(1, c.chars);
  const tokens = sample.tokens;

  const spaceRate = c.spaces / chars;
  let tokenChars = 0;
  const lengthCounts = new Array<number>(11).fill(0);
  for (const token of tokens) {
    tokenChars += token.length;
    const bucket = Math.min(token.length, 11) - 1;
    lengthCounts[bucket] = (lengthCounts[bucket] ?? 0) + 1;
  }
  const meanTokenLength = tokens.length === 0 ? 0 : tokenChars / tokens.length;
  const lengthProfile =
    tokens.length === 0 ? lengthCounts : lengthCounts.map((n) => n / tokens.length);
  const wordLengthDivergence = totalVariation(lengthProfile, ENGLISH_WORD_LENGTH_PROFILE);

  const prose = sample.proseRatio;

  const terminators = (sample.text.match(/[.!?]["'’)\]]?(\s|$)/gu) ?? []).length;
  const terminatorRate = tokens.length === 0 ? 0 : terminators / tokens.length;
  const floating = (sample.text.match(/\s[,;:.](\s|$)/gu) ?? []).length;
  const floatingRate = floating / Math.max(1, c.punctuation);

  const measurements: Record<string, number> = {
    spaceRate,
    meanTokenLength,
    wordLengthDivergence,
    proseRatio: prose,
    terminatorRate,
    floatingPunctuationRate: floatingRate,
    tokens: tokens.length,
  };

  // Han and Kana do not put spaces between words, so the spacing and word
  // length checks below would read a perfectly good Japanese extraction as
  // one where every space was dropped. Reporting a confident wrong answer is
  // worse than reporting none, so the probe stands down instead.
  const spacelessShare = c.letters === 0 ? 0 : (c.scripts.han + c.scripts.kana) / c.letters;
  measurements['spacelessScriptShare'] = spacelessShare;
  if (spacelessShare > 0.5) {
    return probe(
      'structure',
      'degrade',
      0,
      false,
      measurements,
      [
        `${(spacelessShare * 100).toFixed(1)} percent of the letters are Han or Kana, scripts that do not separate words with spaces. The spacing and word length checks in this probe assume they do, so they would report a healthy extraction as one with every space removed. No structural claim is made about this text. Segment it with a tokeniser for the language and assay the segmented form if you need a verdict.`,
      ],
      'unsupported-script',
    );
  }

  if (tokens.length < t.minLexicalityTokens) {
    return probe(
      'structure',
      'degrade',
      scoreUp(tokens.length, 0, t.minLexicalityTokens),
      false,
      measurements,
      [
        `There are only ${tokens.length} word tokens, which is too few for the spacing and word length checks to distinguish a broken extraction from a short one. This result is unverified rather than good.`,
      ],
      'sample-too-small',
    );
  }

  // A table, an index or a bibliography fails every prose check for reasons
  // that have nothing to do with the extractor. Refusing them would train
  // operators to ignore refusals, which is the expensive kind of wrong, so
  // the probe declines to judge instead. The failure this module exists for
  // cannot hide here: glyph-index text has a prose ratio near 1.
  if (prose < t.proseRatioRequired) {
    return probe(
      'structure',
      'degrade',
      0,
      false,
      measurements,
      [
        `Only ${(prose * 100).toFixed(1)} percent of the content sits on long lines of running text, so this is a table, an index, a bibliography or a set of captions rather than prose. The spacing, word length and punctuation checks all assume prose and would condemn perfectly good tabular output, so no structural claim is made here. Nothing says this extraction is bad, only that this module did not verify it.`,
      ],
      'non-prose-content',
    );
  }

  const notes: string[] = [];
  let verdict: Verdict = 'accept';
  let cause: Diagnosis | undefined;
  const record = (v: Verdict, note: string, why: Diagnosis): void => {
    if (v === 'accept') return;
    notes.push(note);
    if (cause === undefined || (v === 'refuse' && verdict !== 'refuse')) cause = why;
    verdict = meet(verdict, v);
  };

  record(
    bandUp(spaceRate, t.spaceRateRefuse, t.spaceRateDegrade),
    `Only ${(spaceRate * 100).toFixed(2)} percent of the characters are whitespace, against roughly 16 percent for running prose. The extractor has run the words together, which happens when text is positioned glyph by glyph and the reader does not reconstruct the gaps. Tokenisation downstream will produce one enormous token per line and nothing will ever match it, so re-extract with word spacing reconstruction enabled.`,
    'no-word-boundaries',
  );
  record(
    meanTokenLength < t.meanTokenLengthMin * 0.75 || meanTokenLength > t.meanTokenLengthMax * 1.5
      ? 'refuse'
      : meanTokenLength < t.meanTokenLengthMin || meanTokenLength > t.meanTokenLengthMax
        ? 'degrade'
        : 'accept',
    `The mean word length is ${meanTokenLength.toFixed(2)} characters, outside the ${t.meanTokenLengthMin} to ${t.meanTokenLengthMax} range that any natural language stays inside. A value near one means a space was inserted between every character, and a very high value means the spaces were dropped. Either way the token stream does not correspond to the words on the page.`,
    meanTokenLength < t.meanTokenLengthMin ? 'spurious-word-boundaries' : 'no-word-boundaries',
  );
  // Word length distributions are stable across subject matter but not across
  // languages: Russian and German words are simply longer. Comparing correct
  // Russian against the English curve produces a confident wrong finding, so
  // the check only runs when English is what we are claiming to measure.
  const englishProfileApplies = sample.bundledEnglish && sample.latinShare >= t.latinShareRequired;
  measurements['englishProfileApplies'] = englishProfileApplies ? 1 : 0;
  record(
    englishProfileApplies
      ? bandDown(wordLengthDivergence, t.wordLengthDivergenceRefuse, t.wordLengthDivergenceDegrade)
      : 'accept',
    `The distribution of word lengths differs from English by a total variation distance of ${wordLengthDivergence.toFixed(3)}. Word length distributions are remarkably stable across subject matter, so a large gap means the token boundaries are not the ones on the page. Check the extractor's handling of ligatures, hyphenation and column gutters.`,
    'malformed-prose',
  );
  record(
    floatingRate > 0.4 ? 'degrade' : 'accept',
    `${(floatingRate * 100).toFixed(1)} percent of punctuation marks are preceded by whitespace and followed by whitespace, which means the punctuation has been detached from the words it belongs to. This usually indicates that character positions were sorted incorrectly across a line.`,
    'malformed-prose',
  );
  record(
    tokens.length >= 200 && terminatorRate < 0.005 ? 'degrade' : 'accept',
    `Across ${tokens.length} tokens there are ${terminators} sentence terminators, which is far too few for prose of this length. Either the full stops were lost during extraction, in which case sentence splitting downstream will produce one gigantic chunk, or this content is not prose at all and should not be chunked as if it were.`,
    'malformed-prose',
  );

  const score = Math.min(
    scoreUp(spaceRate, t.spaceRateRefuse, t.spaceRateDegrade * 1.5),
    scoreDown(Math.abs(meanTokenLength - IDEAL_TOKEN_LENGTH), 1, 4),
    englishProfileApplies
      ? scoreDown(wordLengthDivergence, t.wordLengthDivergenceDegrade, t.wordLengthDivergenceRefuse)
      : 1,
  );

  return probe('structure', verdict, score, true, measurements, notes, cause);
}

/**
 * Vocabulary diversity, repeated lines and repeated phrases.
 *
 * The type to token ratio is measured inside fixed windows rather than over
 * the whole document, because the raw ratio falls as a document gets longer
 * for reasons that have nothing to do with extraction quality. Judged
 * globally, a healthy three hundred page contract looks more degenerate than
 * a broken one page memo.
 */
export function probeRepetition(sample: Sample, t: Thresholds): ProbeResult {
  const tokens = sample.tokens;
  const measurements: Record<string, number> = { tokens: tokens.length };

  if (tokens.length < t.minLexicalityTokens) {
    return probe(
      'repetition',
      'degrade',
      scoreUp(tokens.length, 0, t.minLexicalityTokens),
      false,
      measurements,
      [
        `There are only ${tokens.length} word tokens, which is too few to tell a repetitive extraction from a short one. This result is unverified rather than good.`,
      ],
      'sample-too-small',
    );
  }

  // Tabular content repeats by design: the same column headers, the same
  // units, the same three word row shape. Judged as prose it looks like an
  // extractor stuck in a loop, so the probe stands down for the same reason
  // the structure probe does.
  if (sample.proseRatio < t.proseRatioRequired) {
    return probe(
      'repetition',
      'degrade',
      0,
      false,
      measurements,
      [
        `Only ${(sample.proseRatio * 100).toFixed(1)} percent of the content sits on long lines of running text, so the vocabulary diversity and repeated phrase checks would be measuring a table against the statistics of prose. No repetition claim is made about this text.`,
      ],
      'non-prose-content',
    );
  }

  let ttrSum = 0;
  let windows = 0;
  for (let start = 0; start < tokens.length; start += TTR_WINDOW) {
    const window = tokens.slice(start, start + TTR_WINDOW);
    if (window.length < 50 && windows > 0) break;
    ttrSum += new Set(window).size / window.length;
    windows += 1;
  }
  const typeTokenRatio = windows === 0 ? 1 : ttrSum / windows;

  const lineCounts = new Map<string, number>();
  let countedLines = 0;
  for (const line of sample.lines) {
    if (line.length < 12) continue;
    countedLines += 1;
    lineCounts.set(line, (lineCounts.get(line) ?? 0) + 1);
  }
  let topLine = 0;
  for (const count of lineCounts.values()) topLine = Math.max(topLine, count);
  const topLineShare = countedLines === 0 ? 0 : topLine / countedLines;

  const trigramCounts = new Map<string, number>();
  for (let i = 0; i + 2 < tokens.length; i += 1) {
    const key = `${tokens[i] ?? ''} ${tokens[i + 1] ?? ''} ${tokens[i + 2] ?? ''}`;
    trigramCounts.set(key, (trigramCounts.get(key) ?? 0) + 1);
  }
  let topTrigram = 0;
  for (const count of trigramCounts.values()) topTrigram = Math.max(topTrigram, count);
  const trigramShare = trigramCounts.size === 0 ? 0 : topTrigram / Math.max(1, tokens.length - 2);

  measurements['typeTokenRatio'] = typeTokenRatio;
  measurements['topLineShare'] = topLineShare;
  measurements['topTrigramShare'] = trigramShare;

  const notes: string[] = [];
  let verdict: Verdict = 'accept';
  let cause: Diagnosis | undefined;
  const record = (v: Verdict, note: string): void => {
    if (v === 'accept') return;
    notes.push(note);
    cause = 'degenerate-repetition';
    verdict = meet(verdict, v);
  };

  record(
    bandUp(typeTokenRatio, t.typeTokenRatioRefuse, t.typeTokenRatioDegrade),
    `Within five hundred token windows only ${(typeTokenRatio * 100).toFixed(1)} percent of tokens are distinct, against roughly forty to sixty percent for prose. A vocabulary that narrow means the extractor is emitting the same handful of tokens over and over, which happens when a font mapping collapses many glyphs onto one character. The text will match almost any query weakly and no query well.`,
  );
  record(
    bandDown(topLineShare, t.topLineShareRefuse, t.topLineShareDegrade),
    `A single line accounts for ${(topLineShare * 100).toFixed(1)} percent of the substantial lines in the document. Some repetition is normal because running headers and footers repeat on every page, but at this level the repeated line is the extraction rather than the document. Strip page furniture before indexing, and check whether the body text was extracted at all.`,
  );
  record(
    bandDown(trigramShare, t.trigramShareRefuse, t.trigramShareDegrade),
    `The single most common three word sequence accounts for ${(trigramShare * 100).toFixed(1)} percent of all three word sequences. Real documents, including highly formulaic contracts, do not concentrate that hard. This is the signature of an extractor stuck in a loop over the same content stream.`,
  );

  const score = Math.min(
    scoreUp(typeTokenRatio, t.typeTokenRatioRefuse, t.typeTokenRatioDegrade * 1.5),
    scoreDown(topLineShare, t.topLineShareDegrade, t.topLineShareRefuse),
    scoreDown(trigramShare, t.trigramShareDegrade, t.trigramShareRefuse),
  );

  return probe('repetition', verdict, score, true, measurements, notes, cause);
}

/**
 * Is this text made of words.
 *
 * The only probe that can see the failure this module was built for, and the
 * reason for the whole package. A PDF whose subset fonts carry no ToUnicode
 * mapping extracts as glyph indices. When the subset was ordered by first use,
 * that mapping is a stable permutation, so every occurrence of "the" becomes
 * the same nonsense string. Length, spacing, punctuation, sentence lengths,
 * word length distribution, vocabulary diversity and script are all preserved
 * exactly. Only the identity of the words is destroyed.
 *
 * Three measurements are taken, in descending order of how much weight they
 * can carry:
 *
 *   FUNCTION WORD RATE is the load bearing one. Closed-class words are forty
 *   to fifty percent of running English regardless of subject, so their
 *   absence is decisive in a way that a general dictionary miss is not.
 *
 *   LEXICON HIT RATE corroborates it and catches the narrower case where
 *   function words survive but content words do not.
 *
 *   THE LETTER FREQUENCY SIGNATURE explains what happened. Compare the
 *   observed letter frequencies to English position by position and the gap
 *   is large; sort both curves first, discarding which letter is which, and
 *   the gap nearly vanishes. English frequencies wearing the wrong letters is
 *   what a substitution looks like from the outside.
 *
 * Entropy is reported and deliberately not used as a test. Entropy is
 * invariant under relabelling, so a pure permutation has exactly the entropy
 * of the original text and a check built on it sees nothing at all.
 */
export function probeLexicality(
  sample: Sample,
  t: Thresholds,
  lexicon: ReadonlySet<string>,
  functionWords: ReadonlySet<string>,
  context: LexicalityContext,
): ProbeResult {
  const tokens = sample.tokens;
  const { profile, letters } = letterProfile(sample.text);
  const sortedProfile = [...profile].sort((a, b) => b - a);
  const profileDivergence = totalVariation(profile, ENGLISH_LETTER_FREQUENCY);
  const sortedDivergence = totalVariation(sortedProfile, ENGLISH_LETTER_FREQUENCY_SORTED);
  const diacriticRate =
    sample.census.letters === 0 ? 0 : sample.census.extendedLatinLetters / sample.census.letters;

  const measurements: Record<string, number> = {
    tokens: tokens.length,
    letters,
    profileLetterDivergence: profileDivergence,
    sortedLetterDivergence: sortedDivergence,
    letterEntropyBits: entropyBits(profile),
    diacriticRate,
    latinShare: sample.latinShare,
  };

  if (tokens.length < t.minLexicalityTokens || sample.census.chars < t.minAssayChars) {
    return probe(
      'lexicality',
      'degrade',
      0,
      false,
      measurements,
      [
        `There is not enough text to judge whether it is made of words: ${tokens.length} tokens across ${sample.census.chars} characters, against a floor of ${t.minLexicalityTokens} tokens and ${t.minAssayChars} characters. A dictionary hit rate computed on a handful of tokens swings wildly on chance alone, so no claim is made here in either direction. Assay a larger extraction, and treat this document as unverified rather than as good.`,
      ],
      'sample-too-small',
    );
  }

  if (sample.latinShare < t.latinShareRequired) {
    return probe(
      'lexicality',
      'degrade',
      0,
      false,
      measurements,
      [
        `Only ${(sample.latinShare * 100).toFixed(1)} percent of the letters are Latin script, so the bundled English lexicon cannot judge this text. Reporting a near zero hit rate here would be a statement about the lexicon and not about the extraction. Pass a lexicon and function word list for the document's language to get a real verdict, and until then treat this extraction as unverified.`,
      ],
      'unsupported-script',
    );
  }

  if (sample.proseRatio < t.proseRatioRequired) {
    return probe(
      'lexicality',
      'degrade',
      0,
      false,
      measurements,
      [
        'Most of the content is not laid out as prose, so the word based probes cannot speak for it. Tables, figure captions, indexes and bibliographies all have low function word rates for entirely legitimate reasons, and refusing them would be wrong. Nothing here says the extraction is bad, only that this module did not verify it.',
      ],
      'non-prose-content',
    );
  }

  let functionHits = 0;
  let lexiconHits = 0;
  for (const token of tokens) {
    if (functionWords.has(token)) functionHits += 1;
    if (lexiconHit(token, lexicon)) lexiconHits += 1;
  }
  const functionWordRate = functionHits / tokens.length;
  const lexiconHitRate = lexiconHits / tokens.length;
  measurements['functionWordRate'] = functionWordRate;
  measurements['lexiconHitRate'] = lexiconHitRate;

  const substitutionSignature =
    letters >= t.minSignatureLetters &&
    sortedDivergence <= t.sortedLetterDivergenceMax &&
    profileDivergence >= t.profileLetterDivergenceMin;
  measurements['substitutionSignature'] = substitutionSignature ? 1 : 0;

  // A document-wide rate is itself an average, and averages hide exactly what
  // this module is here to find. Forty clean pages in front of two hundred and
  // sixty broken ones produce a comfortable overall hit rate while most of the
  // file is unreadable, so lexicality is also measured window by window and
  // the share of failing windows is a verdict in its own right.
  let failingWindows = 0;
  let windows = 0;
  for (let start = 0; start < tokens.length; start += TTR_WINDOW) {
    const window = tokens.slice(start, start + TTR_WINDOW);
    if (window.length < 100 && windows > 0) break;
    let hits = 0;
    for (const token of window) {
      if (functionWords.has(token)) hits += 1;
    }
    if (hits / window.length < t.functionWordRateRefuse) failingWindows += 1;
    windows += 1;
  }
  const windowFailureRate = windows === 0 ? 0 : failingWindows / windows;
  measurements['lexicalWindows'] = windows;
  measurements['failingWindowRate'] = windowFailureRate;

  const globalVerdict = meet(
    bandUp(functionWordRate, t.functionWordRateRefuse, t.functionWordRateAccept),
    bandUp(lexiconHitRate, t.lexiconHitRateRefuse, t.lexiconHitRateAccept),
  );
  // A single window is the whole document, so it says nothing the global rate
  // did not already say and is not allowed to speak twice.
  const windowVerdict =
    windows < 2
      ? 'accept'
      : bandDown(windowFailureRate, t.lexicalWindowFailureRefuse, t.lexicalWindowFailureDegrade);
  const verdict = meet(globalVerdict, windowVerdict);
  const score = Math.min(
    scoreUp(functionWordRate, 0, t.functionWordRateAccept),
    scoreUp(lexiconHitRate, 0, t.lexiconHitRateAccept),
    scoreDown(windowFailureRate, t.lexicalWindowFailureDegrade, t.lexicalWindowFailureRefuse),
  );

  if (verdict === 'accept') {
    return probe('lexicality', 'accept', score, true, measurements, []);
  }

  if (globalVerdict !== 'refuse' && windowVerdict !== 'accept') {
    return probe(
      'lexicality',
      verdict,
      score,
      true,
      measurements,
      [
        `Across the document ${(functionWordRate * 100).toFixed(2)} percent of tokens are English function words, which is unremarkable, but ${failingWindows} of the ${windows} five hundred token windows fall below ${(t.functionWordRateRefuse * 100).toFixed(0)} percent on their own. The good part of the file is carrying the bad part through the overall rate. That pattern is what a document with some pages in a broken font looks like, and it is also what a document with long tabular exhibits looks like, so open the file and check which. Do not index it as a whole until you know: a chunk from a failing window is unretrievable and nothing downstream will report it as missing.`,
      ],
      'partial-lexical-collapse',
    );
  }

  const rates = `Only ${(functionWordRate * 100).toFixed(2)} percent of tokens are closed-class English function words such as "the", "of" and "shall", against forty to fifty percent for any English prose whatever its subject, and only ${(lexiconHitRate * 100).toFixed(2)} percent of tokens resolve against the lexicon.`;

  if (verdict === 'degrade') {
    return probe(
      'lexicality',
      'degrade',
      score,
      true,
      measurements,
      [
        `${rates} That is low enough to be worth a human look and not low enough to call the extraction broken. Documents that legitimately land here are heavy in proper nouns, part numbers or a specialist vocabulary the bundled lexicon does not cover, so widen the lexicon before concluding anything about the extractor.`,
      ],
      'not-lexical',
    );
  }

  if (diacriticRate >= t.diacriticRateForeign) {
    return probe(
      'lexicality',
      'refuse',
      score,
      true,
      measurements,
      [
        `${rates} At the same time ${(diacriticRate * 100).toFixed(2)} percent of the letters carry diacritics, which a glyph remapping into the ASCII range does not produce, so this is most likely a Latin script language the bundled English lexicon does not cover. This module refuses rather than guesses, because "not English" and "not words" are different findings and it cannot tell them apart without a lexicon for the right language. Pass \`lexicon\` and \`functionWords\` for that language and assay again.`,
      ],
      'lexicon-language-mismatch',
    );
  }

  if (substitutionSignature && context.shapeIntact) {
    return probe(
      'lexicality',
      'refuse',
      score,
      true,
      measurements,
      [
        `${rates} Every other probe passed: the length, the spacing, the punctuation placement, the word length distribution and the vocabulary diversity are all exactly what a healthy document produces. The letter frequencies confirm what that combination means. Compared to English position by position they are off by ${profileDivergence.toFixed(3)}, but with the letter identities discarded and both curves sorted the gap falls to ${sortedDivergence.toFixed(3)}, which is English frequencies wearing the wrong letters. That is a stable one to one substitution, and in a PDF it means the embedded subset fonts have no ToUnicode CMap, so the extractor fell back to glyph indices ordered by first use. Do not index this text: it will never win a retrieval, and the missing document will look like a ranking problem for as long as you let it. Re-extract with OCR, or obtain a copy of the file with proper ToUnicode mappings.`,
      ],
      'glyph-index-text',
    );
  }

  return probe(
    'lexicality',
    'refuse',
    score,
    true,
    measurements,
    [
      `${rates} Text at that rate is not English prose, whatever else it may be. The most common causes are an extraction that produced glyph indices instead of characters, a document in a language this lexicon does not cover, and content that is not prose at all. Confirm which by rendering a page and comparing it against the extracted text, and pass a lexicon for the document's language if that is what it turns out to be.`,
    ],
    'not-lexical',
  );
}

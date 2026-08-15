import { describe, expect, it } from 'vitest';
import {
  assayExtraction,
  AssayError,
  DEFAULT_THRESHOLDS,
  ENGLISH_FUNCTION_WORDS,
  ENGLISH_LEXICON,
} from '../src/index.js';
import { englishDocument, SPANISH_FUNCTION_WORDS, SPANISH_LEXICON, SPANISH_TEXT } from './fixtures.js';

const CLEAN = englishDocument(6000, 4);

function thrown(run: () => unknown): AssayError {
  try {
    run();
  } catch (error) {
    if (error instanceof AssayError) return error;
    throw error;
  }
  throw new Error('expected an AssayError and none was thrown');
}

describe('input validation', () => {
  it('refuses a number instead of coercing it', () => {
    const error = thrown(() => assayExtraction(42 as unknown as string));
    expect(error.code).toBe('badInput');
    expect(error.message).toContain('must be a string');
  });

  it('refuses null', () => {
    expect(thrown(() => assayExtraction(null as unknown as string)).code).toBe('badInput');
  });

  it('refuses a Buffer-like object rather than guessing its encoding', () => {
    const error = thrown(() => assayExtraction({ length: 10 } as unknown as string));
    expect(error.message).toContain('decode it with a known encoding');
  });

  it('is an Error with a name', () => {
    const error = thrown(() => assayExtraction(1 as unknown as string));
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AssayError');
  });
});

describe('pages', () => {
  it('refuses zero', () => {
    expect(thrown(() => assayExtraction(CLEAN, { pages: 0 })).code).toBe('badOptions');
  });

  it('refuses a negative count', () => {
    expect(thrown(() => assayExtraction(CLEAN, { pages: -5 })).code).toBe('badOptions');
  });

  it('refuses a fractional count', () => {
    expect(thrown(() => assayExtraction(CLEAN, { pages: 1.5 })).message).toContain('whole number');
  });

  it('refuses NaN, which would make every comparison a silent pass', () => {
    const error = thrown(() => assayExtraction(CLEAN, { pages: Number.NaN }));
    expect(error.message).toContain('silent pass');
  });

  it('accepts being told nothing about pages', () => {
    expect(assayExtraction(CLEAN).probes.quantity.measurements['charsPerPage']).toBeUndefined();
  });
});

describe('word lists', () => {
  it('refuses a lexicon supplied without function words', () => {
    const error = thrown(() => assayExtraction(SPANISH_TEXT, { lexicon: SPANISH_LEXICON }));
    expect(error.code).toBe('badOptions');
    expect(error.message).toContain('functionWords');
    expect(error.message).toContain('refuse a good extraction');
  });

  it('refuses function words supplied without a lexicon', () => {
    const error = thrown(() =>
      assayExtraction(SPANISH_TEXT, { functionWords: SPANISH_FUNCTION_WORDS }),
    );
    expect(error.message).toContain('`lexicon`');
  });

  it('refuses an empty lexicon rather than failing every document against it', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, { lexicon: ['  ', ''], functionWords: ['the'] }),
    );
    expect(error.message).toContain('empty once blank entries are removed');
  });

  it('refuses a lexicon containing a non-string', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, {
        lexicon: ['the', 7 as unknown as string],
        functionWords: ['the'],
      }),
    );
    expect(error.message).toContain('entry of type number');
  });

  it('refuses a lexicon that is not iterable', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, {
        lexicon: 17 as unknown as Iterable<string>,
        functionWords: ['the'],
      }),
    );
    expect(error.message).toContain('must be iterable');
  });

  it('accepts a Set as readily as an array', () => {
    const assay = assayExtraction(SPANISH_TEXT, {
      lexicon: new Set(SPANISH_LEXICON),
      functionWords: new Set(SPANISH_FUNCTION_WORDS),
    });
    expect(assay.verdict).toBe('accept');
  });

  it('folds the function words into the lexicon so the two bands cannot contradict', () => {
    const assay = assayExtraction(CLEAN, {
      lexicon: ['zzzzz'],
      functionWords: [...ENGLISH_FUNCTION_WORDS],
    });
    const measurements = assay.probes.lexicality.measurements;
    expect(measurements['lexiconHitRate'] ?? 0).toBeGreaterThanOrEqual(
      measurements['functionWordRate'] ?? 1,
    );
  });

  it('lowercases and trims supplied words', () => {
    const assay = assayExtraction(SPANISH_TEXT, {
      lexicon: SPANISH_LEXICON.map((word) => `  ${word.toUpperCase()} `),
      functionWords: SPANISH_FUNCTION_WORDS.map((word) => word.toUpperCase()),
    });
    expect(assay.verdict).toBe('accept');
  });
});

describe('thresholds', () => {
  it('refuses a misspelled key instead of ignoring it', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, {
        thresholds: { functionWordRateAcept: 0.5 } as never,
      }),
    );
    expect(error.message).toContain('is not a known threshold');
  });

  it('refuses NaN', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, { thresholds: { functionWordRateAccept: Number.NaN } }),
    );
    expect(error.message).toContain('clean pass on text it had not checked');
  });

  it('refuses a negative value', () => {
    expect(
      thrown(() => assayExtraction(CLEAN, { thresholds: { spaceRateRefuse: -0.1 } })).code,
    ).toBe('badOptions');
  });

  it('refuses a rate above 1, which would disable the check silently', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, { thresholds: { functionWordRateAccept: 1.4 } }),
    );
    expect(error.message).toContain('permanently disabled');
  });

  it('allows counts above 1, because they are not rates', () => {
    const assay = assayExtraction(CLEAN, { thresholds: { minAssayChars: 500 } });
    expect(assay.verdict).toBe('accept');
  });

  it('applies a raised character floor', () => {
    const assay = assayExtraction(englishDocument(1200, 9), {
      thresholds: { minAssayChars: 20_000 },
    });
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('sample-too-small');
  });

  it('refuses an inverted accept and refuse pair', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, {
        thresholds: { functionWordRateAccept: 0.1, functionWordRateRefuse: 0.5 },
      }),
    );
    expect(error.message).toContain('wrong order');
  });

  it('refuses an inverted mean word length range', () => {
    const error = thrown(() =>
      assayExtraction(CLEAN, { thresholds: { meanTokenLengthMin: 12, meanTokenLengthMax: 4 } }),
    );
    expect(error.message).toContain('meanTokenLengthMax');
  });

  it('refuses thresholds that are not an object', () => {
    expect(
      thrown(() => assayExtraction(CLEAN, { thresholds: 3 as never })).message,
    ).toContain('must be an object of overrides');
  });

  it('ignores keys explicitly set to undefined', () => {
    const assay = assayExtraction(CLEAN, { thresholds: { minAssayChars: undefined } });
    expect(assay.verdict).toBe('accept');
  });

  it('does not let an override mutate the defaults', () => {
    assayExtraction(CLEAN, { thresholds: { minAssayChars: 9999 } });
    expect(DEFAULT_THRESHOLDS.minAssayChars).toBe(200);
  });

  it('publishes frozen defaults', () => {
    expect(Object.isFrozen(DEFAULT_THRESHOLDS)).toBe(true);
  });
});

describe('the bundled word lists', () => {
  it('is entirely lowercase', () => {
    for (const word of ENGLISH_LEXICON) expect(word).toBe(word.toLowerCase());
  });

  it('holds no duplicates', () => {
    expect(new Set(ENGLISH_LEXICON).size).toBe(ENGLISH_LEXICON.length);
  });

  it('contains every function word, so the hit rate can never sit below the function rate', () => {
    const lexicon = new Set(ENGLISH_LEXICON);
    for (const word of ENGLISH_FUNCTION_WORDS) expect(lexicon.has(word)).toBe(true);
  });

  it('keeps the closed class small enough to stay closed', () => {
    expect(ENGLISH_FUNCTION_WORDS.length).toBeGreaterThan(120);
    expect(ENGLISH_FUNCTION_WORDS.length).toBeLessThan(400);
  });
});

describe('error messages', () => {
  it('explains what went wrong in full sentences with no dashes', () => {
    const errors = [
      thrown(() => assayExtraction(1 as unknown as string)),
      thrown(() => assayExtraction(CLEAN, { pages: 0 })),
      thrown(() => assayExtraction(CLEAN, { lexicon: ['a'] })),
      thrown(() => assayExtraction(CLEAN, { thresholds: { spaceRateRefuse: 4 } })),
    ];
    for (const error of errors) {
      expect(error.message.length).toBeGreaterThan(120);
      expect(error.message.trimEnd().endsWith('.')).toBe(true);
      expect(error.message).not.toContain('—');
      expect(error.message).not.toContain('–');
    }
  });
});

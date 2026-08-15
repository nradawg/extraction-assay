import { describe, expect, it } from 'vitest';
import { assayExtraction, explain, meet, type ProbeName, type Verdict } from '../src/index.js';
import {
  englishDocument,
  imageOnlyPages,
  jargonDocument,
  JAPANESE_TEXT,
  repeatedHeader,
  RUSSIAN_TEXT,
  SPANISH_FUNCTION_WORDS,
  SPANISH_LEXICON,
  SPANISH_TEXT,
  sprinkle,
  substituteGlyphs,
  tableDocument,
} from './fixtures.js';

const CLEAN = englishDocument(42000);
const PROBE_NAMES: readonly ProbeName[] = [
  'quantity',
  'coverage',
  'structure',
  'repetition',
  'lexicality',
];

describe('quantity', () => {
  it('refuses an empty string', () => {
    const assay = assayExtraction('');
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('empty-extraction');
  });

  it('refuses whitespace with nothing in it', () => {
    const assay = assayExtraction('   \n\n\t  \n ');
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('empty-extraction');
  });

  it('refuses a string of zero width characters, which look like content by length', () => {
    const assay = assayExtraction('​'.repeat(5000));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('empty-extraction');
  });

  it('refuses page furniture from a scanned document', () => {
    const assay = assayExtraction(imageOnlyPages(300), { pages: 300 });
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('image-only-pages');
    expect(assay.probes.quantity.measurements['charsPerPage'] ?? 0).toBeLessThan(50);
  });

  it('degrades a thin but not empty extraction', () => {
    const assay = assayExtraction(englishDocument(12000, 3), { pages: 100 });
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('image-only-pages');
  });

  it('degrades rather than judging a sample too small to measure', () => {
    const assay = assayExtraction('The quick brown fox jumps over the lazy dog.');
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('sample-too-small');
    expect(assay.probes.lexicality.applicable).toBe(false);
  });

  it('accepts a healthy page count without complaint', () => {
    const assay = assayExtraction(CLEAN, { pages: 20 });
    expect(assay.probes.quantity.verdict).toBe('accept');
  });
});

describe('coverage', () => {
  it('refuses text peppered with replacement characters', () => {
    const assay = assayExtraction(sprinkle(CLEAN, '�', 300));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('decode-failure');
  });

  it('refuses text carrying Private Use code points', () => {
    const assay = assayExtraction(sprinkle(CLEAN, '', 300));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('unmapped-glyph-codes');
  });

  it('refuses literal cid markers, the honest form of the same fault', () => {
    const assay = assayExtraction(sprinkle(CLEAN, ' (cid:142) ', 300));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('unmapped-glyph-codes');
    expect(assay.reasons.join(' ')).toContain('ToUnicode CMap');
  });

  it('refuses UTF-8 that was read as Latin-1', () => {
    const assay = assayExtraction(sprinkle(CLEAN, 'Ã©', 400));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('decode-failure');
  });

  it('refuses control codes that mean binary was read as text', () => {
    const assay = assayExtraction(sprinkle(CLEAN, '', 300));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('decode-failure');
  });

  it('refuses tokens that mix Latin and Cyrillic letters', () => {
    const mixed = CLEAN.replace(/o/gu, (match, offset: number) =>
      offset % 2 === 0 ? 'о' : match,
    );
    const assay = assayExtraction(mixed);
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('mixed-script-tokens');
  });

  it('tolerates a handful of accented names in English text', () => {
    const assay = assayExtraction(CLEAN.replace(/the finance team/gu, 'the Zürich café team'));
    expect(assay.verdict).toBe('accept');
  });

  it('does not count soft hyphens as content', () => {
    const assay = assayExtraction(CLEAN);
    const withMarks = assayExtraction(sprinkle(CLEAN, '­', 500));
    expect(withMarks.verdict).toBe(assay.verdict);
  });
});

describe('structure', () => {
  it('refuses an extraction with every space dropped', () => {
    const assay = assayExtraction(CLEAN.replace(/ /gu, ''));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('no-word-boundaries');
  });

  it('refuses an extraction with a space between every character', () => {
    const assay = assayExtraction([...CLEAN].join(' '));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('spurious-word-boundaries');
  });

  it('refuses prose whose word lengths are nothing like a language', () => {
    const assay = assayExtraction(`${'wxq '.repeat(4000)}\n${'zzzzzzzzzzzzzzzz '.repeat(2000)}`);
    expect(assay.verdict).toBe('refuse');
  });

  it('degrades rather than judging tabular content', () => {
    const assay = assayExtraction(tableDocument(200));
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('non-prose-content');
    expect(assay.probes.structure.applicable).toBe(false);
    expect(assay.probes.repetition.applicable).toBe(false);
  });

  it('stands down on Japanese instead of calling it spaceless garbage', () => {
    const assay = assayExtraction(JAPANESE_TEXT);
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('unsupported-script');
    expect(assay.probes.structure.applicable).toBe(false);
  });

  it('does not judge Russian word lengths against the English curve', () => {
    const assay = assayExtraction(RUSSIAN_TEXT);
    expect(assay.probes.structure.verdict).toBe('accept');
    expect(assay.probes.structure.measurements['englishProfileApplies']).toBe(0);
    expect(assay.diagnosis).toBe('unsupported-script');
  });

  it('accepts prose that has been hard wrapped at a narrow column', () => {
    const narrow = CLEAN.split('\n')
      .flatMap((line) => line.match(/.{1,42}(\s|$)/gu) ?? [line])
      .join('\n');
    expect(assayExtraction(narrow).verdict).toBe('accept');
  });
});

describe('repetition', () => {
  it('refuses a document that is one header repeated', () => {
    const assay = assayExtraction(repeatedHeader(400));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('degenerate-repetition');
  });

  it('refuses a font mapping that collapsed onto one word', () => {
    const assay = assayExtraction(`${'porel '.repeat(6000)}`.trim());
    expect(assay.verdict).toBe('refuse');
  });

  it('accepts a long document with normal running headers', () => {
    const withHeaders = CLEAN.split('\n\n')
      .map((paragraph) => `Acme Holdings Limited, master services agreement\n${paragraph}`)
      .join('\n\n');
    expect(assayExtraction(withHeaders).verdict).toBe('accept');
  });

  it('measures diversity in windows so length does not look like decay', () => {
    const short = assayExtraction(englishDocument(6000, 5)).probes.repetition.measurements;
    const long = assayExtraction(englishDocument(60000, 5)).probes.repetition.measurements;
    expect(long['typeTokenRatio'] ?? 0).toBeGreaterThan(0.26);
    expect(Math.abs((long['typeTokenRatio'] ?? 0) - (short['typeTokenRatio'] ?? 0))).toBeLessThan(0.2);
  });
});

describe('lexicality', () => {
  it('accepts prose whose content words are all unknown', () => {
    const assay = assayExtraction(jargonDocument(10000));
    expect(assay.probes.lexicality.verdict).toBe('accept');
    expect(assay.verdict).toBe('accept');
  });

  it('refuses Spanish scored against the English lists, and says why', () => {
    const assay = assayExtraction(SPANISH_TEXT);
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('lexicon-language-mismatch');
    expect(assay.reasons.join(' ')).toContain('functionWords');
  });

  it('accepts the same Spanish once the right lists are supplied', () => {
    const assay = assayExtraction(SPANISH_TEXT, {
      lexicon: SPANISH_LEXICON,
      functionWords: SPANISH_FUNCTION_WORDS,
    });
    expect(assay.verdict).toBe('accept');
    expect(assay.diagnosis).toBe('plausible');
  });

  it('does not claim a verdict on a script it has no lexicon for', () => {
    const assay = assayExtraction(RUSSIAN_TEXT);
    expect(assay.probes.lexicality.applicable).toBe(false);
    expect(assay.probes.lexicality.verdict).toBe('degrade');
    expect(assay.verdict).not.toBe('accept');
  });

  it('degrades in the band between accept and refuse', () => {
    const assay = assayExtraction(CLEAN, {
      thresholds: { functionWordRateAccept: 0.9, functionWordRateRefuse: 0.1 },
    });
    expect(assay.probes.lexicality.verdict).toBe('degrade');
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('not-lexical');
  });

  it('rejoins words a page layout broke at the margin', () => {
    const broken = CLEAN.replace(/agreement/gu, 'agree-\nment');
    const clean = assayExtraction(CLEAN).probes.lexicality.measurements['lexiconHitRate'] ?? 0;
    const rejoined = assayExtraction(broken).probes.lexicality.measurements['lexiconHitRate'] ?? 0;
    expect(rejoined).toBeCloseTo(clean, 2);
  });

  it('strips possessives before looking a word up', () => {
    const text = `${'The company’s auditor reviewed the supplier’s invoice and the client’s account in full detail. '.repeat(
      12,
    )}`;
    const plain = text.replace(/’s/gu, '');
    const withMarks = assayExtraction(text).probes.lexicality.measurements['lexiconHitRate'] ?? 0;
    const without = assayExtraction(plain).probes.lexicality.measurements['lexiconHitRate'] ?? -1;
    expect(withMarks).toBe(without);
    expect(withMarks).toBeGreaterThan(0.7);
  });

  it('resolves plurals and participles through shallow suffix stripping', () => {
    const text = `${'The parties reviewed the agreements, recorded the payments and confirmed the amended schedules quickly. '.repeat(
      12,
    )}`;
    const assay = assayExtraction(text);
    expect(assay.probes.lexicality.measurements['lexiconHitRate'] ?? 0).toBeGreaterThan(0.9);
  });
});

describe('the verdict lattice', () => {
  it('takes the worst verdict, never an average', () => {
    expect(meet('accept', 'refuse')).toBe('refuse');
    expect(meet('degrade', 'accept')).toBe('degrade');
    expect(meet('refuse', 'degrade')).toBe('refuse');
    expect(meet('accept', 'accept')).toBe('accept');
  });

  it('is commutative, so probe order cannot change the answer', () => {
    const values: Verdict[] = ['accept', 'degrade', 'refuse'];
    for (const a of values) {
      for (const b of values) {
        expect(meet(a, b)).toBe(meet(b, a));
      }
    }
  });

  it('never accepts while any probe is inapplicable', () => {
    const samples = [
      '',
      'short text',
      tableDocument(200),
      JAPANESE_TEXT,
      RUSSIAN_TEXT,
      substituteGlyphs(CLEAN),
    ];
    for (const sample of samples) {
      const assay = assayExtraction(sample);
      const anyInapplicable = PROBE_NAMES.some((name) => !assay.probes[name].applicable);
      if (anyInapplicable) expect(assay.verdict).not.toBe('accept');
    }
  });

  it('reports a reason for every probe that did not accept', () => {
    const assay = assayExtraction(substituteGlyphs(CLEAN));
    const failing = PROBE_NAMES.filter((name) => assay.probes[name].verdict !== 'accept');
    expect(failing.length).toBeGreaterThan(0);
    for (const name of failing) expect(assay.probes[name].notes.length).toBeGreaterThan(0);
    expect(assay.reasons.length).toBeGreaterThan(0);
  });

  it('reports no reasons at all when everything accepts', () => {
    const assay = assayExtraction(CLEAN);
    expect(assay.reasons).toEqual([]);
    for (const name of PROBE_NAMES) expect(assay.probes[name].notes).toEqual([]);
  });

  it('names the root cause rather than its consequence', () => {
    // Replacement characters also wreck lexicality; the decoder is the finding.
    const assay = assayExtraction(sprinkle(substituteGlyphs(CLEAN), '�', 300));
    expect(assay.probes.lexicality.verdict).not.toBe('accept');
    expect(assay.diagnosis).toBe('decode-failure');
  });

  it('writes reasons as full sentences', () => {
    const assay = assayExtraction(substituteGlyphs(CLEAN));
    for (const reason of assay.reasons) {
      expect(reason.length).toBeGreaterThan(80);
      expect(reason.trimEnd().endsWith('.')).toBe(true);
      expect(reason.charAt(0)).toBe(reason.charAt(0).toUpperCase());
    }
  });

  it('never puts a dash in a reason', () => {
    const samples = ['', 'short', tableDocument(60), JAPANESE_TEXT, substituteGlyphs(CLEAN)];
    for (const sample of samples) {
      for (const reason of assayExtraction(sample).reasons) {
        expect(reason).not.toContain('—');
        expect(reason).not.toContain('–');
      }
    }
  });
});

describe('explain', () => {
  it('leads with the verdict and the diagnosis', () => {
    const line = explain(assayExtraction(substituteGlyphs(CLEAN)));
    expect(line.startsWith('REFUSE (glyph-index-text)')).toBe(true);
  });

  it('lists every probe with its score', () => {
    const line = explain(assayExtraction(CLEAN));
    for (const name of PROBE_NAMES) expect(line).toContain(name);
  });

  it('marks the probes that could not form an opinion', () => {
    expect(explain(assayExtraction(tableDocument(200)))).toContain('[not assessable]');
  });
});

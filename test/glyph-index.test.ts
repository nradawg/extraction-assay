/**
 * The hard case, attacked directly.
 *
 * Every test in this file uses a document whose letters have been permuted by
 * a stable one to one mapping, which is what a PDF with subset fonts and no
 * ToUnicode CMap hands an extractor. The naive implementation, a length
 * threshold, passes all of it. So does an average of the probe scores.
 */

import { describe, expect, it } from 'vitest';
import { assayExtraction, type ProbeName } from '../src/index.js';
import { CAESAR_13, englishDocument, substituteGlyphs } from './fixtures.js';

const CLEAN = englishDocument(42000);
const GLYPHS = substituteGlyphs(CLEAN);
const PROBE_NAMES: readonly ProbeName[] = [
  'quantity',
  'coverage',
  'structure',
  'repetition',
  'lexicality',
];

describe('the extraction that is long, well shaped and not words', () => {
  it('accepts the clean document', () => {
    const assay = assayExtraction(CLEAN, { pages: 20 });
    expect(assay.verdict).toBe('accept');
    expect(assay.diagnosis).toBe('plausible');
    expect(assay.reasons).toEqual([]);
  });

  it('refuses the same document after a stable letter substitution', () => {
    const assay = assayExtraction(GLYPHS, { pages: 20 });
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('glyph-index-text');
  });

  it('defeats a length threshold, because the length is identical', () => {
    expect(GLYPHS.length).toBe(CLEAN.length);
    expect(GLYPHS.length).toBeGreaterThan(40_000);
    expect(assayExtraction(CLEAN).verdict).toBe('accept');
    expect(assayExtraction(GLYPHS).verdict).toBe('refuse');
  });

  it('defeats an average of the probe scores', () => {
    const assay = assayExtraction(GLYPHS);
    const mean =
      PROBE_NAMES.reduce((total, name) => total + assay.probes[name].score, 0) / PROBE_NAMES.length;
    // The obvious combiner would call this a pass at any sane cutoff.
    expect(mean).toBeGreaterThan(0.7);
    expect(assay.verdict).toBe('refuse');
  });

  it('has four of five probes voting accept on the broken document', () => {
    const assay = assayExtraction(GLYPHS);
    const accepting = PROBE_NAMES.filter((name) => assay.probes[name].verdict === 'accept');
    expect(accepting).toEqual(['quantity', 'coverage', 'structure', 'repetition']);
    expect(assay.probes.lexicality.verdict).toBe('refuse');
  });

  it('measures structure identically on the clean and the broken document', () => {
    const clean = assayExtraction(CLEAN).probes.structure.measurements;
    const broken = assayExtraction(GLYPHS).probes.structure.measurements;
    expect(broken).toEqual(clean);
  });

  it('measures repetition identically on the clean and the broken document', () => {
    const clean = assayExtraction(CLEAN).probes.repetition.measurements;
    const broken = assayExtraction(GLYPHS).probes.repetition.measurements;
    expect(broken).toEqual(clean);
  });

  it('measures coverage identically on the clean and the broken document', () => {
    const clean = assayExtraction(CLEAN).probes.coverage.measurements;
    const broken = assayExtraction(GLYPHS).probes.coverage.measurements;
    expect(broken).toEqual(clean);
  });

  it('sees no entropy difference at all, because entropy cannot see a relabelling', () => {
    const clean = assayExtraction(CLEAN).probes.lexicality.measurements['letterEntropyBits'] ?? 0;
    const broken = assayExtraction(GLYPHS).probes.lexicality.measurements['letterEntropyBits'] ?? 0;
    expect(broken).toBeCloseTo(clean, 10);
  });

  it('collapses the function word rate from over 40 percent to under 2 percent', () => {
    const clean = assayExtraction(CLEAN).probes.lexicality.measurements['functionWordRate'] ?? 0;
    const broken = assayExtraction(GLYPHS).probes.lexicality.measurements['functionWordRate'] ?? 0;
    expect(clean).toBeGreaterThan(0.4);
    expect(broken).toBeLessThan(0.02);
  });

  it('finds English frequencies wearing the wrong letters', () => {
    const broken = assayExtraction(GLYPHS).probes.lexicality.measurements;
    // Position by position the letters are in the wrong places.
    expect(broken['profileLetterDivergence'] ?? 0).toBeGreaterThan(0.35);
    // With the identities discarded the curve is still English shaped.
    expect(broken['sortedLetterDivergence'] ?? 1).toBeLessThan(0.1);
    expect(broken['substitutionSignature']).toBe(1);
  });

  it('leaves the sorted frequency curve bit for bit identical', () => {
    const clean = assayExtraction(CLEAN).probes.lexicality.measurements['sortedLetterDivergence'];
    const broken = assayExtraction(GLYPHS).probes.lexicality.measurements['sortedLetterDivergence'];
    expect(broken).toBe(clean);
  });

  it('names the cause in the reason text so nobody debugs the ranker', () => {
    const assay = assayExtraction(GLYPHS);
    const reason = assay.reasons.join(' ');
    expect(reason).toContain('ToUnicode');
    expect(reason).toContain('glyph indices');
    expect(reason).toContain('retrieval');
  });

  it('is not tuned to one permutation', () => {
    const assay = assayExtraction(substituteGlyphs(CLEAN, CAESAR_13));
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('glyph-index-text');
  });

  it('still refuses after two permutations applied in sequence', () => {
    const twice = substituteGlyphs(substituteGlyphs(CLEAN), CAESAR_13);
    expect(assayExtraction(twice).verdict).toBe('refuse');
  });

  it('refuses a short substituted document too, on a smaller sample', () => {
    const short = substituteGlyphs(englishDocument(3000, 21));
    const assay = assayExtraction(short);
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('glyph-index-text');
  });

  it('reports the diagnosis even when the extraction is also thin per page', () => {
    // Volume is not shape, so a thin extraction must not suppress the finding
    // that explains it.
    const assay = assayExtraction(GLYPHS, { pages: 300 });
    expect(assay.probes.quantity.verdict).toBe('degrade');
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('glyph-index-text');
  });

  it('refuses a document that is only half broken', () => {
    const mid = Math.floor(CLEAN.length / 2);
    const half = CLEAN.slice(0, mid) + substituteGlyphs(CLEAN.slice(mid));
    const assay = assayExtraction(half);
    const lexicality = assay.probes.lexicality.measurements;
    // The document-wide rates are comfortable. The windows are not.
    expect(lexicality['functionWordRate'] ?? 0).toBeGreaterThan(0.2);
    expect(lexicality['failingWindowRate'] ?? 0).toBeGreaterThan(0.25);
    expect(assay.verdict).toBe('refuse');
    expect(assay.diagnosis).toBe('partial-lexical-collapse');
  });

  it('does not refuse a document with one bad window out of many', () => {
    const chunk = Math.floor(CLEAN.length / 13);
    const patched = CLEAN.slice(0, chunk) + substituteGlyphs(CLEAN.slice(chunk, chunk * 2)) + CLEAN.slice(chunk * 2);
    const assay = assayExtraction(patched);
    expect(assay.verdict).toBe('degrade');
    expect(assay.diagnosis).toBe('partial-lexical-collapse');
  });

  it('is deterministic', () => {
    const first = assayExtraction(GLYPHS);
    const second = assayExtraction(GLYPHS);
    expect(second.verdict).toBe(first.verdict);
    expect(second.diagnosis).toBe(first.diagnosis);
    expect(second.probes.lexicality.measurements).toEqual(first.probes.lexicality.measurements);
  });
});

# extraction-assay

Decide whether an extracted text is plausibly the document, and say so as accept, degrade or refuse.

```ts
import { assayExtraction, explain } from 'extraction-assay';

const assay = assayExtraction(text, { pages: 312 });

if (assay.verdict === 'refuse') {
  console.error(explain(assay));
  throw new Error(`extraction refused: ${assay.diagnosis}`);
}
if (assay.verdict === 'degrade') {
  index(text, { flagged: assay.diagnosis });
} else {
  index(text);
}
```

```
REFUSE (glyph-index-text)
  quantity    accept   1.000
  coverage    accept   1.000
  structure   accept   1.000
  repetition  accept   0.867
  lexicality  refuse   0.000
```

Zero runtime dependencies. Node builtins only.

## A length threshold cannot see the failure that matters

The obvious gate is one line: 42000 characters came out of a 312 page contract, so the extraction worked, so index it.

A PDF's embedded fonts are usually subsets, carrying only the glyphs the document actually uses. A subset needs a ToUnicode CMap to say which character each glyph index means. When that table is missing, the extractor has nothing to map through and falls back to emitting the glyph indices themselves. If the subset was built in order of first use, which is the common case, the fallback is a stable one to one substitution: every occurrence of "the" in the file becomes the same nonsense word, on page 1 and on page 312.

What comes out is 42000 characters with correct spaces, correct sentence lengths, correct word length distribution, correct punctuation placement, and a Latin script. Every measurement of quantity and every measurement of shape scores full marks. One thing moves: dictionary hit rate goes from about 85 percent to about 0.3 percent, and unigram entropy drifts roughly 0.4 bits above English.

The naive implementation measures how much text came out and never whether it is words, so 312 pages of unreadable output is filed under a green extraction-succeeded. The symptom arrives much later and in the wrong place. That document never wins a retrieval, which looks exactly like a relevance problem, and the investigation goes to the ranker instead of to the parser.

The test suite builds that document by permuting the letters of a clean one. Character count, word lengths, sentence lengths, punctuation, capitalisation and line breaks are bit for bit identical, and the module refuses it.

## Averaging the probes is the same bug in a different coat

Five probes run. Four of them measure the shape of the text and one measures whether it is words.

| probe | question | can it grant accept |
| --- | --- | --- |
| `quantity` | how much text, and how much per page | no |
| `coverage` | are the glyphs nameable, is it one script | no |
| `structure` | spacing, word lengths, punctuation placement | no |
| `repetition` | vocabulary diversity, repeated lines and phrases | no |
| `lexicality` | is this made of words | yes |

On the substituted document the four shape probes score 1.000, 1.000, 1.000 and 0.867. Lexicality scores 0.000. A weighted average is 0.773, and 0.773 of anything is a green light.

So the probes are combined with a **meet**, the greatest lower bound on the lattice `refuse < degrade < accept`. The worst probe wins outright, and nothing compensates for anything. There is no mean anywhere in the package. Probe scores are reported for dashboards and are never read back.

The corollary is that a probe which cannot form an opinion has to say so rather than abstain quietly. Every `ProbeResult` carries `applicable`, and an inapplicable probe returns `degrade`, never `accept`. "I could not check" and "I checked and it is fine" are different claims and only one of them earns a green light.

## What lexicality actually measures

Three numbers, in descending order of how much weight they can carry.

**Function word rate** does the work. Closed-class words (the, of, shall, with, that) are 40 to 50 percent of running English regardless of subject matter, because you cannot write an English sentence without them. A mortgage contract, a chemistry paper and a children's book all agree on it. Their absence is decisive in a way a general dictionary miss is not, and that robustness is the point: a document whose content words are all part numbers or transliterated proper nouns still has its function words, and a check built on dictionary hits alone would refuse it. There is a test for exactly that document.

**Lexicon hit rate** corroborates. The bundled list is about 1000 words, not a full dictionary, so the accept floor is set well below what a full dictionary would justify. Undershooting is the safe direction: it costs a degrade on an unusual document where overshooting would silently accept text that is not words.

**The letter frequency signature** explains what happened. Compare the observed letter frequencies to English position by position and the gap is large, 0.425 on the fixture. Sort both curves first, discarding which letter is which, and the gap falls to 0.061. English frequencies wearing the wrong letters is what a one to one substitution looks like from the outside, and that is what promotes the refusal from a generic `not-lexical` to a specific `glyph-index-text` with the ToUnicode CMap named in the reason text.

Entropy is measured, reported, and deliberately not used as a test. Entropy is invariant under relabelling, so a pure permutation has *exactly* the entropy of the original. There is a test asserting the two values are equal to ten decimal places, because a check built on entropy would see nothing at all.

## A document-wide rate is itself an average

Forty clean pages in front of 260 broken ones produce a comfortable overall function word rate while most of the file is unreadable. So lexicality is also measured in 500 token windows, and the share of failing windows is a verdict in its own right. A document that is half substituted has an overall function word rate of 22 percent, which passes, and 46 percent of its windows below the floor, which does not. It comes back `refuse` with `partial-lexical-collapse`.

## Where the shape probes earn their place

They cannot catch the hard case, and three of them return identical numbers on it. They are there for the failures lexicality cannot see:

- Whitespace and invisible formatting marks have a string length. Five thousand zero-width joiners pass a length check and are not a document.
- Every space dropped, so the whole line is one token and nothing will ever match it.
- A space wedged between every character, which is the same failure inverted.
- U+FFFD from a decoder that gave up, Private Use code points from a font only that font can read, literal `(cid:142)` markers from an extractor saying in plain language that it could not map a glyph.
- UTF-8 bytes read as Latin-1.
- A running header repeated until it drowned the body.
- Tokens mixing Latin and Cyrillic letters, which will never match a query typed in either script.

Each of those has a diagnosis of its own, and when several probes fail at once the root cause is reported rather than its consequence. Text full of U+FFFD also fails lexicality, but "the decoder gave up" is the finding that leads somewhere.

## Refusing to guess

Several situations look like a broken extraction and are not, and the module is built to say so rather than pick.

**Tables, indexes and bibliographies** have low function word rates for entirely legitimate reasons. When most of the content is not on long lines of running text, the structure, repetition and lexicality probes all stand down and the result is `degrade` with `non-prose-content`. Nothing says the extraction is bad, only that this module did not verify it. Glyph-index text cannot hide there: its prose ratio is 0.99.

**Han and Kana** do not separate words with spaces, so the spacing checks would read a healthy Japanese extraction as one with every space removed. The structure probe stands down instead.

**Word length distributions** are stable across subject matter but not across languages, so the English curve is only applied when English is what is being claimed. Correct Russian passes the structure probe rather than being called malformed.

**Spanish scored against English lists** produces a near zero function word rate, which is the exact fingerprint of substituted text. The module refuses, and the reason says that "not English" and "not words" are different findings that it cannot tell apart without a lexicon for the right language. Supply `lexicon` and `functionWords` for that language and the same document accepts.

The two word lists move together or not at all. Supplying a Spanish lexicon while leaving the English function words in place would refuse a perfectly good document and blame the extractor, and there is no safe way to infer the missing half, so it is an `AssayError`.

## Configuration errors are errors

`AssayError` is thrown, not returned, for input and configuration this module cannot interpret: a non-string text, a fractional or NaN page count, an empty word list, a misspelled threshold key, a rate above 1, an accept and refuse pair in the wrong order. A NaN threshold in particular is dangerous, because every comparison against it is false, so the check never fires and the probe reports a clean pass on text it never checked. Every message says what went wrong, why it matters and what to do.

## Known limitations

**The bundled lexicon is English only.** Latin-script documents in other languages come back `refuse` with `lexicon-language-mismatch` or `not-lexical` until you supply `lexicon` and `functionWords` for the right language. That is a deliberate refusal rather than a guess, but it does mean a multilingual corpus needs language detection in front of this module.

**A substitution is only visible against a language model.** The letter frequency signature separates "English wearing the wrong letters" from "another language", but only for languages whose sorted frequency curve differs enough. It cannot separate two languages with near identical curves, and it does nothing at all for a document short enough that the letter counts are noise. Below 400 letters the signature is not computed and the refusal falls back to the generic `not-lexical`.

**Diacritics are the tiebreaker between a foreign language and a glyph remapping**, on the reasoning that a remapping into the ASCII range does not produce them. A Latin-script language with no diacritics in the sample, or a broken font that happens to emit accented characters, will get the less useful of the two diagnoses. The verdict is `refuse` either way.

**A glyph remapping that is not one to one is harder.** If the subset collapsed several characters onto one, the letter frequency curve loses its English shape and the signature stops firing. Lexicality still refuses, but the diagnosis degrades to `not-lexical`.

**Thresholds are tuned against English prose of contract and report length.** Poetry, transcripts with heavy speaker labels, code listings and OCR output of forms will all sit closer to the bands than ordinary prose. Start by logging verdicts without acting on them.

**The prose ratio is a structural heuristic, not a layout parser.** A document that is half table and half prose is judged as prose, and a two column layout whose gutter was not detected may read as prose with damaged word lengths.

**This module reads text, not PDFs.** It cannot see the font dictionary, so it infers a missing ToUnicode CMap from the text alone. Where you can read the PDF structure directly, do that too: the two signals agree, and the direct one is cheaper to explain.

## Test

```bash
npm install
npm test   # 99 tests: glyph-index substitution, decode failures, non-prose content, script handling, configuration
```

Roughly 1850 lines of source across four files plus the entry point, which is over the range this repo usually targets. Most of the excess is full sentence reason text and the comments explaining why each probe stands down where it does, and none of it was cut to hit a number.

## License

MIT

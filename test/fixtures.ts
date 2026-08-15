/**
 * Deterministic fixtures. No randomness that a rerun could change.
 *
 * The important one is `substituteGlyphs`, which models exactly what a PDF
 * with subset fonts and no ToUnicode CMap hands an extractor: a stable one to
 * one letter mapping applied to the whole file, with spacing, punctuation,
 * casing, line breaks and digits untouched.
 */

export function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const SUBJECT = [
  'the receiving party',
  'each supplier',
  'the project manager',
  'this agreement',
  'the review committee',
  'the finance team',
  'the operating company',
  'any employee of the firm',
  'the licensed software',
  'the annual report',
  'the field engineer',
  'a majority of the members',
  'the parent company',
  'the local authority',
  'the design team',
  'the customer service group',
  'the auditing firm',
  'every subcontractor',
  'the research group',
  'the regional office',
  'the shipping department',
  'the second appendix',
  'the internal policy',
  'the pension fund',
  'the board of directors',
  'the lead investigator',
  'the quality manager',
  'the marketing division',
  'the training programme',
  'the insurance carrier',
  'the maintenance crew',
  'the disclosing party',
];

const VERB = [
  'shall provide',
  'must review',
  'will deliver',
  'agrees to publish',
  'intends to modify',
  'has approved',
  'may terminate',
  'continues to fund',
  'expects to complete',
  'declined to accept',
  'is required to disclose',
  'proposes to extend',
  'began to develop',
  'failed to record',
  'chose to retain',
  'hopes to reduce',
  'has already delivered',
  'will not amend',
  'shall maintain',
  'must confirm',
  'plans to replace',
  'agreed to license',
];

const OBJECT = [
  'the final schedule',
  'a written notice of termination',
  'the quarterly financial statement',
  'each of the listed materials',
  'any additional service fees',
  'the revised safety procedure',
  'a complete record of every change',
  'the original signed counterpart',
  'all confidential information',
  'the shared equipment register',
  'a summary of the outstanding risks',
  'the updated delivery plan',
  'the results of the internal audit',
  'every relevant supporting document',
  'the current insurance certificate',
  'a detailed breakdown of the costs',
  'the agreed performance measures',
  'the list of approved suppliers',
  'a copy of the executed amendment',
  'the annual training records',
  'the corrected invoice',
  'the software licence key',
];

const TAIL = [
  'within thirty days of the effective date',
  'at no additional cost to the customer',
  'under the terms described in section four',
  'before the end of the current fiscal year',
  'unless the parties agree otherwise in writing',
  'in accordance with the applicable local law',
  'for the duration of the initial term',
  'on a monthly basis throughout the project',
  'without any further notice to the other party',
  'as soon as the relevant approval is obtained',
  'except where a longer period is required',
  'together with a short written explanation',
];

const CONNECTIVE = [
  'However',
  'In addition',
  'As a result',
  'For this reason',
  'At the same time',
  'In practice',
  'Where that is not possible',
  'Under normal conditions',
  'Once the review is complete',
  'Before any payment is made',
  'If the schedule slips again',
  'Given the size of the order',
];

const MODAL = ['must', 'should', 'may', 'will', 'shall'];

const BARE_VERB = [
  'review',
  'publish',
  'replace',
  'record',
  'confirm',
  'extend',
  'deliver',
  'approve',
  'retain',
  'reduce',
  'disclose',
  'complete',
];

function pick<T>(pool: readonly T[], rand: () => number): T {
  const index = Math.min(pool.length - 1, Math.floor(rand() * pool.length));
  return pool[index] as T;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function sentence(rand: () => number): string {
  const shape = Math.floor(rand() * 5);
  const a = pick(SUBJECT, rand);
  const b = pick(SUBJECT, rand);
  const v = pick(VERB, rand);
  const o = pick(OBJECT, rand);
  const o2 = pick(OBJECT, rand);
  const tail = pick(TAIL, rand);
  const conn = pick(CONNECTIVE, rand);
  const modal = pick(MODAL, rand);
  const bare = pick(BARE_VERB, rand);

  switch (shape) {
    case 0:
      return `${capitalise(a)} ${v} ${o} ${tail}.`;
    case 1:
      return `${conn}, ${a} ${v} ${o}.`;
    case 2:
      return `If ${a} ${modal} ${bare} ${o}, ${b} ${v} ${o2} ${tail}.`;
    case 3:
      return `${capitalise(a)} ${v} ${o} and ${modal} ${bare} ${o2}.`;
    default:
      return `${capitalise(a)} ${modal} ${bare} ${o} ${tail}, and ${b} ${v} ${o2}.`;
  }
}

function wrap(text: string, width: number): string {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line.length === 0) line = word;
    else if (line.length + 1 + word.length <= width) line = `${line} ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines.join('\n');
}

/** Varied English prose of roughly `targetChars` characters, wrapped like a page. */
export function englishDocument(targetChars: number, seed = 7): string {
  const rand = lcg(seed);
  const paragraphs: string[] = [];
  let total = 0;
  let section = 1;
  while (total < targetChars) {
    const sentences: string[] = [];
    const count = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < count; i += 1) sentences.push(sentence(rand));
    const heading = rand() < 0.18 ? `Section ${section++}. General provisions and scope\n` : '';
    const paragraph = heading + wrap(sentences.join(' '), 88);
    paragraphs.push(paragraph);
    total += paragraph.length + 2;
  }
  return paragraphs.join('\n\n');
}

const PLAIN = 'abcdefghijklmnopqrstuvwxyz';
/** A fixed permutation, standing in for a subset ordered by first use. */
const CIPHER = 'qwertyuiopasdfghjklzxcvbnm';

/**
 * Apply a stable one to one letter substitution.
 *
 * Everything except the identity of the letters survives: character count,
 * word lengths, sentence lengths, punctuation, capitalisation, digits, line
 * breaks and paragraph breaks are all bit for bit the same shape.
 */
export function substituteGlyphs(text: string, cipher: string = CIPHER): string {
  let out = '';
  for (const ch of text) {
    const lower = ch.toLowerCase();
    const index = PLAIN.indexOf(lower);
    if (index === -1) {
      out += ch;
      continue;
    }
    const mapped = cipher.charAt(index);
    out += ch === lower ? mapped : mapped.toUpperCase();
  }
  return out;
}

/** A Caesar shift, the other common shape a first-use subset ordering takes. */
export const CAESAR_13 = 'nopqrstuvwxyzabcdefghijklm';

/** Sprinkle `marker` through `text` roughly `count` times. */
export function sprinkle(text: string, marker: string, count: number): string {
  const step = Math.max(1, Math.floor(text.length / count));
  let out = '';
  for (let i = 0; i < text.length; i += step) {
    out += text.slice(i, i + step) + marker;
  }
  return out;
}

/** A running header repeated until it is the whole document. */
export function repeatedHeader(times = 400): string {
  const header = 'CONFIDENTIAL DRAFT: internal circulation only, do not distribute outside company';
  return Array.from({ length: times }, () => header).join('\n');
}

/** A scanned document: page furniture and nothing else. */
export function imageOnlyPages(pages = 300): string {
  return Array.from({ length: pages }, (_unused, i) => `Page ${i + 1} of ${pages}`).join('\n');
}

/** Spanish prose with the diacritics a real Latin script language carries. */
export const SPANISH_TEXT = [
  'El contrato establece que la empresa debe entregar el informe anual antes del final del',
  'ejercicio, y que ninguna de las partes podrá modificar las condiciones sin el consentimiento',
  'escrito de la otra. La dirección técnica revisará cada uno de los materiales entregados y',
  'confirmará por escrito que cumplen con la normativa aplicable en la región donde se realiza',
  'el trabajo. Si el proveedor no presenta la documentación completa dentro del plazo acordado,',
  'el comité de revisión podrá suspender los pagos pendientes hasta que se corrija la omisión.',
  'Además, la compañía mantendrá un registro detallado de todas las comunicaciones relacionadas',
  'con el proyecto, incluyendo las solicitudes de cambio y las respuestas correspondientes.',
  'Cada empleado que participe en el desarrollo del programa recibirá formación específica sobre',
  'las medidas de seguridad, y firmará un acuerdo de confidencialidad antes de acceder a la',
  'información reservada. La responsabilidad de la empresa quedará limitada al importe total',
  'pagado durante los doce meses anteriores a la fecha en que se produjo el incidente.',
  'Las partes acuerdan que cualquier controversia derivada de este documento será resuelta',
  'mediante negociación directa, y solamente cuando esa vía resulte insuficiente se acudirá al',
  'procedimiento formal previsto en el anexo segundo. El presente acuerdo entrará en vigor en',
  'la fecha de la última firma y permanecerá vigente durante un período inicial de tres años.',
].join('\n');

export const SPANISH_FUNCTION_WORDS = `
el la los las un una unos unas de del al a en por para con sin sobre entre hasta desde durante ante tras
y o u ni que si no se lo le les su sus mi mis tu tus nuestro nuestra este esta estos estas ese esa eso
cada todo toda todos todas otro otra otras cual cuales quien quienes cuando donde como porque aunque
mientras pero mas menos muy ya tambien tanto cualquier ninguna ninguno alguna alguno es son era fue ser
estar esta estan ha han haber debe deben podra podran sera seran cuyo cuya lo la mismo misma
más también será serán podrá podrán está están período
`
  .split(/\s+/u)
  .filter(Boolean);

export const SPANISH_LEXICON = `
contrato establece empresa entregar informe anual antes final ejercicio partes modificar condiciones
consentimiento escrito otra direccion tecnica revisara uno materiales entregados confirmara cumplen
normativa aplicable region donde realiza trabajo proveedor presenta documentacion completa dentro plazo
acordado comite revision suspender pagos pendientes corrija omision ademas compania mantendra registro
detallado comunicaciones relacionadas proyecto incluyendo solicitudes cambio respuestas correspondientes
empleado participe desarrollo programa recibira formacion especifica medidas seguridad firmara acuerdo
confidencialidad acceder informacion reservada responsabilidad quedara limitada importe total pagado doce
meses anteriores fecha produjo incidente acuerdan controversia derivada documento resuelta mediante
negociacion directa solamente via resulte insuficiente acudira procedimiento formal previsto anexo segundo
presente entrara vigor ultima firma permanecera vigente inicial tres anos parte servicio precio calidad
dirección técnica revisará confirmará documentación omisión compañía mantendrá además solicitudes
específica formación firmará información quedará negociación acudirá entrará última permanecerá años
`
  .split(/\s+/u)
  .filter(Boolean);

/** Russian prose: correct extraction in a script the bundled lexicon cannot judge. */
export const RUSSIAN_TEXT = [
  'Настоящий договор определяет порядок передачи конфиденциальной информации между сторонами и',
  'устанавливает обязанности получающей стороны по её защите в течение всего срока действия.',
  'Получающая сторона обязуется использовать полученные сведения исключительно для целей проекта',
  'и не передавать их третьим лицам без предварительного письменного согласия другой стороны.',
  'Отчёт о выполненных работах представляется не позднее последнего рабочего дня каждого месяца,',
  'а окончательный расчёт производится после подписания акта приёмки обеими сторонами договора.',
  'Любые изменения условий оформляются дополнительным соглашением и вступают в силу с даты подписания.',
].join('\n');

/** Japanese prose, a script this module does not segment or score. */
export const JAPANESE_TEXT = [
  '本契約は、受領当事者が開示当事者から提供された秘密情報を適切に管理することを目的として締結されるものである。',
  '受領当事者は、当該情報を本契約の目的以外に使用してはならず、事前の書面による承諾なく第三者に開示してはならない。',
  '各当事者は、契約期間中および契約終了後も、この義務を継続して負うものとする。',
  '報告書は毎月末日までに提出され、担当責任者の確認を受けたうえで保管されるものとする。',
  '本契約に関して紛争が生じた場合には、まず両当事者の協議によって解決を図るものとする。',
  '協議によって解決に至らない場合には、所定の手続に従って処理されるものとする。',
].join('\n');

const ONSET = ['b', 'br', 'd', 'dr', 'f', 'fl', 'g', 'gr', 'k', 'kl', 'm', 'n', 'p', 'pr', 's', 'st', 't', 'tr', 'v', 'z'];
const NUCLEUS = ['a', 'e', 'i', 'o', 'u', 'ai', 'ea', 'ou'];
const CODA = ['', 'n', 'r', 'l', 's', 't', 'm', 'nd', 'st', 'rk'];

function pseudoWord(rand: () => number): string {
  const syllables = 2 + Math.floor(rand() * 2);
  let word = '';
  for (let i = 0; i < syllables; i += 1) {
    word += pick(ONSET, rand) + pick(NUCLEUS, rand) + (i === syllables - 1 ? pick(CODA, rand) : '');
  }
  return word;
}

const KEEP_AS_IS = new Set(
  `a an the this that these those each every all both some any no other same such
i it we they them their its his her who which what
is are was were be been being do does did have has had
will would shall should can could may might must
and or but nor for yet so because although while if then than as when where why how whether
of in on at to from by with without within into over under above below between among through during
before after against about across along around near out up down per via not only just also even still too very
`
    .split(/\s+/u)
    .filter(Boolean),
);

/**
 * English prose whose content words have been replaced by pronounceable
 * non-words, one to one so the vocabulary stays as varied as the original.
 *
 * Stands in for a document heavy in part numbers, chemical names, transliterated
 * proper nouns or a specialist vocabulary the bundled lexicon does not carry.
 * The grammar is untouched, so the function word rate holds up. A check built
 * on dictionary hits alone refuses this document; this one must not.
 */
export function jargonDocument(targetChars: number, seed = 11): string {
  const base = englishDocument(targetChars, seed);
  const rand = lcg(seed + 1);
  const mapping = new Map<string, string>();
  return base.replace(/[A-Za-z]+/gu, (word) => {
    const lower = word.toLowerCase();
    if (KEEP_AS_IS.has(lower)) return word;
    let mapped = mapping.get(lower);
    if (mapped === undefined) {
      mapped = rand() < 0.7 ? pseudoWord(rand) : lower;
      mapping.set(lower, mapped);
    }
    if (word.charAt(0) === word.charAt(0).toUpperCase()) {
      return mapped.charAt(0).toUpperCase() + mapped.slice(1);
    }
    return mapped;
  });
}

/** A page of tabular content: legitimate output, not prose. */
export function tableDocument(rows = 120): string {
  const lines: string[] = ['Item\tQty\tUnit\tTotal'];
  for (let i = 1; i <= rows; i += 1) {
    lines.push(`SKU-${1000 + i}\t${(i % 17) + 1}\t${(i * 3.5).toFixed(2)}\t${(i * 11.25).toFixed(2)}`);
  }
  return lines.join('\n');
}

/** Build a credential-shaped string at runtime so no literal ships in the repo. */
export function fakeSecret(): string {
  return `${['s', 'k', '_'].join('')}${'live'}_${'0'.repeat(24)}`;
}

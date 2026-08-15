/**
 * Reference data for the lexicality probe.
 *
 * The lists are deliberately small. A full dictionary is not needed and is
 * actively worse for this job: the question is not "is every token a word"
 * (no real document passes that) but "does this text spend its tokens the
 * way running prose spends them". Closed-class function words answer that
 * with a few hundred entries and almost no domain sensitivity.
 */

/**
 * Closed-class words: articles, pronouns, prepositions, conjunctions,
 * auxiliaries, determiners.
 *
 * WHY these carry the probe rather than a general dictionary: the share of
 * running English text made up of function words sits near 40 to 50 percent
 * whatever the subject matter. A mortgage contract, a chemistry paper and a
 * children's book all agree on it, because you cannot write an English
 * sentence without them. That makes the measurement robust against the false
 * positive that sinks dictionary-based checks, namely a legitimate document
 * whose content words are almost all jargon, part numbers or proper nouns.
 *
 * The class is closed, so these are matched exactly with no morphology.
 */
const FUNCTION_WORDS_RAW = `
a an the this that these those each every either neither some any no all both few many much most other another same such
i me my mine myself you your yours he him his she her hers it its we us our ours they them their theirs one ones
who whom whose which what someone something anyone anything everyone everything nobody nothing
is am are was were be been being do does did doing done have has had having
will would shall should can could may might must ought need dare let
and or but nor for yet so because although though while whereas unless until since if then than as
when where why how whether that there here
of in on at to from by with without within into onto upon over under above below beneath beside besides
between among through throughout during before after against across along around behind beyond near off out
outside inside toward towards up down per via like unlike despite about
not only just also even still too very quite rather almost always never often sometimes again once ever
more less least more further furthermore however therefore thus hence moreover otherwise instead
`;

/**
 * General high-frequency vocabulary plus the common contract and report
 * words that dominate the documents this module was written for.
 *
 * Coverage of running English text by a list this size lands near 70 to 80
 * percent by token, not the 95 percent a full dictionary reaches, so the
 * accept floor for the hit rate is set well below what a full dictionary
 * would justify. Undershooting the floor is the safe direction: it costs a
 * degrade on an unusual document, where overshooting would silently accept
 * text that is not words.
 */
const CONTENT_WORDS_RAW = `
able about above accept access account act action activity actual add addition additional address administration
advance advantage affiliate age agency agent agree agreement air allow almost alone along already also amend amendment
among amount analysis announce annual answer appear application apply appoint approach appropriate approve arbitration
area argue arm arrive art article ask aspect assess asset assign assignee assignment assignor assist associate assume
attach attempt attend attention author authority available avoid award aware away
back bad balance bank base basic basis bear beautiful become begin behalf behavior believe benefit best better big
bill bind board body book border born break bring build building business buy
call capacity capital car card care carry case cash cause center central century certain chain chair challenge chance
change channel character charge check child choice choose church circumstance citizen city civil claim class clear client
close code collect college color combine come comment commercial commission commit committee common community company
compare compete complete complex comply component computer concern condition conduct conference confidential
confidentiality confirm connect consent consider consist constitute construction consumer contact contain content context
continue contract contribute control convert copy corporate correct cost council count country county couple course court
covenant cover create credit crime crisis critical cross culture current customer cut
damage danger data date daughter day deal death debate debt decade decide decision declare decrease deep defense define
degree deliver delivery demand democratic department depend describe design despite detail determine develop development
device difference different difficult direct direction director disclose disclosure discover discuss disease display
dispute distribute district document dollar domestic door doubt draw dream drive drop drug due duty
each early earn earth ease east easy economic economy edge education effect effective effort eight either election
electric element emerge emergency employ employee employer end energy enforce engage engine enjoy enough enter enterprise
entire entity entitle environment equal equipment error escape especially essential establish estate estimate evaluate
evening event evidence exact examine example exceed except exchange execute execution executive exercise exhibit exist
expect expense experience expert explain express extend extent external
face fact factor fail failure fair fall family far farm fast father favor fear feature federal fee feel field figure file
fill film final finance financial find fine finish fire firm first fiscal fish five fix floor focus follow food foot force
foreign forest forget form formal former forward found four frame free frequency fresh friend front full function fund
future
game garden gas gather general generate generation get girl give glass global goal gold good govern governing government
grant great green ground group grow growth guard guest guide
hair half hand handle happen happy hard head health hear heart heat heavy help hereby herein hereof hereto hereunder high
history hit hold hole home honor hope horse hospital host hot hotel hour house housing huge human hundred husband
idea identify image imagine immediate impact implement importance important impose improve include income increase
indemnify indemnification indemnity indeed independent index indicate individual industry influence inform information
initial injury institution instruction instrument insurance intellectual intend interest internal international internet
interpret interview introduce invest investment involve issue item
job join joint judge jurisdiction justice
keep key kill kind king kitchen knowledge know
labor lack land language large last late later laugh law lawyer lay lead leader learn lease least leave left legal length
lessee lessor lesson letter level liability liable library license licensee licensor lie life light limit line list listen
little live loan local locate location long look lose loss lot love low
machine magazine main maintain major make man manage management manager manner manufacture map margin mark market marriage
material matter maximum mean measure media medical meet meeting member memory mention message method middle military
million mind minimum minute miss mission model modern modify moment money monitor month moral morning mortgage mother
motion move movement movie music
name nation national natural nature near necessary need negotiate network new news newspaper next nice night nine none
normal north note notice notify notwithstanding now number
object obligation observe obtain occur ocean offer office officer official oil old open operate operation opinion
opportunity option order organization origin original outcome output overall owner
page pain paper parent park part participant particular partner party pass past patient pattern pay payment peace people
percent perfect perform performance period permit person personal phone physical pick picture piece place plan plant play
player please point police policy political politics poor popular population portion position positive possible post
potential power practice prefer prepare present president press pressure prevent previous price primary prime principal
principle print prior private probably problem procedure proceed process produce product production professional profit
program progress project promise promote property proposal propose protect prove provide provision public publish pull
purchase purpose push put
quality quarter question quick quiet quote
race radio raise range rapid rate reach react read ready real reality realize reason receive recent recognize recommend
record recover reduce refer reference reflect reform refuse regard region register regular regulation reject relate
relation relationship release relevant reliable rely remain remedy remember remove render rent repair repeat replace reply
report represent request require requirement research reserve resident resolve resource respect respond response
responsibility rest restrict result retain return revenue review revise reward rich right rise risk road role room rule run
safe safety sale sample satisfy save say scale scene schedule scheme school science score screen sea search season seat
second section sector secure security see seek seem select sell send senior sense separate series serious serve service
session set settle seven several severability severe share sheet shift ship shop short show side sign signature significant
similar simple sing single sir site situation six size skill skin small smile social society soft software soil soldier
solution solve son song soon sort sound source south space speak special specific specify speech speed spend spirit split
sport spring staff stage stand standard star start state statement station status stay step stock stop store story strategy
street strength strike strong structure student study style subject submit subsequent subsidiary succeed success sudden
suffer sufficient suggest summer supply support suppose sure surface survey survive suspend system
table take talk target task tax teach teacher team technical technology telephone television tell temperature ten tend term
terminate termination test text thank theory thing think third thought thousand threat three thereof therein time title
today together tone tonight tool top total touch tour town trade tradition traffic train transaction transfer transport
travel treat treatment tree trial trouble true trust truth try turn twenty two type
unable understand undertake union unique unit united university update use user usual
valid value variable variety various vary vehicle version victim video view village violate visit voice volume vote
wait waiver walk wall want war warrant warranty watch water way wear week weight welcome well west western wheel wheel white
whole wide wife wild win wind window wine winter wish witness woman wonder wood word work worker world worry worth write
writing written wrong
yard year yes yesterday yield young
`;

function pack(raw: string): readonly string[] {
  return raw.split(/\s+/u).filter((word) => word.length > 0);
}

/** The closed-class list used by the lexicality probe. Exported for inspection. */
export const ENGLISH_FUNCTION_WORDS: readonly string[] = pack(FUNCTION_WORDS_RAW);

/** Function words plus general vocabulary. Exported for inspection. */
export const ENGLISH_LEXICON: readonly string[] = [
  ...new Set([...ENGLISH_FUNCTION_WORDS, ...pack(CONTENT_WORDS_RAW)]),
];

/**
 * Relative frequency of a through z in English text, normalised to sum to 1.
 *
 * Used twice, and the second use is the interesting one. Compared position
 * by position it says "are the letters where English puts them". Compared
 * after sorting both sides it says "does the frequency curve have the shape
 * English has", with the letter identities thrown away. Text that answers no
 * to the first and yes to the second is English wearing the wrong labels.
 */
export const ENGLISH_LETTER_FREQUENCY: readonly number[] = normalise([
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406,
  6.749, 7.507, 1.929, 0.095, 5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074,
]);

/** The same curve with the letter identities discarded, largest first. */
export const ENGLISH_LETTER_FREQUENCY_SORTED: readonly number[] = [...ENGLISH_LETTER_FREQUENCY].sort(
  (a, b) => b - a,
);

/**
 * Share of English word tokens by length, for lengths 1 through 10, with
 * index 10 holding everything of length 11 or more.
 *
 * This is one of the probes the hard case passes with full marks, and it is
 * kept anyway because it catches a different family of extraction failures:
 * text with every space dropped, and text with a space wedged between every
 * character.
 */
export const ENGLISH_WORD_LENGTH_PROFILE: readonly number[] = normalise([
  0.032, 0.176, 0.19, 0.153, 0.107, 0.088, 0.072, 0.054, 0.038, 0.026, 0.064,
]);

function normalise(values: readonly number[]): number[] {
  let total = 0;
  for (const value of values) total += value;
  return values.map((value) => (total > 0 ? value / total : 0));
}

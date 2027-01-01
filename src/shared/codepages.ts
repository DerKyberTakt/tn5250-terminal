/**
 * The host code pages the settings page offers: number, the label a person looks for, and the
 * words (country, language) the filter field also matches.
 */
export interface CodePageEntry {
  ccsid: number;
  /** Shown in the list, starts with the number. */
  label: string;
  /** Extra words that find the page: countries, languages, other names. */
  words: string[];
}

const ENGLISH_US = ['english', 'usa', 'america', 'canada', 'canadian', 'dutch', 'netherlands', 'portuguese', 'portugal', 'brazil', 'brazilian'];
const LATIN2 = ['latin', 'czech', 'slovak', 'slovakia', 'slovenian', 'slovenia', 'polish', 'poland', 'hungarian', 'hungary', 'croatian', 'croatia', 'romanian', 'romania', 'serbian'];

export const CODE_PAGES: readonly CodePageEntry[] = [
  { ccsid: 37, label: '037 United States', words: ENGLISH_US },
  { ccsid: 273, label: '273 Germany / Austria', words: ['german', 'deutsch', 'austrian', 'austria', 'deutschland'] },
  { ccsid: 277, label: '277 Denmark / Norway', words: ['danish', 'norwegian', 'dansk', 'norsk'] },
  { ccsid: 278, label: '278 Finland / Sweden', words: ['finnish', 'swedish', 'suomi', 'svenska'] },
  { ccsid: 280, label: '280 Italy', words: ['italian', 'italiano'] },
  { ccsid: 284, label: '284 Spain / Latin America', words: ['spanish', 'espanol', 'mexico', 'argentina', 'chile'] },
  { ccsid: 285, label: '285 United Kingdom', words: ['english', 'british', 'uk', 'england', 'britain', 'great'] },
  { ccsid: 297, label: '297 France', words: ['french', 'francais'] },
  { ccsid: 500, label: '500 International', words: ['multinational', 'belgium', 'belgian', 'switzerland', 'swiss', 'mncs', 'albanian', 'albania'] },
  { ccsid: 870, label: '870 Latin-2: Czech, Slovak, Polish, Hungarian, Croatian, Romanian ...', words: LATIN2 },
  { ccsid: 871, label: '871 Iceland', words: ['icelandic'] },
  { ccsid: 875, label: '875 Greece', words: ['greek'] },
  { ccsid: 424, label: '424 Hebrew', words: ['israel', 'israeli'] },
  { ccsid: 1025, label: '1025 Cyrillic', words: ['bulgarian', 'bulgaria', 'russian', 'russia', 'macedonian', 'macedonia', 'serbian', 'serbia'] },
  { ccsid: 1026, label: '1026 Turkey', words: ['turkish'] },
  { ccsid: 1140, label: '1140 United States (euro)', words: ENGLISH_US },
  { ccsid: 1141, label: '1141 Germany (euro)', words: ['german', 'deutsch', 'austrian', 'austria'] },
  { ccsid: 1142, label: '1142 Denmark / Norway (euro)', words: ['danish', 'norwegian'] },
  { ccsid: 1143, label: '1143 Finland / Sweden (euro)', words: ['finnish', 'swedish'] },
  { ccsid: 1144, label: '1144 Italy (euro)', words: ['italian'] },
  { ccsid: 1145, label: '1145 Spain (euro)', words: ['spanish'] },
  { ccsid: 1146, label: '1146 United Kingdom (euro)', words: ['english', 'british', 'uk', 'england', 'britain'] },
  { ccsid: 1147, label: '1147 France (euro)', words: ['french'] },
  { ccsid: 1148, label: '1148 International (euro)', words: ['multinational', 'belgium', 'belgian', 'switzerland', 'swiss'] },
  { ccsid: 1149, label: '1149 Iceland (euro)', words: ['icelandic'] },
  { ccsid: 1153, label: '1153 Latin-2 (euro)', words: LATIN2 },
  { ccsid: 290, label: '290 Japanese Katakana (single-byte half of 930)', words: ['japan', 'japanese', 'katakana', 'kanji', '5026'] },
  { ccsid: 1027, label: '1027 Japanese Latin extended (single-byte half of 939)', words: ['japan', 'japanese', '5035'] },
  { ccsid: 833, label: '833 Korean (single-byte half of 933)', words: ['korea', 'korean', 'hangul'] },
  { ccsid: 836, label: '836 Simplified Chinese (single-byte half of 935)', words: ['china', 'chinese', 'prc', 'mainland'] },
  { ccsid: 28709, label: '28709 Traditional Chinese (Taiwan, single-byte)', words: ['china', 'chinese', 'taiwan', 'taiwanese'] },
  { ccsid: 838, label: '838 Thai', words: ['thailand'] },
  { ccsid: 1160, label: '1160 Thai (euro)', words: ['thailand'] },
  { ccsid: 1112, label: '1112 Baltic (Latvia, Lithuania)', words: ['latvian', 'lithuanian', 'baltic'] },
  { ccsid: 1156, label: '1156 Baltic (Latvia, Lithuania, euro)', words: ['latvian', 'lithuanian', 'baltic'] },
  { ccsid: 1122, label: '1122 Estonia', words: ['estonian', 'baltic'] },
  { ccsid: 1157, label: '1157 Estonia (euro)', words: ['estonian', 'baltic'] },
  { ccsid: 1123, label: '1123 Ukraine', words: ['ukrainian', 'cyrillic'] },
  { ccsid: 1158, label: '1158 Ukraine (euro)', words: ['ukrainian', 'cyrillic'] },
  { ccsid: 1154, label: '1154 Cyrillic (euro)', words: ['bulgarian', 'russian', 'macedonian', 'serbian'] },
  { ccsid: 1155, label: '1155 Turkey (euro)', words: ['turkish'] },
  { ccsid: 1130, label: '1130 Vietnam', words: ['vietnamese'] },
  { ccsid: 1164, label: '1164 Vietnam (euro)', words: ['vietnamese'] },
  { ccsid: 1132, label: '1132 Lao', words: ['laos', 'laotian'] },
];

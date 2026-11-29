/**
 * NEW-ENVIRON values that go with a host code page (RFC 4777 section 4: KBDTYPE,
 * CODEPAGE and CHARSET are USERVARs sent with DEVNAME; CODEPAGE and CHARSET are only
 * used when a KBDTYPE goes with them, otherwise the host takes its system values).
 *
 * CHARSET is the graphic character set id of the CCSID; KBDTYPE the 3-letter keyboard
 * type of IBM's "National language keyboard types and SBCS code pages" table (CRTDEVDSP
 * KBDTYPE). The euro code pages 1140-1149 are the same character sets with the euro sign
 * (GCSGID 695) and the euro keyboard types CRTDEVDSP lists for them (USE, AGE, DME, FNE, ITE,
 * SPE, UKE, FAE, ICE); 1148 keeps INB, IBM lists no euro keyboard for International. Several
 * countries share a code page (500, 277, 278, 284, 297 ...): the first keyboard IBM lists
 * is the default, the Keyboard type setting overrides it. 1153 (Latin-2 with the euro,
 * GCSGID 1375) keeps the Czech keyboard of 870 the same way 1148 keeps INB.
 *
 * The tier 1 pages 290, 833, 836 and 1027 (Japanese, Korean, Simplified Chinese halves) have
 * the rows IBM's table gives them (KAB, KOB, RCB, JPB; JKB is the double-byte keyboard). 1112, 1122, 1123, 1130, 1132,
 * 1154-1158, 1160, 1164 and 28709 are in no row of that table, so they get no entry and the
 * host uses its system values, as for any page not listed.
 */
export interface HostNls {
  charset: string;
  kbdType: string;
}

const NLS: Record<number, HostNls> = {
  37: { charset: '697', kbdType: 'USB' },
  273: { charset: '697', kbdType: 'AGB' },
  290: { charset: '332', kbdType: 'KAB' },
  277: { charset: '697', kbdType: 'DMB' },
  278: { charset: '697', kbdType: 'FNB' },
  280: { charset: '697', kbdType: 'ITB' },
  284: { charset: '697', kbdType: 'SPB' },
  285: { charset: '697', kbdType: 'UKB' },
  297: { charset: '697', kbdType: 'FAB' },
  420: { charset: '235', kbdType: 'CLB' },
  424: { charset: '941', kbdType: 'NCB' },
  500: { charset: '697', kbdType: 'INB' },
  833: { charset: '1173', kbdType: 'KOB' },
  836: { charset: '1174', kbdType: 'RCB' },
  838: { charset: '1176', kbdType: 'THB' },
  870: { charset: '959', kbdType: 'CSB' },
  871: { charset: '697', kbdType: 'ICB' },
  875: { charset: '925', kbdType: 'GNB' },
  880: { charset: '960', kbdType: 'CYB' },
  1025: { charset: '1150', kbdType: 'BGB' },
  1027: { charset: '1172', kbdType: 'JPB' },
  1026: { charset: '1152', kbdType: 'TKB' },
  1140: { charset: '695', kbdType: 'USE' },
  1141: { charset: '695', kbdType: 'AGE' },
  1142: { charset: '695', kbdType: 'DME' },
  1143: { charset: '695', kbdType: 'FNE' },
  1144: { charset: '695', kbdType: 'ITE' },
  1145: { charset: '695', kbdType: 'SPE' },
  1146: { charset: '695', kbdType: 'UKE' },
  1147: { charset: '695', kbdType: 'FAE' },
  1148: { charset: '695', kbdType: 'INB' },
  1149: { charset: '695', kbdType: 'ICE' },
  1153: { charset: '1375', kbdType: 'CSB' },
};

/**
 * The values for a code page, with an optional keyboard type override; undefined when
 * the code page is not in the table (send nothing, the host uses its defaults).
 */
export function hostNls(ccsid: number, keyboardType = ''): HostNls | undefined {
  const base = NLS[ccsid];
  const kbd = keyboardType.trim().toUpperCase();
  if (!base) return undefined;
  return kbd ? { charset: base.charset, kbdType: kbd } : base;
}

/**
 * IBM's "National language keyboard types and SBCS code pages" table (IBM i 7.1 NLS,
 * rbagsnatlangkeybrdtype.htm), every row: KBDTYPE, language, SBCS CCSID and character set
 * (GCSGID). The same type appears on several rows (INB, YGI).
 */
export interface KeyboardRow {
  type: string;
  language: string;
  ccsid: number;
  charset: string;
}

const KB_ROWS: Array<[string, string, number, string]> = [
  ['ALI', 'Albanian', 500, '697'],
  ['CLB', 'Arabic', 420, '235'],
  ['AGB', 'Austrian/German', 273, '697'],
  ['AGI', 'Austrian/German (MNCS)', 500, '697'],
  ['BLI', 'Belgian MNCS', 500, '697'],
  ['BRB', 'Brazilian Portuguese', 37, '697'],
  ['BGB', 'Bulgarian', 1025, '1150'],
  ['CAB', 'Canadian French', 260, '341'],
  ['CAI', 'Canadian French MNCS', 500, '697'],
  ['YGI', 'Croatian', 870, '959'],
  ['CYB', 'Cyrillic', 880, '960'],
  ['CSB', 'Czech', 870, '959'],
  ['DMB', 'Danish', 277, '697'],
  ['DMI', 'Danish MNCS', 500, '697'],
  ['FNB', 'Finnish/Swedish', 278, '697'],
  ['FNI', 'Finnish/Swedish MNCS', 500, '697'],
  ['FAB', 'French (Azerty)', 297, '697'],
  ['FAI', 'French (Azerty) MNCS', 500, '697'],
  ['FQB', 'French (Qwerty)', 297, '697'],
  ['FQI', 'French (Qwerty) MNCS', 500, '697'],
  ['GNB', 'Greek', 875, '925'],
  ['NCB', 'Hebrew', 424, '941'],
  ['HNB', 'Hungarian', 870, '959'],
  ['ICB', 'Icelandic', 871, '697'],
  ['ICI', 'Icelandic MNCS', 500, '697'],
  ['INB', 'International', 500, '697'],
  ['INB', 'International MNCS', 500, '697'],
  ['IRB', 'Farsi (Iran)', 1097, '1219'],
  ['ITB', 'Italian', 280, '697'],
  ['ITI', 'Italian MNCS', 500, '697'],
  ['JEB', 'Japanese-English', 281, '697'],
  ['JEI', 'Japanese-English MNCS', 500, '697'],
  ['JKB', 'Japanese Kanji and Katakana', 290, '1172'],
  ['JUB', 'Japanese Kanji and US English', 37, '697'],
  ['KAB', 'Japanese Katakana', 290, '332'],
  ['JPB', 'Japanese Latin Extended', 1027, '1172'],
  ['KOB', 'Korean', 833, '1173'],
  ['ROB', 'Latin 2', 870, '959'],
  ['MKB', 'Macedonian', 1025, '1150'],
  ['NEB', 'Dutch (Netherlands)', 37, '697'],
  ['NEI', 'Dutch (Netherlands) MNCS', 500, '697'],
  ['NWB', 'Norwegian', 277, '697'],
  ['NWI', 'Norwegian MNCS', 500, '697'],
  ['PLB', 'Polish', 870, '959'],
  ['PRB', 'Portuguese', 37, '697'],
  ['PRI', 'Portuguese MNCS', 500, '697'],
  ['RMB', 'Romanian', 870, '959'],
  ['RUB', 'Russian', 1025, '1150'],
  ['SQB', 'Serbian, Cyrillic', 1025, '1150'],
  ['YGI', 'Serbian, Latin', 870, '959'],
  ['RCB', 'Simplified Chinese', 836, '1174'],
  ['SKB', 'Slovakian', 870, '959'],
  ['YGI', 'Slovenian', 870, '959'],
  ['SPB', 'Spanish', 284, '697'],
  ['SPI', 'Spanish MNCS', 500, '697'],
  ['SSB', 'Spanish Speaking', 284, '697'],
  ['SSI', 'Spanish Speaking MNCS', 500, '697'],
  ['SWB', 'Swedish', 278, '697'],
  ['SWI', 'Swedish MNCS', 500, '697'],
  ['SFI', 'French (Switzerland) MNCS', 500, '697'],
  ['SGI', 'German (Switzerland) MNCS', 500, '697'],
  ['THB', 'Thai', 838, '1176'],
  ['TAB', 'Traditional Chinese', 37, '1175'],
  ['TKB', 'Turkish (Qwerty)', 1026, '1152'],
  ['TRB', 'Turkish (F)', 1026, '1152'],
  ['UKB', 'English (United Kingdom)', 285, '697'],
  ['UKI', 'English (United Kingdom) MNCS', 500, '697'],
  ['USB', 'English (United States and Canada)', 37, '697'],
  ['USI', 'English (United States and Canada) MNCS', 500, '697'],
];

export const KEYBOARD_TYPES: readonly KeyboardRow[] = KB_ROWS.map(([type, language, ccsid, charset]) => ({
  type,
  language,
  ccsid,
  charset,
}));

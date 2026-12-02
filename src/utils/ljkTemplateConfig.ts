export interface LjkTemplateSettings {
  schoolTopLine: string;
  schoolName: string;
  schoolLocation: string;
  bannerTitle: string;
  bannerSubtitle: string;
  pgSlotCount: number;
  footerNote: string;
}

export const DEFAULT_LJK_TEMPLATE: LjkTemplateSettings = {
  schoolTopLine: 'SMP ISLAM TERPADU',
  schoolName: 'INSAN MADANI 8',
  schoolLocation: 'KOTA TANGERANG SELATAN',
  bannerTitle: 'LEMBAR JAWABAN',
  bannerSubtitle: 'ULANGAN HARIAN, PSTS, PSAS, PSAT DAN REMEDIAL',
  pgSlotCount: 50,
  footerNote: 'Pergunakan lembar sebelahnya bila tidak cukup',
};

export const LJK_SUBJECT_LIST: string[] = [
  'Pendidikan Agama Islam',
  'Bahasa Indonesia',
  'Matematika',
  'Bahasa Inggris',
  'IPA Terpadu',
  'IPS Terpadu',
  'Pendidikan Kewarganegaraan',
  'Bahasa Arab',
  'Teknologi Informasi & Komunikasi',
  'Penjasorkes',
  'Dasar Akuntansi',
  'Tahsin & Tahfidz',
  "Baca Tulis Qur'an (BTQ)",
  'English Conversation (EC)',
  'Seni Budaya & Ketrampilan',
  'Prakarya',
];

export interface PGColumnRange {
  startNumber: number;
  endNumber: number;
  count: number;
}

/**
 * Distributes PG question numbers into 4 vertical columns matching the
 * LJK Sumatif layout (e.g. for 50 items: 1-13, 14-26, 27-39, 40-50).
 */
export function computeLjkPGColumns(totalSlots: number): PGColumnRange[] {
  const safeTotal = Math.max(4, Math.min(100, Math.floor(totalSlots || 50)));
  const maxPerCol = Math.ceil(safeTotal / 4);
  const columns: PGColumnRange[] = [];
  let cursor = 1;

  for (let col = 0; col < 4; col++) {
    if (cursor > safeTotal) {
      columns.push({ startNumber: cursor, endNumber: cursor - 1, count: 0 });
      continue;
    }
    const end = Math.min(safeTotal, cursor + maxPerCol - 1);
    columns.push({
      startNumber: cursor,
      endNumber: end,
      count: end - cursor + 1,
    });
    cursor = end + 1;
  }

  return columns;
}

export function matchSubjectBubble(subjectText: string): string | null {
  const normalized = subjectText.trim().toLowerCase();
  if (!normalized) return null;

  const exact = LJK_SUBJECT_LIST.find((s) => s.toLowerCase() === normalized);
  if (exact) return exact;

  const aliases: Array<[string, string]> = [
    ['pai', 'Pendidikan Agama Islam'],
    ['agama', 'Pendidikan Agama Islam'],
    ['indonesia', 'Bahasa Indonesia'],
    ['matematika', 'Matematika'],
    ['mtk', 'Matematika'],
    ['inggris', 'Bahasa Inggris'],
    ['ipa', 'IPA Terpadu'],
    ['ilmu pengetahuan alam', 'IPA Terpadu'],
    ['ips', 'IPS Terpadu'],
    ['ilmu pengetahuan sosial', 'IPS Terpadu'],
    ['pkn', 'Pendidikan Kewarganegaraan'],
    ['ppkn', 'Pendidikan Kewarganegaraan'],
    ['kewarganegaraan', 'Pendidikan Kewarganegaraan'],
    ['arab', 'Bahasa Arab'],
    ['tik', 'Teknologi Informasi & Komunikasi'],
    ['informatika', 'Teknologi Informasi & Komunikasi'],
    ['pjok', 'Penjasorkes'],
    ['penjas', 'Penjasorkes'],
    ['olahraga', 'Penjasorkes'],
    ['akuntansi', 'Dasar Akuntansi'],
    ['tahsin', 'Tahsin & Tahfidz'],
    ['tahfidz', 'Tahsin & Tahfidz'],
    ['btq', "Baca Tulis Qur'an (BTQ)"],
    ['conversation', 'English Conversation (EC)'],
    ['sbdp', 'Seni Budaya & Ketrampilan'],
    ['seni budaya', 'Seni Budaya & Ketrampilan'],
    ['prakarya', 'Prakarya'],
  ];

  for (const [needle, target] of aliases) {
    if (normalized.includes(needle)) return target;
  }

  return null;
}

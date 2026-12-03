import type {
  EssayGradingMode,
  EssayQuestionKey,
  EssayResultItem,
  ExamConfig,
  PGOption,
  PGQuestionKey,
  PGResultItem,
  StudentRecord,
  StudentScanResult,
} from '../types';

const VALID_PG_OPTIONS = new Set<PGOption>(['A', 'B', 'C', 'D', 'E']);

export function roundScore(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Normalizes Indonesian class strings (e.g. "VII-A", "IX B", "10 IPA 1")
 * so Roman numerals VII/VIII/IX/X/XI/XII and numeric grades sort intuitively.
 */
function classSortKey(rawClass: string): { tier: number; normalized: string } {
  const cleaned = (rawClass ?? '').trim().toUpperCase();
  if (!cleaned || cleaned === '-') {
    return { tier: 9999, normalized: 'ZZZ' };
  }
  const romanMatch = cleaned.match(/^(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)\b(.*)$/);
  const romanMap: Record<string, number> = {
    I: 1,
    II: 2,
    III: 3,
    IV: 4,
    V: 5,
    VI: 6,
    VII: 7,
    VIII: 8,
    IX: 9,
    X: 10,
    XI: 11,
    XII: 12,
  };
  if (romanMatch) {
    const gradeNum = romanMap[romanMatch[1]] ?? 99;
    return {
      tier: gradeNum,
      normalized: `${String(gradeNum).padStart(3, '0')}${romanMatch[2].trim()}`,
    };
  }
  const numMatch = cleaned.match(/^(\d+)(.*)$/);
  if (numMatch) {
    const gradeNum = Number(numMatch[1]);
    return {
      tier: gradeNum,
      normalized: `${String(gradeNum).padStart(3, '0')}${numMatch[2].trim()}`,
    };
  }
  return { tier: 5000, normalized: cleaned };
}

export function compareStudentsByClass(a: StudentRecord, b: StudentRecord): number {
  const ka = classSortKey(a.className);
  const kb = classSortKey(b.className);
  if (ka.tier !== kb.tier) return ka.tier - kb.tier;

  const classCmp = ka.normalized.localeCompare(kb.normalized, 'id', {
    numeric: true,
    sensitivity: 'base',
  });
  if (classCmp !== 0) return classCmp;

  const nameCmp = (a.name || '').localeCompare(b.name || '', 'id', {
    sensitivity: 'base',
  });
  if (nameCmp !== 0) return nameCmp;

  return (a.nis || '').localeCompare(b.nis || '', 'id', {
    numeric: true,
    sensitivity: 'base',
  });
}

export function sortStudentsByClass(students: StudentRecord[]): StudentRecord[] {
  return [...students].sort(compareStudentsByClass);
}

export function parseKeywordsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const trimmed = part.trim().slice(0, 80);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 20) break;
  }
  return out;
}

export function evaluateEssayKeywords(
  transcribedText: string,
  keywords: string[],
): { matched: string[]; missing: string[]; ratio: number } {
  const cleanKeywords = keywords.map((k) => k.trim()).filter(Boolean);
  if (cleanKeywords.length === 0) {
    return { matched: [], missing: [], ratio: 0 };
  }

  const normalizeText = (s: string) =>
    s
      .toLowerCase()
      .replace(/[.,;:!?()"'[\]{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const normalizedEssay = ` ${normalizeText(transcribedText)} `;
  const compactEssay = normalizeText(transcribedText).replace(/\s+/g, '');

  const matched: string[] = [];
  const missing: string[] = [];

  for (const kw of cleanKeywords) {
    const normKw = normalizeText(kw);
    if (!normKw) continue;
    const compactKw = normKw.replace(/\s+/g, '');
    const found =
      normalizedEssay.includes(` ${normKw} `) ||
      normalizedEssay.includes(normKw) ||
      (compactKw.length >= 3 && compactEssay.includes(compactKw));
    if (found) {
      matched.push(kw);
    } else {
      missing.push(kw);
    }
  }

  const ratio = cleanKeywords.length > 0 ? matched.length / cleanKeywords.length : 0;
  return { matched, missing, ratio };
}

export function computeMaxScore(config: ExamConfig): {
  pgMax: number;
  essayMax: number;
  totalMax: number;
} {
  const pgMax = roundScore(
    config.pgQuestions.reduce((sum, q) => sum + Math.max(0, Number(q.weight) || 0), 0),
  );
  const essayMax = roundScore(
    config.essayQuestions.reduce((sum, q) => sum + Math.max(0, Number(q.weight) || 0), 0),
  );
  return {
    pgMax,
    essayMax,
    totalMax: roundScore(pgMax + essayMax),
  };
}

export function normalizePGChoice(raw: string): string {
  const cleaned = (raw ?? '').trim().toUpperCase();
  if (cleaned === 'A' || cleaned === 'B' || cleaned === 'C' || cleaned === 'D' || cleaned === 'E') {
    return cleaned;
  }
  return '';
}

export function scorePGQuestions(
  detectedAnswers: Array<{ number: number; answer: string; confidence?: 'high' | 'medium' | 'low' }>,
  pgQuestions: PGQuestionKey[],
): { results: PGResultItem[]; totalPGScore: number } {
  const detectedMap = new Map<number, { answer: string; confidence?: 'high' | 'medium' | 'low' }>();
  for (const item of detectedAnswers) {
    detectedMap.set(Number(item.number), {
      answer: normalizePGChoice(item.answer),
      confidence: item.confidence,
    });
  }

  const results: PGResultItem[] = pgQuestions.map((key) => {
    const found = detectedMap.get(key.number);
    const detected = found?.answer ?? '';
    const maxWeight = Math.max(0, Number(key.weight) || 0);
    const isCorrect = detected !== '' && detected === key.answer;
    const score = isCorrect ? roundScore(maxWeight) : 0;

    return {
      number: key.number,
      detectedAnswer: detected,
      correctAnswer: key.answer,
      isCorrect,
      score,
      maxWeight,
      confidence: found?.confidence ?? 'high',
    };
  });

  const totalPGScore = roundScore(results.reduce((sum, r) => sum + r.score, 0));
  return { results, totalPGScore };
}

export function clampEssayScore(rawScore: number, maxWeight: number): number {
  const safeMax = Math.max(0, Number(maxWeight) || 0);
  const safeVal = Number.isFinite(rawScore) ? rawScore : 0;
  return roundScore(Math.min(safeMax, Math.max(0, safeVal)));
}

export function normalizeEssayGradingMode(raw?: string): EssayGradingMode {
  if (raw === 'kata_kunci' || raw === 'konsep' || raw === 'kombinasi') {
    return raw;
  }
  return 'kombinasi';
}

export function recalculateStudentResult(
  pgResults: PGResultItem[],
  essayResults: EssayResultItem[],
  scannedAt: string,
  meta?: {
    modelUsed?: string;
    imagePreviewDataUrl?: string;
    backImagePreviewDataUrl?: string;
    detectedSheetName?: string;
    detectedSheetNis?: string;
  },
): StudentScanResult {
  const pgScore = roundScore(pgResults.reduce((sum, r) => sum + r.score, 0));
  const essayScore = roundScore(essayResults.reduce((sum, r) => sum + r.score, 0));
  const maxPG = roundScore(pgResults.reduce((sum, r) => sum + r.maxWeight, 0));
  const maxEssay = roundScore(essayResults.reduce((sum, r) => sum + r.maxWeight, 0));

  return {
    scannedAt,
    modelUsed: meta?.modelUsed,
    imagePreviewDataUrl: meta?.imagePreviewDataUrl,
    backImagePreviewDataUrl: meta?.backImagePreviewDataUrl,
    detectedSheetName: meta?.detectedSheetName,
    detectedSheetNis: meta?.detectedSheetNis,
    pgResults,
    essayResults,
    pgScore,
    essayScore,
    totalScore: roundScore(pgScore + essayScore),
    maxTotalScore: roundScore(maxPG + maxEssay),
  };
}

export function parseBulkPGKeys(input: string, defaultWeight: number): PGQuestionKey[] {
  const tokens = input
    .toUpperCase()
    .replace(/\d+\s*[.:)\-]/g, ' ')
    .split(/[^A-E]+/)
    .join('')
    .split('')
    .filter((ch): ch is PGOption => VALID_PG_OPTIONS.has(ch as PGOption));

  const safeWeight = Math.max(0, Number(defaultWeight) || 0);
  return tokens.map((ans, index) => ({
    number: index + 1,
    answer: ans,
    weight: safeWeight,
  }));
}

export function updateEssayKeysCount(
  existing: EssayQuestionKey[],
  targetCount: number,
  defaultWeight = 10,
): EssayQuestionKey[] {
  const safeCount = Math.max(0, Math.min(30, Math.floor(targetCount)));
  const result: EssayQuestionKey[] = [];
  for (let i = 1; i <= safeCount; i++) {
    const prev = existing.find((e) => e.number === i);
    result.push(
      prev ?? {
        number: i,
        prompt: `Soal Essay ${i}`,
        rubric: '',
        keywords: [],
        gradingMode: 'kombinasi',
        weight: defaultWeight,
      },
    );
  }
  return result;
}

export function buildSpreadsheetHeaders(config: ExamConfig): string[] {
  const headers = [
    'No',
    'NIS',
    'Nama Siswa',
    'Kelas',
    'Status',
    'Skor PG',
    'Skor Essay',
    'Total Skor',
    'Skor Maks',
    'Nilai (0-100)',
    'Keterangan',
  ];

  for (const q of config.pgQuestions) {
    headers.push(`PG_${q.number} (${q.answer})`);
  }
  for (const e of config.essayQuestions) {
    headers.push(`Essay_${e.number} (Maks ${e.weight})`);
  }
  headers.push('Waktu Scan');
  return headers;
}

export function buildSpreadsheetRow(
  student: StudentRecord,
  index: number,
  config: ExamConfig,
): (string | number)[] {
  const { totalMax } = computeMaxScore(config);
  const res = student.result;

  if (!res) {
    const emptyPg = config.pgQuestions.map(() => '-');
    const emptyEssay = config.essayQuestions.map(() => '-');
    return [
      index + 1,
      student.nis,
      student.name,
      student.className,
      'Belum Scan',
      0,
      0,
      0,
      totalMax,
      0,
      'Belum Koreksi',
      ...emptyPg,
      ...emptyEssay,
      '-',
    ];
  }

  const normalized100 =
    res.maxTotalScore > 0 ? roundScore((res.totalScore / res.maxTotalScore) * 100) : 0;
  const passed = normalized100 >= config.passingGrade ? 'Tuntas' : 'Remedial';

  const pgCells = config.pgQuestions.map((q) => {
    const item = res.pgResults.find((r) => r.number === q.number);
    if (!item || !item.detectedAnswer) return '-';
    return `${item.detectedAnswer} (${item.isCorrect ? 'Benar' : 'Salah'})`;
  });

  const essayCells = config.essayQuestions.map((e) => {
    const item = res.essayResults.find((r) => r.number === e.number);
    return item ? item.score : 0;
  });

  return [
    index + 1,
    student.nis,
    student.name,
    student.className,
    'Selesai',
    res.pgScore,
    res.essayScore,
    res.totalScore,
    res.maxTotalScore,
    normalized100,
    passed,
    ...pgCells,
    ...essayCells,
    new Date(res.scannedAt).toLocaleString('id-ID'),
  ];
}

export function buildAllSpreadsheetRows(
  students: StudentRecord[],
  config: ExamConfig,
): (string | number)[][] {
  return students.map((student, idx) => buildSpreadsheetRow(student, idx, config));
}

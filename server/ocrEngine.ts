import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
export const VALID_OPTIONS = new Set(['A', 'B', 'C', 'D', 'E']);

export type EssayGradingMode = 'konsep' | 'kata_kunci' | 'kombinasi';

export interface PGQuestionInput {
  number: number;
  answer: string;
  weight: number;
}

export interface EssayQuestionInput {
  number: number;
  prompt: string;
  rubric: string;
  keywords?: string[];
  gradingMode?: EssayGradingMode;
  weight: number;
}

export interface GradeRequestBody {
  imageBase64: string;
  pgCropBase64?: string;
  mimeType: string;
  backImageBase64?: string;
  backMimeType?: string;
  pgOptionsCount?: number;
  studentName?: string;
  studentNis?: string;
  deferEssayAI?: boolean;
  pgQuestions?: PGQuestionInput[];
  essayQuestions?: EssayQuestionInput[];
}

export interface RegradeEssayBody {
  studentName?: string;
  essayAnswers: Array<{
    number: number;
    transcribedText: string;
  }>;
  essayQuestions: EssayQuestionInput[];
}

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

export function roundScore(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizePGChoice(raw: string, allowedCount: number): string {
  const cleaned = String(raw ?? '').trim().toUpperCase();
  if (!VALID_OPTIONS.has(cleaned)) return '';
  if (allowedCount === 4 && cleaned === 'E') return '';
  return cleaned;
}

export function clampScore(value: number, maxWeight: number): number {
  const safeMax = Math.max(0, Number(maxWeight) || 0);
  const safeVal = Number.isFinite(value) ? value : 0;
  return roundScore(Math.min(safeMax, Math.max(0, safeVal)));
}

export function normalizeMode(raw?: string): EssayGradingMode {
  if (raw === 'kata_kunci' || raw === 'konsep' || raw === 'kombinasi') return raw;
  return 'kombinasi';
}

export function formatServerErrorMessage(err: unknown, fallback: string): string {
  const unwrap = (val: unknown, depth = 0): string => {
    if (depth > 4 || val == null) return '';
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed || trimmed === '[object Object]' || trimmed === 'Error: [object Object]') {
        return '';
      }
      const jsonIdx = trimmed.indexOf('{');
      if (jsonIdx >= 0 && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed.slice(jsonIdx)) as unknown;
          const nested = unwrap(parsed, depth + 1);
          if (nested) return nested;
        } catch {
          // ignore
        }
      }
      return trimmed;
    }
    if (val instanceof Error) {
      return (
        unwrap(val.message, depth + 1) ||
        unwrap((val as Error & { cause?: unknown }).cause, depth + 1)
      );
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      for (const k of ['error', 'message', 'detail', 'statusText']) {
        const hit = unwrap(obj[k], depth + 1);
        if (hit) return hit;
      }
      try {
        const json = JSON.stringify(obj);
        if (json && json !== '{}') return json.slice(0, 260);
      } catch {
        return '';
      }
    }
    return '';
  };

  const msg = unwrap(err);
  if (!msg) return fallback;
  if (msg.toLowerCase().includes('unable to process input image')) {
    return 'Format atau ukuran foto LJK tidak dapat dibaca AI. Pastikan foto berformat JPG/PNG/WebP/PDF yang jelas dan tidak rusak.';
  }
  if (
    msg.includes('API_KEY_INVALID') ||
    msg.toLowerCase().includes('api key not valid') ||
    msg.toLowerCase().includes('api key expired')
  ) {
    return 'API Key Gemini pada server tidak valid atau sudah kedaluwarsa. Periksa atau pilih ulang API key Anda di panel Settings > Secrets (GEMINI_API_KEY).';
  }
  if (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('exceeded your current quota') ||
    msg.includes('GenerateRequestsPerDay')
  ) {
    return 'Kuota gratis harian Gemini AI untuk API key ini sudah habis sementara (batas Free Tier tercapai). Gunakan API key Google AI Studio lain atau aktifkan billing, lalu coba pindai kembali.';
  }
  return msg;
}

const modelCooldownUntil = new Map<string, number>();
let lastSeenApiKey = '';

function syncApiKeyCooldownCache(apiKey: string): void {
  if (apiKey !== lastSeenApiKey) {
    lastSeenApiKey = apiKey;
    modelCooldownUntil.clear();
  }
}

function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model) ?? 0;
  return Date.now() < until;
}

function isQuotaExhaustedError(rawMsg: string): boolean {
  return (
    rawMsg.includes('RESOURCE_EXHAUSTED') ||
    rawMsg.includes('429') ||
    rawMsg.includes('GenerateRequestsPerDay') ||
    rawMsg.includes('exceeded your current quota')
  );
}

function isDailyQuotaError(rawMsg: string): boolean {
  const lower = rawMsg.toLowerCase();
  return (
    rawMsg.includes('GenerateRequestsPerDay') ||
    lower.includes('perday') ||
    lower.includes('daily') ||
    lower.includes('exceeded your current quota')
  );
}

function isTransientUpstreamError(rawMsg: string): boolean {
  const lower = rawMsg.toLowerCase();
  return (
    rawMsg.includes('503') ||
    rawMsg.includes('502') ||
    rawMsg.includes('504') ||
    rawMsg.includes('500') ||
    rawMsg.includes('UNAVAILABLE') ||
    rawMsg.includes('DEADLINE_EXCEEDED') ||
    rawMsg.includes('INTERNAL') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('socket hang up') ||
    rawMsg.includes('OCR_TIMEOUT_') ||
    rawMsg.includes('ESSAY_TIMEOUT_')
  );
}

function isInvalidApiKeyError(rawMsg: string): boolean {
  const lower = rawMsg.toLowerCase();
  return (
    rawMsg.includes('API_KEY_INVALID') ||
    lower.includes('api key not valid') ||
    lower.includes('api key expired') ||
    (lower.includes('permission_denied') && lower.includes('api key'))
  );
}

function parseQuotaRetryMs(rawMsg: string): number {
  const match = rawMsg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (match && match[1]) {
    const sec = Number(match[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return isDailyQuotaError(rawMsg)
        ? Math.min(30 * 60 * 1000, Math.max(60 * 1000, sec * 1000))
        : Math.min(60 * 1000, Math.max(5 * 1000, sec * 1000));
    }
  }
  return isDailyQuotaError(rawMsg) ? 10 * 60 * 1000 : 15 * 1000;
}

function sleepWithJitter(baseMs: number): Promise<void> {
  const jitter = Math.floor(Math.random() * 250);
  return new Promise((resolve) => setTimeout(resolve, baseMs + jitter));
}

export function evaluateKeywordsMatch(
  text: string,
  keywords: string[],
): { matched: string[]; missing: string[]; ratio: number } {
  const cleanKeywords = keywords.map((k) => k.trim()).filter(Boolean);
  if (cleanKeywords.length === 0) return { matched: [], missing: [], ratio: 0 };

  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[.,;:!?()"'[\]{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const normText = ` ${norm(text)} `;
  const compactText = norm(text).replace(/\s+/g, '');
  const matched: string[] = [];
  const missing: string[] = [];

  for (const kw of cleanKeywords) {
    const nKw = norm(kw);
    if (!nKw) continue;
    const cKw = nKw.replace(/\s+/g, '');
    const hit =
      normText.includes(` ${nKw} `) ||
      normText.includes(nKw) ||
      (cKw.length >= 3 && compactText.includes(cKw));
    if (hit) matched.push(kw);
    else missing.push(kw);
  }
  return {
    matched,
    missing,
    ratio: cleanKeywords.length > 0 ? matched.length / cleanKeywords.length : 0,
  };
}

export function resolveServerGeminiApiKey(): string | null {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    process.env.VITE_GEMINI_API_KEY,
    process.env.NEXT_PUBLIC_GEMINI_API_KEY,
    process.env.API_KEY,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim();
    if (cleaned && cleaned !== 'MY_GEMINI_API_KEY') {
      return cleaned;
    }
  }
  return null;
}

export function isServerGeminiConfigured(): boolean {
  return resolveServerGeminiApiKey() !== null;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = resolveServerGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum aktif pada server aplikasi ini. Pilih atau tambahkan GEMINI_API_KEY Anda melalui panel Settings > Secrets.',
    );
  }
  syncApiKeyCooldownCache(apiKey);
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function evaluateEssaysWithDeepAI(
  ai: GoogleGenAI,
  essayQuestions: EssayQuestionInput[],
  transcribedMap: Map<number, string>,
  studentName?: string,
) {
  if (essayQuestions.length === 0) {
    return {
      results: [] as Array<{
        number: number;
        transcribedText: string;
        score: number;
        maxWeight: number;
        feedback: string;
        gradingMode: EssayGradingMode;
        matchedKeywords: string[];
        missingKeywords: string[];
        conceptScoreNote: string;
      }>,
      essayModelUsed: undefined as string | undefined,
    };
  }

  const questionEntries = essayQuestions.map((eq) => {
    const text = (transcribedMap.get(eq.number) || '').trim();
    const mode = normalizeMode(eq.gradingMode);
    const keywords = Array.isArray(eq.keywords)
      ? eq.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 20)
      : [];
    const kwCheck = evaluateKeywordsMatch(text, keywords);
    return { eq, text, mode, keywords, kwCheck };
  });

  const nonEmptyEntries = questionEntries.filter(
    (item) => item.text && item.text !== '(Tidak terbaca / kosong)',
  );

  if (nonEmptyEntries.length === 0) {
    return {
      results: questionEntries.map(({ eq, mode, keywords }) => ({
        number: eq.number,
        transcribedText: '(Tidak terbaca / kosong)',
        score: 0,
        maxWeight: eq.weight,
        feedback: 'Jawaban siswa kosong atau tidak terbaca pada area essay.',
        gradingMode: mode,
        matchedKeywords: [],
        missingKeywords: keywords,
        conceptScoreNote: 'Tidak ada jawaban tertulis.',
      })),
      essayModelUsed: undefined,
    };
  }

  const essayPrompt = `Anda adalah Guru & Asesor Akademik Senior dengan keahlian evaluasi rubrik konseptual mendalam dalam Bahasa Indonesia.
Siswa: ${studentName || '-'}

Tugas Anda adalah menilai jawaban essay hasil transkripsi OCR untuk setiap soal berikut secara objektif, adil, dan teliti berdasarkan mode penilaian masing-masing:
- Mode "konsep": Nilai sepenuhnya berdasarkan pemahaman konsep ilmiah/akademik yang benar dan kelengkapan penjelasan terhadap Pertanyaan & Kunci Konsep/Rubrik, meskipun siswa menggunakan kalimat atau parafrase sendiri.
- Mode "kata_kunci": Nilai secara ketat berdasarkan ketepatan dan kelengkapan Kata Kunci Wajib yang tertulis pada jawaban (termasuk variasi morfologi wajar / salah eja minor OCR).
- Mode "kombinasi": Nilai gabungan seimbang antara kedalaman pemahaman konsep (60%) dan kelengkapan kata kunci wajib (40%).

Daftar Soal & Jawaban Siswa:
${nonEmptyEntries
  .map(
    ({ eq, text, mode, keywords, kwCheck }) => `
[Soal Essay No. ${eq.number}]
- Mode Penilaian: ${mode}
- Bobot Maksimal: ${eq.weight}
- Pertanyaan: ${eq.prompt || '-'}
- Kunci Konsep & Rubrik: ${eq.rubric || 'Nilai ketepatan konsep dan kelengkapan argumen.'}
- Kata Kunci Wajib: ${keywords.length ? keywords.join(', ') : '(Tidak ada daftar kata kunci)'}
- Deteksi Awal Kata Kunci: Terpenuhi [${kwCheck.matched.join(', ') || '-'}], Belum Terlihat [${kwCheck.missing.join(', ') || '-'}]
- Jawaban Siswa (Transkripsi OCR): """${text}"""`,
  )
  .join('\n')}

Kembalikan HANYA JSON sesuai schema:
- score: angka 0..bobot maksimal
- matchedKeywords: daftar kata kunci dari daftar Kata Kunci Wajib yang maknanya/istilahnya benar-benar hadir di jawaban siswa
- missingKeywords: kata kunci wajib yang belum muncul di jawaban siswa
- conceptScoreNote: ringkasan singkat (1 kalimat) ketepatan konsep siswa
- feedback: catatan evaluasi konstruktif dalam Bahasa Indonesia yang menjelaskan alasan skor.`;

  const gradingModels: Array<{
    model: string;
    thinkingLevel: ThinkingLevel;
    timeoutMs: number;
  }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 24000 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 20000 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 22000 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 18000 },
  ];

  const availableGradingModels = gradingModels.filter((c) => !isModelInCooldown(c.model));
  const activeGradingModels =
    availableGradingModels.length > 0
      ? availableGradingModels
      : [gradingModels[gradingModels.length - 1]];

  let essayResponse;
  let essayModelUsed: string | undefined;
  let lastErr: unknown;
  const skippedExhaustedModels = new Set<string>();
  const essayLoopStart = Date.now();

  for (let i = 0; i < activeGradingModels.length; i++) {
    const cand = activeGradingModels[i];
    if (skippedExhaustedModels.has(cand.model)) continue;
    if (i > 0 && Date.now() - essayLoopStart > 45000) break;

    const t0 = Date.now();
    try {
      essayResponse = await Promise.race([
        ai.models.generateContent({
          model: cand.model,
          contents: essayPrompt,
          config: {
            thinkingConfig: { thinkingLevel: cand.thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                evaluations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      number: { type: Type.INTEGER },
                      score: { type: Type.NUMBER },
                      matchedKeywords: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      missingKeywords: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      conceptScoreNote: { type: Type.STRING },
                      feedback: { type: Type.STRING },
                    },
                    required: ['number', 'score', 'conceptScoreNote', 'feedback'],
                  },
                },
              },
              required: ['evaluations'],
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`ESSAY_TIMEOUT_${cand.timeoutMs}`)), cand.timeoutMs),
        ),
      ]);
      essayModelUsed = `${cand.model} (${cand.thinkingLevel})`;
      lastErr = undefined;
      console.log(
        `[ESSAY-AI] model=${cand.model} level=${cand.thinkingLevel} ok in ${Date.now() - t0}ms`,
      );
      break;
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (isInvalidApiKeyError(msg)) {
        throw err;
      }
      if (isQuotaExhaustedError(msg)) {
        if (isDailyQuotaError(msg)) {
          skippedExhaustedModels.add(cand.model);
        }
        modelCooldownUntil.set(cand.model, Date.now() + parseQuotaRetryMs(msg));
        console.log(`[ESSAY-AI] rate/quota on ${cand.model}; trying fallback model`);
        await sleepWithJitter(700);
        continue;
      }
      if (msg.includes('404') || msg.includes('NOT_FOUND')) {
        skippedExhaustedModels.add(cand.model);
      }
      if (isTransientUpstreamError(msg) && i < activeGradingModels.length - 1) {
        await sleepWithJitter(750 * (i + 1));
        continue;
      }
      console.warn(
        `[ESSAY-AI] model=${cand.model} failed: ${formatServerErrorMessage(err, 'Unknown error')}`,
      );
      if (i === activeGradingModels.length - 1) break;
    }
  }

  type EvalItem = {
    number: number;
    score: number;
    matchedKeywords?: string[];
    missingKeywords?: string[];
    conceptScoreNote?: string;
    feedback: string;
  };
  const evalMap = new Map<number, EvalItem>();

  if (essayResponse && !lastErr) {
    try {
      const parsed = JSON.parse((essayResponse.text ?? '{}').trim()) as {
        evaluations?: EvalItem[];
      };
      for (const ev of parsed.evaluations ?? []) {
        evalMap.set(Number(ev.number), ev);
      }
    } catch {
      // fall through cleanly to deterministic keyword fallback
    }
  }

  const results = questionEntries.map(({ eq, text, mode, keywords, kwCheck }) => {
    if (!text || text === '(Tidak terbaca / kosong)') {
      return {
        number: eq.number,
        transcribedText: '(Tidak terbaca / kosong)',
        score: 0,
        maxWeight: eq.weight,
        feedback: 'Jawaban siswa kosong atau tidak terbaca pada area essay.',
        gradingMode: mode,
        matchedKeywords: [] as string[],
        missingKeywords: keywords,
        conceptScoreNote: 'Tidak ada jawaban tertulis.',
      };
    }

    const aiEval = evalMap.get(eq.number);
    const mergedMatched =
      aiEval?.matchedKeywords && aiEval.matchedKeywords.length > 0
        ? aiEval.matchedKeywords
        : kwCheck.matched;
    const mergedMissing =
      aiEval?.missingKeywords !== undefined ? aiEval.missingKeywords : kwCheck.missing;

    let finalScore: number;
    if (mode === 'kata_kunci' && keywords.length > 0) {
      const keywordRatio = Math.min(1, mergedMatched.length / keywords.length);
      finalScore = clampScore(roundScore(keywordRatio * eq.weight), eq.weight);
    } else if (aiEval) {
      finalScore = clampScore(aiEval.score, eq.weight);
    } else if (keywords.length > 0) {
      finalScore = clampScore(roundScore(kwCheck.ratio * eq.weight), eq.weight);
    } else {
      finalScore = 0;
    }

    return {
      number: eq.number,
      transcribedText: text,
      score: finalScore,
      maxWeight: eq.weight,
      feedback:
        aiEval?.feedback?.trim() ||
        (keywords.length > 0
          ? `Kata kunci terpenuhi: ${mergedMatched.length}/${keywords.length}.`
          : 'Penilaian essay selesai.'),
      gradingMode: mode,
      matchedKeywords: mergedMatched,
      missingKeywords: mergedMissing,
      conceptScoreNote:
        aiEval?.conceptScoreNote?.trim() ||
        (mode === 'kata_kunci'
          ? `Pencocokan kata kunci: ${mergedMatched.length}/${keywords.length} istilah.`
          : 'Evaluasi konsep sesuai rubrik.'),
    };
  });

  return { results, essayModelUsed };
}

export async function processEssayGradeRequest(rawBody: unknown): Promise<HandlerResult> {
  try {
    const body = rawBody as RegradeEssayBody | undefined;
    if (!body || !Array.isArray(body.essayQuestions) || !Array.isArray(body.essayAnswers)) {
      return { status: 400, body: { error: 'Payload penilaian essay tidak valid.' } };
    }

    const essayQuestions: EssayQuestionInput[] = body.essayQuestions
      .slice(0, 30)
      .map((q, idx) => ({
        number: Number(q.number) || idx + 1,
        prompt: String(q.prompt ?? '').slice(0, 1000),
        rubric: String(q.rubric ?? '').slice(0, 2000),
        keywords: Array.isArray(q.keywords)
          ? q.keywords.slice(0, 20).map((k) => String(k).trim()).filter(Boolean)
          : [],
        gradingMode: normalizeMode(q.gradingMode),
        weight: Math.max(0, Number(q.weight) || 0),
      }));

    const transcribedMap = new Map<number, string>();
    for (const ans of body.essayAnswers) {
      transcribedMap.set(Number(ans.number), String(ans.transcribedText ?? '').trim());
    }

    const ai = getGeminiClient();
    const { results, essayModelUsed } = await evaluateEssaysWithDeepAI(
      ai,
      essayQuestions,
      transcribedMap,
      body.studentName,
    );

    return {
      status: 200,
      body: {
        essayResults: results,
        essayScore: roundScore(results.reduce((s, r) => s + r.score, 0)),
        essayModelUsed,
      },
    };
  } catch (err: unknown) {
    const message = formatServerErrorMessage(err, 'Gagal menilai ulang jawaban essay.');
    return { status: 500, body: { error: message } };
  }
}

export async function processOcrGradeRequest(rawBody: unknown): Promise<HandlerResult> {
  try {
    const body = rawBody as GradeRequestBody | undefined;
    if (!body || typeof body !== 'object') {
      return { status: 400, body: { error: 'Payload permintaan tidak valid.' } };
    }

    const {
      imageBase64,
      pgCropBase64,
      mimeType,
      backImageBase64,
      backMimeType,
      studentName,
      studentNis,
      deferEssayAI,
    } = body;
    if (typeof imageBase64 !== 'string' || imageBase64.length < 32) {
      return { status: 400, body: { error: 'Gambar LJK tidak ditemukan atau tidak valid.' } };
    }

    const dataUrlPrefixMatch = imageBase64.match(/^data:([^;]+);base64,/i);
    const effectiveMimeType =
      dataUrlPrefixMatch && ALLOWED_MIME_TYPES.has(dataUrlPrefixMatch[1].toLowerCase())
        ? dataUrlPrefixMatch[1].toLowerCase()
        : mimeType;

    if (typeof effectiveMimeType !== 'string' || !ALLOWED_MIME_TYPES.has(effectiveMimeType)) {
      return { status: 400, body: { error: 'Format berkas harus JPG, PNG, WebP, atau PDF.' } };
    }

    let cleanBackBase64: string | null = null;
    let effectiveBackMimeType = 'image/jpeg';
    if (typeof backImageBase64 === 'string' && backImageBase64.trim().length > 0) {
      if (backImageBase64.length < 32) {
        return {
          status: 400,
          body: { error: 'Foto halaman belakang LJK tidak valid atau rusak.' },
        };
      }
      const backPrefixMatch = backImageBase64.match(/^data:([^;]+);base64,/i);
      const candidateBackMime =
        backPrefixMatch && ALLOWED_MIME_TYPES.has(backPrefixMatch[1].toLowerCase())
          ? backPrefixMatch[1].toLowerCase()
          : typeof backMimeType === 'string' && backMimeType.trim()
            ? backMimeType.trim().toLowerCase()
            : 'image/jpeg';

      if (!ALLOWED_MIME_TYPES.has(candidateBackMime)) {
        return {
          status: 400,
          body: { error: 'Format berkas halaman belakang LJK harus JPG, PNG, WebP, atau PDF.' },
        };
      }
      effectiveBackMimeType = candidateBackMime;
      cleanBackBase64 = backImageBase64.includes(',')
        ? backImageBase64.split(',')[1]
        : backImageBase64;
    }

    const pgOptionsCount = body.pgOptionsCount === 4 ? 4 : 5;
    const pgQuestions: PGQuestionInput[] = Array.isArray(body.pgQuestions)
      ? body.pgQuestions.slice(0, 100).map((q, idx) => ({
          number: Number(q.number) || idx + 1,
          answer: normalizePGChoice(q.answer, pgOptionsCount) || 'A',
          weight: Math.max(0, Number(q.weight) || 0),
        }))
      : [];

    const essayQuestions: EssayQuestionInput[] = Array.isArray(body.essayQuestions)
      ? body.essayQuestions.slice(0, 30).map((q, idx) => ({
          number: Number(q.number) || idx + 1,
          prompt: String(q.prompt ?? '').slice(0, 1000),
          rubric: String(q.rubric ?? '').slice(0, 2000),
          keywords: Array.isArray(q.keywords)
            ? q.keywords.slice(0, 20).map((k) => String(k).trim()).filter(Boolean)
            : [],
          gradingMode: normalizeMode(q.gradingMode),
          weight: Math.max(0, Number(q.weight) || 0),
        }))
      : [];

    if (pgQuestions.length === 0 && essayQuestions.length === 0) {
      return {
        status: 400,
        body: { error: 'Konfigurasi kunci jawaban PG atau Essay belum diisi.' },
      };
    }

    const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    const cleanPgCropBase64 =
      typeof pgCropBase64 === 'string' && pgCropBase64.length > 64
        ? pgCropBase64.includes(',')
          ? pgCropBase64.split(',')[1]
          : pgCropBase64
        : null;

    const ai = getGeminiClient();

    const maxOptLetter = pgOptionsCount === 4 ? 'D' : 'E';
    const pgInstructions = pgQuestions.length
      ? `Pilihan Ganda (PG) pada bagian "A. JAWABAN SOAL PILIHAN GANDA" untuk nomor: ${pgQuestions
          .map((q) => q.number)
          .join(', ')}.
Aturan pembacaan bulatan PG yang SANGAT PENTING:
- ABAIKAN bulatan kecil pada "Contoh:" di dalam kotak PETUNJUK UMUM.
- Pada LJK format 4 kolom (kolom 1 biasanya 1–13, kolom 2: 14–26, kolom 3: 27–39, kolom 4: 40–50), baca baris demi baris dengan teliti sesuai nomor urutnya.
- Setiap nomor soal memiliki tepat ${pgOptionsCount} bulatan dari KIRI ke KANAN: posisi ke-1 = A (a), posisi ke-2 = B (b), posisi ke-3 = C (c), posisi ke-4 = D (d)${pgOptionsCount === 5 ? ', posisi ke-5 = E (e)' : ''}.
- Bulatan yang dipilih siswa terisi/dihitamkan/dicontreng gelap sehingga huruf di dalamnya tertutup atau gelap, sedangkan bulatan lain tetap kosong terang dengan garis luar hijau/abu dan huruf kecil terlihat jelas.
- Hitung posisi bulatan gelap dari kiri (filledBubbleIndex = 1..${pgOptionsCount}, atau 0 jika benar-benar kosong) lalu tentukan huruf kapitalnya ("A"–"${maxOptLetter}").`
      : 'Tidak ada soal Pilihan Ganda.';

    const essayOcrInstructions = essayQuestions.length
      ? `Soal Essay sebanyak ${essayQuestions.length} nomor (nomor ${essayQuestions
          .map((e) => e.number)
          .join(', ')}), tertulis pada bagian "B. JAWABAN SOAL ESSAY" (sisi kiri bawah dan area bergaris sisi kanan lembar LJK)${
            cleanBackBase64
              ? ' DAN dapat berlanjut ke GAMBAR HALAMAN BELAKANG KERTAS LJK (jika siswa menulis lanjutan/jawaban essay di balik kertas)'
              : ''
          }. Transkripsikan seluruh teks tulisan tangan/jawaban siswa per nomor sepersis mungkin dalam Bahasa Indonesia tanpa mengarang.${
            cleanBackBase64
              ? ' Jika suatu nomor soal dimulai di halaman depan dan dilanjutkan di halaman belakang, GABUNGKAN keduanya secara berurutan menjadi satu teks utuh untuk nomor soal tersebut!'
              : ''
          }`
      : 'Tidak ada soal Essay.';

    const buildImageInventoryNote = (hasPgCrop: boolean) => {
      if (hasPgCrop && cleanBackBase64) {
        return 'Anda diberikan 3 gambar secara berurutan: Gambar 1 = Halaman DEPAN LJK utuh (Identitas, PG, Essay Depan); Gambar 2 = PERBESARAN detail bagian Pilihan Ganda (gunakan khusus untuk memverifikasi setiap bulatan PG dengan akurasi maksimal); Gambar 3 = HALAMAN BELAKANG KERTAS LJK berisi lanjutan atau tambahan jawaban Essay siswa (jangan cari bulatan PG di Gambar 3, fokus baca seluruh jawaban essay di Gambar 1 dan Gambar 3 lalu gabungkan per nomor soal).';
      }
      if (hasPgCrop) {
        return 'Anda diberikan 2 gambar: Gambar 1 adalah lembar LJK utuh; Gambar 2 adalah PERBESARAN detail bagian Pilihan Ganda (A. JAWABAN SOAL PILIHAN GANDA). Gunakan Gambar 2 yang beresolusi lebih besar untuk memverifikasi setiap bulatan PG dengan akurasi maksimal, dan Gambar 1 untuk Nama, NIS, serta jawaban Essay.';
      }
      if (cleanBackBase64) {
        return 'Anda diberikan 2 gambar secara berurutan: Gambar 1 = Halaman DEPAN LJK utuh (Identitas, Pilihan Ganda, dan Essay Depan); Gambar 2 = HALAMAN BELAKANG KERTAS LJK berisi lanjutan atau tambahan jawaban Essay siswa. Gunakan Gambar 1 untuk Nama, NIS, dan seluruh bulatan PG, serta gabungkan jawaban Essay dari Gambar 1 dan Gambar 2 per nomor soal.';
      }
      return 'Anda diberikan 1 gambar/PDF lembar LJK utuh.';
    };

    const buildOcrPromptText = (hasPgCrop: boolean) => `Anda adalah mesin OMR (Optical Mark Recognition) & OCR presisi tinggi untuk Lembar Jawaban Komputer (LJK).
${buildImageInventoryNote(hasPgCrop)}
Referensi siswa terpilih: ${studentName || '-'} (NIS: ${studentNis || '-'}).

Aturan ketat anti-halusinasi:
- HANYA laporkan bulatan PG yang benar-benar terisi/dihitamkan dan teks essay yang benar-benar tertulis pada lembar jawaban.
- JANGAN menukar huruf A/B/C/D${pgOptionsCount === 5 ? '/E' : ''} — selalu pastikan lewat posisi ke-1..ke-${pgOptionsCount} dari kiri tepat di sebelah nomor soal.
- Jika kosong pada nomor tertentu, isi filledBubbleIndex=0, answer="", confidence="low".

Tugas Anda:
1. Baca nama siswa (NAMA) dan Nomor Peserta / NIS jika tertera (kosongkan "" jika tidak tertulis).
2. ${pgInstructions}
3. ${essayOcrInstructions}

Kembalikan HANYA JSON sesuai schema.`;

    const modelCandidates: Array<{
      model: string;
      thinkingLevel: ThinkingLevel;
      timeoutMs: number;
      useDualImage: boolean;
    }> = [
      {
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.LOW,
        timeoutMs: cleanBackBase64 ? 30000 : 26000,
        useDualImage: Boolean(cleanPgCropBase64),
      },
      {
        model: 'gemini-3.1-flash-lite',
        thinkingLevel: ThinkingLevel.LOW,
        timeoutMs: cleanBackBase64 ? 25000 : 22000,
        useDualImage: Boolean(cleanPgCropBase64),
      },
      {
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.LOW,
        timeoutMs: cleanBackBase64 ? 28000 : 25000,
        useDualImage: false,
      },
      {
        model: 'gemini-3.1-flash-lite',
        thinkingLevel: ThinkingLevel.MINIMAL,
        timeoutMs: 22000,
        useDualImage: false,
      },
    ];

    const buildRequestParts = (useDualImage: boolean) => {
      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [
        {
          inlineData: {
            mimeType: effectiveMimeType,
            data: cleanBase64,
          },
        },
      ];
      const hasPgCrop = Boolean(useDualImage && cleanPgCropBase64);
      if (hasPgCrop && cleanPgCropBase64) {
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: cleanPgCropBase64,
          },
        });
      }
      if (cleanBackBase64) {
        parts.push({
          inlineData: {
            mimeType: effectiveBackMimeType,
            data: cleanBackBase64,
          },
        });
      }
      parts.push({ text: buildOcrPromptText(hasPgCrop) });
      return parts;
    };

    const availableOcrModels = modelCandidates.filter((c) => !isModelInCooldown(c.model));
    const activeOcrModels =
      availableOcrModels.length > 0
        ? availableOcrModels
        : [modelCandidates[2], modelCandidates[3]];

    let response;
    let ocrModelUsed = activeOcrModels[0]?.model || 'gemini-4-hydrogen';
    let lastGenError: unknown;
    let sawDailyQuotaExhausted = false;
    let sawRateLimit = false;
    const attemptLogs: string[] = [];
    const unsupportedOcrModels = new Set<string>();
    const ocrLoopStart = Date.now();

    for (let attempt = 0; attempt < activeOcrModels.length; attempt++) {
      const candidate = activeOcrModels[attempt];
      if (unsupportedOcrModels.has(candidate.model)) {
        continue;
      }
      if (attempt > 0 && Date.now() - ocrLoopStart > 48000) {
        break;
      }
      const startedAt = Date.now();
      try {
        response = await Promise.race([
          ai.models.generateContent({
            model: candidate.model,
            contents: { parts: buildRequestParts(candidate.useDualImage) },
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  detectedSheetName: {
                    type: Type.STRING,
                    description: 'Nama siswa yang terbaca pada header lembar jawaban.',
                  },
                  detectedSheetNis: {
                    type: Type.STRING,
                    description: 'NIS atau nomor peserta yang terbaca pada lembar jawaban.',
                  },
                  pgAnswers: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        number: { type: Type.INTEGER },
                        filledBubbleIndex: {
                          type: Type.INTEGER,
                          description:
                            'Posisi bulatan yang dihitamkan dari kiri: 1=A, 2=B, 3=C, 4=D, 5=E, 0=kosong.',
                        },
                        answer: {
                          type: Type.STRING,
                          description: 'Huruf A, B, C, D, E atau string kosong jika kosong.',
                        },
                        confidence: {
                          type: Type.STRING,
                          description: 'high, medium, atau low',
                        },
                      },
                      required: ['number', 'filledBubbleIndex', 'answer'],
                    },
                  },
                  essayAnswers: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        number: { type: Type.INTEGER },
                        transcribedText: { type: Type.STRING },
                      },
                      required: ['number', 'transcribedText'],
                    },
                  },
                },
                required: ['pgAnswers', 'essayAnswers'],
              },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`OCR_TIMEOUT_${candidate.timeoutMs}`)),
              candidate.timeoutMs,
            ),
          ),
        ]);
        ocrModelUsed = `${candidate.model} (${candidate.thinkingLevel})`;
        lastGenError = undefined;
        console.log(
          `[OCR] model=${candidate.model} level=${candidate.thinkingLevel} dual=${candidate.useDualImage} ok in ${Date.now() - startedAt}ms`,
        );
        break;
      } catch (err: unknown) {
        lastGenError = err;
        const rawMsg = err instanceof Error ? err.message : String(err);
        const elapsed = Date.now() - startedAt;
        attemptLogs.push(
          `${candidate.model}(${elapsed}ms): ${formatServerErrorMessage(err, rawMsg).slice(0, 140)}`,
        );

        if (isInvalidApiKeyError(rawMsg)) {
          throw err;
        }

        const isQuota = isQuotaExhaustedError(rawMsg);
        const isDailyQuota = isQuota && isDailyQuotaError(rawMsg);
        if (isQuota) {
          if (isDailyQuota) {
            sawDailyQuotaExhausted = true;
            unsupportedOcrModels.add(candidate.model);
          } else {
            sawRateLimit = true;
          }
          modelCooldownUntil.set(candidate.model, Date.now() + parseQuotaRetryMs(rawMsg));
        }

        const isModelUnsupported =
          rawMsg.includes('404') ||
          rawMsg.includes('NOT_FOUND') ||
          rawMsg.includes('not found for API version') ||
          (rawMsg.toLowerCase().includes('thinking') && rawMsg.includes('400'));
        if (isModelUnsupported) {
          unsupportedOcrModels.add(candidate.model);
        }

        const isTransient = isTransientUpstreamError(rawMsg) || (isQuota && !isDailyQuota);
        const hasRemainingAttempt = activeOcrModels
          .slice(attempt + 1)
          .some((n) => !unsupportedOcrModels.has(n.model));

        if ((isQuota || isModelUnsupported || isTransient) && hasRemainingAttempt) {
          const backoffMs = isQuota ? 1100 : 750 * (attempt + 1);
          console.log(
            `[OCR] ${candidate.model} retryable/fallback (${elapsed}ms); waiting ${backoffMs}ms`,
          );
          await sleepWithJitter(backoffMs);
          continue;
        }

        if (isDailyQuota || sawDailyQuotaExhausted) {
          return {
            status: 429,
            body: {
              error:
                'Kuota gratis harian Gemini AI untuk API key ini sudah habis sementara (batas Free Tier tercapai). Gunakan API key Google AI Studio lain atau aktifkan billing, lalu coba pindai lagi.',
              details: attemptLogs,
            },
          };
        }
        if (isTransient || sawRateLimit) {
          return {
            status: 503,
            body: {
              error:
                'Layanan AI OCR sedang padat sementara. Silakan klik "Scan & Koreksi OCR" sekali lagi dalam beberapa detik.',
              details: attemptLogs,
            },
          };
        }
        throw err;
      }
    }

    if (lastGenError || !response) {
      if (sawDailyQuotaExhausted) {
        return {
          status: 429,
          body: {
            error:
              'Kuota gratis harian Gemini AI untuk API key ini sudah habis sementara (batas Free Tier tercapai). Pilih API key berbayar di panel Settings > Secrets untuk kuota lebih besar, atau coba pindai lagi nanti setelah kuota direset.',
            details: attemptLogs,
          },
        };
      }
      if (sawRateLimit || isTransientUpstreamError(lastGenError instanceof Error ? lastGenError.message : String(lastGenError ?? ''))) {
        return {
          status: 503,
          body: {
            error:
              'Layanan AI OCR sedang padat sementara. Silakan klik "Scan & Koreksi OCR" sekali lagi dalam beberapa detik.',
            details: attemptLogs,
          },
        };
      }
      throw lastGenError ?? new Error('Gagal mendapatkan respon OCR.');
    }

    const rawJson = (response.text ?? '{}').trim();
    let parsed: {
      detectedSheetName?: string;
      detectedSheetNis?: string;
      pgAnswers?: Array<{
        number: number;
        filledBubbleIndex?: number;
        answer: string;
        confidence?: string;
      }>;
      essayAnswers?: Array<{ number: number; transcribedText: string }>;
    };

    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return {
        status: 502,
        body: { error: 'Respon OCR tidak dapat diproses menjadi JSON terstruktur.' },
      };
    }

    const indexToLetter = ['', 'A', 'B', 'C', 'D', 'E'];
    const detectedPGMap = new Map<
      number,
      { answer: string; confidence: 'high' | 'medium' | 'low' }
    >();
    for (const item of parsed.pgAnswers ?? []) {
      const conf =
        item.confidence === 'low' || item.confidence === 'medium' ? item.confidence : 'high';
      const byLetter = normalizePGChoice(item.answer, pgOptionsCount);
      const idxNum = Number(item.filledBubbleIndex);
      const byIdx =
        Number.isInteger(idxNum) && idxNum >= 1 && idxNum <= pgOptionsCount
          ? indexToLetter[idxNum]
          : '';
      const resolvedAnswer = byIdx || byLetter;
      detectedPGMap.set(Number(item.number), {
        answer: resolvedAnswer,
        confidence: conf,
      });
    }

    const pgResults = pgQuestions.map((key) => {
      const found = detectedPGMap.get(key.number);
      const detectedAnswer = found?.answer ?? '';
      const isCorrect = detectedAnswer !== '' && detectedAnswer === key.answer;
      const score = isCorrect ? roundScore(key.weight) : 0;
      return {
        number: key.number,
        detectedAnswer,
        correctAnswer: key.answer,
        isCorrect,
        score,
        maxWeight: key.weight,
        confidence: found?.confidence ?? 'low',
      };
    });

    const transcribedEssayMap = new Map<number, string>();
    for (const item of parsed.essayAnswers ?? []) {
      transcribedEssayMap.set(Number(item.number), String(item.transcribedText ?? '').trim());
    }

    let essayResults;
    let essayModelUsed: string | undefined;

    if (deferEssayAI) {
      essayResults = essayQuestions.map((eq) => {
        const text = (transcribedEssayMap.get(eq.number) || '').trim();
        const mode = normalizeMode(eq.gradingMode);
        const keywords = Array.isArray(eq.keywords)
          ? eq.keywords.map((k) => String(k).trim()).filter(Boolean)
          : [];
        const kwCheck = evaluateKeywordsMatch(text, keywords);
        const isEmpty = !text || text === '(Tidak terbaca / kosong)';
        const initialScore = isEmpty
          ? 0
          : keywords.length > 0
            ? clampScore(roundScore(kwCheck.ratio * eq.weight), eq.weight)
            : 0;
        return {
          number: eq.number,
          transcribedText: isEmpty ? '(Tidak terbaca / kosong)' : text,
          score: initialScore,
          maxWeight: eq.weight,
          feedback: isEmpty
            ? 'Jawaban siswa kosong atau tidak terbaca pada area essay.'
            : 'Transkripsi OCR selesai — menunggu evaluasi konsep AI.',
          gradingMode: mode,
          matchedKeywords: isEmpty ? [] : kwCheck.matched,
          missingKeywords: isEmpty ? keywords : kwCheck.missing,
          conceptScoreNote: isEmpty ? 'Tidak ada jawaban tertulis.' : 'Sedang mengevaluasi konsep...',
        };
      });
    } else {
      const evalOut = await evaluateEssaysWithDeepAI(
        ai,
        essayQuestions,
        transcribedEssayMap,
        parsed.detectedSheetName || studentName,
      );
      essayResults = evalOut.results;
      essayModelUsed = evalOut.essayModelUsed;
    }

    const pgScore = roundScore(pgResults.reduce((s, r) => s + r.score, 0));
    const essayScore = roundScore(essayResults.reduce((s, r) => s + r.score, 0));
    const maxTotalScore = roundScore(
      pgQuestions.reduce((s, q) => s + q.weight, 0) +
        essayQuestions.reduce((s, e) => s + e.weight, 0),
    );

    return {
      status: 200,
      body: {
        scannedAt: new Date().toISOString(),
        modelUsed: essayModelUsed ? `${ocrModelUsed} + ${essayModelUsed}` : ocrModelUsed,
        detectedSheetName: parsed.detectedSheetName || '',
        detectedSheetNis: parsed.detectedSheetNis || '',
        pgResults,
        essayResults,
        pgScore,
        essayScore,
        totalScore: roundScore(pgScore + essayScore),
        maxTotalScore,
      },
    };
  } catch (err: unknown) {
    const message = formatServerErrorMessage(err, 'Terjadi kesalahan saat memindai LJK.');
    console.error('OCR grade error:', message);
    return { status: 500, body: { error: message } };
  }
}

export interface ServerlessRequest extends IncomingMessage {
  body?: unknown;
}

export interface ServerlessResponse extends ServerResponse {
  status?: (code: number) => ServerlessResponse;
  json?: (data: unknown) => void;
}

export function sendServerlessJson(
  res: ServerlessResponse,
  statusCode: number,
  data: unknown,
): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const target = res.status(statusCode);
    if (typeof target.json === 'function') {
      target.json(data);
      return;
    }
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(data));
}

export async function readServerlessJsonBody(req: ServerlessRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    if (Buffer.isBuffer(req.body)) {
      const str = req.body.toString('utf8').trim();
      return str ? JSON.parse(str) : {};
    }
    return req.body;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

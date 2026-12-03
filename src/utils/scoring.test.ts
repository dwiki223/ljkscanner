import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStudentsCsv, mergeImportedStudents } from './csvParser';
import {
  computeMaxScore,
  scorePGQuestions,
  clampEssayScore,
  parseBulkPGKeys,
  buildSpreadsheetHeaders,
  buildSpreadsheetRow,
  sortStudentsByClass,
  parseKeywordsInput,
  evaluateEssayKeywords,
} from './scoring';
import { computeLjkPGColumns, matchSubjectBubble } from './ljkTemplateConfig';
import {
  applyLjkPixelFilter,
  computeElementBoxCoverCropRect,
  computeLjkCropRect,
  computeVisibleCoverCropRect,
  fitAspectBoxInsideBounds,
} from './ljkImageFilter';
import {
  estimateJsonPayloadBytes,
  extractReadableErrorMessage,
  formatApiRecoveryError,
  isAuthBridgeBody,
  isAuthBridgeUrl,
  isPageNotFoundBody,
  isReloadRequiredError,
  MAX_SERVERLESS_PAYLOAD_BYTES,
  parseNonJsonMarker,
  postApiJsonWithRecovery,
  resolveApiCandidateUrls,
  SESSION_REFRESH_MESSAGE,
} from './apiRecovery';
import healthHandler from '../../api/health';
import ocrGradeHandler from '../../api/ocr/grade';
import essayGradeHandler from '../../api/essay/grade';
import {
  isServerGeminiConfigured,
  resolveServerGeminiApiKey,
} from '../../server/ocrEngine';
import {
  buildCameraConstraintCandidates,
  detectSafariBrowser,
  isCanvasFrameBlack,
} from './cameraHelper';
import type { ExamConfig, StudentRecord } from '../types';

const sampleConfig: ExamConfig = {
  id: 'exam-1',
  title: 'UTS IPA Terpadu',
  subject: 'IPA',
  passingGrade: 75,
  pgOptionsCount: 4,
  pgQuestions: [
    { number: 1, answer: 'A', weight: 5 },
    { number: 2, answer: 'C', weight: 5 },
    { number: 3, answer: 'B', weight: 10 },
    { number: 4, answer: 'D', weight: 10 },
  ],
  essayQuestions: [
    {
      number: 1,
      prompt: 'Jelaskan proses fotosintesis pada tumbuhan.',
      rubric: 'Klorofil menyerap cahaya matahari mengubah CO2 dan H2O menjadi glukosa dan O2.',
      keywords: ['klorofil', 'cahaya matahari', 'CO2', 'glukosa'],
      gradingMode: 'kombinasi',
      weight: 35,
    },
    {
      number: 2,
      prompt: 'Sebutkan 3 perubahan wujud zat beserta contohnya.',
      rubric: 'Mencair (es jadi air), menguap (air mendidih), menyublim (kapur barus).',
      gradingMode: 'konsep',
      weight: 35,
    },
  ],
};

test('parseStudentsCsv parses comma and semicolon CSV with BOM and headers', () => {
  const csv = '\uFEFFNIS;Nama Siswa;Kelas\n1001;Alya Putri;IX-A\n1002;"Bagas, Pratama";IX-B\n';
  const result = parseStudentsCsv(csv);
  assert.equal(result.delimiter, ';');
  assert.equal(result.students.length, 2);
  assert.deepEqual(result.students[0], { nis: '1001', name: 'Alya Putri', className: 'IX-A' });
  assert.deepEqual(result.students[1], { nis: '1002', name: 'Bagas, Pratama', className: 'IX-B' });
});

test('mergeImportedStudents preserves existing graded results on append', () => {
  const existing: StudentRecord[] = [
    {
      id: 's1',
      nis: '1001',
      name: 'Alya Lama',
      className: 'IX-A',
      status: 'graded',
    },
  ];
  const merged = mergeImportedStudents(
    existing,
    [
      { nis: '1001', name: 'Alya Putri', className: 'IX-A' },
      { nis: '1002', name: 'Bagas', className: 'IX-B' },
    ],
    'append',
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].name, 'Alya Putri');
  assert.equal(merged[0].status, 'graded');
  assert.equal(merged[1].nis, '1002');
});

test('sortStudentsByClass orders Roman and numeric classes then student name', () => {
  const unsorted: StudentRecord[] = [
    { id: '1', nis: '3', name: 'Zaki', className: 'IX-B', status: 'pending' },
    { id: '2', nis: '1', name: 'Budi', className: 'VII-A', status: 'pending' },
    { id: '3', nis: '2', name: 'Alya', className: 'IX-A', status: 'pending' },
    { id: '4', nis: '4', name: 'Citra', className: 'IX-A', status: 'pending' },
    { id: '5', nis: '5', name: 'Deni', className: 'VIII-B', status: 'pending' },
  ];
  const sorted = sortStudentsByClass(unsorted);
  assert.deepEqual(
    sorted.map((s) => `${s.className}:${s.name}`),
    ['VII-A:Budi', 'VIII-B:Deni', 'IX-A:Alya', 'IX-A:Citra', 'IX-B:Zaki'],
  );
});

test('parseKeywordsInput and evaluateEssayKeywords match keywords accurately', () => {
  const kws = parseKeywordsInput('klorofil, cahaya matahari, CO2, H2O, glukosa');
  assert.deepEqual(kws, ['klorofil', 'cahaya matahari', 'CO2', 'H2O', 'glukosa']);

  const check = evaluateEssayKeywords(
    'Tumbuhan memakai klorofil dan cahaya matahari untuk mengubah CO2 menjadi glukosa.',
    kws,
  );
  assert.deepEqual(check.matched, ['klorofil', 'cahaya matahari', 'CO2', 'glukosa']);
  assert.deepEqual(check.missing, ['H2O']);
  assert.equal(check.ratio, 0.8);
});

test('computeLjkCropRect and applyLjkPixelFilter produce LJK-proportioned crops and contrast', () => {
  const crop = computeLjkCropRect(1920, 1080, 1800 / 1260, 0.88);
  assert.ok(crop.sw > crop.sh);
  assert.ok(Math.abs(crop.sw / crop.sh - 1800 / 1260) < 0.02);

  const px = new Uint8ClampedArray([210, 210, 210, 255, 40, 40, 40, 255]);
  applyLjkPixelFilter(px, 'bw_high_contrast');
  assert.equal(px[0], 255); // paper pixel whitened
  assert.equal(px[4], 0);   // dark mark blackened
});

test('computeMaxScore sums PG and Essay weights accurately', () => {
  const totals = computeMaxScore(sampleConfig);
  assert.equal(totals.pgMax, 30);
  assert.equal(totals.essayMax, 70);
  assert.equal(totals.totalMax, 100);
});

test('scorePGQuestions grades detected answers with per-question weights', () => {
  const { results, totalPGScore } = scorePGQuestions(
    [
      { number: 1, answer: 'a' },
      { number: 2, answer: 'B' },
      { number: 3, answer: 'B' },
      { number: 4, answer: '' },
    ],
    sampleConfig.pgQuestions,
  );
  assert.equal(results[0].isCorrect, true);
  assert.equal(results[0].score, 5);
  assert.equal(results[1].isCorrect, false);
  assert.equal(results[1].score, 0);
  assert.equal(results[2].isCorrect, true);
  assert.equal(results[2].score, 10);
  assert.equal(results[3].detectedAnswer, '');
  assert.equal(totalPGScore, 15);
});

test('clampEssayScore bounds values between 0 and maxWeight', () => {
  assert.equal(clampEssayScore(42, 35), 35);
  assert.equal(clampEssayScore(-5, 35), 0);
  assert.equal(clampEssayScore(27.5, 35), 27.5);
});

test('parseBulkPGKeys extracts A-E answers from numbered or plain text', () => {
  const keys = parseBulkPGKeys('1.A 2.C 3.B 4.D 5.E', 2);
  assert.equal(keys.length, 5);
  assert.deepEqual(keys.map((k) => k.answer), ['A', 'C', 'B', 'D', 'E']);
  assert.equal(keys[0].weight, 2);
});

test('buildSpreadsheetHeaders and buildSpreadsheetRow match column count', () => {
  const headers = buildSpreadsheetHeaders(sampleConfig);
  const student: StudentRecord = {
    id: 's1',
    nis: '1001',
    name: 'Alya Putri',
    className: 'IX-A',
    status: 'pending',
  };
  const row = buildSpreadsheetRow(student, 0, sampleConfig);
  assert.equal(row.length, headers.length);
  assert.equal(row[1], '1001');
  assert.equal(row[4], 'Belum Scan');
});

test('computeLjkPGColumns splits 50 slots into 4 columns matching LJK Sumatif (1-13, 14-26, 27-39, 40-50)', () => {
  const cols = computeLjkPGColumns(50);
  assert.equal(cols.length, 4);
  assert.deepEqual(cols[0], { startNumber: 1, endNumber: 13, count: 13 });
  assert.deepEqual(cols[1], { startNumber: 14, endNumber: 26, count: 13 });
  assert.deepEqual(cols[2], { startNumber: 27, endNumber: 39, count: 13 });
  assert.deepEqual(cols[3], { startNumber: 40, endNumber: 50, count: 11 });
});

test('matchSubjectBubble maps exam subject names to LJK subject list', () => {
  assert.equal(matchSubjectBubble('IPA Terpadu'), 'IPA Terpadu');
  assert.equal(matchSubjectBubble('Ilmu Pengetahuan Alam (IPA)'), 'IPA Terpadu');
  assert.equal(matchSubjectBubble('Matematika Wajib'), 'Matematika');
  assert.equal(matchSubjectBubble('Pendidikan Agama Islam'), 'Pendidikan Agama Islam');
});

test('apiRecovery parses non-JSON HTTP markers, detects auth bridge, and never leaks raw 404 text', () => {
  assert.deepEqual(parseNonJsonMarker('NON_JSON_HTTP_404::The page could not be found'), {
    status: 404,
    snippet: 'The page could not be found',
  });
  assert.equal(parseNonJsonMarker('Plain error'), null);

  assert.equal(isAuthBridgeUrl('https://aistudio.google.com/applet-auth-bridge?token=1'), true);
  assert.equal(isAuthBridgeUrl('/__cookie_check.html'), true);
  assert.equal(isAuthBridgeBody('<html><script>location="/__cookie_check"</script></html>'), true);
  assert.equal(isPageNotFoundBody('The page could not be found'), true);

  const msg404Down = formatApiRecoveryError({
    backendReachable: false,
    status: 404,
    snippet: 'The page could not be found',
  });
  assert.ok(msg404Down.includes('HTTP 404'));
  assert.equal(msg404Down.includes('The page could not be found'), false);
  assert.equal(isReloadRequiredError(msg404Down), true);

  const translatedRaw404 = extractReadableErrorMessage('The page could not be found', 'Fallback');
  assert.ok(translatedRaw404.includes('HTTP 404'));
  assert.equal(translatedRaw404.includes('The page could not be found'), false);

  const msgTransient = formatApiRecoveryError({
    backendReachable: true,
    status: 500,
    snippet: 'Upstream reset',
  });
  assert.ok(msgTransient.includes('HTTP 500'));
  assert.ok(msgTransient.includes('Upstream reset'));
});

test('resolveApiCandidateUrls supports both root origin and subpath proxy deployments', () => {
  assert.deepEqual(
    resolveApiCandidateUrls('/api/ocr/grade', 'https://example.run.app/', 'https://example.run.app'),
    ['https://example.run.app/api/ocr/grade'],
  );
  assert.deepEqual(
    resolveApiCandidateUrls(
      '/api/ocr/grade',
      'https://proxy.example.com/apps/ljk/index.html',
      'https://proxy.example.com',
    ),
    [
      'https://proxy.example.com/api/ocr/grade',
      'https://proxy.example.com/apps/ljk/api/ocr/grade',
    ],
  );
});

test('postApiJsonWithRecovery recovers from transient 404 when health check passes and handles persistent 404/auth redirects cleanly', async () => {
  let callCount = 0;
  const recoveringFetch: typeof fetch = async (input) => {
    const url = String(input);
    callCount++;
    if (url.endsWith('/api/health')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (callCount === 1) {
      return new Response('The page could not be found', { status: 404 });
    }
    return new Response(JSON.stringify({ ok: true, score: 100 }), { status: 200 });
  };

  const recovered = await postApiJsonWithRecovery<{ ok: boolean; score: number }>(
    '/api/ocr/grade',
    { test: true },
    async () => ({ test: 'compact' }),
    recoveringFetch,
  );
  assert.equal(recovered.response.status, 200);
  assert.equal(recovered.payload.score, 100);

  const persistent404Fetch: typeof fetch = async () =>
    new Response('The page could not be found', { status: 404 });
  await assert.rejects(
    () => postApiJsonWithRecovery('/api/ocr/grade', { test: true }, undefined, persistent404Fetch),
    (err: Error) => {
      assert.ok(err.message.includes('HTTP 404'));
      assert.equal(err.message.includes('The page could not be found'), false);
      return true;
    },
  );

  const opaqueRedirectFetch: typeof fetch = async () =>
    ({
      type: 'opaqueredirect',
      status: 0,
      redirected: false,
      url: '',
      text: async () => '',
    }) as unknown as Response;
  await assert.rejects(
    () => postApiJsonWithRecovery('/api/ocr/grade', { test: true }, undefined, opaqueRedirectFetch),
    (err: Error) => {
      assert.equal(err.message, SESSION_REFRESH_MESSAGE);
      return true;
    },
  );
});

test('extractReadableErrorMessage unwraps nested objects and never returns [object Object]', () => {
  assert.equal(
    extractReadableErrorMessage({ error: { code: 400, message: 'Bad image data' } }, 'Fallback'),
    'Bad image data',
  );
  assert.equal(
    extractReadableErrorMessage(new Error('[object Object]'), 'Fallback aman'),
    'Fallback aman',
  );
  assert.equal(
    extractReadableErrorMessage(
      'got status: INVALID_ARGUMENT. {"error":{"code":400,"message":"Invalid image"}}',
      'Fallback',
    ),
    'Invalid image',
  );
  assert.equal(
    extractReadableErrorMessage({ custom: 123 }, 'Fallback'),
    '{"custom":123}',
  );
  const quotaMsg = extractReadableErrorMessage(
    '{"error":{"code":429,"message":"You exceeded your current quota, GenerateRequestsPerDayPerProjectPerModel-FreeTier","status":"RESOURCE_EXHAUSTED"}}',
    'Fallback',
  );
  assert.ok(quotaMsg.includes('Kuota gratis harian Gemini AI'));
  assert.ok(quotaMsg.includes('Google AI Studio'));

  const vercel504Msg = formatApiRecoveryError({
    backendReachable: true,
    status: 504,
    snippet: 'An error occurred with your deployment FUNCTION_INVOCATION_TIMEOUT',
  });
  assert.ok(vercel504Msg.includes('Waktu pemrosesan OCR AI di server habis'));
  assert.equal(vercel504Msg.includes('FUNCTION_INVOCATION_TIMEOUT'), false);
});

test('computeVisibleCoverCropRect scales full-camera LJK framing box cleanly', () => {
  const crop = computeVisibleCoverCropRect(1920, 1080, 1280, 800, 0.96, 0.95);
  assert.ok(crop.sw >= 1600 && crop.sw <= 1920);
  assert.ok(crop.sh >= 1000 && crop.sh <= 1080);
  assert.ok(crop.sx >= 0 && crop.sy >= 0);
});

test('estimateJsonPayloadBytes and Vercel serverless API handlers respond with clean JSON', async () => {
  assert.ok(estimateJsonPayloadBytes({ hello: 'world' }) < MAX_SERVERLESS_PAYLOAD_BYTES);

  const createMockRes = () => {
    const headers: Record<string, string> = {};
    let body = '';
    return {
      statusCode: 200,
      setHeader(k: string, v: string) {
        headers[k.toLowerCase()] = v;
      },
      end(chunk?: string) {
        if (chunk) body += chunk;
      },
      get parsed() {
        return body ? (JSON.parse(body) as Record<string, unknown>) : null;
      },
      headers,
    };
  };

  const healthRes = createMockRes();
  await healthHandler({ method: 'GET' } as never, healthRes as never);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.parsed?.ok, true);
  assert.equal(typeof healthRes.parsed?.aiConfigured, 'boolean');

  const methodErrRes = createMockRes();
  await ocrGradeHandler({ method: 'GET' } as never, methodErrRes as never);
  assert.equal(methodErrRes.statusCode, 405);
  assert.ok(String(methodErrRes.parsed?.error || '').includes('POST'));

  const badBodyOcrRes = createMockRes();
  await ocrGradeHandler({ method: 'POST', body: {} } as never, badBodyOcrRes as never);
  assert.equal(badBodyOcrRes.statusCode, 400);
  assert.ok(String(badBodyOcrRes.parsed?.error || '').length > 0);

  const badBodyEssayRes = createMockRes();
  await essayGradeHandler({ method: 'POST', body: {} } as never, badBodyEssayRes as never);
  assert.equal(badBodyEssayRes.statusCode, 400);
  assert.ok(String(badBodyEssayRes.parsed?.error || '').length > 0);
});

test('resolveServerGeminiApiKey supports fallback env var names, strips quotes, and ignores placeholder', () => {
  const keys = [
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'VITE_GEMINI_API_KEY',
    'NEXT_PUBLIC_GEMINI_API_KEY',
    'API_KEY',
  ] as const;
  const backup: Record<string, string | undefined> = {};
  for (const k of keys) {
    backup[k] = process.env[k];
    delete process.env[k];
  }

  try {
    process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
    assert.equal(resolveServerGeminiApiKey(), null);
    assert.equal(isServerGeminiConfigured(), false);

    process.env.VITE_GEMINI_API_KEY = '  "test-fallback-key"  ';
    assert.equal(resolveServerGeminiApiKey(), 'test-fallback-key');
    assert.equal(isServerGeminiConfigured(), true);

    process.env.GEMINI_API_KEY = " 'primary-key' ";
    assert.equal(resolveServerGeminiApiKey(), 'primary-key');
  } finally {
    for (const k of keys) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
  }
});

test('postApiJsonWithRecovery automatically retries once on transient 503 JSON response with compact fallback', async () => {
  let attempt = 0;
  let retryNotified = false;
  let secondPayload: unknown = null;

  const busyThenOkFetch: typeof fetch = async (_input, init) => {
    attempt++;
    if (attempt === 1) {
      return new Response(
        JSON.stringify({ error: 'Layanan AI OCR sedang padat sementara.' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }
    secondPayload = init?.body ? JSON.parse(String(init.body)) : null;
    return new Response(JSON.stringify({ ok: true, pgScore: 80 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const res = await postApiJsonWithRecovery<{ ok: boolean; pgScore: number }>(
    '/api/ocr/grade',
    { mode: 'full' },
    async () => ({ mode: 'compact' }),
    busyThenOkFetch,
    () => {
      retryNotified = true;
    },
  );

  assert.equal(attempt, 2);
  assert.equal(retryNotified, true);
  assert.deepEqual(secondPayload, { mode: 'compact' });
  assert.equal(res.response.status, 200);
  assert.equal(res.payload.pgScore, 80);
});

test('cameraHelper detects Safari/iOS browsers, builds Safari-safe constraints, and identifies black frames', () => {
  assert.equal(
    detectSafariBrowser(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      'Apple Computer, Inc.',
    ),
    true,
  );
  assert.equal(
    detectSafariBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1',
      'Google LLC',
    ),
    true,
  );
  assert.equal(
    detectSafariBrowser(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Google Inc.',
    ),
    false,
  );

  const safariConstraints = buildCameraConstraintCandidates(undefined, true);
  assert.equal(safariConstraints.length, 4);
  assert.deepEqual((safariConstraints[0].video as MediaTrackConstraints).width, { ideal: 1280 });

  const blackPx = new Uint8ClampedArray(64 * 4);
  for (let i = 3; i < blackPx.length; i += 4) blackPx[i] = 255;
  assert.equal(isCanvasFrameBlack(blackPx), true);

  const brightPx = new Uint8ClampedArray(64 * 4);
  for (let i = 0; i < brightPx.length; i += 4) {
    brightPx[i] = 180;
    brightPx[i + 1] = 180;
    brightPx[i + 2] = 180;
    brightPx[i + 3] = 255;
  }
  assert.equal(isCanvasFrameBlack(brightPx), false);
});

test('fitAspectBoxInsideBounds and computeElementBoxCoverCropRect preserve LJK 10:7 proportions across portrait and landscape viewports', () => {
  const portraitBox = fitAspectBoxInsideBounds(360, 520, 1800 / 1260, 0.94, 0.9);
  assert.equal(portraitBox.width, 338);
  assert.ok(Math.abs(portraitBox.width / portraitBox.height - 1800 / 1260) < 0.02);

  const landscapeBox = fitAspectBoxInsideBounds(1000, 440, 1800 / 1260, 0.94, 0.9);
  assert.equal(landscapeBox.height, 396);
  assert.ok(Math.abs(landscapeBox.width / landscapeBox.height - 1800 / 1260) < 0.02);

  const crop = computeElementBoxCoverCropRect(1920, 1080, 1280, 720, 190, 45, 900, 630);
  assert.deepEqual(crop, { sx: 285, sy: 68, sw: 1350, sh: 945 });
  assert.ok(Math.abs(crop.sw / crop.sh - 1800 / 1260) < 0.005);
});



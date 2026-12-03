import { useState } from 'react';
import { Plus, Trash2, Wand2 } from 'lucide-react';
import type {
  EssayGradingMode,
  EssayQuestionKey,
  ExamConfig,
  PGOption,
  PGQuestionKey,
} from '../types';
import {
  computeMaxScore,
  normalizeEssayGradingMode,
  parseBulkPGKeys,
  parseKeywordsInput,
  roundScore,
  updateEssayKeysCount,
} from '../utils/scoring';

interface AnswerKeyEditorViewProps {
  config: ExamConfig;
  onUpdateConfig: (next: ExamConfig) => void;
}

const ALL_OPTIONS: PGOption[] = ['A', 'B', 'C', 'D', 'E'];

export function AnswerKeyEditorView({ config, onUpdateConfig }: AnswerKeyEditorViewProps) {
  const [bulkKeysInput, setBulkKeysInput] = useState(
    config.pgQuestions.map((q) => q.answer).join(','),
  );
  const [bulkWeight, setBulkWeight] = useState<number>(
    config.pgQuestions[0]?.weight ?? 5,
  );

  const totals = computeMaxScore(config);
  const visibleOptions = ALL_OPTIONS.slice(0, config.pgOptionsCount);

  const handleApplyBulkPG = () => {
    const parsed = parseBulkPGKeys(bulkKeysInput, bulkWeight);
    if (parsed.length === 0) return;
    const clamped = parsed.map((q) => ({
      ...q,
      answer:
        config.pgOptionsCount === 4 && q.answer === 'E' ? ('D' as PGOption) : q.answer,
    }));
    onUpdateConfig({ ...config, pgQuestions: clamped });
  };

  const handleUniformPGWeight = () => {
    const safeWeight = Math.max(0, Number(bulkWeight) || 0);
    onUpdateConfig({
      ...config,
      pgQuestions: config.pgQuestions.map((q) => ({ ...q, weight: safeWeight })),
    });
  };

  const handleUpdatePG = (number: number, patch: Partial<PGQuestionKey>) => {
    onUpdateConfig({
      ...config,
      pgQuestions: config.pgQuestions.map((q) =>
        q.number === number ? { ...q, ...patch } : q,
      ),
    });
  };

  const handleAddPG = () => {
    const nextNum = config.pgQuestions.length + 1;
    onUpdateConfig({
      ...config,
      pgQuestions: [
        ...config.pgQuestions,
        { number: nextNum, answer: 'A', weight: bulkWeight || 5 },
      ],
    });
  };

  const handleRemovePG = (number: number) => {
    const filtered = config.pgQuestions
      .filter((q) => q.number !== number)
      .map((q, idx) => ({ ...q, number: idx + 1 }));
    onUpdateConfig({ ...config, pgQuestions: filtered });
  };

  const handleApply50PGPreset = () => {
    const pattern: PGOption[] = ['A', 'C', 'B', 'D', 'A', 'D', 'C', 'B'];
    const pg50: PGQuestionKey[] = Array.from({ length: 50 }, (_, idx) => {
      const existing = config.pgQuestions[idx];
      const safeAnswer: PGOption =
        existing && existing.answer !== 'E'
          ? existing.answer
          : pattern[idx % pattern.length];
      return {
        number: idx + 1,
        answer: safeAnswer,
        weight: 1.4,
      };
    });
    const nextEssay =
      config.essayQuestions.length > 0
        ? config.essayQuestions.map((e, i) =>
            i < 2 ? { ...e, weight: 15 } : e,
          )
        : config.essayQuestions;
    onUpdateConfig({
      ...config,
      pgOptionsCount: 4,
      pgQuestions: pg50,
      essayQuestions: nextEssay,
    });
    setBulkKeysInput(pg50.map((q) => q.answer).join(','));
    setBulkWeight(1.4);
  };

  const handleAddEssay = () => {
    onUpdateConfig({
      ...config,
      essayQuestions: updateEssayKeysCount(
        config.essayQuestions,
        config.essayQuestions.length + 1,
        10,
      ),
    });
  };

  const handleRemoveEssay = (number: number) => {
    const filtered = config.essayQuestions
      .filter((e) => e.number !== number)
      .map((e, idx) => ({ ...e, number: idx + 1 }));
    onUpdateConfig({ ...config, essayQuestions: filtered });
  };

  const handleUpdateEssay = (number: number, patch: Partial<EssayQuestionKey>) => {
    onUpdateConfig({
      ...config,
      essayQuestions: config.essayQuestions.map((e) =>
        e.number === number ? { ...e, ...patch } : e,
      ),
    });
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Exam Info & Score Summary */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:pb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Identitas Ujian &amp; Distribusi Bobot Nilai
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-600">
              Atur kunci jawaban PG, rubrik Essay, serta bobot masing-masing pertanyaan agar skor terhitung otomatis saat OCR.
            </p>
          </div>
          <div className="grid w-full grid-cols-3 gap-2 text-left sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-6 sm:text-right">
            <div>
              <p className="text-[11px] sm:text-xs text-slate-500">Bobot PG ({config.pgQuestions.length})</p>
              <p className="font-mono text-base sm:text-lg font-semibold text-slate-900 tabular-nums">
                {totals.pgMax}
              </p>
            </div>
            <div className="hidden h-8 w-px bg-slate-200 sm:block" aria-hidden="true" />
            <div>
              <p className="text-[11px] sm:text-xs text-slate-500">
                Essay ({config.essayQuestions.length})
              </p>
              <p className="font-mono text-base sm:text-lg font-semibold text-slate-900 tabular-nums">
                {totals.essayMax}
              </p>
            </div>
            <div className="hidden h-8 w-px bg-slate-200 sm:block" aria-hidden="true" />
            <div>
              <p className="text-[11px] sm:text-xs text-slate-500">Skor Maks</p>
              <p className="font-mono text-base sm:text-lg font-bold text-teal-700 tabular-nums">
                {totals.totalMax}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3.5 sm:mt-5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
          <div>
            <label htmlFor="exam-title" className="block text-xs font-medium text-slate-700">
              Nama Ujian
            </label>
            <input
              id="exam-title"
              type="text"
              value={config.title}
              onChange={(e) => onUpdateConfig({ ...config, title: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="exam-subject" className="block text-xs font-medium text-slate-700">
              Mata Pelajaran
            </label>
            <input
              id="exam-subject"
              type="text"
              value={config.subject}
              onChange={(e) => onUpdateConfig({ ...config, subject: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="exam-kkm" className="block text-xs font-medium text-slate-700">
              KKM (Nilai 0-100)
            </label>
            <input
              id="exam-kkm"
              type="number"
              min={0}
              max={100}
              value={config.passingGrade}
              onChange={(e) =>
                onUpdateConfig({
                  ...config,
                  passingGrade: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-base sm:text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700">Jumlah Opsi LJK PG</span>
            <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onUpdateConfig({ ...config, pgOptionsCount: 4 })}
                className={`rounded-md py-2 sm:py-1.5 text-xs font-medium transition-colors ${
                  config.pgOptionsCount === 4
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                4 Opsi (A-D)
              </button>
              <button
                type="button"
                onClick={() => onUpdateConfig({ ...config, pgOptionsCount: 5 })}
                className={`rounded-md py-2 sm:py-1.5 text-xs font-medium transition-colors ${
                  config.pgOptionsCount === 5
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                5 Opsi (A-E)
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-12">
        {/* PG Keys Section */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Kunci &amp; Bobot Pilihan Ganda ({config.pgQuestions.length})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Klik huruf kunci jawaban atau atur bobot tiap nomor.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleApply50PGPreset}
                className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap"
              >
                Preset 50 PG (A–D)
              </button>
              <button
                type="button"
                onClick={handleAddPG}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Soal PG
              </button>
            </div>
          </div>

          {/* Bulk PG Helper */}
          <div className="mt-4 rounded-lg bg-slate-50 p-3.5">
            <label htmlFor="bulk-pg-input" className="block text-xs font-medium text-slate-700">
              Input Cepat Kunci PG (contoh: A,C,B,D,E atau 1.A 2.C 3.B)
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                id="bulk-pg-input"
                type="text"
                value={bulkKeysInput}
                onChange={(e) => setBulkKeysInput(e.target.value)}
                placeholder="A,C,B,D,E,B,A,D,C,E"
                className="min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-base sm:text-xs uppercase text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                <label htmlFor="bulk-pg-weight" className="text-xs text-slate-600 whitespace-nowrap">
                  Bobot:
                </label>
                <input
                  id="bulk-pg-weight"
                  type="number"
                  min={0}
                  step="0.5"
                  value={bulkWeight}
                  onChange={(e) => setBulkWeight(Number(e.target.value) || 0)}
                  className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-base sm:text-xs text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleApplyBulkPG}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Terapkan Kunci
              </button>
              <button
                type="button"
                onClick={handleUniformPGWeight}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                Samakan Bobot
              </button>
            </div>
          </div>

          <div className="mt-4 max-h-[460px] divide-y divide-slate-100 overflow-y-auto border-t border-slate-200">
            {config.pgQuestions.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                Belum ada soal PG. Klik "Tambah Soal PG" atau gunakan input cepat di atas.
              </p>
            ) : (
              config.pgQuestions.map((q) => (
                <div
                  key={q.number}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 pr-1"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-8 font-mono text-xs font-semibold text-slate-500 tabular-nums">
                      #{String(q.number).padStart(2, '0')}
                    </span>
                    <div className="flex items-center gap-1">
                      {visibleOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleUpdatePG(q.number, { answer: opt })}
                          aria-label={`Soal ${q.number} kunci ${opt}`}
                          aria-pressed={q.answer === opt}
                          className={`h-8 w-8 sm:h-7 sm:w-7 rounded-md font-mono text-xs font-semibold transition-colors ${
                            q.answer === opt
                              ? 'bg-teal-700 text-white'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`pg-weight-${q.number}`}
                      className="text-xs text-slate-500"
                    >
                      Bobot
                    </label>
                    <input
                      id={`pg-weight-${q.number}`}
                      type="number"
                      min={0}
                      step="0.5"
                      value={q.weight}
                      onChange={(e) =>
                        handleUpdatePG(q.number, {
                          weight: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-16 rounded-md border border-slate-200 px-2 py-1 text-right font-mono text-base sm:text-xs text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemovePG(q.number)}
                      aria-label={`Hapus soal PG nomor ${q.number}`}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Essay Keys & Rubrics Section */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Kunci, Rubrik &amp; Bobot Essay ({config.essayQuestions.length})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Pilih mode penilaian berdasarkan konsep AI, kata kunci wajib, atau kombinasi keduanya.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddEssay}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Tambah Soal Essay
            </button>
          </div>

          <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200">
            {config.essayQuestions.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-xs text-slate-500">
                  Tidak ada soal Essay dikonfigurasi. Klik "Tambah Soal Essay" jika ujian memiliki soal uraian.
                </p>
              </div>
            ) : (
              config.essayQuestions.map((eq) => {
                const mode = normalizeEssayGradingMode(eq.gradingMode);
                const keywordList = eq.keywords ?? [];
                const perKeywordWeight =
                  keywordList.length > 0 ? roundScore(eq.weight / keywordList.length) : 0;

                return (
                  <div key={eq.number} className="py-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        Essay No. {eq.number}
                      </span>
                      <div className="flex items-center gap-2">
                        <label
                          htmlFor={`essay-weight-${eq.number}`}
                          className="text-xs font-medium text-slate-600"
                        >
                          Bobot Maks:
                        </label>
                        <input
                          id={`essay-weight-${eq.number}`}
                          type="number"
                          min={0}
                          step="0.5"
                          value={eq.weight}
                          onChange={(e) =>
                            handleUpdateEssay(eq.number, {
                              weight: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-20 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-right font-mono text-base sm:text-xs font-semibold text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveEssay(eq.number)}
                          aria-label={`Hapus soal Essay nomor ${eq.number}`}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Grading mode selector */}
                    <div className="mt-3">
                      <span className="block text-xs font-medium text-slate-700">
                        Metode Penilaian AI Essay
                      </span>
                      <div
                        role="group"
                        aria-label={`Metode penilaian Essay nomor ${eq.number}`}
                        className="mt-1 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1"
                      >
                        {(
                          [
                            { id: 'kombinasi', label: 'Kombinasi' },
                            { id: 'konsep', label: 'Konsep AI' },
                            { id: 'kata_kunci', label: 'Kata Kunci' },
                          ] as Array<{ id: EssayGradingMode; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={mode === opt.id}
                            onClick={() =>
                              handleUpdateEssay(eq.number, { gradingMode: opt.id })
                            }
                            className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                              mode === opt.id
                                ? 'bg-white text-teal-800 shadow-xs font-semibold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      <div>
                        <label
                          htmlFor={`essay-prompt-${eq.number}`}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Pertanyaan / Topik Soal
                        </label>
                        <input
                          id={`essay-prompt-${eq.number}`}
                          type="text"
                          value={eq.prompt}
                          onChange={(e) =>
                            handleUpdateEssay(eq.number, { prompt: e.target.value })
                          }
                          placeholder="Tuliskan pertanyaan atau topik soal essay..."
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 sm:py-1.5 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={`essay-keywords-${eq.number}`}
                            className="block text-xs font-medium text-slate-700"
                          >
                            Kata Kunci Jawaban (pisahkan dengan koma)
                          </label>
                          {keywordList.length > 0 && (
                            <span className="font-mono text-[11px] text-teal-700 tabular-nums">
                              {keywordList.length} kata · ~{perKeywordWeight} poin/kata
                            </span>
                          )}
                        </div>
                        <input
                          id={`essay-keywords-${eq.number}`}
                          type="text"
                          value={keywordList.join(', ')}
                          onChange={(e) =>
                            handleUpdateEssay(eq.number, {
                              keywords: parseKeywordsInput(e.target.value),
                            })
                          }
                          placeholder="Contoh: klorofil, cahaya matahari, CO2, H2O, glukosa, oksigen"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 sm:py-1.5 font-mono text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`essay-rubric-${eq.number}`}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Kunci Konsep &amp; Rubrik Poin Penilaian
                        </label>
                        <textarea
                          id={`essay-rubric-${eq.number}`}
                          rows={2}
                          value={eq.rubric}
                          onChange={(e) =>
                            handleUpdateEssay(eq.number, { rubric: e.target.value })
                          }
                          placeholder="Jelaskan konsep inti yang dinilai benar beserta pembagian skornya..."
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 sm:py-1.5 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

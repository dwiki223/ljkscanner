import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Plus, Trash2, Upload } from 'lucide-react';
import type { ExamConfig, StudentRecord } from '../types';
import {
  generateSampleStudentsCsv,
  mergeImportedStudents,
  parseStudentsCsv,
  type CsvParseResult,
} from '../utils/csvParser';
import { computeMaxScore, roundScore } from '../utils/scoring';
import { ConfirmDialog } from './ConfirmDialog';

interface StudentsManagerViewProps {
  students: StudentRecord[];
  examConfig: ExamConfig;
  onUpdateStudents: (next: StudentRecord[]) => void;
  onJumpToScan: (studentId: string) => void;
}

export function StudentsManagerView({
  students,
  examConfig,
  onUpdateStudents,
  onJumpToScan,
}: StudentsManagerViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<CsvParseResult | null>(null);
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');

  const [manualNis, setManualNis] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualClass, setManualClass] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const { totalMax } = computeMaxScore(examConfig);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setPreview(parseStudentsCsv(text));
  };

  const handleParseText = (text: string) => {
    setCsvText(text);
    if (text.trim()) {
      setPreview(parseStudentsCsv(text));
    } else {
      setPreview(null);
    }
  };

  const handleConfirmImport = () => {
    if (!preview || preview.students.length === 0) return;
    const merged = mergeImportedStudents(students, preview.students, importMode);
    onUpdateStudents(merged);
    setCsvText('');
    setPreview(null);
  };

  const handleDownloadTemplate = () => {
    const csv = generateSampleStudentsCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-data-siswa.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleAddSingleStudent = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanName = manualName.trim();
    const cleanNis = manualNis.trim();
    const cleanClass = manualClass.trim() || '-';

    if (!cleanName || !cleanNis) {
      setFormError('NIS dan Nama Siswa wajib diisi.');
      return;
    }
    if (students.some((s) => s.nis === cleanNis)) {
      setFormError(`Siswa dengan NIS ${cleanNis} sudah ada di daftar.`);
      return;
    }

    const safeNis = cleanNis.replace(/[^a-zA-Z0-9_-]/g, '_');
    const next: StudentRecord = {
      id: `stu-${safeNis}-${Date.now()}`,
      nis: cleanNis,
      name: cleanName,
      className: cleanClass,
      status: 'pending',
    };
    onUpdateStudents([...students, next]);
    setManualNis('');
    setManualName('');
    setManualClass('');
  };

  const handleDeleteStudent = (id: string) => {
    onUpdateStudents(students.filter((s) => s.id !== id));
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-12">
        {/* Bulk CSV Import Panel */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Impor Data Siswa Massal (CSV)
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Unggah file CSV dengan kolom NIS, Nama, dan Kelas (pemisah koma atau titik koma).
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh Template CSV
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => handleFileChange(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex flex-1 justify-center items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 sm:py-2 sm:flex-none text-sm font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              Pilih File CSV
            </button>

            <div className="flex w-full sm:w-auto items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setImportMode('append')}
                className={`flex-1 sm:flex-none rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  importMode === 'append'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Gabung / Perbarui
              </button>
              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`flex-1 sm:flex-none rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  importMode === 'replace'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ganti Semua
              </button>
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="csv-paste-area" className="block text-xs font-medium text-slate-700">
              Atau tempel langsung isi CSV di bawah ini:
            </label>
            <textarea
              id="csv-paste-area"
              rows={4}
              value={csvText}
              onChange={(e) => handleParseText(e.target.value)}
              placeholder={'NIS,Nama,Kelas\n2026007,Gilang Ramadhan,IX-C\n2026008,Hana Pertiwi,IX-C'}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>

          {preview && (
            <div className="mt-4 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-700 tabular-nums">
                  Pratinjau: {preview.students.length} siswa siap diimpor
                  {preview.skippedRows > 0 ? ` · ${preview.skippedRows} baris dilewati` : ''}
                </p>
                <button
                  type="button"
                  disabled={preview.students.length === 0}
                  onClick={handleConfirmImport}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Simpan {preview.students.length} Siswa ke Daftar
                </button>
              </div>

              {preview.warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-amber-700">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}

              {preview.students.length > 0 && (
                <div className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 font-medium">NIS</th>
                        <th className="px-3 py-2 font-medium">Nama</th>
                        <th className="px-3 py-2 font-medium">Kelas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.students.slice(0, 8).map((row) => (
                        <tr key={row.nis}>
                          <td className="px-3 py-1.5 font-mono tabular-nums text-slate-700">
                            {row.nis}
                          </td>
                          <td className="px-3 py-1.5 text-slate-900">{row.name}</td>
                          <td className="px-3 py-1.5 text-slate-600">{row.className}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Quick Single Student Form */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900">Tambah Siswa Manual</h2>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Tambahkan siswa satuan apabila ada siswa susulan atau pindahan.
          </p>

          <form onSubmit={handleAddSingleStudent} className="mt-4 space-y-3.5">
            <div>
              <label htmlFor="manual-nis" className="block text-xs font-medium text-slate-700">
                NIS / Nomor Peserta
              </label>
              <input
                id="manual-nis"
                type="text"
                value={manualNis}
                onChange={(e) => setManualNis(e.target.value)}
                placeholder="Contoh: 2026007"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="manual-name" className="block text-xs font-medium text-slate-700">
                Nama Lengkap Siswa
              </label>
              <input
                id="manual-name"
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Contoh: Nabila Azzahra"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="manual-class" className="block text-xs font-medium text-slate-700">
                Kelas / Rombel
              </label>
              <input
                id="manual-class"
                type="text"
                value={manualClass}
                onChange={(e) => setManualClass(e.target.value)}
                placeholder="Contoh: IX-A"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            {formError && (
              <p role="alert" className="text-xs font-medium text-red-600">
                {formError}
              </p>
            )}

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Tambah ke Daftar Siswa
            </button>
          </form>
        </section>
      </div>

      {/* Full Roster Table / Mobile Cards */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Seluruh Data Siswa ({students.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Diurutkan otomatis berdasarkan Kelas lalu Nama. Klik "Scan LJK" untuk langsung memindai lembar jawabannya.
            </p>
          </div>
          {students.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Hapus Semua Siswa
            </button>
          )}
        </div>

        {/* Mobile Stacked Card List */}
        <div className="divide-y divide-slate-100 md:hidden">
          {students.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-slate-500">
              Belum ada siswa terdaftar. Impor file CSV di atas untuk mengisi daftar siswa.
            </div>
          ) : (
            students.map((student, idx) => {
              const r = student.result;
              const normalized =
                r && r.maxTotalScore > 0
                  ? roundScore((r.totalScore / r.maxTotalScore) * 100)
                  : 0;
              return (
                <div key={student.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        <span className="mr-1.5 font-mono text-xs text-slate-400">#{idx + 1}</span>
                        {student.name}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                        NIS {student.nis} · {student.className}
                      </p>
                    </div>
                    {r ? (
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                          normalized >= examConfig.passingGrade
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        Nilai {normalized}
                      </span>
                    ) : (
                      <span className="shrink-0 text-xs text-slate-400">Belum Scan</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="font-mono tabular-nums">
                      PG: {r ? r.pgScore : '—'} · Essay: {r ? r.essayScore : '—'} · Total:{' '}
                      {r ? `${r.totalScore}/${r.maxTotalScore}` : `0/${totalMax}`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onJumpToScan(student.id)}
                      className="flex-1 rounded-lg bg-teal-50 px-3 py-2 text-center text-xs font-semibold text-teal-800 hover:bg-teal-100"
                    >
                      Scan LJK
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStudent(student.id)}
                      aria-label={`Hapus ${student.name}`}
                      className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">No</th>
                <th className="px-4 py-3 font-medium">NIS</th>
                <th className="px-4 py-3 font-medium">Nama Siswa</th>
                <th className="px-4 py-3 font-medium">Kelas</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Skor PG</th>
                <th className="px-4 py-3 text-right font-medium">Skor Essay</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3 text-right font-medium">Nilai (0-100)</th>
                <th className="px-4 py-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {students.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-10 text-center text-sm text-slate-500">
                    Belum ada siswa terdaftar. Impor file CSV di atas untuk mengisi daftar siswa.
                  </td>
                </tr>
              ) : (
                students.map((student, idx) => {
                  const r = student.result;
                  const normalized =
                    r && r.maxTotalScore > 0
                      ? roundScore((r.totalScore / r.maxTotalScore) * 100)
                      : 0;
                  return (
                    <tr key={student.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums">
                        {student.nis}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">{student.name}</td>
                      <td className="px-4 py-3 text-slate-600">{student.className}</td>
                      <td className="px-4 py-3 text-xs">
                        {r ? (
                          <span className="font-medium text-emerald-700">
                            Selesai · {normalized >= examConfig.passingGrade ? 'Tuntas' : 'Remedial'}
                          </span>
                        ) : (
                          <span className="text-slate-400">Belum Scan</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {r ? r.pgScore : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {r ? r.essayScore : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900">
                        {r ? `${r.totalScore}/${r.maxTotalScore}` : `0/${totalMax}`}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900">
                        {r ? normalized : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onJumpToScan(student.id)}
                            className="rounded-md bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap"
                          >
                            Scan LJK
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStudent(student.id)}
                            aria-label={`Hapus ${student.name}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Hapus seluruh data siswa?"
        description={`Tindakan ini akan menghapus ${students.length} siswa beserta seluruh hasil koreksi LJK yang tersimpan di sesi ini.`}
        variant="danger"
        confirmLabel="Ya, Hapus Semua"
        onConfirm={() => {
          onUpdateStudents([]);
          setConfirmClearOpen(false);
        }}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
}

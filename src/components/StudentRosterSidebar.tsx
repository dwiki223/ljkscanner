import { useMemo, useState } from 'react';
import {
  Search,
  Upload,
  CheckCircle2,
  Clock,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Users,
} from 'lucide-react';
import type { StudentRecord } from '../types';
import { sortStudentsByClass } from '../utils/scoring';

interface StudentRosterSidebarProps {
  students: StudentRecord[];
  selectedStudentId: string | null;
  onSelectStudent: (id: string) => void;
  onOpenCsvImport: () => void;
}

export function StudentRosterSidebar({
  students,
  selectedStudentId,
  onSelectStudent,
  onOpenCsvImport,
}: StudentRosterSidebarProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'pending' | 'graded'>('all');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const sortedStudents = useMemo(() => sortStudentsByClass(students), [students]);

  const classOptions = useMemo(() => {
    const unique = new Set<string>();
    for (const s of sortedStudents) {
      if (s.className && s.className !== '-') unique.add(s.className);
    }
    return Array.from(unique);
  }, [sortedStudents]);

  const counts = useMemo(() => {
    const graded = students.filter((s) => s.status === 'graded').length;
    return {
      all: students.length,
      graded,
      pending: students.length - graded,
    };
  }, [students]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortedStudents.filter((s) => {
      if (classFilter !== 'ALL' && s.className !== classFilter) return false;
      if (filter !== 'all' && s.status !== filter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.nis.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q)
      );
    });
  }, [sortedStudents, query, filter, classFilter]);

  const activeIndex = sortedStudents.findIndex((s) => s.id === selectedStudentId);
  const activeStudent = activeIndex >= 0 ? sortedStudents[activeIndex] : null;

  const handleSelectAndCollapse = (id: string) => {
    onSelectStudent(id);
    setMobileExpanded(false);
  };

  return (
    <aside
      aria-label="Daftar Siswa"
      className="flex h-full flex-col rounded-xl border border-slate-200 bg-white"
    >
      {/* Mobile Compact Student Switcher Header */}
      <div className="flex items-center justify-between gap-2 p-3 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileExpanded((prev) => !prev)}
          aria-expanded={mobileExpanded}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
            <Users className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-slate-900">
                {activeStudent ? activeStudent.name : 'Pilih Siswa'}
              </span>
              {mobileExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
              )}
            </div>
            <p className="truncate text-[11px] text-slate-500 tabular-nums">
              {activeStudent
                ? `${activeStudent.nis} · ${activeStudent.className} · `
                : ''}
              {counts.graded}/{counts.all} selesai
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={activeIndex <= 0}
            onClick={() => {
              if (activeIndex > 0) onSelectStudent(sortedStudents[activeIndex - 1].id);
            }}
            aria-label="Siswa sebelumnya"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={activeIndex < 0 || activeIndex >= sortedStudents.length - 1}
            onClick={() => {
              if (activeIndex >= 0 && activeIndex < sortedStudents.length - 1) {
                onSelectStudent(sortedStudents[activeIndex + 1].id);
              }
            }}
            aria-label="Siswa berikutnya"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Full Roster Controls & List (always visible on lg+, toggleable on mobile) */}
      <div className={`${mobileExpanded ? 'block border-t border-slate-200' : 'hidden'} lg:block`}>
        <div className="border-b border-slate-200 p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Daftar Siswa</h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                Urut kelas · {counts.graded} selesai · {counts.pending} belum
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCsvImport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Impor CSV
            </button>
          </div>

          {classOptions.length > 1 && (
            <div className="mt-2.5 flex items-center gap-2">
              <label
                htmlFor="roster-class-filter"
                className="text-[11px] font-medium text-slate-500 whitespace-nowrap"
              >
                Kelas:
              </label>
              <select
                id="roster-class-filter"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-base sm:text-xs font-medium text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
              >
                <option value="ALL">Semua Kelas ({classOptions.length})</option>
                {classOptions.map((cls) => (
                  <option key={cls} value={cls}>
                    Kelas {cls}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <label htmlFor="roster-search" className="sr-only">
              Cari siswa berdasarkan nama, NIS, atau kelas
            </label>
            <input
              id="roster-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama, NIS, kelas..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>

          <div
            role="tablist"
            aria-label="Filter status koreksi siswa"
            className="mt-2.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => setFilter('all')}
              className={`rounded-md px-2 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua ({counts.all})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'pending'}
              onClick={() => setFilter('pending')}
              className={`rounded-md px-2 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === 'pending'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Belum ({counts.pending})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'graded'}
              onClick={() => setFilter('graded')}
              className={`rounded-md px-2 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === 'graded'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Selesai ({counts.graded})
            </button>
          </div>
        </div>

        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-[340px] lg:max-h-[calc(100vh-270px)]">
          {filtered.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-xs font-medium text-slate-700">
                {students.length === 0
                  ? 'Belum ada data siswa'
                  : 'Tidak ada siswa yang cocok'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {students.length === 0
                  ? 'Impor daftar siswa dari file CSV untuk mulai mengoreksi.'
                  : 'Ubah kata kunci pencarian atau filter status.'}
              </p>
            </div>
          ) : (
            filtered.map((student) => {
              const isSelected = student.id === selectedStudentId;
              const isGraded = student.status === 'graded' && student.result;

              return (
                <button
                  key={student.id}
                  type="button"
                  onClick={() => handleSelectAndCollapse(student.id)}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-teal-700 ${
                    isSelected
                      ? 'bg-teal-50/70'
                      : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-medium ${
                        isSelected ? 'text-teal-950' : 'text-slate-900'
                      }`}
                    >
                      {student.name}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500 font-mono tabular-nums">
                      {student.nis} · {student.className}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    {isGraded && student.result ? (
                      <div className="flex items-center justify-end gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {student.result.totalScore}/{student.result.maxTotalScore}
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1 text-slate-400">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="text-xs">Belum</span>
                      </div>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
}

import type { StudentRecord } from '../types';

export interface ParsedStudentRow {
  nis: string;
  name: string;
  className: string;
}

export interface CsvParseResult {
  students: ParsedStudentRow[];
  skippedRows: number;
  delimiter: string;
  warnings: string[];
}

function detectDelimiter(headerLine: string): string {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const candidate of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === candidate && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = candidate;
    }
  }
  return best;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function parseStudentsCsv(csvText: string): CsvParseResult {
  const cleaned = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return {
      students: [],
      skippedRows: 0,
      delimiter: ',',
      warnings: ['File CSV kosong.'],
    };
  }

  const rawLines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    return { students: [], skippedRows: 0, delimiter: ',', warnings: ['Tidak ada baris data.'] };
  }

  const delimiter = detectDelimiter(rawLines[0]);
  const firstRowCells = splitCsvLine(rawLines[0], delimiter);
  const normalizedHeaders = firstRowCells.map(normalizeHeader);

  const nisAliases = new Set(['nis', 'nisn', 'noinduk', 'nomorinduk', 'id', 'idsiswa', 'kode']);
  const nameAliases = new Set(['nama', 'namasiswa', 'namalengkap', 'name', 'studentname', 'siswa']);
  const classAliases = new Set(['kelas', 'class', 'rombel', 'tingkat', 'kelompok']);

  const nisCol = normalizedHeaders.findIndex((h) => nisAliases.has(h));
  const nameCol = normalizedHeaders.findIndex((h) => nameAliases.has(h));
  const classCol = normalizedHeaders.findIndex((h) => classAliases.has(h));

  const hasHeaderRow = nisCol !== -1 || nameCol !== -1 || classCol !== -1;
  const startRow = hasHeaderRow ? 1 : 0;

  const effectiveNisCol = nisCol !== -1 ? nisCol : 0;
  const effectiveNameCol = nameCol !== -1 ? nameCol : 1;
  const effectiveClassCol = classCol !== -1 ? classCol : 2;

  const warnings: string[] = [];
  if (!hasHeaderRow) {
    warnings.push('Header kolom tidak terdeteksi; menggunakan urutan default: Kolom 1 = NIS, Kolom 2 = Nama, Kolom 3 = Kelas.');
  }

  const students: ParsedStudentRow[] = [];
  const seenNis = new Set<string>();
  let skippedRows = 0;

  for (let i = startRow; i < rawLines.length; i++) {
    const cells = splitCsvLine(rawLines[i], delimiter);
    const nis = (cells[effectiveNisCol] ?? '').trim();
    const name = (cells[effectiveNameCol] ?? '').trim();
    const className = (cells[effectiveClassCol] ?? '').trim() || '-';

    if (!name) {
      skippedRows++;
      continue;
    }

    const finalNis = nis || `S-${String(students.length + 1).padStart(3, '0')}`;
    if (seenNis.has(finalNis)) {
      skippedRows++;
      warnings.push(`Baris ${i + 1} dilewati: NIS duplikat (${finalNis}).`);
      continue;
    }
    seenNis.add(finalNis);

    students.push({
      nis: finalNis,
      name,
      className,
    });
  }

  return { students, skippedRows, delimiter, warnings };
}

export function mergeImportedStudents(
  existing: StudentRecord[],
  imported: ParsedStudentRow[],
  mode: 'append' | 'replace',
): StudentRecord[] {
  const toRecord = (row: ParsedStudentRow, idx: number): StudentRecord => {
    const safeNis = row.nis.replace(/[^a-zA-Z0-9_-]/g, '_');
    return {
      id: `stu-${safeNis}-${Date.now()}-${idx}`,
      nis: row.nis,
      name: row.name,
      className: row.className,
      status: 'pending',
    };
  };

  if (mode === 'replace') {
    return imported.map(toRecord);
  }

  const mapByNis = new Map<string, StudentRecord>();
  for (const s of existing) {
    mapByNis.set(s.nis, s);
  }

  imported.forEach((row, idx) => {
    const prev = mapByNis.get(row.nis);
    if (prev) {
      mapByNis.set(row.nis, {
        ...prev,
        name: row.name,
        className: row.className,
      });
    } else {
      mapByNis.set(row.nis, toRecord(row, idx));
    }
  });

  return Array.from(mapByNis.values());
}

export function generateSampleStudentsCsv(): string {
  return [
    'NIS,Nama,Kelas',
    '2026001,Alya Putri Rahmawati,IX-A',
    '2026002,Bagas Pratama Wijaya,IX-A',
    '2026003,Citra Dewi Lestari,IX-A',
    '2026004,Dimas Saputra Nugroho,IX-B',
    '2026005,Elena Kusuma Wardani,IX-B',
    '2026006,Fajar Ramadhan Hakim,IX-B',
  ].join('\n');
}

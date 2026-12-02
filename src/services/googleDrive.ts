import type {
  ExamConfig,
  GoogleDriveFileItem,
  StudentRecord,
} from '../types';
import {
  buildAllSpreadsheetRows,
  buildSpreadsheetHeaders,
} from '../utils/scoring';

const DRIVE_FILES_BASE = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const EXCEL_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MIME = 'text/csv';
export const JSON_MIME = 'application/json';

async function parseDriveError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    const message = data?.error?.message;
    if (res.status === 401) {
      return 'Sesi izin Google Drive berakhir. Silakan klik "Sign in with Google" lagi untuk menyegarkan akses.';
    }
    if (res.status === 403 && typeof message === 'string' && message.toLowerCase().includes('insufficient')) {
      return 'Izin Google Drive belum diberikan. Masuk ulang dengan Google dan centang izin Google Drive.';
    }
    return message || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function ensureDriveFolder(
  accessToken: string,
  folderName = 'LJKScan Data',
): Promise<{ id: string; name: string; webViewLink?: string }> {
  const cleanName = folderName.trim() || 'LJKScan Data';
  const q = `mimeType = '${FOLDER_MIME}' and name = '${escapeDriveQueryValue(cleanName)}' and trashed = false`;
  const listRes = await fetch(
    `${DRIVE_FILES_BASE}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,webViewLink)')}&pageSize=5`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!listRes.ok) {
    throw new Error(`Gagal memeriksa folder Google Drive: ${await parseDriveError(listRes)}`);
  }

  const listData = (await listRes.json()) as {
    files?: Array<{ id: string; name: string; webViewLink?: string }>;
  };
  const existing = listData.files?.[0];
  if (existing?.id) {
    return {
      id: existing.id,
      name: existing.name,
      webViewLink:
        existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createRes = await fetch(
    `${DRIVE_FILES_BASE}?fields=${encodeURIComponent('id,name,webViewLink')}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: FOLDER_MIME,
      }),
    },
  );

  if (!createRes.ok) {
    throw new Error(`Gagal membuat folder Google Drive: ${await parseDriveError(createRes)}`);
  }

  const created = (await createRes.json()) as {
    id: string;
    name: string;
    webViewLink?: string;
  };
  return {
    id: created.id,
    name: created.name,
    webViewLink:
      created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

export async function listDriveFiles(
  accessToken: string,
  folderId?: string,
): Promise<GoogleDriveFileItem[]> {
  const q = folderId
    ? `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false`
    : `trashed = false and mimeType != '${FOLDER_MIME}'`;

  const res = await fetch(
    `${DRIVE_FILES_BASE}?q=${encodeURIComponent(q)}&orderBy=modifiedTime%20desc&pageSize=50&fields=${encodeURIComponent('files(id,name,mimeType,modifiedTime,size,webViewLink)')}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!res.ok) {
    throw new Error(`Gagal memuat daftar file Google Drive: ${await parseDriveError(res)}`);
  }

  const data = (await res.json()) as { files?: GoogleDriveFileItem[] };
  return Array.isArray(data.files) ? data.files : [];
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  contentBytes: Uint8Array,
  contentType: string,
  boundary: string,
): Blob {
  const metadataPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n`;
  const mediaHeader =
    `--${boundary}\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;

  const encoder = new TextEncoder();
  const safeBytes = new Uint8Array(contentBytes.byteLength);
  safeBytes.set(contentBytes);
  return new Blob(
    [encoder.encode(metadataPart), encoder.encode(mediaHeader), safeBytes, encoder.encode(closing)],
    { type: `multipart/related; boundary=${boundary}` },
  );
}

export async function uploadOrUpdateDriveFile(
  accessToken: string,
  params: {
    fileId?: string;
    folderId?: string;
    fileName: string;
    mimeType: string;
    content: ArrayBuffer | Uint8Array | string;
  },
): Promise<GoogleDriveFileItem> {
  const bytes =
    typeof params.content === 'string'
      ? new TextEncoder().encode(params.content)
      : params.content instanceof Uint8Array
        ? params.content
        : new Uint8Array(params.content);

  const boundary = `ljkscan_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const isUpdate = Boolean(params.fileId);

  const metadata: Record<string, unknown> = {
    name: params.fileName,
    mimeType: params.mimeType,
  };
  if (!isUpdate && params.folderId) {
    metadata.parents = [params.folderId];
  }

  const body = buildMultipartBody(metadata, bytes, params.mimeType, boundary);
  const url = isUpdate
    ? `${DRIVE_UPLOAD_BASE}/${encodeURIComponent(params.fileId!)}?uploadType=multipart&fields=${encodeURIComponent('id,name,mimeType,modifiedTime,size,webViewLink')}`
    : `${DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=${encodeURIComponent('id,name,mimeType,modifiedTime,size,webViewLink')}`;

  const res = await fetch(url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Gagal menyimpan file ke Google Drive: ${await parseDriveError(res)}`);
  }

  const file = (await res.json()) as GoogleDriveFileItem;
  return {
    ...file,
    webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
  };
}

export async function downloadDriveFileText(
  accessToken: string,
  fileId: string,
): Promise<string> {
  const res = await fetch(
    `${DRIVE_FILES_BASE}/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Gagal membaca file dari Google Drive: ${await parseDriveError(res)}`);
  }
  return res.text();
}

export async function downloadDriveFileToBrowser(
  accessToken: string,
  file: GoogleDriveFileItem,
): Promise<void> {
  const res = await fetch(
    `${DRIVE_FILES_BASE}/${encodeURIComponent(file.id)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Gagal mengunduh file dari Google Drive: ${await parseDriveError(res)}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string,
): Promise<void> {
  const res = await fetch(
    `${DRIVE_FILES_BASE}/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok && res.status !== 204) {
    throw new Error(`Gagal menghapus file Google Drive: ${await parseDriveError(res)}`);
  }
}

function csvEscape(cell: unknown): string {
  const raw = String(cell ?? '');
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function buildStudentsCsvContent(
  students: StudentRecord[],
  config: ExamConfig,
): string {
  const headers = buildSpreadsheetHeaders(config);
  const rows = buildAllSpreadsheetRows(students, config);
  const lines = [headers, ...rows].map((row) => row.map(csvEscape).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

export interface LjkDriveBackupPayload {
  app: 'LJKScan';
  version: 1;
  exportedAt: string;
  examConfig: ExamConfig;
  students: StudentRecord[];
}

export function buildExamBackupJson(
  examConfig: ExamConfig,
  students: StudentRecord[],
): string {
  const sanitizedStudents: StudentRecord[] = students.map((s) =>
    s.result
      ? {
          ...s,
          result: {
            ...s.result,
            imagePreviewDataUrl: undefined,
          },
        }
      : s,
  );
  const payload: LjkDriveBackupPayload = {
    app: 'LJKScan',
    version: 1,
    exportedAt: new Date().toISOString(),
    examConfig,
    students: sanitizedStudents,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseExamBackupJson(rawText: string): LjkDriveBackupPayload {
  const parsed = JSON.parse(rawText) as Partial<LjkDriveBackupPayload>;
  if (
    !parsed ||
    !parsed.examConfig ||
    !Array.isArray(parsed.examConfig.pgQuestions) ||
    !Array.isArray(parsed.examConfig.essayQuestions) ||
    !Array.isArray(parsed.students)
  ) {
    throw new Error('Format file backup JSON LJKScan tidak valid.');
  }
  return {
    app: 'LJKScan',
    version: 1,
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    examConfig: parsed.examConfig,
    students: parsed.students,
  };
}

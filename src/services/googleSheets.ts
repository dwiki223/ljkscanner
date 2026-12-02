import type { ExamConfig, GoogleSheetConnection, StudentRecord } from '../types';
import {
  buildAllSpreadsheetRows,
  buildSpreadsheetHeaders,
  buildSpreadsheetRow,
} from '../utils/scoring';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export function extractSpreadsheetId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

function escapeSheetTitle(sheetTitle: string): string {
  return `'${sheetTitle.replace(/'/g, "''")}'`;
}

async function parseGoogleError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    return data?.error?.message || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function createGoogleSpreadsheet(
  accessToken: string,
  title: string,
  config: ExamConfig,
): Promise<GoogleSheetConnection> {
  const initialTab = 'Rekap Nilai';
  const createRes = await fetch(SHEETS_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: [{ properties: { title: initialTab } }],
    }),
  });

  if (!createRes.ok) {
    throw new Error(`Gagal membuat Google Sheet: ${await parseGoogleError(createRes)}`);
  }

  const created = await createRes.json();
  const spreadsheetId = created.spreadsheetId as string;
  const spreadsheetUrl =
    (created.spreadsheetUrl as string) ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  const headers = buildSpreadsheetHeaders(config);
  const range = `${escapeSheetTitle(initialTab)}!A1`;

  await fetch(`${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ values: [headers] }),
  });

  return {
    spreadsheetId,
    spreadsheetTitle: created.properties?.title || title,
    spreadsheetUrl,
    sheetTitle: initialTab,
    availableSheets: [initialTab],
    autoSync: true,
    lastSyncedAt: new Date().toISOString(),
  };
}

export async function fetchSpreadsheetInfo(
  accessToken: string,
  spreadsheetId: string,
): Promise<{
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  availableSheets: string[];
}> {
  const res = await fetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!res.ok) {
    throw new Error(`Tidak dapat membaca spreadsheet: ${await parseGoogleError(res)}`);
  }

  const data = await res.json();
  const availableSheets: string[] = (data.sheets || [])
    .map((s: { properties?: { title?: string } }) => s.properties?.title)
    .filter((t: unknown): t is string => typeof t === 'string' && t.length > 0);

  if (availableSheets.length === 0) {
    throw new Error('Spreadsheet tidak memiliki tab sheet yang dapat diakses.');
  }

  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetTitle: data.properties?.title || 'Spreadsheet Terhubung',
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    availableSheets,
  };
}

export async function syncAllStudentsToGoogleSheet(
  accessToken: string,
  connection: GoogleSheetConnection,
  students: StudentRecord[],
  config: ExamConfig,
): Promise<void> {
  const headers = buildSpreadsheetHeaders(config);
  const rows = buildAllSpreadsheetRows(students, config);
  const values = [headers, ...rows];

  const escapedTab = escapeSheetTitle(connection.sheetTitle);
  // Clear old rows first to prevent stale trailing rows
  const clearRange = `${escapedTab}!A1:AZ1000`;
  const clearRes = await fetch(
    `${SHEETS_BASE}/${encodeURIComponent(connection.spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!clearRes.ok) {
    throw new Error(`Gagal membersihkan sheet: ${await parseGoogleError(clearRes)}`);
  }

  const writeRange = `${escapedTab}!A1`;
  const writeRes = await fetch(
    `${SHEETS_BASE}/${encodeURIComponent(connection.spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values }),
    },
  );

  if (!writeRes.ok) {
    throw new Error(`Gagal menulis ke Google Sheet: ${await parseGoogleError(writeRes)}`);
  }
}

export async function upsertStudentToGoogleSheet(
  accessToken: string,
  connection: GoogleSheetConnection,
  student: StudentRecord,
  studentIndex: number,
  config: ExamConfig,
): Promise<void> {
  const escapedTab = escapeSheetTitle(connection.sheetTitle);
  const headers = buildSpreadsheetHeaders(config);
  const studentRow = buildSpreadsheetRow(student, studentIndex, config);

  // Read column A:B to locate header and existing NIS row
  const readRes = await fetch(
    `${SHEETS_BASE}/${encodeURIComponent(connection.spreadsheetId)}/values/${encodeURIComponent(`${escapedTab}!A1:B1000`)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!readRes.ok) {
    throw new Error(`Gagal membaca baris Google Sheet: ${await parseGoogleError(readRes)}`);
  }
  const readData = await readRes.json();
  const existingValues: string[][] = Array.isArray(readData.values) ? readData.values : [];

  // Ensure header exists on row 1
  if (existingValues.length === 0) {
    const initRes = await fetch(
      `${SHEETS_BASE}/${encodeURIComponent(connection.spreadsheetId)}/values/${encodeURIComponent(`${escapedTab}!A1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [headers, studentRow] }),
      },
    );
    if (!initRes.ok) {
      throw new Error(`Gagal menulis header dan nilai: ${await parseGoogleError(initRes)}`);
    }
    return;
  }

  // Find row index where column B (index 1) matches student.nis
  let targetRowNumber = -1;
  for (let i = 1; i < existingValues.length; i++) {
    const rowNis = String(existingValues[i]?.[1] ?? '').trim();
    if (rowNis === student.nis.trim()) {
      targetRowNumber = i + 1;
      break;
    }
  }

  if (targetRowNumber > 0) {
    const updateRange = `${escapedTab}!A${targetRowNumber}`;
    const putRes = await fetch(
      `${SHEETS_BASE}/${encodeURIComponent(connection.spreadsheetId)}/values/${encodeURIComponent(updateRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [studentRow] }),
      },
    );
    if (!putRes.ok) {
      throw new Error(`Gagal memperbarui baris siswa: ${await parseGoogleError(putRes)}`);
    }
  } else {
    const appendRange = `${escapedTab}!A1`;
    const appendRes = await fetch(
      `${SHEETS_BASE}/${encodeURIComponent(connection.spreadsheetId)}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [studentRow] }),
      },
    );
    if (!appendRes.ok) {
      throw new Error(`Gagal menambah baris siswa: ${await parseGoogleError(appendRes)}`);
    }
  }
}

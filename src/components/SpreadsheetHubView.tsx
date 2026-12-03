import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  ExamConfig,
  GoogleDriveConnection,
  GoogleDriveFileItem,
  GoogleSheetConnection,
  StudentRecord,
} from '../types';
import {
  buildAllSpreadsheetRows,
  buildSpreadsheetHeaders,
} from '../utils/scoring';
import {
  extractSpreadsheetId,
  fetchSpreadsheetInfo,
} from '../services/googleSheets';
import { isFileSystemAccessSupported, type LinkedExcelHandle } from '../utils/excelSync';
import { ConfirmDialog } from './ConfirmDialog';

interface SpreadsheetHubViewProps {
  students: StudentRecord[];
  examConfig: ExamConfig;
  googleUser: User | null;
  accessToken: string | null;
  firestoreReady: boolean;
  firestoreReachable: boolean | null;
  isLoggingIn: boolean;
  sheetConnection: GoogleSheetConnection | null;
  driveConnection: GoogleDriveConnection | null;
  driveFiles: GoogleDriveFileItem[];
  driveFilesLoading: boolean;
  linkedExcel: LinkedExcelHandle | null;
  onFirebaseSignIn: () => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onCreateSpreadsheet: (title: string) => Promise<void>;
  onConnectSpreadsheet: (conn: GoogleSheetConnection) => void;
  onToggleAutoSync: (nextVal: boolean) => void;
  onSyncAllToSheets: () => Promise<void>;
  onConnectDriveFolder: (folderName?: string) => Promise<void>;
  onRefreshDriveFiles: () => Promise<void>;
  onSyncExcelToDrive: (fileName?: string, existingFileId?: string) => Promise<void>;
  onUploadCsvToDrive: (fileName?: string, existingFileId?: string) => Promise<void>;
  onUploadBackupToDrive: (fileName?: string, existingFileId?: string) => Promise<void>;
  onToggleDriveAutoSync: (nextVal: boolean) => void;
  onRestoreFromDrive: (file: GoogleDriveFileItem, csvMode?: 'append' | 'replace') => Promise<string>;
  onDownloadDriveFile: (file: GoogleDriveFileItem) => Promise<void>;
  onDeleteDriveFile: (file: GoogleDriveFileItem) => Promise<void>;
  onPickLiveExcel: () => Promise<void>;
  onDownloadExcel: () => Promise<void>;
}

export function SpreadsheetHubView({
  students,
  examConfig,
  googleUser,
  accessToken,
  firestoreReady,
  firestoreReachable,
  isLoggingIn,
  sheetConnection,
  driveConnection,
  driveFiles,
  driveFilesLoading,
  linkedExcel,
  onFirebaseSignIn,
  onGoogleSignIn,
  onGoogleSignOut,
  onCreateSpreadsheet,
  onConnectSpreadsheet,
  onToggleAutoSync,
  onSyncAllToSheets,
  onConnectDriveFolder,
  onRefreshDriveFiles,
  onSyncExcelToDrive,
  onUploadCsvToDrive,
  onUploadBackupToDrive,
  onToggleDriveAutoSync,
  onRestoreFromDrive,
  onDownloadDriveFile,
  onDeleteDriveFile,
  onPickLiveExcel,
  onDownloadExcel,
}: SpreadsheetHubViewProps) {
  const safeExamSlug =
    examConfig.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ujian';

  const [newSheetTitle, setNewSheetTitle] = useState(
    `Rekap Nilai - ${examConfig.title}`,
  );
  const [driveFolderInput, setDriveFolderInput] = useState(
    driveConnection?.folderName || 'LJKScan Data',
  );
  const [driveExcelNameInput, setDriveExcelNameInput] = useState(
    driveConnection?.excelFileName || `nilai-ljk-${safeExamSlug}.xlsx`,
  );
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [fetchedInfo, setFetchedInfo] = useState<{
    spreadsheetId: string;
    spreadsheetTitle: string;
    spreadsheetUrl: string;
    availableSheets: string[];
    selectedTab: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [driveFeedbackMsg, setDriveFeedbackMsg] = useState<string | null>(null);
  const [driveErrorMsg, setDriveErrorMsg] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<
    | null
    | { type: 'create' }
    | { type: 'connect' }
    | { type: 'sync-all' }
    | { type: 'enable-autosync' }
    | { type: 'drive-sync-excel'; fileName: string; existingFile?: GoogleDriveFileItem }
    | { type: 'drive-upload-csv'; fileName: string; existingFile?: GoogleDriveFileItem }
    | { type: 'drive-upload-backup'; fileName: string; existingFile?: GoogleDriveFileItem }
    | { type: 'drive-enable-autosync' }
    | { type: 'drive-restore-file'; file: GoogleDriveFileItem; csvMode: 'append' | 'replace' }
    | { type: 'drive-delete-file'; file: GoogleDriveFileItem }
  >(null);

  const headers = buildSpreadsheetHeaders(examConfig);
  const rows = buildAllSpreadsheetRows(students, examConfig);
  const fsSupported = isFileSystemAccessSupported();

  const defaultCsvName = `rekap-nilai-${safeExamSlug}.csv`;
  const defaultBackupName = `backup-ujian-${safeExamSlug}.json`;

  const formatFileSize = (sizeStr?: string) => {
    const bytes = Number(sizeStr);
    if (!Number.isFinite(bytes) || bytes <= 0) return '-';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleInspectExistingSheet = async () => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    if (!accessToken) {
      setErrorMsg('Silakan masuk dengan akun Google terlebih dahulu.');
      return;
    }
    const id = extractSpreadsheetId(sheetUrlInput);
    if (!id) {
      setErrorMsg('URL atau ID Google Sheets tidak valid.');
      return;
    }
    try {
      setBusy(true);
      const info = await fetchSpreadsheetInfo(accessToken, id);
      setFetchedInfo({
        ...info,
        selectedTab: info.availableSheets[0],
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat info spreadsheet.');
    } finally {
      setBusy(false);
    }
  };

  const handleConnectDriveClick = async () => {
    setDriveErrorMsg(null);
    setDriveFeedbackMsg(null);
    try {
      setDriveBusy(true);
      await onConnectDriveFolder(driveFolderInput.trim() || 'LJKScan Data');
      setDriveFeedbackMsg(
        `Folder Google Drive "${driveFolderInput.trim() || 'LJKScan Data'}" siap digunakan.`,
      );
    } catch (err: unknown) {
      setDriveErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghubungkan folder Google Drive.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleRefreshDriveClick = async () => {
    setDriveErrorMsg(null);
    try {
      await onRefreshDriveFiles();
    } catch (err: unknown) {
      setDriveErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyegarkan daftar file Google Drive.',
      );
    }
  };

  const handleDownloadDriveClick = async (file: GoogleDriveFileItem) => {
    setDriveErrorMsg(null);
    try {
      setDriveBusy(true);
      await onDownloadDriveFile(file);
    } catch (err: unknown) {
      setDriveErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengunduh file dari Google Drive.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleConfirmedAction = async () => {
    if (!confirmAction) return;
    const isDriveAction = confirmAction.type.startsWith('drive-');
    if (isDriveAction) {
      setDriveErrorMsg(null);
      setDriveFeedbackMsg(null);
    } else {
      setErrorMsg(null);
      setFeedbackMsg(null);
    }

    try {
      if (isDriveAction) setDriveBusy(true);
      else setBusy(true);

      if (confirmAction.type === 'create') {
        await onCreateSpreadsheet(newSheetTitle.trim() || `Nilai ${examConfig.title}`);
        setFeedbackMsg('Spreadsheet Google Sheets baru berhasil dibuat dan terhubung.');
      } else if (confirmAction.type === 'connect' && fetchedInfo) {
        onConnectSpreadsheet({
          spreadsheetId: fetchedInfo.spreadsheetId,
          spreadsheetTitle: fetchedInfo.spreadsheetTitle,
          spreadsheetUrl: fetchedInfo.spreadsheetUrl,
          sheetTitle: fetchedInfo.selectedTab,
          availableSheets: fetchedInfo.availableSheets,
          autoSync: true,
        });
        setFetchedInfo(null);
        setSheetUrlInput('');
        setFeedbackMsg(`Terhubung ke "${fetchedInfo.spreadsheetTitle}" (tab ${fetchedInfo.selectedTab}).`);
      } else if (confirmAction.type === 'sync-all') {
        await onSyncAllToSheets();
        setFeedbackMsg(`Seluruh ${students.length} baris siswa berhasil direkam ke Google Sheets.`);
      } else if (confirmAction.type === 'enable-autosync') {
        onToggleAutoSync(true);
        setFeedbackMsg('Perekaman otomatis ke Google Sheets diaktifkan.');
      } else if (confirmAction.type === 'drive-sync-excel') {
        await onSyncExcelToDrive(confirmAction.fileName, confirmAction.existingFile?.id);
        setDriveFeedbackMsg(
          `File Excel "${confirmAction.fileName}" berhasil disimpan ke Google Drive.`,
        );
      } else if (confirmAction.type === 'drive-upload-csv') {
        await onUploadCsvToDrive(confirmAction.fileName, confirmAction.existingFile?.id);
        setDriveFeedbackMsg(
          `File CSV "${confirmAction.fileName}" berhasil disimpan ke Google Drive.`,
        );
      } else if (confirmAction.type === 'drive-upload-backup') {
        await onUploadBackupToDrive(confirmAction.fileName, confirmAction.existingFile?.id);
        setDriveFeedbackMsg(
          `Backup data ujian "${confirmAction.fileName}" berhasil disimpan ke Google Drive.`,
        );
      } else if (confirmAction.type === 'drive-enable-autosync') {
        onToggleDriveAutoSync(true);
        setDriveFeedbackMsg('Sinkronisasi otomatis file Excel ke Google Drive diaktifkan.');
      } else if (confirmAction.type === 'drive-restore-file') {
        const msg = await onRestoreFromDrive(confirmAction.file, confirmAction.csvMode);
        setDriveFeedbackMsg(msg);
      } else if (confirmAction.type === 'drive-delete-file') {
        await onDeleteDriveFile(confirmAction.file);
        setDriveFeedbackMsg(`File "${confirmAction.file.name}" dihapus dari Google Drive.`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal memproses aksi Google.';
      if (isDriveAction) setDriveErrorMsg(msg);
      else setErrorMsg(msg);
    } finally {
      setBusy(false);
      setDriveBusy(false);
      setConfirmAction(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-12">
        {/* Google Sheets Real-Time Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Integrasi Google Sheets &amp; Drive (Real-Time)
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Hubungkan akun Google Anda agar hasil scan LJK terekam ke Google Sheets dan file data tersinkron ke Google Drive.
              </p>
            </div>

            {googleUser ? (
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-xs font-medium text-slate-900">
                    {googleUser.displayName || googleUser.email}
                  </p>
                  <p
                    className={`text-xs ${
                      firestoreReady ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {firestoreReady
                      ? `Cloud Firestore terhubung · ${googleUser.email}`
                      : `Menghubungkan Cloud Firestore... · ${googleUser.email}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Keluar
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isLoggingIn}
                onClick={onGoogleSignIn}
                className="gsi-material-button"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                  </div>
                  <span>{isLoggingIn ? 'Menghubungkan...' : 'Sign in with Google'}</span>
                </div>
              </button>
            )}
          </div>

          {errorMsg && (
            <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700">
              {errorMsg}
            </p>
          )}
          {feedbackMsg && (
            <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
              {feedbackMsg}
            </p>
          )}

          {!accessToken ? (
            <div className="mt-5 rounded-lg bg-slate-50 p-5 text-left space-y-3">
              <div>
                <p className="text-sm font-medium text-slate-800">
                  {googleUser
                    ? firestoreReady
                      ? 'Firebase Aktif — Aktifkan Akses Google Sheets & Drive'
                      : 'Akun Google Masuk — Menghubungkan Firestore'
                    : 'Hubungkan Cloud Firebase, Google Sheets & Google Drive'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {googleUser
                    ? 'Data ujian dan nilai siswa sudah tersinkron dengan Cloud Firestore. Klik tombol di bawah untuk mengaktifkan penyimpanan ke Google Sheets dan Google Drive.'
                    : firestoreReachable === false
                      ? 'Server Cloud Firestore tidak terjangkau saat ini. Periksa jaringan Anda lalu coba lagi.'
                      : 'Pilih "Hubungkan Firebase" untuk sinkronisasi cloud Firestore saja, atau "Sign in with Google" untuk menghubungkan Firebase, Google Sheets, dan Google Drive.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {!googleUser && (
                  <button
                    type="button"
                    disabled={isLoggingIn}
                    onClick={onFirebaseSignIn}
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isLoggingIn ? 'Menghubungkan...' : 'Hubungkan Firebase'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isLoggingIn}
                  onClick={onGoogleSignIn}
                  className="gsi-material-button"
                >
                  <div className="gsi-material-button-content-wrapper">
                    <span>
                      {isLoggingIn
                        ? 'Menghubungkan...'
                        : googleUser
                          ? 'Aktifkan Akses Google Sheets & Drive'
                          : 'Hubungkan Google Sheets & Drive'}
                    </span>
                  </div>
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              {sheetConnection && (
                <div className="rounded-lg bg-emerald-50/70 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        <h3 className="text-sm font-semibold text-slate-900">
                          {sheetConnection.spreadsheetTitle}
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Tab aktif: <span className="font-mono font-medium">{sheetConnection.sheetTitle}</span>
                        {sheetConnection.lastSyncedAt && (
                          <>
                            {' · '}Terakhir sinkron:{' '}
                            {new Date(sheetConnection.lastSyncedAt).toLocaleTimeString('id-ID')}
                          </>
                        )}
                      </p>
                    </div>

                    <a
                      href={sheetConnection.spreadsheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Buka Google Sheets
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-emerald-200/70 pt-3">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sheetConnection.autoSync}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setConfirmAction({ type: 'enable-autosync' });
                          } else {
                            onToggleAutoSync(false);
                          }
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      Rekam otomatis ke Google Sheets setiap selesai scan LJK
                    </label>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmAction({ type: 'sync-all' })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Sinkronkan Semua Siswa ({students.length})
                    </button>
                  </div>
                </div>
              )}

              {/* Create new Google Sheet */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg bg-slate-50 p-4">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Buat Google Sheet Baru
                  </h3>
                  <label htmlFor="new-sheet-title" className="sr-only">
                    Judul Google Sheet Baru
                  </label>
                  <input
                    id="new-sheet-title"
                    type="text"
                    value={newSheetTitle}
                    onChange={(e) => setNewSheetTitle(e.target.value)}
                    placeholder="Judul spreadsheet..."
                    className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmAction({ type: 'create' })}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Buat &amp; Hubungkan Sheet Baru
                  </button>
                </div>

                {/* Connect Existing Google Sheet */}
                <div className="rounded-lg bg-slate-50 p-4">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Hubungkan Google Sheet yang Ada
                  </h3>
                  <label htmlFor="existing-sheet-url" className="sr-only">
                    URL atau ID Google Sheets
                  </label>
                  <input
                    id="existing-sheet-url"
                    type="text"
                    value={sheetUrlInput}
                    onChange={(e) => setSheetUrlInput(e.target.value)}
                    placeholder="Tempel URL atau ID Google Sheets..."
                    className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy || !sheetUrlInput.trim()}
                    onClick={handleInspectExistingSheet}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Periksa &amp; Pilih Tab Sheet
                  </button>
                </div>
              </div>

              {fetchedInfo && (
                <div className="rounded-lg bg-teal-50/70 p-4">
                  <p className="text-xs font-semibold text-slate-900">
                    Ditemukan: {fetchedInfo.spreadsheetTitle}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <label htmlFor="sheet-tab-select" className="text-xs text-slate-700">
                      Pilih Tab Sheet:
                    </label>
                    <select
                      id="sheet-tab-select"
                      value={fetchedInfo.selectedTab}
                      onChange={(e) =>
                        setFetchedInfo({ ...fetchedInfo, selectedTab: e.target.value })
                      }
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    >
                      {fetchedInfo.availableSheets.map((tab) => (
                        <option key={tab} value={tab}>
                          {tab}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: 'connect' })}
                      className="rounded-lg bg-teal-700 px-3.5 py-2 sm:py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      Hubungkan Tab Ini
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Live Excel (.xlsx) Integration Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900">
            Integrasi File Excel (.xlsx)
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Hubungkan file Excel lokal untuk pembaruan otomatis setiap scan, atau unduh workbook Excel lengkap dengan rumus rata-rata kelas.
          </p>

          <div className="mt-5 space-y-3">
            <button
              type="button"
              onClick={onDownloadExcel}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Unduh File Excel (.xlsx)
            </button>

            {fsSupported && (
              <button
                type="button"
                onClick={onPickLiveExcel}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4" />
                {linkedExcel
                  ? `Terhubung: ${linkedExcel.name}`
                  : 'Hubungkan Excel Lokal (.xlsx)'}
              </button>
            )}

            {linkedExcel && (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
                Setiap siswa yang selesai dipindai akan otomatis memperbarui file{' '}
                <span className="font-mono font-semibold">{linkedExcel.name}</span>.
              </p>
            )}

            <div className="border-t border-slate-200 pt-3 text-xs text-slate-500 space-y-1">
              <p>Workbook berisi 3 sheet otomatis:</p>
              <p>1. Rekap Nilai (Skor PG, Essay, Total, Nilai 0-100 &amp; rumus rata-rata)</p>
              <p>2. Detail Essay (Transkripsi OCR &amp; catatan evaluasi)</p>
              <p>3. Kunci &amp; Bobot (Referensi konfigurasi ujian)</p>
            </div>
          </div>
        </section>
      </div>

      {/* Google Drive Data File Sync & Backup Section */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Integrasi File Data Google Drive
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Simpan, sinkronkan otomatis, dan pulihkan file workbook Excel (.xlsx), rekap CSV, serta cadangan lengkap ujian (.json) di Google Drive Anda.
              </p>
            </div>
          </div>

          {driveConnection?.folderUrl && accessToken && (
            <a
              href={driveConnection.folderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <FolderOpen className="h-3.5 w-3.5 text-teal-700" />
              Buka Folder &ldquo;{driveConnection.folderName}&rdquo;
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {driveErrorMsg && (
          <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700">
            {driveErrorMsg}
          </p>
        )}
        {driveFeedbackMsg && (
          <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
            {driveFeedbackMsg}
          </p>
        )}

        {!accessToken ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-slate-50 p-5">
            <div>
              <p className="text-sm font-medium text-slate-800">
                Hubungkan Akun Google untuk Menyimpan File ke Google Drive
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Klik tombol Sign in with Google agar aplikasi mendapat izin menyimpan dan memperbarui file data LJKScan di Google Drive Anda.
              </p>
            </div>
            <button
              type="button"
              disabled={isLoggingIn}
              onClick={onGoogleSignIn}
              className="gsi-material-button"
            >
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                </div>
                <span>{isLoggingIn ? 'Menghubungkan...' : 'Sign in with Google'}</span>
              </div>
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* Folder setup + Excel auto-sync status */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-lg bg-slate-50 p-4 lg:col-span-5">
                <h3 className="text-xs font-semibold text-slate-900">
                  Folder Penyimpanan Google Drive
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Pilih atau buat folder khusus untuk menyimpan file LJKScan.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <label htmlFor="drive-folder-name" className="sr-only">
                    Nama Folder Google Drive
                  </label>
                  <input
                    id="drive-folder-name"
                    type="text"
                    value={driveFolderInput}
                    onChange={(e) => setDriveFolderInput(e.target.value)}
                    placeholder="LJKScan Data"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={handleConnectDriveClick}
                    className="inline-flex justify-center items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    {driveConnection ? 'Periksa Folder' : 'Hubungkan Folder'}
                  </button>
                </div>
                {driveConnection && (
                  <p className="mt-2.5 text-xs text-emerald-800">
                    Folder aktif: <span className="font-mono font-semibold">{driveConnection.folderName}</span>
                    {driveConnection.lastSyncedAt && (
                      <> · Sinkron terakhir {new Date(driveConnection.lastSyncedAt).toLocaleTimeString('id-ID')}</>
                    )}
                  </p>
                )}
              </div>

              <div className="rounded-lg bg-slate-50 p-4 lg:col-span-7">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      Kirim &amp; Sinkronkan File Data ke Google Drive
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Unggah workbook Excel lengkap, file CSV nilai, atau cadangan penuh ujian (.json) ke folder Drive.
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label htmlFor="drive-excel-name" className="sr-only">
                    Nama File Excel di Google Drive
                  </label>
                  <input
                    id="drive-excel-name"
                    type="text"
                    value={driveExcelNameInput}
                    onChange={(e) => setDriveExcelNameInput(e.target.value)}
                    placeholder={`nilai-ljk-${safeExamSlug}.xlsx`}
                    className="w-full sm:w-auto sm:min-w-[200px] sm:flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => {
                      const cleanName =
                        (driveExcelNameInput.trim() || `nilai-ljk-${safeExamSlug}.xlsx`).replace(
                          /(\.xlsx)?$/i,
                          '.xlsx',
                        );
                      const existing = driveFiles.find((f) => f.name === cleanName);
                      setConfirmAction({
                        type: 'drive-sync-excel',
                        fileName: cleanName,
                        existingFile: existing,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Simpan Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => {
                      const existing = driveFiles.find((f) => f.name === defaultCsvName);
                      setConfirmAction({
                        type: 'drive-upload-csv',
                        fileName: defaultCsvName,
                        existingFile: existing,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Simpan CSV
                  </button>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => {
                      const existing = driveFiles.find((f) => f.name === defaultBackupName);
                      setConfirmAction({
                        type: 'drive-upload-backup',
                        fileName: defaultBackupName,
                        existingFile: existing,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <FileArchive className="h-3.5 w-3.5" />
                    Backup JSON Ujian
                  </button>
                </div>

                {driveConnection && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={driveConnection.autoSyncExcel}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setConfirmAction({ type: 'drive-enable-autosync' });
                          } else {
                            onToggleDriveAutoSync(false);
                          }
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      Perbarui file Excel di Google Drive otomatis setiap selesai scan LJK
                    </label>
                    {driveConnection.excelFileUrl && (
                      <a
                        href={driveConnection.excelFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
                      >
                        Lihat {driveConnection.excelFileName}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Connected Drive Files List */}
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <h3 className="text-xs font-semibold text-slate-900">
                  File Data LJKScan di Google Drive ({driveFiles.length})
                </h3>
                <button
                  type="button"
                  disabled={driveBusy || driveFilesLoading}
                  onClick={handleRefreshDriveClick}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${driveFilesLoading ? 'animate-spin' : ''}`} />
                  Muat Ulang
                </button>
              </div>

              {driveFiles.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-500">
                  {driveFilesLoading
                    ? 'Memuat daftar file dari Google Drive...'
                    : 'Belum ada file LJKScan di folder Google Drive ini. Klik "Simpan Excel (.xlsx)", "Simpan CSV", atau "Backup JSON Ujian" di atas.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {driveFiles.map((file) => {
                    const isRestorable =
                      file.name.toLowerCase().endsWith('.json') ||
                      file.name.toLowerCase().endsWith('.csv');
                    const isCsv = file.name.toLowerCase().endsWith('.csv');
                    return (
                      <div
                        key={file.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-slate-50/70"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-mono font-semibold text-slate-900">
                              {file.name}
                            </span>
                            {driveConnection?.excelFileId === file.id && (
                              <span className="text-[11px] font-medium text-emerald-700">
                                · File Excel Terhubung
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Ukuran: {formatFileSize(file.size)}
                            {file.modifiedTime && (
                              <>
                                {' · '}Diubah:{' '}
                                {new Date(file.modifiedTime).toLocaleString('id-ID')}
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Buka
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() => handleDownloadDriveClick(file)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Download className="h-3 w-3" />
                            Unduh
                          </button>
                          {isRestorable && (
                            <button
                              type="button"
                              disabled={driveBusy}
                              onClick={() =>
                                setConfirmAction({
                                  type: 'drive-restore-file',
                                  file,
                                  csvMode: isCsv ? 'append' : 'replace',
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1.5 font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {isCsv ? 'Impor Siswa' : 'Pulihkan'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() =>
                              setConfirmAction({
                                type: 'drive-delete-file',
                                file,
                              })
                            }
                            aria-label={`Hapus ${file.name} dari Google Drive`}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Hapus
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Live Spreadsheet Table Preview */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Pratinjau Langsung Data Spreadsheet
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Struktur kolom dan nilai di bawah ini identik dengan baris yang dikirim ke Google Sheets dan file Excel (.xlsx).
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {rows.length} baris · {headers.length} kolom
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                {headers.map((h) => (
                  <th key={h} className="whitespace-nowrap px-3.5 py-2.5 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={headers.length}
                    className="px-6 py-8 text-center text-slate-500"
                  >
                    Belum ada baris data siswa.
                  </td>
                </tr>
              ) : (
                rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50/70">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`whitespace-nowrap px-3.5 py-2 ${
                          typeof cell === 'number'
                            ? 'font-mono tabular-nums text-slate-900'
                            : 'text-slate-700'
                        }`}
                      >
                        {String(cell)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={confirmAction !== null}
        variant={confirmAction?.type === 'drive-delete-file' ? 'danger' : 'primary'}
        title={
          confirmAction?.type === 'create'
            ? 'Buat Google Sheet Baru?'
            : confirmAction?.type === 'connect'
              ? 'Hubungkan ke Google Sheet ini?'
              : confirmAction?.type === 'enable-autosync'
                ? 'Aktifkan Sinkronisasi Otomatis?'
                : confirmAction?.type === 'sync-all'
                  ? 'Perbarui Seluruh Data Google Sheets?'
                  : confirmAction?.type === 'drive-sync-excel'
                    ? confirmAction.existingFile
                      ? 'Perbarui File Excel di Google Drive?'
                      : 'Simpan File Excel ke Google Drive?'
                    : confirmAction?.type === 'drive-upload-csv'
                      ? confirmAction.existingFile
                        ? 'Perbarui File CSV di Google Drive?'
                        : 'Simpan File CSV ke Google Drive?'
                      : confirmAction?.type === 'drive-upload-backup'
                        ? confirmAction.existingFile
                          ? 'Perbarui Backup Ujian di Google Drive?'
                          : 'Simpan Backup Ujian ke Google Drive?'
                        : confirmAction?.type === 'drive-enable-autosync'
                          ? 'Aktifkan Sinkronisasi Otomatis ke Google Drive?'
                          : confirmAction?.type === 'drive-restore-file'
                            ? 'Pulihkan Data dari Google Drive?'
                            : 'Hapus File dari Google Drive?'
        }
        description={
          confirmAction?.type === 'create'
            ? `Aplikasi akan membuat spreadsheet baru berjudul "${newSheetTitle}" di akun Google Anda dan mengisi baris header ujian.`
            : confirmAction?.type === 'connect' && fetchedInfo
              ? `Aplikasi akan menghubungkan tab "${fetchedInfo.selectedTab}" di "${fetchedInfo.spreadsheetTitle}" untuk merekam nilai siswa.`
              : confirmAction?.type === 'enable-autosync' && sheetConnection
                ? `Setiap hasil scan LJK akan otomatis menulis atau memperbarui baris siswa pada tab "${sheetConnection.sheetTitle}" di "${sheetConnection.spreadsheetTitle}".`
                : confirmAction?.type === 'sync-all'
                  ? `Tindakan ini akan menimpa isi tab "${sheetConnection?.sheetTitle}" pada "${sheetConnection?.spreadsheetTitle}" dengan ${students.length} data siswa terbaru.`
                  : confirmAction?.type === 'drive-sync-excel'
                    ? confirmAction.existingFile
                      ? `File "${confirmAction.fileName}" sudah ada di Google Drive dan isinya akan diperbarui (ditimpa) dengan ${students.length} data siswa terbaru.`
                      : `Aplikasi akan membuat file Excel baru "${confirmAction.fileName}" di folder Google Drive "${driveConnection?.folderName || 'LJKScan Data'}".`
                    : confirmAction?.type === 'drive-upload-csv'
                      ? confirmAction.existingFile
                        ? `File CSV "${confirmAction.fileName}" di Google Drive akan diperbarui dengan data terbaru.`
                        : `Aplikasi akan menyimpan file CSV baru "${confirmAction.fileName}" ke folder Google Drive "${driveConnection?.folderName || 'LJKScan Data'}".`
                      : confirmAction?.type === 'drive-upload-backup'
                        ? confirmAction.existingFile
                          ? `File backup "${confirmAction.fileName}" di Google Drive akan ditimpa dengan konfigurasi ujian dan nilai siswa terbaru.`
                          : `Aplikasi akan menyimpan cadangan lengkap kunci jawaban dan nilai siswa ke "${confirmAction.fileName}" di Google Drive.`
                        : confirmAction?.type === 'drive-enable-autosync'
                          ? `Setiap selesai memindai LJK, aplikasi akan otomatis memperbarui file Excel (${driveConnection?.excelFileName || `nilai-ljk-${safeExamSlug}.xlsx`}) di Google Drive Anda.`
                          : confirmAction?.type === 'drive-restore-file'
                            ? confirmAction.file.name.toLowerCase().endsWith('.csv')
                              ? `Data siswa dari "${confirmAction.file.name}" akan diimpor ke daftar siswa saat ini (menambah/memperbarui siswa dengan NIS yang sama).`
                              : `Kunci jawaban, bobot soal, dan daftar nilai siswa saat ini akan diganti dengan data dari backup "${confirmAction.file.name}".`
                            : confirmAction?.type === 'drive-delete-file'
                              ? `File "${confirmAction.file.name}" akan dihapus permanen dari Google Drive Anda. Tindakan ini tidak dapat dibatalkan.`
                              : ''
        }
        details={
          confirmAction?.type === 'sync-all' && sheetConnection
            ? [
                `Spreadsheet: ${sheetConnection.spreadsheetTitle}`,
                `Tab target: ${sheetConnection.sheetTitle}`,
                `Jumlah baris: ${students.length} siswa + 1 header`,
              ]
            : confirmAction?.type === 'drive-sync-excel' ||
                confirmAction?.type === 'drive-upload-csv' ||
                confirmAction?.type === 'drive-upload-backup'
              ? [
                  `Folder Google Drive: ${driveConnection?.folderName || 'LJKScan Data'}`,
                  `Nama file: ${confirmAction.fileName}`,
                  `Jumlah data siswa: ${students.length} siswa`,
                ]
              : confirmAction?.type === 'drive-delete-file'
                ? [
                    `Nama file: ${confirmAction.file.name}`,
                    `ID Google Drive: ${confirmAction.file.id}`,
                  ]
                : undefined
        }
        confirmLabel={
          confirmAction?.type === 'drive-delete-file'
            ? 'Ya, Hapus Permanen'
            : 'Lanjutkan & Simpan'
        }
        loading={busy || driveBusy}
        onConfirm={handleConfirmedAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}

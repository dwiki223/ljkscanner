import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Cloud, Download } from 'lucide-react';
import { DEFAULT_EXAM_CONFIG, DEFAULT_STUDENTS } from './data/defaultExam';
import type {
  AppView,
  ExamConfig,
  GoogleDriveConnection,
  GoogleDriveFileItem,
  GoogleSheetConnection,
  StudentRecord,
  StudentScanResult,
} from './types';
import {
  initGoogleAuth,
  signInWithFirebaseGoogle,
  signInWithGoogleSheets,
  signOutGoogle,
} from './services/firebaseAuth';
import {
  ensureWorkspaceAndExam,
  saveExamToFirestore,
  subscribeExam,
  subscribeStudents,
  syncRosterChangesToFirestore,
  testFirestoreConnection,
  upsertStudentToFirestore,
} from './services/firebaseDb';
import {
  createGoogleSpreadsheet,
  syncAllStudentsToGoogleSheet,
  upsertStudentToGoogleSheet,
} from './services/googleSheets';
import {
  buildExamBackupJson,
  buildStudentsCsvContent,
  CSV_MIME,
  deleteDriveFile,
  downloadDriveFileText,
  downloadDriveFileToBrowser,
  ensureDriveFolder,
  EXCEL_MIME,
  JSON_MIME,
  listDriveFiles,
  parseExamBackupJson,
  uploadOrUpdateDriveFile,
} from './services/googleDrive';
import {
  downloadExcelWorkbook,
  generateExcelBuffer,
  pickLiveExcelFile,
  type LinkedExcelHandle,
} from './utils/excelSync';
import { mergeImportedStudents, parseStudentsCsv } from './utils/csvParser';
import { StudentRosterSidebar } from './components/StudentRosterSidebar';
import { ScannerWorkspace } from './components/ScannerWorkspace';
import { StudentsManagerView } from './components/StudentsManagerView';
import { AnswerKeyEditorView } from './components/AnswerKeyEditorView';
import { SpreadsheetHubView } from './components/SpreadsheetHubView';
import {
  DEFAULT_LJK_TEMPLATE,
  type LjkTemplateSettings,
} from './utils/ljkTemplateConfig';
import { sortStudentsByClass } from './utils/scoring';
import { extractReadableErrorMessage } from './utils/apiRecovery';

const STORAGE_EXAM_KEY = 'ljkscan_exam_config_v1';
const STORAGE_STUDENTS_KEY = 'ljkscan_students_v1';
const STORAGE_SHEET_META_KEY = 'ljkscan_sheet_meta_v1';
const STORAGE_DRIVE_META_KEY = 'ljkscan_drive_meta_v1';
const STORAGE_TEMPLATE_KEY = 'ljkscan_template_v1';

function loadInitialTemplate(): LjkTemplateSettings {
  try {
    const raw = localStorage.getItem(STORAGE_TEMPLATE_KEY);
    if (raw) {
      return { ...DEFAULT_LJK_TEMPLATE, ...(JSON.parse(raw) as Partial<LjkTemplateSettings>) };
    }
  } catch {
    // ignore corrupted storage
  }
  return DEFAULT_LJK_TEMPLATE;
}

function loadInitialExam(): ExamConfig {
  try {
    const raw = localStorage.getItem(STORAGE_EXAM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ExamConfig;
      if (parsed && Array.isArray(parsed.pgQuestions) && Array.isArray(parsed.essayQuestions)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return DEFAULT_EXAM_CONFIG;
}

function loadInitialStudents(): StudentRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_STUDENTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StudentRecord[];
      if (Array.isArray(parsed)) return sortStudentsByClass(parsed);
    }
  } catch {
    // ignore corrupted storage
  }
  return sortStudentsByClass(DEFAULT_STUDENTS);
}

function loadInitialSheetMeta(): GoogleSheetConnection | null {
  try {
    const raw = localStorage.getItem(STORAGE_SHEET_META_KEY);
    if (raw) {
      return JSON.parse(raw) as GoogleSheetConnection;
    }
  } catch {
    // ignore
  }
  return null;
}

function loadInitialDriveMeta(): GoogleDriveConnection | null {
  try {
    const raw = localStorage.getItem(STORAGE_DRIVE_META_KEY);
    if (raw) {
      return JSON.parse(raw) as GoogleDriveConnection;
    }
  } catch {
    // ignore
  }
  return null;
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('scanner');
  const [examConfig, setExamConfig] = useState<ExamConfig>(loadInitialExam);
  const [ljkTemplate, setLjkTemplate] = useState<LjkTemplateSettings>(loadInitialTemplate);
  const [students, setStudents] = useState<StudentRecord[]>(loadInitialStudents);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(() => {
    const initial = loadInitialStudents();
    return initial[0]?.id ?? null;
  });

  // Google Sheets OAuth state (access token held strictly in memory)
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [sheetConnection, setSheetConnection] = useState<GoogleSheetConnection | null>(
    loadInitialSheetMeta,
  );
  const [driveConnection, setDriveConnection] = useState<GoogleDriveConnection | null>(
    loadInitialDriveMeta,
  );
  const [driveFiles, setDriveFiles] = useState<GoogleDriveFileItem[]>([]);
  const [driveFilesLoading, setDriveFilesLoading] = useState(false);
  const [linkedExcel, setLinkedExcel] = useState<LinkedExcelHandle | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [firestoreReady, setFirestoreReady] = useState(false);
  const [firestoreReachable, setFirestoreReachable] = useState<boolean | null>(null);

  const examSaveTimerRef = useRef<number | null>(null);
  const latestExamRef = useRef(examConfig);
  const latestStudentsRef = useRef(students);
  const latestSheetRef = useRef(sheetConnection);

  latestExamRef.current = examConfig;
  latestStudentsRef.current = students;
  latestSheetRef.current = sheetConnection;

  useEffect(() => {
    testFirestoreConnection().then((res) => {
      setFirestoreReachable(res.connected);
      if (!res.connected && res.offlineError) {
        setGlobalError(
          'Tidak dapat menjangkau server Cloud Firestore. Periksa koneksi internet atau konfigurasi Firebase.',
        );
      }
    });
    const unsub = initGoogleAuth((user, token) => {
      setGoogleUser(user);
      setAccessToken(token);
      if (!user) {
        setFirestoreReady(false);
      }
    });
    return () => unsub();
  }, []);

  // Firestore workspace bootstrap & real-time listeners
  useEffect(() => {
    if (!googleUser || !googleUser.emailVerified) {
      return;
    }

    let cancelled = false;
    let unsubExam: (() => void) | undefined;
    let unsubStudents: (() => void) | undefined;

    const formatFirestoreUiError = (err: Error) => {
      const msg = err.message || '';
      if (msg.includes('Quota exceeded')) {
        return 'Kuota harian Firestore telah tercapai dan akan direset keesokan harinya.';
      }
      return msg;
    };

    (async () => {
      try {
        const examId = await ensureWorkspaceAndExam(
          googleUser,
          latestExamRef.current,
          latestStudentsRef.current,
        );
        if (cancelled) return;
        setFirestoreReady(true);

        unsubExam = subscribeExam(
          googleUser.uid,
          examId,
          (remoteExam, remoteSheetMeta) => {
            setExamConfig(remoteExam);
            if (remoteSheetMeta?.spreadsheetId) {
              setSheetConnection((prev) => ({
                spreadsheetId: remoteSheetMeta.spreadsheetId!,
                spreadsheetTitle: remoteSheetMeta.spreadsheetTitle || prev?.spreadsheetTitle || 'Google Sheet',
                spreadsheetUrl: remoteSheetMeta.spreadsheetUrl || prev?.spreadsheetUrl || '',
                sheetTitle: remoteSheetMeta.sheetTitle || prev?.sheetTitle || 'Rekap Nilai',
                availableSheets: prev?.availableSheets || [remoteSheetMeta.sheetTitle || 'Rekap Nilai'],
                autoSync: prev?.autoSync ?? false,
                lastSyncedAt: prev?.lastSyncedAt,
              }));
            }
          },
          (err) => setGlobalError(formatFirestoreUiError(err)),
        );

        unsubStudents = subscribeStudents(
          googleUser.uid,
          examId,
          (remoteStudents) => {
            setStudents((prev) =>
              remoteStudents.map((rs) => {
                const localMatch = prev.find((p) => p.id === rs.id);
                if (rs.result && localMatch?.result?.imagePreviewDataUrl) {
                  return {
                    ...rs,
                    result: {
                      ...rs.result,
                      imagePreviewDataUrl: localMatch.result.imagePreviewDataUrl,
                    },
                  };
                }
                return rs;
              }),
            );
          },
          (err) => setGlobalError(formatFirestoreUiError(err)),
        );
      } catch (err: unknown) {
        if (!cancelled) {
          setGlobalError(
            formatFirestoreUiError(
              new Error(extractReadableErrorMessage(err, 'Gagal menghubungkan ke Cloud Firestore.')),
            ),
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubExam?.();
      unsubStudents?.();
    };
  }, [googleUser]);

  // Persist exam config
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_EXAM_KEY, JSON.stringify(examConfig));
    } catch {
      // ignore storage limit
    }
  }, [examConfig]);

  // Persist students (strip heavy image dataURLs if localStorage quota is tight)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STUDENTS_KEY, JSON.stringify(students));
    } catch {
      try {
        const lightweight = students.map((s) =>
          s.result
            ? {
                ...s,
                result: { ...s.result, imagePreviewDataUrl: undefined },
              }
            : s,
        );
        localStorage.setItem(STORAGE_STUDENTS_KEY, JSON.stringify(lightweight));
      } catch {
        // ignore if completely full
      }
    }
  }, [students]);

  // Persist LJK template customization
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TEMPLATE_KEY, JSON.stringify(ljkTemplate));
    } catch {
      // ignore
    }
  }, [ljkTemplate]);

  // Persist Google Sheet metadata (never tokens)
  useEffect(() => {
    try {
      if (sheetConnection) {
        localStorage.setItem(STORAGE_SHEET_META_KEY, JSON.stringify(sheetConnection));
      } else {
        localStorage.removeItem(STORAGE_SHEET_META_KEY);
      }
    } catch {
      // ignore
    }
  }, [sheetConnection]);

  // Persist Google Drive folder/file metadata (never tokens)
  useEffect(() => {
    try {
      if (driveConnection) {
        localStorage.setItem(STORAGE_DRIVE_META_KEY, JSON.stringify(driveConnection));
      } else {
        localStorage.removeItem(STORAGE_DRIVE_META_KEY);
      }
    } catch {
      // ignore
    }
  }, [driveConnection]);

  // Refresh Google Drive files when token and folder are ready
  useEffect(() => {
    if (!accessToken || !driveConnection?.folderId) {
      if (!accessToken) {
        setDriveFiles([]);
      }
      return;
    }
    let cancelled = false;
    setDriveFilesLoading(true);
    listDriveFiles(accessToken, driveConnection.folderId)
      .then((files) => {
        if (!cancelled) setDriveFiles(files);
      })
      .catch(() => {
        // non-blocking; user can manually refresh or re-auth
      })
      .finally(() => {
        if (!cancelled) setDriveFilesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, driveConnection?.folderId]);

  // Ensure selectedStudentId remains valid when students list changes
  useEffect(() => {
    if (students.length === 0) {
      setSelectedStudentId(null);
    } else if (!selectedStudentId || !students.some((s) => s.id === selectedStudentId)) {
      setSelectedStudentId(students[0].id);
    }
  }, [students, selectedStudentId]);

  const selectedStudent =
    students.find((s) => s.id === selectedStudentId) ?? null;

  const handleFirebaseSignIn = async () => {
    setGlobalError(null);
    setIsLoggingIn(true);
    try {
      const { user, accessToken: token } = await signInWithFirebaseGoogle();
      setGoogleUser(user);
      if (token) {
        setAccessToken(token);
      }
    } catch (err: unknown) {
      setGlobalError(extractReadableErrorMessage(err, 'Gagal menghubungkan akun Firebase.'));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGlobalError(null);
    setIsLoggingIn(true);
    try {
      const { user, accessToken: token } = await signInWithGoogleSheets();
      setGoogleUser(user);
      setAccessToken(token);
      if (!token) {
        setGlobalError(
          'Firebase berhasil terhubung, namun izin akses Google Sheets belum diberikan pada jendela login tadi.',
        );
      }
    } catch (err: unknown) {
      setGlobalError(extractReadableErrorMessage(err, 'Gagal masuk dengan akun Google.'));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogle();
    setGoogleUser(null);
    setAccessToken(null);
    setDriveFiles([]);
    setFirestoreReady(false);
  };

  const handleUpdateExamConfig = (next: ExamConfig) => {
    setExamConfig(next);
    if (googleUser && firestoreReady) {
      if (examSaveTimerRef.current) {
        window.clearTimeout(examSaveTimerRef.current);
      }
      examSaveTimerRef.current = window.setTimeout(() => {
        saveExamToFirestore(googleUser.uid, next, latestSheetRef.current).catch((err) => {
          setGlobalError(
            extractReadableErrorMessage(err, 'Gagal menyimpan kunci ujian ke Firestore.'),
          );
        });
      }, 450);
    }
  };

  const handleUpdateStudents = (next: StudentRecord[]) => {
    const prev = students;
    const sortedNext = sortStudentsByClass(next);
    setStudents(sortedNext);
    if (googleUser && firestoreReady) {
      syncRosterChangesToFirestore(googleUser.uid, examConfig.id, prev, sortedNext).catch((err) => {
        setGlobalError(
          extractReadableErrorMessage(err, 'Gagal menyinkronkan data siswa ke Firestore.'),
        );
      });
    }
  };

  const handleCreateSpreadsheet = async (title: string) => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const conn = await createGoogleSpreadsheet(accessToken, title, examConfig);
    setSheetConnection(conn);
    if (googleUser && firestoreReady) {
      await saveExamToFirestore(googleUser.uid, examConfig, conn);
    }
    if (students.length > 0) {
      await syncAllStudentsToGoogleSheet(accessToken, conn, students, examConfig);
    }
  };

  const handleConnectSpreadsheet = (conn: GoogleSheetConnection) => {
    setSheetConnection(conn);
    if (googleUser && firestoreReady) {
      saveExamToFirestore(googleUser.uid, examConfig, conn).catch((err) => {
        setGlobalError(
          err instanceof Error ? err.message : 'Gagal menyimpan tautan spreadsheet ke Firestore.',
        );
      });
    }
  };

  const handleSyncAllToSheets = async () => {
    if (!accessToken || !sheetConnection) {
      throw new Error('Google Sheets belum terhubung.');
    }
    await syncAllStudentsToGoogleSheet(accessToken, sheetConnection, students, examConfig);
    const now = new Date().toISOString();
    setSheetConnection((prev) => (prev ? { ...prev, lastSyncedAt: now } : prev));
    const stamped = students.map((s) => ({ ...s, syncedToSheetAt: now }));
    setStudents(stamped);
    if (googleUser && firestoreReady) {
      for (const s of stamped) {
        upsertStudentToFirestore(googleUser.uid, examConfig.id, s).catch(() => {});
      }
    }
  };

  const handleManualSyncStudentToSheet = async (student: StudentRecord) => {
    if (!accessToken || !sheetConnection) {
      throw new Error('Google Sheets belum terhubung.');
    }
    const idx = students.findIndex((s) => s.id === student.id);
    await upsertStudentToGoogleSheet(
      accessToken,
      sheetConnection,
      student,
      idx >= 0 ? idx : 0,
      examConfig,
    );
    const now = new Date().toISOString();
    setSheetConnection((prev) => (prev ? { ...prev, lastSyncedAt: now } : prev));
    const updatedStudent = { ...student, syncedToSheetAt: now };
    setStudents((prev) =>
      prev.map((s) => (s.id === student.id ? updatedStudent : s)),
    );
    if (googleUser && firestoreReady) {
      await upsertStudentToFirestore(googleUser.uid, examConfig.id, updatedStudent);
    }
  };

  const handleSaveStudentResult = async (
    studentId: string,
    result: StudentScanResult,
  ) => {
    setGlobalError(null);
    let updatedTarget: StudentRecord | null = null;
    let updatedIndex = 0;

    const nextStudents = students.map((s, idx) => {
      if (s.id !== studentId) return s;
      updatedIndex = idx;
      updatedTarget = {
        ...s,
        status: 'graded',
        result,
      };
      return updatedTarget;
    });

    setStudents(nextStudents);

    if (updatedTarget && googleUser && firestoreReady) {
      upsertStudentToFirestore(googleUser.uid, examConfig.id, updatedTarget).catch((err) => {
        setGlobalError(
          err instanceof Error
            ? `Hasil tersimpan lokal, gagal menyimpan ke Firestore: ${err.message}`
            : 'Gagal menyimpan ke Firestore.',
        );
      });
    }

    // Real-time Excel file write if linked
    if (linkedExcel) {
      try {
        const buffer = await generateExcelBuffer(nextStudents, examConfig);
        await linkedExcel.write(buffer);
        const nowExcel = new Date().toISOString();
        setStudents((prev) =>
          prev.map((s) => (s.id === studentId ? { ...s, syncedToExcelAt: nowExcel } : s)),
        );
      } catch (err: unknown) {
        setGlobalError(
          err instanceof Error
            ? `Gagal memperbarui file Excel lokal: ${err.message}`
            : 'Gagal memperbarui file Excel lokal.',
        );
      }
    }

    // Real-time Google Sheets upsert if connected & auto-sync enabled
    if (updatedTarget && sheetConnection?.autoSync && accessToken) {
      try {
        await upsertStudentToGoogleSheet(
          accessToken,
          sheetConnection,
          updatedTarget,
          updatedIndex,
          examConfig,
        );
        const now = new Date().toISOString();
        setSheetConnection((prev) => (prev ? { ...prev, lastSyncedAt: now } : prev));
        const syncedStudent = { ...(updatedTarget as StudentRecord), syncedToSheetAt: now };
        setStudents((prev) =>
          prev.map((s) => (s.id === studentId ? syncedStudent : s)),
        );
        if (googleUser && firestoreReady) {
          upsertStudentToFirestore(googleUser.uid, examConfig.id, syncedStudent).catch(() => {});
        }
      } catch (err: unknown) {
        setGlobalError(
          err instanceof Error
            ? `Hasil scan tersimpan, namun sinkronisasi Google Sheets gagal: ${err.message}`
            : 'Sinkronisasi Google Sheets gagal.',
        );
      }
    }

    // Real-time Google Drive Excel (.xlsx) sync if connected & auto-sync enabled
    if (driveConnection?.autoSyncExcel && accessToken) {
      try {
        const buffer = await generateExcelBuffer(nextStudents, examConfig);
        const safeTitle = examConfig.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'ujian';
        const targetName = driveConnection.excelFileName || `nilai-ljk-${safeTitle}.xlsx`;
        const uploaded = await uploadOrUpdateDriveFile(accessToken, {
          fileId: driveConnection.excelFileId,
          folderId: driveConnection.folderId,
          fileName: targetName,
          mimeType: EXCEL_MIME,
          content: buffer,
        });
        const nowDrive = new Date().toISOString();
        setDriveConnection((prev) =>
          prev
            ? {
                ...prev,
                excelFileId: uploaded.id,
                excelFileName: uploaded.name,
                excelFileUrl: uploaded.webViewLink,
                lastSyncedAt: nowDrive,
              }
            : prev,
        );
        listDriveFiles(accessToken, driveConnection.folderId)
          .then(setDriveFiles)
          .catch(() => {});
      } catch (err: unknown) {
        setGlobalError(
          err instanceof Error
            ? `Hasil scan tersimpan, namun sinkronisasi file Excel Google Drive gagal: ${err.message}`
            : 'Sinkronisasi file Excel Google Drive gagal.',
        );
      }
    }
  };

  const handleConnectDriveFolder = async (folderName = 'LJKScan Data') => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const folder = await ensureDriveFolder(accessToken, folderName);
    setDriveConnection((prev) => ({
      folderId: folder.id,
      folderName: folder.name,
      folderUrl: folder.webViewLink,
      excelFileId: prev?.folderId === folder.id ? prev.excelFileId : undefined,
      excelFileName: prev?.folderId === folder.id ? prev.excelFileName : undefined,
      excelFileUrl: prev?.folderId === folder.id ? prev.excelFileUrl : undefined,
      autoSyncExcel: prev?.folderId === folder.id ? prev.autoSyncExcel : false,
      lastSyncedAt: prev?.folderId === folder.id ? prev.lastSyncedAt : undefined,
    }));
    const files = await listDriveFiles(accessToken, folder.id);
    setDriveFiles(files);
  };

  const handleRefreshDriveFiles = async () => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    setDriveFilesLoading(true);
    try {
      const files = await listDriveFiles(accessToken, driveConnection?.folderId);
      setDriveFiles(files);
    } finally {
      setDriveFilesLoading(false);
    }
  };

  const ensureActiveDriveFolder = async (token: string): Promise<GoogleDriveConnection> => {
    if (driveConnection?.folderId) return driveConnection;
    const folder = await ensureDriveFolder(token, 'LJKScan Data');
    const conn: GoogleDriveConnection = {
      folderId: folder.id,
      folderName: folder.name,
      folderUrl: folder.webViewLink,
      autoSyncExcel: false,
    };
    setDriveConnection(conn);
    return conn;
  };

  const handleSyncExcelToDrive = async (fileName?: string, existingFileId?: string) => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const conn = await ensureActiveDriveFolder(accessToken);
    const safeTitle = examConfig.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'ujian';
    const targetName = (fileName || `nilai-ljk-${safeTitle}.xlsx`).trim();
    const targetFileId =
      existingFileId ||
      (conn.excelFileName === targetName ? conn.excelFileId : undefined) ||
      driveFiles.find((f) => f.name === targetName)?.id;

    const buffer = await generateExcelBuffer(students, examConfig);
    const uploaded = await uploadOrUpdateDriveFile(accessToken, {
      fileId: targetFileId,
      folderId: conn.folderId,
      fileName: targetName,
      mimeType: EXCEL_MIME,
      content: buffer,
    });

    const now = new Date().toISOString();
    setDriveConnection({
      ...conn,
      excelFileId: uploaded.id,
      excelFileName: uploaded.name,
      excelFileUrl: uploaded.webViewLink,
      lastSyncedAt: now,
    });
    const files = await listDriveFiles(accessToken, conn.folderId);
    setDriveFiles(files);
  };

  const handleUploadCsvToDrive = async (fileName?: string, existingFileId?: string) => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const conn = await ensureActiveDriveFolder(accessToken);
    const safeTitle = examConfig.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'ujian';
    const targetName = (fileName || `rekap-nilai-${safeTitle}.csv`).trim();
    const targetFileId =
      existingFileId || driveFiles.find((f) => f.name === targetName)?.id;

    const csvContent = buildStudentsCsvContent(students, examConfig);
    await uploadOrUpdateDriveFile(accessToken, {
      fileId: targetFileId,
      folderId: conn.folderId,
      fileName: targetName,
      mimeType: CSV_MIME,
      content: csvContent,
    });
    setDriveConnection((prev) =>
      prev ? { ...prev, lastSyncedAt: new Date().toISOString() } : prev,
    );
    const files = await listDriveFiles(accessToken, conn.folderId);
    setDriveFiles(files);
  };

  const handleUploadBackupToDrive = async (fileName?: string, existingFileId?: string) => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const conn = await ensureActiveDriveFolder(accessToken);
    const safeTitle = examConfig.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'ujian';
    const targetName = (fileName || `backup-ujian-${safeTitle}.json`).trim();
    const targetFileId =
      existingFileId || driveFiles.find((f) => f.name === targetName)?.id;

    const jsonContent = buildExamBackupJson(examConfig, students);
    await uploadOrUpdateDriveFile(accessToken, {
      fileId: targetFileId,
      folderId: conn.folderId,
      fileName: targetName,
      mimeType: JSON_MIME,
      content: jsonContent,
    });
    setDriveConnection((prev) =>
      prev ? { ...prev, lastSyncedAt: new Date().toISOString() } : prev,
    );
    const files = await listDriveFiles(accessToken, conn.folderId);
    setDriveFiles(files);
  };

  const handleRestoreFromDrive = async (
    file: GoogleDriveFileItem,
    csvMode: 'append' | 'replace' = 'append',
  ): Promise<string> => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const text = await downloadDriveFileText(accessToken, file.id);
    if (file.name.toLowerCase().endsWith('.json') || file.mimeType === JSON_MIME) {
      const backup = parseExamBackupJson(text);
      handleUpdateExamConfig(backup.examConfig);
      handleUpdateStudents(backup.students);
      return `Backup ujian "${backup.examConfig.title}" (${backup.students.length} siswa) berhasil dipulihkan dari Google Drive.`;
    }
    if (file.name.toLowerCase().endsWith('.csv') || file.mimeType === CSV_MIME) {
      const parsed = parseStudentsCsv(text);
      if (parsed.students.length === 0) {
        throw new Error('File CSV di Google Drive tidak berisi baris siswa yang valid.');
      }
      const merged = mergeImportedStudents(students, parsed.students, csvMode);
      handleUpdateStudents(merged);
      return `${parsed.students.length} data siswa dari "${file.name}" berhasil diimpor (${csvMode === 'replace' ? 'ganti daftar' : 'gabungkan'}).`;
    }
    throw new Error('Hanya file backup .json atau data siswa .csv yang dapat dipulihkan langsung.');
  };

  const handleDownloadDriveFile = async (file: GoogleDriveFileItem) => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    await downloadDriveFileToBrowser(accessToken, file);
  };

  const handleDeleteDriveFile = async (file: GoogleDriveFileItem) => {
    if (!accessToken) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    await deleteDriveFile(accessToken, file.id);
    setDriveFiles((prev) => prev.filter((f) => f.id !== file.id));
    if (driveConnection?.excelFileId === file.id) {
      setDriveConnection((prev) =>
        prev
          ? {
              ...prev,
              excelFileId: undefined,
              excelFileName: undefined,
              excelFileUrl: undefined,
              autoSyncExcel: false,
            }
          : prev,
      );
    }
  };

  const handlePickLiveExcel = async () => {
    setGlobalError(null);
    try {
      const safeName = `nilai-${examConfig.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xlsx`;
      const handle = await pickLiveExcelFile(safeName);
      const buffer = await generateExcelBuffer(students, examConfig);
      await handle.write(buffer);
      setLinkedExcel(handle);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setGlobalError(
        'Browser membatasi penulisan file langsung di mode ini. Gunakan tombol Unduh File Excel (.xlsx) untuk menyimpan workbook.',
      );
    }
  };

  const handleDownloadExcel = async () => {
    setGlobalError(null);
    try {
      await downloadExcelWorkbook(students, examConfig);
    } catch (err: unknown) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal membuat file Excel (.xlsx).',
      );
    }
  };

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'scanner', label: 'Koreksi LJK' },
    { id: 'students', label: 'Data Siswa' },
    { id: 'keys', label: 'Kunci & Bobot' },
    { id: 'spreadsheet', label: 'Spreadsheet' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-3 py-2.5 sm:gap-8 sm:px-6 sm:py-3.5">
          {/* Zone 1: Single-element brand wordmark */}
          <a
            href="#scanner"
            onClick={(e) => {
              e.preventDefault();
              setActiveView('scanner');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            LJKScan
          </a>

          {/* Zone 2: Concise single-line nav links */}
          <nav
            aria-label="Navigasi Utama"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {navItems.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-teal-700 text-teal-800 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 sm:gap-2 sm:px-4 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh Excel
            </button>
          </div>
        </div>

        {/* Mobile navigation strip */}
        <nav
          aria-label="Navigasi Mobile"
          className="grid grid-cols-4 gap-1 border-t border-slate-100 px-2 py-1.5 md:hidden"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[40px] rounded-md px-1 py-1.5 text-center text-[11px] font-medium whitespace-nowrap truncate ${
                  isActive
                    ? 'bg-teal-50 text-teal-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-[1440px] px-3 py-4 sm:px-6 sm:py-6">
        {/* Compact Firebase Cloud Sync Bar */}
        <div
          aria-label="Status Koneksi Firebase"
          className={`mb-4 flex flex-col gap-2.5 rounded-xl border px-3 py-2.5 text-xs sm:mb-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-4 ${
            googleUser && firestoreReady
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-slate-200 bg-white text-slate-700'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 sm:items-center sm:gap-2.5">
            <Cloud
              className={`mt-0.5 h-4 w-4 shrink-0 sm:mt-0 ${
                googleUser && firestoreReady
                  ? 'text-emerald-700'
                  : firestoreReachable === false
                    ? 'text-red-600'
                    : 'text-teal-700'
              }`}
            />
            {googleUser ? (
              <span className="min-w-0 break-words sm:truncate">
                {firestoreReady
                  ? `Firebase Terhubung (${googleUser.email || googleUser.displayName}) — sinkron real-time aktif.`
                  : !googleUser.emailVerified
                    ? 'Akun Google Anda belum terverifikasi email sehingga sinkronisasi Cloud Firestore belum aktif.'
                    : 'Menghubungkan ruang kerja ke Cloud Firestore...'}
              </span>
            ) : (
              <span className="leading-relaxed">
                {firestoreReachable === false
                  ? 'Koneksi ke server Cloud Firestore sedang terputus.'
                  : 'Cloud Firestore siap — hubungkan akun Google agar data ujian dan hasil scan tersimpan di cloud.'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 shrink-0">
            {googleUser ? (
              <button
                type="button"
                onClick={handleGoogleSignOut}
                className="rounded-md border border-emerald-200 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
              >
                Keluar Firebase
              </button>
            ) : (
              <button
                type="button"
                disabled={isLoggingIn}
                onClick={handleFirebaseSignIn}
                className="w-full rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 sm:w-auto sm:py-1.5 whitespace-nowrap"
              >
                {isLoggingIn ? 'Menghubungkan...' : 'Hubungkan Firebase'}
              </button>
            )}
          </div>
        </div>

        {globalError && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 sm:mb-5 sm:gap-4 sm:px-4 sm:py-3"
          >
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="text-red-700 underline hover:text-red-900 whitespace-nowrap"
            >
              Tutup
            </button>
          </div>
        )}

        {activeView === 'scanner' && (
          <div className="grid gap-4 sm:gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-4 xl:col-span-3">
              <StudentRosterSidebar
                students={students}
                selectedStudentId={selectedStudentId}
                onSelectStudent={(id) => setSelectedStudentId(id)}
                onOpenCsvImport={() => setActiveView('students')}
              />
            </div>

            <div className="lg:col-span-8 xl:col-span-9">
              <ScannerWorkspace
                student={selectedStudent}
                examConfig={examConfig}
                templateSettings={ljkTemplate}
                onUpdateTemplateSettings={setLjkTemplate}
                sheetConnection={sheetConnection}
                hasGoogleToken={Boolean(accessToken)}
                onSaveStudentResult={handleSaveStudentResult}
                onManualSyncStudentToSheet={handleManualSyncStudentToSheet}
                onDownloadExcel={handleDownloadExcel}
                onGoToStudents={() => setActiveView('students')}
                onGoToSpreadsheet={() => setActiveView('spreadsheet')}
              />
            </div>
          </div>
        )}

        {activeView === 'students' && (
          <StudentsManagerView
            students={students}
            examConfig={examConfig}
            onUpdateStudents={handleUpdateStudents}
            onJumpToScan={(studentId) => {
              setSelectedStudentId(studentId);
              setActiveView('scanner');
            }}
          />
        )}

        {activeView === 'keys' && (
          <AnswerKeyEditorView
            config={examConfig}
            onUpdateConfig={handleUpdateExamConfig}
          />
        )}

        {activeView === 'spreadsheet' && (
          <SpreadsheetHubView
            students={students}
            examConfig={examConfig}
            googleUser={googleUser}
            accessToken={accessToken}
            firestoreReady={firestoreReady}
            firestoreReachable={firestoreReachable}
            isLoggingIn={isLoggingIn}
            sheetConnection={sheetConnection}
            driveConnection={driveConnection}
            driveFiles={driveFiles}
            driveFilesLoading={driveFilesLoading}
            linkedExcel={linkedExcel}
            onFirebaseSignIn={handleFirebaseSignIn}
            onGoogleSignIn={handleGoogleSignIn}
            onGoogleSignOut={handleGoogleSignOut}
            onCreateSpreadsheet={handleCreateSpreadsheet}
            onConnectSpreadsheet={handleConnectSpreadsheet}
            onToggleAutoSync={(nextVal) =>
              setSheetConnection((prev) =>
                prev ? { ...prev, autoSync: nextVal } : prev,
              )
            }
            onSyncAllToSheets={handleSyncAllToSheets}
            onConnectDriveFolder={handleConnectDriveFolder}
            onRefreshDriveFiles={handleRefreshDriveFiles}
            onSyncExcelToDrive={handleSyncExcelToDrive}
            onUploadCsvToDrive={handleUploadCsvToDrive}
            onUploadBackupToDrive={handleUploadBackupToDrive}
            onToggleDriveAutoSync={(nextVal) =>
              setDriveConnection((prev) =>
                prev ? { ...prev, autoSyncExcel: nextVal } : prev,
              )
            }
            onRestoreFromDrive={handleRestoreFromDrive}
            onDownloadDriveFile={handleDownloadDriveFile}
            onDeleteDriveFile={handleDeleteDriveFile}
            onPickLiveExcel={handlePickLiveExcel}
            onDownloadExcel={handleDownloadExcel}
          />
        )}
      </main>
    </div>
  );
}

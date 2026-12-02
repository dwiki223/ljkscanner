import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { firebaseApp, firebaseAuth } from './firebaseAuth';
import type {
  EssayQuestionKey,
  ExamConfig,
  GoogleSheetConnection,
  PGQuestionKey,
  StudentRecord,
} from '../types';
import { compareStudentsByClass, normalizeEssayGradingMode } from '../utils/scoring';

const firestoreDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-ljkscankoreksilj-7c2e5a8b-c161-4e48-80ae-e4d3ef129ce4';

export const db = getFirestore(firebaseApp, firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const user = firebaseAuth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: user?.uid,
      email: user?.email,
      emailVerified: user?.emailVerified,
      isAnonymous: user?.isAnonymous,
      tenantId: user?.tenantId,
      providerInfo:
        user?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{
  connected: boolean;
  offlineError?: string;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { connected: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline') || msg.includes('unavailable')) {
      console.error('Please check your Firebase configuration.', msg);
      return { connected: false, offlineError: msg };
    }
    // Permission denied / not-found means Firestore server responded cleanly
    return { connected: true };
  }
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  return (s || fallback).slice(0, maxLen);
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'default_id';
}

function sanitizeExamPayload(
  userId: string,
  config: ExamConfig,
  sheetConn?: GoogleSheetConnection | null,
) {
  const pgQuestions: PGQuestionKey[] = config.pgQuestions.slice(0, 100).map((q, idx) => ({
    number: Number(q.number) || idx + 1,
    answer: q.answer,
    weight: Math.max(0, Number(q.weight) || 0),
  }));

  const essayQuestions: EssayQuestionKey[] = config.essayQuestions
    .slice(0, 30)
    .map((e, idx) => ({
      number: Number(e.number) || idx + 1,
      prompt: clampString(e.prompt, 1000, `Soal Essay ${idx + 1}`),
      rubric: clampString(e.rubric, 2000, ''),
      keywords: Array.isArray(e.keywords)
        ? e.keywords
            .slice(0, 20)
            .map((k) => clampString(k, 80))
            .filter(Boolean)
        : [],
      gradingMode: normalizeEssayGradingMode(e.gradingMode),
      weight: Math.max(0, Number(e.weight) || 0),
    }));

  const base: Record<string, unknown> = {
    ownerId: userId,
    title: clampString(config.title, 200, 'Ujian Baru'),
    subject: clampString(config.subject, 120, 'Mata Pelajaran'),
    passingGrade: Math.max(0, Math.min(100, Number(config.passingGrade) || 0)),
    pgOptionsCount: config.pgOptionsCount === 4 ? 4 : 5,
    pgQuestions,
    essayQuestions,
  };

  if (sheetConn && sheetConn.spreadsheetId) {
    base.spreadsheetId = clampString(sheetConn.spreadsheetId, 128);
    base.spreadsheetTitle = clampString(sheetConn.spreadsheetTitle, 200);
    base.spreadsheetUrl = clampString(sheetConn.spreadsheetUrl, 500);
    base.sheetTitle = clampString(sheetConn.sheetTitle, 120);
  }

  return base;
}

function sanitizeStudentPayload(
  userId: string,
  examId: string,
  student: StudentRecord,
) {
  const base: Record<string, unknown> = {
    ownerId: userId,
    examId,
    nis: clampString(student.nis, 64, '000'),
    name: clampString(student.name, 150, 'Siswa'),
    className: clampString(student.className, 64, '-'),
    status: student.status === 'graded' ? 'graded' : 'pending',
  };

  if (student.result) {
    base.pgScore = Math.max(0, Math.min(100000, Number(student.result.pgScore) || 0));
    base.essayScore = Math.max(0, Math.min(100000, Number(student.result.essayScore) || 0));
    base.totalScore = Math.max(0, Math.min(100000, Number(student.result.totalScore) || 0));
    base.maxTotalScore = Math.max(
      0,
      Math.min(100000, Number(student.result.maxTotalScore) || 0),
    );
    base.pgResults = (student.result.pgResults || []).slice(0, 100);
    base.essayResults = (student.result.essayResults || []).slice(0, 30).map((er) => ({
      number: Number(er.number) || 1,
      transcribedText: clampString(er.transcribedText, 4000, '(Tidak terbaca / kosong)'),
      score: Math.max(0, Math.min(100000, Number(er.score) || 0)),
      maxWeight: Math.max(0, Math.min(100000, Number(er.maxWeight) || 0)),
      feedback: clampString(er.feedback, 1500, ''),
      gradingMode: normalizeEssayGradingMode(er.gradingMode),
      matchedKeywords: Array.isArray(er.matchedKeywords)
        ? er.matchedKeywords.slice(0, 20).map((k) => clampString(k, 80)).filter(Boolean)
        : [],
      missingKeywords: Array.isArray(er.missingKeywords)
        ? er.missingKeywords.slice(0, 20).map((k) => clampString(k, 80)).filter(Boolean)
        : [],
      conceptScoreNote: er.conceptScoreNote ? clampString(er.conceptScoreNote, 600) : '',
    }));
    base.scannedAt = clampString(student.result.scannedAt, 64);
    if (student.result.detectedSheetName) {
      base.detectedSheetName = clampString(student.result.detectedSheetName, 150);
    }
    if (student.result.detectedSheetNis) {
      base.detectedSheetNis = clampString(student.result.detectedSheetNis, 64);
    }
  }

  if (student.syncedToSheetAt) {
    base.syncedToSheetAt = clampString(student.syncedToSheetAt, 64);
  }

  return base;
}

export async function ensureWorkspaceAndExam(
  user: User,
  fallbackConfig: ExamConfig,
  fallbackStudents: StudentRecord[],
): Promise<string> {
  const userId = sanitizeId(user.uid);
  const examId = sanitizeId(fallbackConfig.id || 'default-exam');
  const userPath = `users/${userId}`;
  const examPath = `users/${userId}/exams/${examId}`;

  try {
    const userRef = doc(db, 'users', userId);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid: userId,
        displayName: clampString(user.displayName || user.email || 'Guru', 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const examRef = doc(db, 'users', userId, 'exams', examId);
    const examSnap = await getDoc(examRef);
    if (!examSnap.exists()) {
      await setDoc(examRef, {
        ...sanitizeExamPayload(userId, fallbackConfig),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Seed initial students if subcollection is empty
      const studentsCol = collection(db, 'users', userId, 'exams', examId, 'students');
      const existingStudents = await getDocs(
        query(studentsCol, where('ownerId', '==', userId)),
      );
      if (existingStudents.empty && fallbackStudents.length > 0) {
        const batch = writeBatch(db);
        for (const s of fallbackStudents.slice(0, 300)) {
          const sId = sanitizeId(s.id);
          const sRef = doc(db, 'users', userId, 'exams', examId, 'students', sId);
          batch.set(sRef, {
            ...sanitizeStudentPayload(userId, examId, s),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    }

    return examId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${userPath} / ${examPath}`);
  }
}

export function subscribeExam(
  userId: string,
  examId: string,
  onData: (config: ExamConfig, sheetMeta: Partial<GoogleSheetConnection> | null) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const cleanUid = sanitizeId(userId);
  const cleanExamId = sanitizeId(examId);
  const path = `users/${cleanUid}/exams/${cleanExamId}`;
  const examRef = doc(db, 'users', cleanUid, 'exams', cleanExamId);

  return onSnapshot(
    examRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const config: ExamConfig = {
        id: cleanExamId,
        title: String(data.title || 'Ujian'),
        subject: String(data.subject || 'Mata Pelajaran'),
        passingGrade: Number(data.passingGrade) || 75,
        pgOptionsCount: data.pgOptionsCount === 4 ? 4 : 5,
        pgQuestions: Array.isArray(data.pgQuestions) ? data.pgQuestions : [],
        essayQuestions: Array.isArray(data.essayQuestions) ? data.essayQuestions : [],
      };
      const sheetMeta = data.spreadsheetId
        ? {
            spreadsheetId: String(data.spreadsheetId),
            spreadsheetTitle: String(data.spreadsheetTitle || 'Google Sheet'),
            spreadsheetUrl: String(data.spreadsheetUrl || ''),
            sheetTitle: String(data.sheetTitle || 'Rekap Nilai'),
          }
        : null;
      onData(config, sheetMeta);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeStudents(
  userId: string,
  examId: string,
  onData: (students: StudentRecord[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const cleanUid = sanitizeId(userId);
  const cleanExamId = sanitizeId(examId);
  const path = `users/${cleanUid}/exams/${cleanExamId}/students`;
  const q = query(
    collection(db, 'users', cleanUid, 'exams', cleanExamId, 'students'),
    where('ownerId', '==', cleanUid),
  );

  return onSnapshot(
    q,
    (snap) => {
      const records: StudentRecord[] = snap.docs.map((d) => {
        const data = d.data();
        const hasResult = data.status === 'graded' && Array.isArray(data.pgResults);
        return {
          id: d.id,
          nis: String(data.nis || ''),
          name: String(data.name || ''),
          className: String(data.className || '-'),
          status: data.status === 'graded' ? 'graded' : 'pending',
          syncedToSheetAt: data.syncedToSheetAt ? String(data.syncedToSheetAt) : undefined,
          result: hasResult
            ? {
                scannedAt: String(data.scannedAt || new Date().toISOString()),
                detectedSheetName: data.detectedSheetName
                  ? String(data.detectedSheetName)
                  : undefined,
                detectedSheetNis: data.detectedSheetNis
                  ? String(data.detectedSheetNis)
                  : undefined,
                pgResults: data.pgResults || [],
                essayResults: data.essayResults || [],
                pgScore: Number(data.pgScore) || 0,
                essayScore: Number(data.essayScore) || 0,
                totalScore: Number(data.totalScore) || 0,
                maxTotalScore: Number(data.maxTotalScore) || 0,
              }
            : undefined,
        };
      });

      records.sort(compareStudentsByClass);
      onData(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveExamToFirestore(
  userId: string,
  config: ExamConfig,
  sheetConn?: GoogleSheetConnection | null,
): Promise<void> {
  const cleanUid = sanitizeId(userId);
  const cleanExamId = sanitizeId(config.id);
  const path = `users/${cleanUid}/exams/${cleanExamId}`;
  try {
    const examRef = doc(db, 'users', cleanUid, 'exams', cleanExamId);
    const payload = sanitizeExamPayload(cleanUid, config, sheetConn);
    await updateDoc(examRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertStudentToFirestore(
  userId: string,
  examId: string,
  student: StudentRecord,
): Promise<void> {
  const cleanUid = sanitizeId(userId);
  const cleanExamId = sanitizeId(examId);
  const cleanStudentId = sanitizeId(student.id);
  const path = `users/${cleanUid}/exams/${cleanExamId}/students/${cleanStudentId}`;
  try {
    const studentRef = doc(
      db,
      'users',
      cleanUid,
      'exams',
      cleanExamId,
      'students',
      cleanStudentId,
    );
    const snap = await getDoc(studentRef);
    const payload = sanitizeStudentPayload(cleanUid, cleanExamId, student);
    if (snap.exists()) {
      await updateDoc(studentRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(studentRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncRosterChangesToFirestore(
  userId: string,
  examId: string,
  prevStudents: StudentRecord[],
  nextStudents: StudentRecord[],
): Promise<void> {
  const cleanUid = sanitizeId(userId);
  const cleanExamId = sanitizeId(examId);
  const basePath = `users/${cleanUid}/exams/${cleanExamId}/students`;

  try {
    const prevMap = new Map(prevStudents.map((s) => [sanitizeId(s.id), s]));
    const nextIds = new Set(nextStudents.map((s) => sanitizeId(s.id)));

    const operations: Array<() => void> = [];
    let currentBatch = writeBatch(db);
    let batchCount = 0;
    const batches = [currentBatch];

    const enqueue = (fn: (b: ReturnType<typeof writeBatch>) => void) => {
      if (batchCount >= 400) {
        currentBatch = writeBatch(db);
        batches.push(currentBatch);
        batchCount = 0;
      }
      fn(currentBatch);
      batchCount++;
    };

    for (const prev of prevStudents) {
      const sId = sanitizeId(prev.id);
      if (!nextIds.has(sId)) {
        enqueue((b) =>
          b.delete(doc(db, 'users', cleanUid, 'exams', cleanExamId, 'students', sId)),
        );
      }
    }

    for (const next of nextStudents) {
      const sId = sanitizeId(next.id);
      const prev = prevMap.get(sId);
      const ref = doc(db, 'users', cleanUid, 'exams', cleanExamId, 'students', sId);
      const payload = sanitizeStudentPayload(cleanUid, cleanExamId, next);
      if (!prev) {
        enqueue((b) =>
          b.set(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      } else if (
        prev.nis !== next.nis ||
        prev.name !== next.name ||
        prev.className !== next.className
      ) {
        enqueue((b) =>
          b.update(ref, {
            nis: payload.nis,
            name: payload.name,
            className: payload.className,
            updatedAt: serverTimestamp(),
          }),
        );
      }
    }

    void operations;
    if (batchCount > 0 || batches.length > 1) {
      for (const b of batches) {
        await b.commit();
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, basePath);
  }
}

export async function deleteStudentFromFirestore(
  userId: string,
  examId: string,
  studentId: string,
): Promise<void> {
  const cleanUid = sanitizeId(userId);
  const cleanExamId = sanitizeId(examId);
  const cleanStudentId = sanitizeId(studentId);
  const path = `users/${cleanUid}/exams/${cleanExamId}/students/${cleanStudentId}`;
  try {
    await deleteDoc(
      doc(db, 'users', cleanUid, 'exams', cleanExamId, 'students', cleanStudentId),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

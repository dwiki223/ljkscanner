import type { ExamConfig, StudentRecord } from '../types';

export const DEFAULT_EXAM_CONFIG: ExamConfig = {
  id: 'exam-uts-2026',
  title: 'Penilaian Tengah Semester Genap',
  subject: 'IPA Terpadu',
  passingGrade: 75,
  pgOptionsCount: 4,
  pgQuestions: [
    { number: 1, answer: 'A', weight: 6 },
    { number: 2, answer: 'C', weight: 6 },
    { number: 3, answer: 'B', weight: 6 },
    { number: 4, answer: 'D', weight: 6 },
    { number: 5, answer: 'D', weight: 6 },
    { number: 6, answer: 'B', weight: 6 },
    { number: 7, answer: 'A', weight: 6 },
    { number: 8, answer: 'D', weight: 6 },
    { number: 9, answer: 'C', weight: 6 },
    { number: 10, answer: 'A', weight: 6 },
  ],
  essayQuestions: [
    {
      number: 1,
      prompt: 'Jelaskan proses fotosintesis pada tumbuhan hijau beserta reaktan dan hasilnya.',
      rubric:
        'Menyebutkan peran klorofil dan cahaya matahari (5 poin), reaktan CO2 dan H2O (7 poin), serta hasil berupa glukosa C6H12O6 dan oksigen O2 (8 poin).',
      keywords: ['klorofil', 'cahaya matahari', 'CO2', 'H2O', 'glukosa', 'oksigen'],
      gradingMode: 'kombinasi',
      weight: 20,
    },
    {
      number: 2,
      prompt: 'Jelaskan perbedaan perpindahan kalor secara konduksi, konveksi, dan radiasi disertai contoh.',
      rubric:
        'Menjelaskan konduksi melalui zat padat tanpa perpindahan partikel + contoh (7 poin), konveksi disertai aliran fluida + contoh (7 poin), radiasi tanpa medium perantara + contoh (6 poin).',
      keywords: ['konduksi', 'konveksi', 'radiasi', 'zat padat', 'fluida', 'tanpa perantara'],
      gradingMode: 'konsep',
      weight: 20,
    },
  ],
};

export const DEFAULT_STUDENTS: StudentRecord[] = [
  {
    id: 'stu-2026001',
    nis: '2026001',
    name: 'Alya Putri Rahmawati',
    className: 'IX-A',
    status: 'pending',
  },
  {
    id: 'stu-2026002',
    nis: '2026002',
    name: 'Bagas Pratama Wijaya',
    className: 'IX-A',
    status: 'pending',
  },
  {
    id: 'stu-2026003',
    nis: '2026003',
    name: 'Citra Dewi Lestari',
    className: 'IX-A',
    status: 'pending',
  },
  {
    id: 'stu-2026004',
    nis: '2026004',
    name: 'Dimas Saputra Nugroho',
    className: 'IX-B',
    status: 'pending',
  },
  {
    id: 'stu-2026005',
    nis: '2026005',
    name: 'Elena Kusuma Wardani',
    className: 'IX-B',
    status: 'pending',
  },
  {
    id: 'stu-2026006',
    nis: '2026006',
    name: 'Fajar Ramadhan Hakim',
    className: 'IX-B',
    status: 'pending',
  },
];

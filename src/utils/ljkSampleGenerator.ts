import type { ExamConfig, PGOption, StudentRecord } from '../types';
import {
  computeLjkPGColumns,
  DEFAULT_LJK_TEMPLATE,
  LJK_SUBJECT_LIST,
  matchSubjectBubble,
  type LjkTemplateSettings,
} from './ljkTemplateConfig';

const OPTIONS: PGOption[] = ['A', 'B', 'C', 'D', 'E'];

const GREEN_DARK = '#1e5c31';
const GREEN_BORDER = '#2e723f';
const GREEN_SOFT = '#dcead8';
const GREEN_MINT = '#edf5eb';
const GREEN_LINE = '#699974';
const TEXT_INK = '#111827';
const HANDWRITING_INK = '#1e293b';

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 20,
): number {
  const words = text.split(/\s+/);
  let line = '';
  let currY = y;
  let linesDrawn = 0;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, currY);
      linesDrawn++;
      if (linesDrawn >= maxLines) return currY + lineHeight;
      line = words[i];
      currY += lineHeight;
    } else {
      line = testLine;
    }
  }

  if (line && linesDrawn < maxLines) {
    ctx.fillText(line, x, currY);
    currY += lineHeight;
  }
  return currY;
}

/**
 * Draws the geometric diamond/star Islamic school emblem matching the
 * LJK Sumatif header and right-side watermark.
 */
function drawSchoolEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  schoolShortLabel: string,
  locationLabel: string,
  alpha = 1,
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);

  // Two overlapping rotated squares forming an 8-point star frame
  const sqSize = radius * 1.42;
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = Math.max(1.5, radius * 0.09);

  ctx.save();
  ctx.strokeRect(-sqSize / 2, -sqSize / 2, sqSize, sqSize);
  ctx.rotate(Math.PI / 4);
  ctx.strokeRect(-sqSize / 2, -sqSize / 2, sqSize, sqSize);
  ctx.restore();

  // Inner filled diamond backing
  ctx.save();
  ctx.fillStyle = alpha < 0.5 ? '#c6dfc4' : '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -radius * 0.78);
  ctx.lineTo(radius * 0.78, 0);
  ctx.lineTo(0, radius * 0.78);
  ctx.lineTo(-radius * 0.78, 0);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, radius * 0.05);
  ctx.strokeStyle = GREEN_BORDER;
  ctx.stroke();
  ctx.restore();

  // Stylized geometric book / calligraphy motif at center
  ctx.fillStyle = GREEN_DARK;
  ctx.strokeStyle = GREEN_DARK;
  ctx.lineWidth = Math.max(1.5, radius * 0.06);
  ctx.beginPath();
  ctx.moveTo(-radius * 0.42, -radius * 0.14);
  ctx.lineTo(-radius * 0.04, -radius * 0.24);
  ctx.lineTo(-radius * 0.04, -radius * 0.02);
  ctx.lineTo(-radius * 0.42, -radius * 0.02);
  ctx.closePath();
  ctx.moveTo(radius * 0.42, -radius * 0.14);
  ctx.lineTo(radius * 0.04, -radius * 0.24);
  ctx.lineTo(radius * 0.04, -radius * 0.02);
  ctx.lineTo(radius * 0.42, -radius * 0.02);
  ctx.closePath();
  ctx.stroke();

  // Top small dome/pen accent
  ctx.beginPath();
  ctx.arc(0, -radius * 0.36, radius * 0.13, 0, Math.PI * 2);
  ctx.stroke();

  // Banner bar across lower half of emblem
  const bannerW = radius * 1.48;
  const bannerH = radius * 0.24;
  ctx.fillStyle = alpha < 0.5 ? '#a5d0a7' : '#ffffff';
  ctx.fillRect(-bannerW / 2, radius * 0.06, bannerW, bannerH);
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = Math.max(1, radius * 0.03);
  ctx.strokeRect(-bannerW / 2, radius * 0.06, bannerW, bannerH);

  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.max(7, Math.round(radius * 0.16))}px sans-serif`;
  ctx.fillText(schoolShortLabel.slice(0, 22), 0, radius * 0.18);

  if (locationLabel) {
    ctx.fillStyle = GREEN_DARK;
    ctx.fillRect(-bannerW * 0.42, radius * 0.33, bannerW * 0.84, radius * 0.17);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(6, Math.round(radius * 0.11))}px sans-serif`;
    ctx.fillText(locationLabel.slice(0, 26), 0, radius * 0.415);
  }

  ctx.restore();
}

export function generateLjkSheetImage(
  config: ExamConfig,
  student?: StudentRecord | null,
  mode: 'filled-demo' | 'blank-template' = 'filled-demo',
  template: LjkTemplateSettings = DEFAULT_LJK_TEMPLATE,
  outputMime: 'image/png' | 'image/jpeg' = 'image/png',
): string {
  // Landscape 2-half sheet (~A4/F4 horizontal proportions)
  const width = 1800;
  const height = 1260;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Paper base
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Subtle corner alignment markers for reliable OCR deskewing
  ctx.fillStyle = GREEN_DARK;
  const cornerM = 12;
  ctx.fillRect(14, 14, cornerM, cornerM);
  ctx.fillRect(width - 26, 14, cornerM, cornerM);
  ctx.fillRect(14, height - 26, cornerM, cornerM);
  ctx.fillRect(width - 26, height - 26, cornerM, cornerM);

  const leftX = 36;
  const leftW = 842; // 36 .. 878
  const rightX = 918;
  const rightW = 846; // 918 .. 1764

  // Faint center fold guide
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(width / 2, 24);
  ctx.lineTo(width / 2, height - 24);
  ctx.stroke();
  ctx.restore();

  // =========================================================================
  // LEFT HALF — TOP HEADER (SCHOOL CREST + BANNER) & PETUNJUK UMUM
  // =========================================================================
  const headerBoxX = leftX;
  const headerBoxY = 36;
  const headerBoxW = 408;
  const headerBoxH = 248;

  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 2;
  ctx.strokeRect(headerBoxX, headerBoxY, headerBoxW, headerBoxH);

  drawSchoolEmblem(
    ctx,
    headerBoxX + headerBoxW / 2,
    headerBoxY + 62,
    46,
    `${template.schoolTopLine.includes('SMP') ? 'SMP IT ' : ''}${template.schoolName}`,
    template.schoolLocation,
    1,
  );

  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 20px Georgia, serif';
  ctx.fillText(template.schoolTopLine.toUpperCase(), headerBoxX + headerBoxW / 2, headerBoxY + 138);
  ctx.font = 'bold 31px Georgia, serif';
  ctx.fillText(template.schoolName.toUpperCase(), headerBoxX + headerBoxW / 2, headerBoxY + 172);

  // Dark green banner strip at bottom of header box
  ctx.fillStyle = GREEN_DARK;
  ctx.fillRect(headerBoxX + 4, headerBoxY + 186, headerBoxW - 8, 56);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 21px sans-serif';
  ctx.fillText(template.bannerTitle.toUpperCase(), headerBoxX + headerBoxW / 2, headerBoxY + 210);
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText(
    template.bannerSubtitle.toUpperCase(),
    headerBoxX + headerBoxW / 2,
    headerBoxY + 232,
  );

  // PETUNJUK UMUM Box (Top-Right of Left Half)
  const guideX = leftX + headerBoxW + 14;
  const guideY = 36;
  const guideW = leftW - headerBoxW - 14; // 420px
  const guideH = 286;

  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(guideX, guideY, guideW, guideH);

  ctx.textAlign = 'left';
  ctx.fillStyle = GREEN_DARK;
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('PETUNJUK UMUM :', guideX + 12, guideY + 20);

  ctx.font = '10.5px sans-serif';
  let gy = guideY + 38;
  const guides = [
    '1. Tulislah Dengan Jelas; Nama Anda, Nomor Peserta Anda, Tanggal Ulangan, Jam Ke, dan menghitamkan bulatan kecil pada LJK sesuai dengan petunjuk.',
    '2. Jawaban dikerjakan dengan cara menghitamkan bulatan kecil sesuai dengan jawaban yang anda anggap paling benar.',
    '3. Apabila anda menjawab dengan menggunakan pensil dan ada jawaban yang keliru, Anda ingin memperbaikinya, hapuslah jawaban yang keliru itu dengan menggunakan karet penghapus pensil, kemudian hitamkan bulatan kecil lain sesuai dengan jawaban yang Anda anggap benar.',
  ];
  for (const g of guides) {
    gy = wrapText(ctx, g, guideX + 12, gy, guideW - 22, 13.5, 5) + 3;
  }

  // Correction example row
  const exY = gy + 4;
  ctx.fillStyle = GREEN_DARK;
  ctx.font = '10.5px sans-serif';
  ctx.fillText('Contoh :', guideX + 26, exY);
  ctx.fillText('Pilihan semula', guideX + 82, exY);
  ctx.fillText('Dibetulkan menjadi', guideX + 82, exY + 21);

  const demoLetters = ['a', 'b', 'c', 'd'];
  demoLetters.forEach((l, idx) => {
    const bx = guideX + 205 + idx * 28;
    // Row 1 (b filled)
    ctx.beginPath();
    ctx.arc(bx, exY - 3, 7, 0, Math.PI * 2);
    if (idx === 1) {
      ctx.fillStyle = GREEN_DARK;
      ctx.fill();
    } else {
      ctx.strokeStyle = GREEN_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = GREEN_DARK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '10px sans-serif';
      ctx.fillText(l, bx, exY - 3);
    }

    // Row 2 (a filled)
    ctx.beginPath();
    ctx.arc(bx, exY + 18, 7, 0, Math.PI * 2);
    if (idx === 0) {
      ctx.fillStyle = GREEN_DARK;
      ctx.fill();
    } else {
      ctx.strokeStyle = GREEN_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = GREEN_DARK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '10px sans-serif';
      ctx.fillText(l, bx, exY + 18);
    }
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = GREEN_DARK;
  ctx.font = '10.5px sans-serif';
  let gy2 = exY + 42;
  gy2 = wrapText(
    ctx,
    '4. Periksa dan bacalah soal-soal sebelum Anda menjawab.',
    guideX + 12,
    gy2,
    guideW - 22,
    13.5,
    2,
  );
  wrapText(
    ctx,
    '5. Laporkan pada pengawas ujian, jika terdapat soal yang kurang jelas, rusak, atau jumlah soal kurang.',
    guideX + 12,
    gy2 + 2,
    guideW - 22,
    13.5,
    3,
  );

  // =========================================================================
  // LEFT HALF — NOMOR PESERTA + MATA PELAJARAN (LEFT) & NAMA / KELAS / TGL / TTD (RIGHT)
  // =========================================================================
  const midTopY = 294;
  const midH = 278;

  // NOMOR PESERTA (8 digits x 0-9 bubbles)
  const npX = leftX;
  const npW = 212;
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(npX, midTopY, npW, midH);

  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(npX + 1, midTopY + 1, npW - 2, 26);
  ctx.strokeStyle = GREEN_BORDER;
  ctx.beginPath();
  ctx.moveTo(npX, midTopY + 27);
  ctx.lineTo(npX + npW, midTopY + 27);
  ctx.stroke();

  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('NOMOR PESERTA', npX + npW / 2, midTopY + 19);

  // 8 digit write-in boxes + 10 rows of bubbles (0-9)
  const npCols = 8;
  const npColW = (npW - 16) / npCols;
  const npStartX = npX + 8;
  const npBoxY = midTopY + 34;
  const npBoxH = 26;

  // Extract digits from student.nis (pad or slice to 8 digits for LJK bubble grid)
  const nisDigitsRaw = (student?.nis || '').replace(/\D/g, '');
  const paddedDigits = nisDigitsRaw
    ? nisDigitsRaw.padStart(npCols, '0').slice(-npCols)
    : '';

  // Write-in grid header boxes
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1;
  ctx.strokeRect(npStartX, npBoxY, npColW * npCols, npBoxH);
  for (let c = 0; c < npCols; c++) {
    const cx = npStartX + c * npColW;
    if (c > 0) {
      ctx.beginPath();
      ctx.moveTo(cx, npBoxY);
      ctx.lineTo(cx, npBoxY + npBoxH);
      ctx.stroke();
    }
    if (mode === 'filled-demo' && paddedDigits) {
      ctx.fillStyle = HANDWRITING_INK;
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(paddedDigits[c], cx + npColW / 2, npBoxY + npBoxH / 2 + 1);
    }
  }

  // 0..9 digit bubbles per column
  const bubbleStartY = npBoxY + npBoxH + 14;
  const bubbleStepY = 20.5;
  for (let c = 0; c < npCols; c++) {
    const cx = npStartX + c * npColW + npColW / 2;
    const activeDigit = mode === 'filled-demo' && paddedDigits ? Number(paddedDigits[c]) : -1;

    for (let d = 0; d <= 9; d++) {
      const cy = bubbleStartY + d * bubbleStepY;
      ctx.beginPath();
      ctx.arc(cx, cy, 7.6, 0, Math.PI * 2);
      if (d === activeDigit) {
        ctx.fillStyle = TEXT_INK;
        ctx.fill();
      } else {
        ctx.strokeStyle = GREEN_BORDER;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = GREEN_DARK;
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(d), cx, cy + 0.5);
      }
    }
  }

  // MATA PELAJARAN (16 subjects)
  const mpX = npX + npW + 8;
  const mpW = headerBoxW - npW - 8; // 188px
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(mpX, midTopY, mpW, midH);

  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(mpX + 1, midTopY + 1, mpW - 2, 26);
  ctx.beginPath();
  ctx.moveTo(mpX, midTopY + 27);
  ctx.lineTo(mpX + mpW, midTopY + 27);
  ctx.stroke();

  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('MATA PELAJARAN', mpX + mpW / 2, midTopY + 19);

  const matchedSubject =
    mode === 'filled-demo' ? matchSubjectBubble(config.subject) : null;

  LJK_SUBJECT_LIST.forEach((subj, idx) => {
    const sy = midTopY + 41 + idx * 14.8;
    const bx = mpX + 13;
    const isChecked = matchedSubject === subj;

    ctx.beginPath();
    ctx.arc(bx, sy - 3, 4.8, 0, Math.PI * 2);
    if (isChecked) {
      ctx.fillStyle = TEXT_INK;
      ctx.fill();
    } else {
      ctx.strokeStyle = GREEN_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.fillStyle = GREEN_DARK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '9.4px sans-serif';
    ctx.fillText(subj, bx + 9, sy - 2.5);
  });

  // NAMA + KELAS + TANGGAL + TANDA TANGAN (Below Petunjuk Umum)
  const namaX = guideX;
  const namaY = guideY + guideH + 10; // 332
  const namaW = guideW;
  const namaH = 96;

  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(namaX, namaY, namaW, namaH);

  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(namaX + 1, namaY + 1, namaW - 2, 26);
  ctx.beginPath();
  ctx.moveTo(namaX, namaY + 27);
  ctx.lineTo(namaX + namaW, namaY + 27);
  ctx.stroke();

  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('NAMA (Tulis dengan Huruf Cetak)', namaX + namaW / 2, namaY + 19);

  // Horizontal divider inside NAMA write-in area
  ctx.strokeStyle = GREEN_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(namaX + 10, namaY + 61);
  ctx.lineTo(namaX + namaW - 10, namaY + 61);
  ctx.stroke();

  if (mode === 'filled-demo' && student) {
    ctx.fillStyle = HANDWRITING_INK;
    ctx.textAlign = 'left';
    ctx.font = 'bold 21px "Courier New", monospace';
    ctx.fillText(student.name.toUpperCase().slice(0, 29), namaX + 16, namaY + 53);
  }

  // KELAS | TANGGAL | TANDA TANGAN row
  const metaY = namaY + namaH + 10; // 438
  const metaH = midTopY + midH - metaY; // 134
  const kelasW = 116;
  const tglW = 164;
  const ttdW = namaW - kelasW - tglW - 16;

  // KELAS box
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(namaX, metaY, kelasW, metaH);
  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(namaX + 1, metaY + 1, kelasW - 2, 26);
  ctx.beginPath();
  ctx.moveTo(namaX, metaY + 27);
  ctx.lineTo(namaX + kelasW, metaY + 27);
  ctx.stroke();
  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('KELAS', namaX + kelasW / 2, metaY + 19);

  if (mode === 'filled-demo' && student) {
    ctx.fillStyle = HANDWRITING_INK;
    ctx.font = 'bold 22px "Courier New", monospace';
    ctx.fillText(student.className.toUpperCase(), namaX + kelasW / 2, metaY + 84);
  }

  // TANGGAL + Jam Ke box
  const tglX = namaX + kelasW + 8;
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(tglX, metaY, tglW, metaH);
  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(tglX + 1, metaY + 1, tglW - 2, 26);
  ctx.beginPath();
  ctx.moveTo(tglX, metaY + 27);
  ctx.lineTo(tglX + tglW, metaY + 27);
  ctx.stroke();
  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('TANGGAL', tglX + tglW / 2, metaY + 19);

  ctx.font = '11px sans-serif';
  ctx.fillText('Tgl.', tglX + 31, metaY + 46);
  ctx.fillText('Bln.', tglX + 82, metaY + 46);
  ctx.fillText('Thn.', tglX + 133, metaY + 46);

  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);

  [
    { x: tglX + 11, val: dd },
    { x: tglX + 62, val: mm },
    { x: tglX + 113, val: yy },
  ].forEach((pair) => {
    ctx.strokeStyle = GREEN_BORDER;
    ctx.lineWidth = 1;
    ctx.strokeRect(pair.x, metaY + 53, 40, 26);
    ctx.beginPath();
    ctx.moveTo(pair.x + 20, metaY + 53);
    ctx.lineTo(pair.x + 20, metaY + 79);
    ctx.stroke();

    if (mode === 'filled-demo') {
      ctx.fillStyle = HANDWRITING_INK;
      ctx.font = 'bold 15px monospace';
      ctx.fillText(pair.val[0], pair.x + 10, metaY + 71);
      ctx.fillText(pair.val[1], pair.x + 30, metaY + 71);
    }
  });

  // Jam Ke row
  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'left';
  ctx.font = '11.5px sans-serif';
  ctx.fillText('Jam Ke', tglX + 22, metaY + 109);
  ctx.strokeStyle = GREEN_BORDER;
  ctx.strokeRect(tglX + 76, metaY + 91, 46, 28);
  if (mode === 'filled-demo') {
    ctx.fillStyle = HANDWRITING_INK;
    ctx.textAlign = 'center';
    ctx.font = 'bold 15px monospace';
    ctx.fillText('1', tglX + 99, metaY + 110);
  }

  // TANDA TANGAN box
  const ttdX = tglX + tglW + 8;
  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(ttdX, metaY, ttdW, metaH);
  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(ttdX + 1, metaY + 1, ttdW - 2, 26);
  ctx.beginPath();
  ctx.moveTo(ttdX, metaY + 27);
  ctx.lineTo(ttdX + ttdW, metaY + 27);
  ctx.stroke();
  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('TANDA TANGAN', ttdX + ttdW / 2, metaY + 19);

  if (mode === 'filled-demo' && student) {
    ctx.save();
    ctx.strokeStyle = HANDWRITING_INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    const sx = ttdX + 20;
    const sy = metaY + 86;
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx + 18, sy - 26, sx + 30, sy + 20, sx + 48, sy - 8);
    ctx.bezierCurveTo(sx + 62, sy - 24, sx + 74, sy + 14, sx + 94, sy - 4);
    ctx.stroke();
    ctx.restore();
  }

  // =========================================================================
  // LEFT HALF — A. JAWABAN SOAL PILIHAN GANDA (4-COLUMN BUBBLE GRID)
  // =========================================================================
  const pgY = 584;
  const totalDisplaySlots = Math.max(template.pgSlotCount || 50, config.pgQuestions.length);
  const columns = computeLjkPGColumns(totalDisplaySlots);
  const maxRowsInAnyCol = Math.max(...columns.map((c) => c.count), 13);
  const pgHeaderH = 32;
  const pgRowStep = Math.min(34, Math.floor(455 / maxRowsInAnyCol));
  const pgH = pgHeaderH + maxRowsInAnyCol * pgRowStep + 18;

  ctx.strokeStyle = GREEN_BORDER;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(leftX, pgY, leftW, pgH);

  ctx.fillStyle = GREEN_SOFT;
  ctx.fillRect(leftX + 1, pgY + 1, leftW - 2, pgHeaderH);
  ctx.beginPath();
  ctx.moveTo(leftX, pgY + pgHeaderH);
  ctx.lineTo(leftX + leftW, pgY + pgHeaderH);
  ctx.stroke();

  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText('A. JAWABAN SOAL PILIHAN GANDA', leftX + 14, pgY + 22);

  const visibleOpts = OPTIONS.slice(0, config.pgOptionsCount);
  const pgKeyMap = new Map(config.pgQuestions.map((q) => [q.number, q]));
  const seedNum = student
    ? student.nis.split('').reduce((a, c) => a + c.charCodeAt(0), 0)
    : 7;

  const colBlockW = (leftW - 28) / 4;
  const bubbleRadius = config.pgOptionsCount === 5 ? 9.5 : 11;
  const optSpacing = config.pgOptionsCount === 5 ? 25 : 31;

  columns.forEach((col, colIdx) => {
    if (col.count <= 0) return;
    const baseColX = leftX + 14 + colIdx * colBlockW;

    for (let r = 0; r < col.count; r++) {
      const qNum = col.startNumber + r;
      const cy = pgY + pgHeaderH + 22 + r * pgRowStep;

      ctx.fillStyle = GREEN_DARK;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = '14px sans-serif';
      ctx.fillText(`${qNum}.`, baseColX + 30, cy + 0.5);

      // Fill demo choice ONLY if question exists in config.pgQuestions
      let chosenAnswer: PGOption | null = null;
      const keyItem = pgKeyMap.get(qNum);
      if (mode === 'filled-demo' && keyItem) {
        const shouldMistake = (qNum + seedNum) % 5 === 0;
        if (shouldMistake) {
          const wrongIdx = (OPTIONS.indexOf(keyItem.answer) + 1) % config.pgOptionsCount;
          chosenAnswer = visibleOpts[wrongIdx];
        } else {
          chosenAnswer = keyItem.answer;
        }
      }

      visibleOpts.forEach((opt, optIdx) => {
        const bx = baseColX + 52 + optIdx * optSpacing;
        const isFilled = chosenAnswer === opt;

        ctx.beginPath();
        ctx.arc(bx, cy, bubbleRadius, 0, Math.PI * 2);
        if (isFilled) {
          ctx.fillStyle = TEXT_INK;
          ctx.fill();
        } else {
          ctx.strokeStyle = GREEN_BORDER;
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.fillStyle = GREEN_DARK;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = '12px sans-serif';
          ctx.fillText(opt.toLowerCase(), bx, cy + 0.5);
        }
      });
    }
  });

  // =========================================================================
  // LEFT HALF — BOTTOM: B. JAWABAN SOAL ESSAY :
  // =========================================================================
  const essayLeftY = pgY + pgH + 26;
  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText('B. JAWABAN SOAL ESSAY :', leftX, essayLeftY);

  // Two ruled lines on left half bottom (matching LJK_SUMATIF PDF)
  ctx.strokeStyle = GREEN_LINE;
  ctx.lineWidth = 1;
  [essayLeftY + 34, essayLeftY + 72].forEach((ly) => {
    if (ly < height - 42) {
      ctx.beginPath();
      ctx.moveTo(leftX, ly);
      ctx.lineTo(leftX + leftW, ly);
      ctx.stroke();
    }
  });

  // =========================================================================
  // RIGHT HALF — LINED ESSAY ANSWER AREA + SCHOOL WATERMARK
  // =========================================================================
  const lineStartY = 58;
  const lineStepY = 39;
  const totalLines = 29;

  // Watermark behind lines (low opacity green school crest)
  drawSchoolEmblem(
    ctx,
    rightX + rightW / 2,
    height / 2 - 20,
    205,
    `${template.schoolTopLine.includes('SMP') ? 'SMP IT ' : ''}${template.schoolName}`,
    template.schoolLocation,
    0.16,
  );

  // Ruled horizontal lines
  ctx.strokeStyle = GREEN_LINE;
  ctx.lineWidth = 1.05;
  for (let i = 0; i < totalLines; i++) {
    const ly = lineStartY + i * lineStepY;
    ctx.beginPath();
    ctx.moveTo(rightX, ly);
    ctx.lineTo(rightX + rightW, ly);
    ctx.stroke();
  }

  // Footer note bottom-right
  ctx.fillStyle = GREEN_DARK;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'italic 15px sans-serif';
  ctx.fillText(template.footerNote, rightX + rightW - 6, height - 36);

  // Filled Demo Essay handwriting on Right Half ruled lines (or Bottom Left + Right)
  if (mode === 'filled-demo' && config.essayQuestions.length > 0) {
    const sampleEssayAnswers = [
      'Fotosintesis adalah proses pembentukan zat makanan glukosa (C6H12O6) dan oksigen (O2) oleh tumbuhan hijau berklorofil dengan bantuan cahaya matahari dari karbon dioksida (CO2) dan air (H2O).',
      'Konduksi adalah perpindahan kalor melalui zat padat tanpa disertai perpindahan partikelnya, contohnya sendok logam terasa panas saat mengaduk teh hangat. Konveksi terjadi pada zat cair/gas dengan aliran partikelnya seperti air mendidih. Radiasi adalah perpindahan panas tanpa medium perantara seperti sinar matahari ke bumi.',
      'Energi kinetik dipengaruhi massa dan kecepatan benda, sedangkan energi potensial gravitasi bergantung pada massa, percepatan gravitasi, dan ketinggian benda.',
    ];

    ctx.fillStyle = HANDWRITING_INK;
    ctx.textAlign = 'left';
    ctx.font = 'italic 21px Georgia, serif';

    let lineIdx = 1;
    config.essayQuestions.forEach((eq, idx) => {
      if (lineIdx >= totalLines - 2) return;
      const demoAnswer =
        sampleEssayAnswers[idx % sampleEssayAnswers.length] ||
        eq.rubric ||
        'Jawaban uraian siswa yang menjelaskan konsep utama secara runtut dan tepat.';
      const headerLine = `${eq.number}. ${demoAnswer}`;
      const startLineY = lineStartY + lineIdx * lineStepY - 7;
      const nextY = wrapText(
        ctx,
        headerLine,
        rightX + 18,
        startLineY,
        rightW - 36,
        lineStepY,
        6,
      );
      lineIdx = Math.ceil((nextY - lineStartY + 12) / lineStepY) + 1;
    });
  }

  return outputMime === 'image/jpeg'
    ? canvas.toDataURL('image/jpeg', 0.9)
    : canvas.toDataURL('image/png');
}

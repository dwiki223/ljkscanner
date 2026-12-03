import { useMemo } from 'react';
import { Download, Printer, RotateCcw, X } from 'lucide-react';
import type { ExamConfig } from '../types';
import { generateLjkSheetImage } from '../utils/ljkSampleGenerator';
import {
  DEFAULT_LJK_TEMPLATE,
  type LjkTemplateSettings,
} from '../utils/ljkTemplateConfig';

interface LjkFormatModalProps {
  open: boolean;
  examConfig: ExamConfig;
  template: LjkTemplateSettings;
  onUpdateTemplate: (next: LjkTemplateSettings) => void;
  onClose: () => void;
}

export function printLjkDataUrl(dataUrl: string, title: string) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');

  const safeTitle = title.replace(/[<>&"']/g, '');
  iframe.srcdoc = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${safeTitle}</title>
    <style>
      @page { size: landscape; margin: 6mm; }
      html, body { margin: 0; padding: 0; background: #fff; text-align: center; }
      img { max-width: 100%; max-height: 98vh; object-fit: contain; display: block; margin: 0 auto; }
    </style>
  </head>
  <body>
    <img src="${dataUrl}" alt="${safeTitle}" />
  </body>
</html>`;

  document.body.appendChild(iframe);
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 2000);
    }
  };
}

export function LjkFormatModal({
  open,
  examConfig,
  template,
  onUpdateTemplate,
  onClose,
}: LjkFormatModalProps) {
  const previewUrl = useMemo(() => {
    if (!open) return '';
    return generateLjkSheetImage(examConfig, null, 'blank-template', template);
  }, [open, examConfig, template]);

  if (!open) return null;

  const handleDownloadPng = () => {
    const a = document.createElement('a');
    a.href = previewUrl;
    a.download = `ljk-sumatif-${examConfig.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ljk-format-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
    >
      <div className="flex max-h-[94dvh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2
              id="ljk-format-modal-title"
              className="text-sm font-semibold text-slate-900 sm:text-base"
            >
              Pratinjau &amp; Pengaturan Format LJK Sumatif
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Format lanskap 2 sisi (Nomor Peserta, 16 Mata Pelajaran, 4 kolom PG a–{examConfig.pgOptionsCount === 4 ? 'd' : 'e'}, dan lembar Essay bergaris).
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela format LJK"
            className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 gap-4 overflow-y-auto p-4 sm:gap-6 sm:p-6 lg:grid-cols-12">
          {/* Left settings panel */}
          <div className="space-y-3.5 sm:space-y-4 lg:col-span-4">
            <div>
              <label
                htmlFor="ljk-school-top"
                className="block text-xs font-medium text-slate-700"
              >
                Baris Atas Kop Sekolah
              </label>
              <input
                id="ljk-school-top"
                type="text"
                value={template.schoolTopLine}
                onChange={(e) =>
                  onUpdateTemplate({ ...template, schoolTopLine: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ljk-school-name"
                className="block text-xs font-medium text-slate-700"
              >
                Nama Sekolah
              </label>
              <input
                id="ljk-school-name"
                type="text"
                value={template.schoolName}
                onChange={(e) =>
                  onUpdateTemplate({ ...template, schoolName: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ljk-school-loc"
                className="block text-xs font-medium text-slate-700"
              >
                Kota / Wilayah (Emblem &amp; Watermark)
              </label>
              <input
                id="ljk-school-loc"
                type="text"
                value={template.schoolLocation}
                onChange={(e) =>
                  onUpdateTemplate({ ...template, schoolLocation: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ljk-banner-title"
                className="block text-xs font-medium text-slate-700"
              >
                Judul Banner Hijau
              </label>
              <input
                id="ljk-banner-title"
                type="text"
                value={template.bannerTitle}
                onChange={(e) =>
                  onUpdateTemplate({ ...template, bannerTitle: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ljk-banner-sub"
                className="block text-xs font-medium text-slate-700"
              >
                Subjudul Jenis Ujian
              </label>
              <input
                id="ljk-banner-sub"
                type="text"
                value={template.bannerSubtitle}
                onChange={(e) =>
                  onUpdateTemplate({ ...template, bannerSubtitle: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="ljk-pg-slots"
                className="block text-xs font-medium text-slate-700"
              >
                Jumlah Nomor PG pada Lembar LJK
              </label>
              <input
                id="ljk-pg-slots"
                type="number"
                min={10}
                max={100}
                value={template.pgSlotCount}
                onChange={(e) =>
                  onUpdateTemplate({
                    ...template,
                    pgSlotCount: Math.max(10, Math.min(100, Number(e.target.value) || 50)),
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-base sm:text-xs text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Bawaan: 50 soal terbagi dalam 4 kolom (1–13, 14–26, 27–39, 40–50).
              </p>
            </div>

            <div className="pt-1 sm:pt-2">
              <button
                type="button"
                onClick={() => onUpdateTemplate(DEFAULT_LJK_TEMPLATE)}
                className="inline-flex w-full justify-center items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 sm:w-auto sm:py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Kembalikan Bawaan Sekolah
              </button>
            </div>
          </div>

          {/* Right live preview */}
          <div className="flex flex-col lg:col-span-8">
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100 p-2">
              {previewUrl && (
                <img
                  src={previewUrl}
                  alt="Pratinjau Format LJK Sumatif"
                  className="max-h-[50vh] sm:max-h-[62vh] w-full rounded bg-white object-contain"
                />
              )}
            </div>

            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:gap-3">
              <button
                type="button"
                onClick={() =>
                  printLjkDataUrl(
                    previewUrl,
                    `LJK ${template.schoolName} - ${examConfig.subject}`,
                  )
                }
                className="inline-flex w-full justify-center items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 sm:w-auto sm:py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Printer className="h-4 w-4" />
                Cetak LJK Lanskap
              </button>

              <button
                type="button"
                onClick={handleDownloadPng}
                className="inline-flex w-full justify-center items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 sm:w-auto sm:py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Download className="h-4 w-4" />
                Unduh Template LJK (.png)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

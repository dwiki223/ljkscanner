import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  LayoutTemplate,
  Loader2,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCw,
  RotateCw,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';
import type {
  ExamConfig,
  GoogleSheetConnection,
  PGOption,
  StudentRecord,
  StudentScanResult,
} from '../types';
import {
  clampEssayScore,
  computeMaxScore,
  normalizeEssayGradingMode,
  recalculateStudentResult,
  roundScore,
} from '../utils/scoring';
import { generateLjkSheetImage } from '../utils/ljkSampleGenerator';
import type { LjkTemplateSettings } from '../utils/ljkTemplateConfig';
import {
  computeElementBoxCoverCropRect,
  computeVisibleCoverCropRect,
  extractLjkPgCropDataUrl,
  fitAspectBoxInsideBounds,
  LJK_FILTER_PRESETS,
  processLjkImageDataUrl,
  type LjkImageFilterId,
} from '../utils/ljkImageFilter';
import {
  estimateJsonPayloadBytes,
  extractReadableErrorMessage,
  isReloadRequiredError,
  MAX_SERVERLESS_PAYLOAD_BYTES,
  postApiJsonWithRecovery,
} from '../utils/apiRecovery';
import {
  buildCameraConstraintCandidates,
  detectIosDevice,
  detectSafariBrowser,
  isCanvasFrameBlack,
  isInsideIframe,
  isVideoFrameBlack,
  requestSafariCookiesAndStorageAccess,
} from '../utils/cameraHelper';
import { ConfirmDialog } from './ConfirmDialog';
import { LjkFormatModal } from './LjkFormatModal';

interface ScannerWorkspaceProps {
  student: StudentRecord | null;
  examConfig: ExamConfig;
  templateSettings: LjkTemplateSettings;
  onUpdateTemplateSettings: (next: LjkTemplateSettings) => void;
  sheetConnection: GoogleSheetConnection | null;
  hasGoogleToken: boolean;
  onSaveStudentResult: (studentId: string, result: StudentScanResult) => Promise<void>;
  onManualSyncStudentToSheet: (student: StudentRecord) => Promise<void>;
  onDownloadExcel: () => Promise<void>;
  onGoToStudents: () => void;
  onGoToSpreadsheet: () => void;
}

const ALL_OPTIONS: PGOption[] = ['A', 'B', 'C', 'D', 'E'];

export function ScannerWorkspace({
  student,
  examConfig,
  templateSettings,
  onUpdateTemplateSettings,
  sheetConnection,
  hasGoogleToken,
  onSaveStudentResult,
  onManualSyncStudentToSheet,
  onDownloadExcel,
  onGoToStudents,
  onGoToSpreadsheet,
}: ScannerWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewfinderRef = useRef<HTMLDivElement | null>(null);
  const guideBoxRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const isIosDevice = detectIosDevice();
  const isSafariBrowser = detectSafariBrowser();
  const inIframe = isInsideIframe();

  const [rawImageUrl, setRawImageUrl] = useState<string | null>(null);
  const [stagedImageUrl, setStagedImageUrl] = useState<string | null>(null);
  const [stagedMimeType, setStagedMimeType] = useState<string>('image/png');
  const [stagedFileName, setStagedFileName] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraStreamVersion, setCameraStreamVersion] = useState(0);
  const [cameraFullscreen, setCameraFullscreen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraBlackScreen, setCameraBlackScreen] = useState(false);
  const [cameraNeedsPlayTap, setCameraNeedsPlayTap] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [guideOrientation, setGuideOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [guideBoxSize, setGuideBoxSize] = useState<{ width: number; height: number } | null>(null);
  const [safariStorageAllowed, setSafariStorageAllowed] = useState<boolean | null>(null);
  const [safariCookieNotice, setSafariCookieNotice] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<LjkImageFilterId>('ljk_scan');
  const [cropCameraToFrame, setCropCameraToFrame] = useState(true);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [isApplyingFilter, setIsApplyingFilter] = useState(false);
  const [isRegradingEssay, setIsRegradingEssay] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [scanStageText, setScanStageText] = useState('Memindai OCR...');
  const [scanError, setScanError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [confirmSheetWriteOpen, setConfirmSheetWriteOpen] = useState(false);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [formatModalOpen, setFormatModalOpen] = useState(false);

  const { pgMax, essayMax, totalMax } = computeMaxScore(examConfig);
  const visibleOptions = ALL_OPTIONS.slice(0, examConfig.pgOptionsCount);
  const activeFilterPreset =
    LJK_FILTER_PRESETS.find((f) => f.id === activeFilter) ?? LJK_FILTER_PRESETS[0];

  // Check Safari iframe Storage Access status if supported
  useEffect(() => {
    if (!isSafariBrowser || typeof document === 'undefined') return;
    const docWithStorage = document as Document & {
      hasStorageAccess?: () => Promise<boolean>;
    };
    if (typeof docWithStorage.hasStorageAccess === 'function') {
      void docWithStorage
        .hasStorageAccess()
        .then((granted) => setSafariStorageAllowed(granted))
        .catch(() => setSafariStorageAllowed(null));
    }
  }, [isSafariBrowser]);

  // Sync staged image when switching selected student
  useEffect(() => {
    setScanError(null);
    setSyncNotice(null);
    setCameraError(null);
    setRotationDeg(0);
    if (student?.result?.imagePreviewDataUrl) {
      const savedUrl = student.result.imagePreviewDataUrl;
      setRawImageUrl(savedUrl);
      setStagedImageUrl(savedUrl);
      setStagedMimeType(savedUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg');
    } else {
      setRawImageUrl(null);
      setStagedImageUrl(null);
    }
  }, [student?.id]);

  // Attach MediaStream reliably to <video> for Safari / WebKit
  useEffect(() => {
    if (!cameraActive || !streamRef.current || !videoRef.current) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    const videoTrack = stream.getVideoTracks()[0];

    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');

    if (video.srcObject !== stream) {
      video.srcObject = null;
      video.srcObject = stream;
    }

    const tryPlay = () => {
      if (!videoRef.current) return;
      void videoRef.current
        .play()
        .then(() => {
          setCameraNeedsPlayTap(false);
        })
        .catch(() => {
          setCameraNeedsPlayTap(true);
        });
    };

    const handleFrameReady = () => {
      tryPlay();
      if (video.videoWidth > 0 && video.readyState >= 2 && !isVideoFrameBlack(video)) {
        setCameraBlackScreen(false);
        setCameraNeedsPlayTap(false);
      }
    };

    video.onloadedmetadata = handleFrameReady;
    video.onloadeddata = handleFrameReady;
    video.oncanplay = handleFrameReady;
    if (videoTrack) {
      videoTrack.onunmute = handleFrameReady;
    }

    tryPlay();

    return () => {
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.oncanplay = null;
      if (videoTrack) {
        videoTrack.onunmute = null;
      }
    };
  }, [cameraActive, cameraStreamVersion]);

  // Monitor Safari camera stream for paused autoplay or persistent black frames
  useEffect(() => {
    if (!cameraActive || cameraStarting) return;
    let blackStreak = 0;
    const startedAt = Date.now();

    const checkVideoHealth = () => {
      const video = videoRef.current;
      if (!video || !streamRef.current) return;

      if (video.paused) {
        void video.play().catch(() => {
          setCameraNeedsPlayTap(true);
        });
      }

      if (video.videoWidth > 0 && video.readyState >= 2) {
        if (isVideoFrameBlack(video)) {
          blackStreak++;
          if (blackStreak >= 2) {
            setCameraBlackScreen(true);
          }
        } else {
          blackStreak = 0;
          setCameraBlackScreen(false);
          setCameraNeedsPlayTap(false);
        }
      } else if (Date.now() - startedAt > 2200) {
        setCameraBlackScreen(true);
        setCameraNeedsPlayTap(true);
      }
    };

    const timer = window.setInterval(checkVideoHealth, 800);
    return () => window.clearInterval(timer);
  }, [cameraActive, cameraStarting, cameraStreamVersion]);

  // Keep LJK framing guide box locked to exact 10:7 (or 7:10) LJK sheet proportions
  useEffect(() => {
    if (!cameraActive || !viewfinderRef.current) return;
    const container = viewfinderRef.current;
    const targetAspect = guideOrientation === 'landscape' ? 1800 / 1260 : 1260 / 1800;

    const updateBoxSize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setGuideBoxSize(fitAspectBoxInsideBounds(rect.width, rect.height, targetAspect, 0.94, 0.9));
      }
    };

    updateBoxSize();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateBoxSize);
      observer.observe(container);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateBoxSize);
    return () => window.removeEventListener('resize', updateBoxSize);
  }, [cameraActive, cameraFullscreen, guideOrientation]);

  // Stop camera stream on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopTracksOnly = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const stopCamera = () => {
    stopTracksOnly();
    setCameraFullscreen(false);
    setCameraStarting(false);
    setCameraBlackScreen(false);
    setCameraNeedsPlayTap(false);
    setCameraActive(false);
  };

  const openNativeDeviceCamera = () => {
    setCameraError(null);
    setScanError(null);
    nativeCameraInputRef.current?.click();
  };

  const handleAllowSafariCookiesAndPermissions = async (restartLiveCamera = false) => {
    setCameraError(null);
    setSafariCookieNotice(null);
    const result = await requestSafariCookiesAndStorageAccess();
    setSafariStorageAllowed(result.storageAccessGranted);

    if (result.storageAccessGranted && result.cookieWritten) {
      setSafariCookieNotice(
        'Izin cookies & penyimpanan Safari aktif. Anda dapat langsung membuka kamera atau menggunakan Kamera Foto Safari.',
      );
    } else if (inIframe) {
      setSafariCookieNotice(
        'Safari di dalam frame membatasi akses penuh. Klik "Buka Tab Safari" agar kamera dan cookies berjalan langsung.',
      );
    } else {
      setSafariCookieNotice(
        'Cookies lokal aktif. Jika kamera masih gelap di Safari, pastikan Pengaturan > Safari > Kamera diatur ke "Izinkan".',
      );
    }

    if (restartLiveCamera) {
      await startCamera(activeDeviceId || undefined);
    }
  };

  const startCamera = async (preferredDeviceId?: string) => {
    setCameraError(null);
    setScanError(null);
    setCameraBlackScreen(false);
    setCameraNeedsPlayTap(false);

    // Synchronous check before any await so iOS user-activation gesture is preserved
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      if (isIosDevice) {
        nativeCameraInputRef.current?.click();
      }
      setCameraError(
        'Kamera browser langsung tidak tersedia di mode/peramban ini. Gunakan tombol "Kamera Foto Safari" atau buka langsung di tab Safari.',
      );
      return;
    }

    stopTracksOnly();

    // Mount <video> synchronously inside user gesture before awaiting getUserMedia (critical for Safari)
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setCameraFullscreen(true);
    }
    setCameraStarting(true);
    setCameraActive(true);

    const constraintAttempts = buildCameraConstraintCandidates(preferredDeviceId, isSafariBrowser);
    let stream: MediaStream | null = null;
    let lastErr: unknown = null;

    for (const constraints of constraintAttempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err: unknown) {
        lastErr = err;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
          break;
        }
      }
    }

    if (!stream) {
      setCameraStarting(false);
      setCameraFullscreen(false);
      setCameraActive(false);

      const errName = lastErr instanceof Error ? lastErr.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError(
          isSafariBrowser
            ? 'Izin kamera diblokir di Safari. Klik "Izinkan Cookies & Izin Safari", buka di tab Safari baru, atau gunakan "Kamera Foto Safari" di sebelah kanan.'
            : 'Izin kamera ditolak oleh browser. Izinkan akses kamera atau gunakan tombol Kamera HP / Unggah LJK.',
        );
      } else {
        setCameraError(
          isSafariBrowser
            ? 'Kamera Safari tidak dapat mengirim video (kemungkinan terblokir frame atau dipakai aplikasi lain). Gunakan "Kamera Foto Safari" atau buka tab baru.'
            : 'Kamera tidak tersedia atau sedang dipakai aplikasi lain. Anda dapat memakai Kamera Perangkat atau mengunggah foto LJK.',
        );
      }
      return;
    }

    streamRef.current = stream;
    const activeTrack = stream.getVideoTracks()[0];
    const currentDeviceId = activeTrack?.getSettings?.().deviceId || '';
    if (currentDeviceId) {
      setActiveDeviceId(currentDeviceId);
    }

    if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const cams = devices.filter((d) => d.kind === 'videoinput');
          setVideoDevices(cams);
        })
        .catch(() => {
          // ignore enumeration errors
        });
    }

    setCameraStarting(false);
    setCameraStreamVersion((prev) => prev + 1);

    // Also bind immediately if <video> is already mounted
    if (videoRef.current) {
      const video = videoRef.current;
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.srcObject = stream;
      void video.play().catch(() => setCameraNeedsPlayTap(true));
    }
  };

  const handleResumeOrRestartCamera = async () => {
    const video = videoRef.current;
    if (video && streamRef.current) {
      try {
        if (video.srcObject !== streamRef.current) {
          video.srcObject = streamRef.current;
        }
        await video.play();
        setCameraNeedsPlayTap(false);
        if (video.videoWidth > 0 && !isVideoFrameBlack(video)) {
          setCameraBlackScreen(false);
          return;
        }
      } catch {
        // Fall through to full stream restart
      }
    }
    await startCamera(activeDeviceId || undefined);
  };

  const handleSwitchCamera = async () => {
    if (videoDevices.length > 1) {
      const idx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDevice = videoDevices[(idx + 1) % videoDevices.length];
      if (nextDevice?.deviceId) {
        await startCamera(nextDevice.deviceId);
        return;
      }
    }
    // Fallback if labels/ids aren't exposed: restart default camera stream
    await startCamera(undefined);
  };

  const applyFilterToRaw = async (
    sourceUrl: string,
    filterId: LjkImageFilterId,
    rotDeg: number,
    cropToFrame = false,
  ) => {
    setIsApplyingFilter(true);
    try {
      const processed = await processLjkImageDataUrl(sourceUrl, {
        filterId,
        cropToLjkFrame: cropToFrame,
        guideCoverage: 0.96,
        rotationDeg: rotDeg,
      });
      setStagedImageUrl(processed);
      setStagedMimeType(
        processed.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
      );
    } finally {
      setIsApplyingFilter(false);
    }
  };

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video) return;
    setScanError(null);
    setCameraError(null);

    if (video.paused) {
      try {
        await video.play();
        await new Promise((r) => setTimeout(r, 180));
      } catch {
        // continue to readiness / fallback check
      }
    }

    const finalizeCapturedDataUrl = async (rawCapture: string, cropRect?: ReturnType<typeof computeVisibleCoverCropRect>) => {
      stopCamera();
      setRotationDeg(0);
      const framedRaw = cropRect
        ? await processLjkImageDataUrl(rawCapture, {
            filterId: 'original',
            customCropRect: cropRect,
            rotationDeg: 0,
          })
        : rawCapture;
      setRawImageUrl(framedRaw);
      setStagedFileName('kamera-ljk.jpg');
      await applyFilterToRaw(framedRaw, activeFilter, 0, false);
    };

    const tryTrackPhotoFallback = async (): Promise<string | null> => {
      const track = streamRef.current?.getVideoTracks()[0];
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (track: MediaStreamTrack) => {
            takePhoto?: () => Promise<Blob>;
            grabFrame?: () => Promise<ImageBitmap>;
          };
        }
      ).ImageCapture;
      if (!track || !ImageCaptureCtor) return null;

      try {
        const ic = new ImageCaptureCtor(track);
        if (typeof ic.takePhoto === 'function') {
          const blob = await ic.takePhoto();
          const dataUrl = await new Promise<string | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          });
          if (dataUrl) return dataUrl;
        }
        if (typeof ic.grabFrame === 'function') {
          const bmp = await ic.grabFrame();
          const c = document.createElement('canvas');
          c.width = bmp.width;
          c.height = bmp.height;
          const bctx = c.getContext('2d');
          if (bctx) {
            bctx.drawImage(bmp, 0, 0);
            const imgData = bctx.getImageData(0, 0, c.width, c.height).data;
            if (!isCanvasFrameBlack(imgData)) {
              return c.toDataURL('image/jpeg', 0.92);
            }
          }
        }
      } catch {
        return null;
      }
      return null;
    };

    try {
      if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const drawnPixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        if (!isCanvasFrameBlack(drawnPixels)) {
          const rawCapture = canvas.toDataURL('image/jpeg', 0.92);
          let customCrop: ReturnType<typeof computeVisibleCoverCropRect> | undefined;
          if (cropCameraToFrame) {
            const vRect = video.getBoundingClientRect();
            const gRect = guideBoxRef.current?.getBoundingClientRect();
            if (gRect && vRect.width > 0 && vRect.height > 0 && gRect.width > 0 && gRect.height > 0) {
              customCrop = computeElementBoxCoverCropRect(
                canvas.width,
                canvas.height,
                vRect.width,
                vRect.height,
                gRect.left - vRect.left,
                gRect.top - vRect.top,
                gRect.width,
                gRect.height,
              );
            } else {
              customCrop = computeVisibleCoverCropRect(
                canvas.width,
                canvas.height,
                video.clientWidth || canvas.width,
                video.clientHeight || canvas.height,
                0.94,
                0.9,
              );
            }
          }
          await finalizeCapturedDataUrl(rawCapture, customCrop);
          return;
        }
      }

      const fallbackPhoto = await tryTrackPhotoFallback();
      if (fallbackPhoto) {
        await finalizeCapturedDataUrl(fallbackPhoto);
        return;
      }

      setCameraBlackScreen(true);
      setCameraError(
        'Kamera Safari masih mengirim layar hitam gelap. Ketuk "Putar / Segarkan Kamera", "Ganti Kamera", atau pakai "Kamera Foto Safari".',
      );
    } catch (err: unknown) {
      setScanError(
        extractReadableErrorMessage(err, 'Gagal mengambil atau memproses foto dari kamera.'),
      );
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    setScanError(null);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const mime = allowed.has(file.type) ? file.type : isPdf ? 'application/pdf' : 'image/jpeg';
    setStagedFileName(file.name);
    setRotationDeg(0);
    const reader = new FileReader();
    reader.onerror = () => {
      setScanError('Gagal membaca file dari perangkat. Silakan coba pilih file LJK lagi.');
    };
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') {
          setScanError('Format berkas tidak valid.');
          return;
        }
        const rawDataUrl = reader.result;
        if (isPdf) {
          setRawImageUrl(null);
          setStagedImageUrl(rawDataUrl);
          setStagedMimeType('application/pdf');
          return;
        }

        const isDecodable = await new Promise<boolean>((resolve) => {
          const probe = new Image();
          probe.onload = () => resolve(probe.width > 0 && probe.height > 0);
          probe.onerror = () => resolve(false);
          probe.src = rawDataUrl;
        });
        if (!isDecodable) {
          setScanError(
            `Format foto "${file.name}" tidak didukung browser (mis. HEIC/korup). Gunakan foto JPG, PNG, WebP, atau PDF.`,
          );
          return;
        }

        setRawImageUrl(rawDataUrl);
        await applyFilterToRaw(rawDataUrl, activeFilter, 0, false);
      } catch (err: unknown) {
        setScanError(
          extractReadableErrorMessage(err, 'Gagal memproses file foto LJK yang diunggah.'),
        );
      }
    };
    reader.readAsDataURL(file);
    void mime;
  };

  const handleGenerateDemoSheet = () => {
    if (!student) return;
    setScanError(null);
    setRotationDeg(0);
    const dataUrl = generateLjkSheetImage(
      examConfig,
      student,
      'filled-demo',
      templateSettings,
      'image/jpeg',
    );
    setRawImageUrl(dataUrl);
    setStagedImageUrl(dataUrl);
    setStagedMimeType('image/jpeg');
    setStagedFileName('');
  };

  const handleDownloadBlankTemplate = () => {
    const dataUrl = generateLjkSheetImage(examConfig, null, 'blank-template', templateSettings);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `template-ljk-${examConfig.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRunOcrScan = async () => {
    if (!student || !stagedImageUrl) return;
    setScanError(null);
    setSyncNotice(null);
    setIsScanning(true);
    setScanStageText('Memindai OCR...');

    try {
      const pgCropBase64 =
        stagedMimeType === 'application/pdf'
          ? null
          : await extractLjkPgCropDataUrl(stagedImageUrl);

      let uploadImageUrl = stagedImageUrl;
      let uploadMimeType = stagedMimeType;
      let uploadPgCrop = pgCropBase64;

      let baseBody = {
        imageBase64: uploadImageUrl,
        pgCropBase64: uploadPgCrop || undefined,
        mimeType: uploadMimeType,
        pgOptionsCount: examConfig.pgOptionsCount,
        studentName: student.name,
        studentNis: student.nis,
        deferEssayAI: examConfig.essayQuestions.length > 0,
        pgQuestions: examConfig.pgQuestions,
        essayQuestions: examConfig.essayQuestions,
      };

      if (estimateJsonPayloadBytes(baseBody) > MAX_SERVERLESS_PAYLOAD_BYTES) {
        if (stagedMimeType === 'application/pdf') {
          throw new Error(
            'Ukuran berkas PDF LJK terlalu besar untuk dikirim ke server (>3,2 MB). Kompres PDF atau unggah sebagai foto JPG/PNG.',
          );
        }
        uploadImageUrl = await processLjkImageDataUrl(stagedImageUrl, {
          filterId: 'original',
          cropToLjkFrame: false,
          rotationDeg: 0,
          maxEdge: 1500,
          jpegQuality: 0.78,
        });
        uploadMimeType = 'image/jpeg';
        if (uploadPgCrop) {
          uploadPgCrop = await processLjkImageDataUrl(uploadPgCrop, {
            filterId: 'original',
            cropToLjkFrame: false,
            rotationDeg: 0,
            maxEdge: 1200,
            jpegQuality: 0.78,
          });
        }
        baseBody = {
          ...baseBody,
          imageBase64: uploadImageUrl,
          pgCropBase64: uploadPgCrop || undefined,
          mimeType: uploadMimeType,
        };

        if (estimateJsonPayloadBytes(baseBody) > MAX_SERVERLESS_PAYLOAD_BYTES) {
          uploadImageUrl = await processLjkImageDataUrl(stagedImageUrl, {
            filterId: 'original',
            cropToLjkFrame: false,
            rotationDeg: 0,
            maxEdge: 1280,
            jpegQuality: 0.72,
          });
          if (uploadPgCrop) {
            uploadPgCrop = await processLjkImageDataUrl(uploadPgCrop, {
              filterId: 'original',
              cropToLjkFrame: false,
              rotationDeg: 0,
              maxEdge: 1000,
              jpegQuality: 0.7,
            });
          }
          baseBody = {
            ...baseBody,
            imageBase64: uploadImageUrl,
            pgCropBase64: uploadPgCrop || undefined,
          };

          if (estimateJsonPayloadBytes(baseBody) > MAX_SERVERLESS_PAYLOAD_BYTES) {
            baseBody = {
              ...baseBody,
              pgCropBase64: undefined,
            };
          }
        }
      }

      const { response, payload } = await postApiJsonWithRecovery<{
        error?: string;
        scannedAt?: string;
        modelUsed?: string;
        detectedSheetName?: string;
        detectedSheetNis?: string;
        pgResults?: StudentScanResult['pgResults'];
        essayResults?: StudentScanResult['essayResults'];
        pgScore?: number;
        essayScore?: number;
        totalScore?: number;
        maxTotalScore?: number;
      }>(
        '/api/ocr/grade',
        baseBody,
        async () => {
          const compactImg =
            stagedMimeType === 'application/pdf'
              ? stagedImageUrl
              : await processLjkImageDataUrl(stagedImageUrl, {
                  filterId: 'original',
                  cropToLjkFrame: false,
                  rotationDeg: 0,
                  maxEdge: 1280,
                  jpegQuality: 0.74,
                });
          const compactBody = {
            ...baseBody,
            imageBase64: compactImg,
            pgCropBase64: undefined,
            mimeType: stagedMimeType === 'application/pdf' ? 'application/pdf' : 'image/jpeg',
          };
          return compactBody;
        },
        fetch,
        () => setScanStageText('Mencoba ulang koneksi AI...'),
      );

      if (!response.ok) {
        throw new Error(
          extractReadableErrorMessage(
            payload?.error ?? payload,
            `OCR gagal (HTTP ${response.status})`,
          ),
        );
      }

      let finalEssayResults = payload.essayResults || [];
      let finalEssayScore = Number(payload.essayScore) || 0;
      let finalModelUsed = payload.modelUsed;

      const hasNonEmptyEssay =
        examConfig.essayQuestions.length > 0 &&
        finalEssayResults.some(
          (er) =>
            er.transcribedText &&
            er.transcribedText !== '(Tidak terbaca / kosong)' &&
            er.transcribedText.trim().length > 0,
        );

      const ocrOnlyResult: StudentScanResult = {
        scannedAt: payload.scannedAt || new Date().toISOString(),
        modelUsed: finalModelUsed,
        detectedSheetName: payload.detectedSheetName || '',
        detectedSheetNis: payload.detectedSheetNis || '',
        imagePreviewDataUrl: stagedMimeType === 'application/pdf' ? undefined : stagedImageUrl,
        pgResults: payload.pgResults || [],
        essayResults: finalEssayResults,
        pgScore: Number(payload.pgScore) || 0,
        essayScore: finalEssayScore,
        totalScore: Number(payload.totalScore) || 0,
        maxTotalScore: Number(payload.maxTotalScore) || totalMax,
      };

      if (!hasNonEmptyEssay) {
        await onSaveStudentResult(student.id, ocrOnlyResult);
      } else {
        // Save OCR result immediately, then run deep AI conceptual Essay grading in a fast second call
        setScanStageText('Menilai Essay AI...');
        try {
          const { response: essayRes, payload: essayPayload } =
            await postApiJsonWithRecovery<{
              error?: string;
              essayResults?: StudentScanResult['essayResults'];
              essayScore?: number;
              essayModelUsed?: string;
            }>('/api/essay/grade', {
              studentName: payload.detectedSheetName || student.name,
              essayQuestions: examConfig.essayQuestions,
              essayAnswers: finalEssayResults.map((er) => ({
                number: er.number,
                transcribedText: er.transcribedText,
              })),
            });

          if (essayRes.ok && Array.isArray(essayPayload.essayResults)) {
            finalEssayResults = essayPayload.essayResults;
            finalEssayScore = Number(essayPayload.essayScore) || finalEssayScore;
            if (essayPayload.essayModelUsed) {
              finalModelUsed = `${ocrOnlyResult.modelUsed || 'OCR'} + ${essayPayload.essayModelUsed}`;
            }
          }
        } catch {
          // Keep initial OCR + keyword result cleanly if essay AI step experiences transient interruption
        }

        const gradedResult = recalculateStudentResult(
          ocrOnlyResult.pgResults,
          finalEssayResults,
          ocrOnlyResult.scannedAt,
          {
            modelUsed: finalModelUsed,
            imagePreviewDataUrl: ocrOnlyResult.imagePreviewDataUrl,
            detectedSheetName: ocrOnlyResult.detectedSheetName,
            detectedSheetNis: ocrOnlyResult.detectedSheetNis,
          },
        );
        await onSaveStudentResult(student.id, gradedResult);
      }

      setSyncNotice(
        sheetConnection?.autoSync && hasGoogleToken
          ? `Hasil koreksi ${student.name} selesai dan langsung terekam ke Google Sheets.`
          : `Hasil koreksi ${student.name} tersimpan.`,
      );
    } catch (err: unknown) {
      setScanError(
        extractReadableErrorMessage(err, 'Terjadi kesalahan saat memproses OCR LJK.'),
      );
    } finally {
      setIsScanning(false);
      setScanStageText('Memindai OCR...');
    }
  };

  const handleOverridePG = async (questionNumber: number, newChoice: string) => {
    if (!student?.result) return;
    const updatedPG = student.result.pgResults.map((item) => {
      if (item.number !== questionNumber) return item;
      const detected = item.detectedAnswer === newChoice ? '' : newChoice;
      const isCorrect = detected !== '' && detected === item.correctAnswer;
      return {
        ...item,
        detectedAnswer: detected,
        isCorrect,
        score: isCorrect ? roundScore(item.maxWeight) : 0,
        confidence: 'high' as const,
      };
    });

    const nextResult = recalculateStudentResult(
      updatedPG,
      student.result.essayResults,
      student.result.scannedAt,
      {
        imagePreviewDataUrl: student.result.imagePreviewDataUrl,
        detectedSheetName: student.result.detectedSheetName,
        detectedSheetNis: student.result.detectedSheetNis,
      },
    );
    await onSaveStudentResult(student.id, nextResult);
  };

  const handleOverrideEssayScore = async (questionNumber: number, rawVal: number) => {
    if (!student?.result) return;
    const updatedEssay = student.result.essayResults.map((item) => {
      if (item.number !== questionNumber) return item;
      return {
        ...item,
        score: clampEssayScore(rawVal, item.maxWeight),
      };
    });

    const nextResult = recalculateStudentResult(
      student.result.pgResults,
      updatedEssay,
      student.result.scannedAt,
      {
        imagePreviewDataUrl: student.result.imagePreviewDataUrl,
        detectedSheetName: student.result.detectedSheetName,
        detectedSheetNis: student.result.detectedSheetNis,
      },
    );
    await onSaveStudentResult(student.id, nextResult);
  };

  const handleOverrideEssayText = async (questionNumber: number, text: string) => {
    if (!student?.result) return;
    const updatedEssay = student.result.essayResults.map((item) =>
      item.number === questionNumber ? { ...item, transcribedText: text } : item,
    );
    const nextResult = recalculateStudentResult(
      student.result.pgResults,
      updatedEssay,
      student.result.scannedAt,
      {
        imagePreviewDataUrl: student.result.imagePreviewDataUrl,
        detectedSheetName: student.result.detectedSheetName,
        detectedSheetNis: student.result.detectedSheetNis,
      },
    );
    await onSaveStudentResult(student.id, nextResult);
  };

  const handleRegradeEssaysWithAI = async () => {
    if (!student?.result || examConfig.essayQuestions.length === 0) return;
    setScanError(null);
    setSyncNotice(null);
    setIsRegradingEssay(true);
    try {
      const { response, payload } = await postApiJsonWithRecovery<{
        error?: string;
        essayResults?: StudentScanResult['essayResults'];
        essayModelUsed?: string;
      }>('/api/essay/grade', {
        studentName: student.name,
        essayQuestions: examConfig.essayQuestions,
        essayAnswers: student.result.essayResults.map((er) => ({
          number: er.number,
          transcribedText: er.transcribedText,
        })),
      });
      if (!response.ok) {
        throw new Error(
          extractReadableErrorMessage(
            payload?.error ?? payload,
            `Penilaian AI gagal (HTTP ${response.status})`,
          ),
        );
      }

      const nextResult = recalculateStudentResult(
        student.result.pgResults,
        payload.essayResults || student.result.essayResults,
        student.result.scannedAt,
        {
          modelUsed: payload.essayModelUsed || student.result.modelUsed,
          imagePreviewDataUrl: student.result.imagePreviewDataUrl,
          detectedSheetName: student.result.detectedSheetName,
          detectedSheetNis: student.result.detectedSheetNis,
        },
      );
      await onSaveStudentResult(student.id, nextResult);
      setSyncNotice(`Penilaian AI Essay untuk ${student.name} diperbarui sesuai kunci & rubrik terbaru.`);
    } catch (err: unknown) {
      setScanError(
        extractReadableErrorMessage(err, 'Gagal menilai ulang essay dengan AI.'),
      );
    } finally {
      setIsRegradingEssay(false);
    }
  };

  const handleConfirmManualSheetWrite = async () => {
    if (!student) return;
    try {
      setIsSyncingSheet(true);
      await onManualSyncStudentToSheet(student);
      setSyncNotice(`Nilai ${student.name} berhasil direkam ke Google Sheets.`);
    } catch (err: unknown) {
      setScanError(
        extractReadableErrorMessage(err, 'Gagal menulis baris ke Google Sheets.'),
      );
    } finally {
      setIsSyncingSheet(false);
      setConfirmSheetWriteOpen(false);
    }
  };

  if (!student) {
    return (
      <section className="flex min-h-[460px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-8 text-center">
        <ScanLine className="h-10 w-10 text-slate-300" />
        <h2 className="mt-3 text-base font-semibold text-slate-900">
          Pilih Siswa untuk Memulai Scan LJK
        </h2>
        <p className="mt-1 max-w-md text-sm text-slate-500">
          Klik nama siswa pada daftar di sebelah kiri, atau impor data siswa secara massal dari file CSV terlebih dahulu.
        </p>
        <button
          type="button"
          onClick={onGoToStudents}
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
        >
          Kelola &amp; Impor Data Siswa
        </button>
      </section>
    );
  }

  const res = student.result;
  const normalized100 =
    res && res.maxTotalScore > 0
      ? roundScore((res.totalScore / res.maxTotalScore) * 100)
      : 0;
  const isPassed = res ? normalized100 >= examConfig.passingGrade : false;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Active Student Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-teal-700">
              {examConfig.subject} · {examConfig.title}
            </p>
            <h1 className="mt-0.5 truncate text-lg font-bold tracking-tight text-slate-900 sm:mt-1 sm:text-xl">
              {student.name}
            </h1>
            <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums sm:mt-1">
              NIS {student.nis} · Kelas {student.className}
              {student.syncedToSheetAt && (
                <> · Sheets {new Date(student.syncedToSheetAt).toLocaleTimeString('id-ID')}</>
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
            {sheetConnection && hasGoogleToken ? (
              <button
                type="button"
                disabled={!res || isSyncingSheet}
                onClick={() => setConfirmSheetWriteOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Rekam Sheets</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoToSpreadsheet}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Google Sheets</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDownloadExcel}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Ekspor Excel</span>
            </button>
          </div>
        </div>

        {/* Upload & Scan Controls */}
        <div className="mt-4 border-t border-slate-200 pt-4 sm:mt-5 sm:pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => {
                  handleFileUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <input
                ref={nativeCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  handleFileUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              {!cameraActive ? (
                <button
                  type="button"
                  aria-label="Buka Kamera Langsung"
                  onClick={() => void startCamera()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 sm:py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Camera className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                  Kamera Live
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 sm:py-2 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5 shrink-0" />
                  Tutup Kamera
                </button>
              )}

              <button
                type="button"
                aria-label="Kamera Foto Safari atau Perangkat"
                onClick={openNativeDeviceCamera}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 sm:py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5 shrink-0" />
                {isSafariBrowser ? 'Kamera Foto Safari' : 'Kamera HP'}
              </button>

              <button
                type="button"
                aria-label="Unggah Foto atau PDF LJK"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 sm:py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                Unggah LJK
              </button>

              <button
                type="button"
                onClick={handleGenerateDemoSheet}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 sm:py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                Sampel LJK
              </button>

              <button
                type="button"
                onClick={() => setFormatModalOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 sm:py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <LayoutTemplate className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                Format LJK
              </button>

              <button
                type="button"
                onClick={handleDownloadBlankTemplate}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 sm:py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5 shrink-0" />
                Unduh Kosong
              </button>

              {(isSafariBrowser || safariStorageAllowed === false) && (
                <button
                  type="button"
                  onClick={() => void handleAllowSafariCookiesAndPermissions(false)}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs font-medium text-teal-800 hover:bg-teal-100 sm:col-span-1 whitespace-nowrap"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  Izinkan Cookies &amp; Safari
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={!stagedImageUrl || isScanning}
              onClick={handleRunOcrScan}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto sm:py-2.5 whitespace-nowrap"
            >
              {isScanning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {scanStageText}
                </>
              ) : (
                <>
                  <ScanLine className="h-4 w-4" />
                  {res ? 'Scan Ulang OCR' : 'Scan & Koreksi OCR'}
                </>
              )}
            </button>
          </div>

          {safariCookieNotice && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900">
              <span className="flex-1 min-w-[200px]">{safariCookieNotice}</span>
              <div className="flex flex-wrap items-center gap-2">
                {inIframe && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Buka Tab Safari
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setSafariCookieNotice(null)}
                  className="text-teal-700 underline hover:text-teal-900 whitespace-nowrap"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {cameraError && (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
            >
              <span className="flex-1 min-w-[200px]">{cameraError}</span>
              <div className="flex flex-wrap items-center gap-2">
                {isSafariBrowser && (
                  <button
                    type="button"
                    onClick={() => void handleAllowSafariCookiesAndPermissions(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Izinkan Cookies &amp; Coba Lagi
                  </button>
                )}
                {inIframe && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Buka Tab Safari
                  </a>
                )}
                <button
                  type="button"
                  onClick={openNativeDeviceCamera}
                  className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
                >
                  <Camera className="h-3.5 w-3.5" />
                  {isSafariBrowser ? 'Kamera Foto Safari' : 'Buka Kamera Perangkat'}
                </button>
              </div>
            </div>
          )}
          {scanError && (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              <span>{scanError}</span>
              {isReloadRequiredError(scanError) && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" />
                  Muat Ulang Halaman
                </button>
              )}
            </div>
          )}
          {syncNotice && (
            <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
              {syncNotice}
            </p>
          )}
        </div>

        {/* Camera Feed with Full-Frame LJK Alignment Overlay & Live Filter */}
        {cameraActive && (
          <div
            className={
              cameraFullscreen
                ? 'fixed inset-0 z-50 flex h-[100dvh] flex-col bg-slate-950'
                : 'mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-950 sm:mt-5'
            }
          >
            <div
              ref={viewfinderRef}
              className={`relative w-full overflow-hidden bg-black ${
                cameraFullscreen
                  ? 'flex-1 min-h-0'
                  : 'h-[50dvh] min-h-[280px] max-h-[620px] sm:h-[48vh] sm:min-h-[380px]'
              }`}
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`block h-full w-full object-cover ${
                  isSafariBrowser
                    ? ''
                    : `transition-[filter] duration-150 ${activeFilterPreset.videoFilterClass}`
                }`}
              />

              {/* LJK-Shaped Alignment Blueprint Overlay (10:7 Landscape or 7:10 Portrait) */}
              <div
                aria-label="Bingkai Panduan Bentuk LJK"
                className="pointer-events-none absolute inset-0 flex items-center justify-center p-2"
              >
                <div
                  ref={guideBoxRef}
                  style={
                    guideBoxSize
                      ? { width: `${guideBoxSize.width}px`, height: `${guideBoxSize.height}px` }
                      : {
                          aspectRatio: guideOrientation === 'landscape' ? '10 / 7' : '7 / 10',
                          maxWidth: '94%',
                          maxHeight: '90%',
                        }
                  }
                  className="relative rounded-sm border-2 border-emerald-400/90"
                >
                  {/* 4 Fiducial Corner Square Markers matching printed LJK Sumatif corners */}
                  <span className="absolute left-1 top-1 h-2.5 w-2.5 bg-emerald-400/90 sm:h-3 sm:w-3" />
                  <span className="absolute right-1 top-1 h-2.5 w-2.5 bg-emerald-400/90 sm:h-3 sm:w-3" />
                  <span className="absolute bottom-1 left-1 h-2.5 w-2.5 bg-emerald-400/90 sm:h-3 sm:w-3" />
                  <span className="absolute bottom-1 right-1 h-2.5 w-2.5 bg-emerald-400/90 sm:h-3 sm:w-3" />

                  {/* 4 Outer Registration Corner L-Brackets */}
                  <span className="absolute -left-0.5 -top-0.5 h-5 w-5 border-l-4 border-t-4 border-emerald-400 sm:h-7 sm:w-7" />
                  <span className="absolute -right-0.5 -top-0.5 h-5 w-5 border-r-4 border-t-4 border-emerald-400 sm:h-7 sm:w-7" />
                  <span className="absolute -bottom-0.5 -left-0.5 h-5 w-5 border-b-4 border-l-4 border-emerald-400 sm:h-7 sm:w-7" />
                  <span className="absolute -bottom-0.5 -right-0.5 h-5 w-5 border-b-4 border-r-4 border-emerald-400 sm:h-7 sm:w-7" />

                  {guideOrientation === 'landscape' ? (
                    <div className="grid h-full w-full grid-cols-2 gap-1.5 p-2.5 sm:gap-2.5 sm:p-3.5">
                      {/* Left Half Blueprint: Kop + Petunjuk + No. Peserta/Mapel/Nama + 4-Col PG + B. Essay */}
                      <div className="flex h-full flex-col gap-1 border-r border-dashed border-emerald-300/65 pr-1.5 sm:gap-1.5 sm:pr-2.5">
                        {/* Kop Sekolah & Petunjuk Umum */}
                        <div className="grid h-[21%] grid-cols-2 gap-1 sm:gap-1.5">
                          <div className="flex flex-col items-center justify-center rounded-[2px] border border-emerald-300/65 bg-emerald-500/10 px-1 text-center">
                            <span className="text-[7px] font-bold tracking-wider text-emerald-100 sm:text-[9px]">
                              KOP LJK
                            </span>
                          </div>
                          <div className="flex items-start rounded-[2px] border border-emerald-300/50 p-1">
                            <span className="text-[6px] font-semibold text-emerald-200/90 sm:text-[8px]">
                              PETUNJUK
                            </span>
                          </div>
                        </div>

                        {/* No. Peserta + Mapel + Nama/Kelas */}
                        <div className="grid h-[23%] grid-cols-12 gap-1 sm:gap-1.5">
                          <div className="col-span-4 flex items-center justify-center rounded-[2px] border border-emerald-300/65 bg-emerald-500/10 px-0.5 text-center">
                            <span className="text-[6px] font-bold leading-tight text-emerald-100 sm:text-[8px]">
                              NO. PESERTA
                            </span>
                          </div>
                          <div className="col-span-3 flex items-center justify-center rounded-[2px] border border-emerald-300/50 px-0.5 text-center">
                            <span className="text-[6px] font-semibold leading-tight text-emerald-200/90 sm:text-[8px]">
                              MAPEL
                            </span>
                          </div>
                          <div className="col-span-5 flex flex-col justify-between gap-0.5">
                            <div className="flex flex-1 items-center justify-center rounded-[2px] border border-emerald-300/60 px-1">
                              <span className="text-[6px] font-semibold text-emerald-100 sm:text-[8px]">
                                NAMA
                              </span>
                            </div>
                            <div className="flex flex-1 items-center justify-center rounded-[2px] border border-emerald-300/50 px-1">
                              <span className="text-[6px] font-semibold text-emerald-200/90 sm:text-[8px]">
                                KELAS / TGL
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* A. Pilihan Ganda (4 Kolom) */}
                        <div className="flex flex-1 flex-col rounded-[2px] border border-emerald-300/75 bg-emerald-500/10 p-1">
                          <span className="text-[6.5px] font-bold tracking-wide text-emerald-100 sm:text-[8.5px]">
                            A. PILIHAN GANDA
                          </span>
                          <div className="mt-0.5 grid flex-1 grid-cols-4 gap-1">
                            <div className="border-r border-dotted border-emerald-300/45" />
                            <div className="border-r border-dotted border-emerald-300/45" />
                            <div className="border-r border-dotted border-emerald-300/45" />
                            <div />
                          </div>
                        </div>

                        {/* B. Essay (Bottom Left) */}
                        <div className="flex h-[10%] items-center rounded-[2px] border-t border-emerald-300/65 px-1">
                          <span className="text-[6px] font-bold text-emerald-100 sm:text-[8px]">
                            B. ESSAY
                          </span>
                        </div>
                      </div>

                      {/* Right Half Blueprint: Lined Essay Area */}
                      <div className="relative flex h-full flex-col justify-between rounded-[2px] border border-emerald-300/55 bg-emerald-500/5 p-1.5 sm:p-2">
                        <span className="w-fit rounded bg-slate-950/65 px-1.5 py-0.5 text-[7px] font-bold tracking-wide text-emerald-100 sm:text-[9px]">
                          LEMBAR ESSAY (KANAN)
                        </span>
                        <div className="my-auto space-y-1.5 sm:space-y-2.5">
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                        </div>
                        <p className="mx-auto w-fit max-w-full rounded bg-slate-950/80 px-2 py-0.5 text-center text-[9px] font-medium text-emerald-200 sm:text-[11px]">
                          Paskan 4 sudut kertas LJK ke kotak hijau
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid h-full w-full grid-rows-2 gap-2 p-2.5 sm:p-3">
                      {/* Portrait Mode: Top Half Identitas & PG, Bottom Half Essay */}
                      <div className="flex flex-col justify-between rounded-[2px] border-b border-dashed border-emerald-300/70 bg-emerald-500/10 p-2">
                        <span className="w-fit rounded bg-slate-950/70 px-1.5 py-0.5 text-[8px] font-bold text-emerald-100 sm:text-[10px]">
                          BAGIAN IDENTITAS &amp; PG
                        </span>
                        <div className="grid grid-cols-4 gap-1 flex-1 mt-1.5 border border-emerald-300/45 rounded-[2px] p-1">
                          <div className="border-r border-dotted border-emerald-300/45" />
                          <div className="border-r border-dotted border-emerald-300/45" />
                          <div className="border-r border-dotted border-emerald-300/45" />
                          <div />
                        </div>
                      </div>
                      <div className="flex flex-col justify-between rounded-[2px] border border-emerald-300/55 bg-emerald-500/5 p-2">
                        <span className="w-fit rounded bg-slate-950/70 px-1.5 py-0.5 text-[8px] font-bold text-emerald-100 sm:text-[10px]">
                          BAGIAN LEMBAR ESSAY
                        </span>
                        <div className="my-auto space-y-2">
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                          <div className="h-px w-full bg-emerald-300/35" />
                        </div>
                        <p className="mx-auto w-fit rounded bg-slate-950/80 px-2 py-0.5 text-center text-[9px] font-medium text-emerald-200 sm:text-[11px]">
                          Paskan kertas LJK ke kotak hijau
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {cameraStarting && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/75">
                  <div className="flex items-center gap-2 rounded-lg bg-slate-900/90 px-4 py-2.5 text-xs font-medium text-white">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    Membuka kamera...
                  </div>
                </div>
              )}

              {!cameraStarting && (cameraBlackScreen || cameraNeedsPlayTap) && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 p-4">
                  <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-4 text-center text-white shadow-xl">
                    <p className="text-sm font-semibold">
                      {cameraNeedsPlayTap
                        ? 'Ketuk tombol di bawah untuk memutar video kamera Safari'
                        : 'Layar kamera terlihat gelap di Safari?'}
                    </p>
                    <p className="mt-1 text-xs text-slate-300">
                      {inIframe
                        ? 'Safari sering membisukan video kamera di dalam iframe. Izinkan cookies, buka tab Safari baru, atau pakai Kamera Foto Safari.'
                        : 'Coba putar ulang kamera, ganti lensa/kamera, izinkan cookies Safari, atau pakai Kamera Foto Safari.'}
                    </p>
                    <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleResumeOrRestartCamera()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-500"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Putar / Segarkan Kamera
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSwitchCamera()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
                      >
                        <SwitchCamera className="h-3.5 w-3.5" />
                        Ganti Kamera
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAllowSafariCookiesAndPermissions(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                        Izinkan Cookies
                      </button>
                      <button
                        type="button"
                        onClick={openNativeDeviceCamera}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Kamera Foto Safari
                      </button>
                      {inIframe && typeof window !== 'undefined' && (
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/60 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-900/70"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Buka Tab Safari
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Live Filter Preset & Fullscreen Controls */}
            <div className="border-t border-slate-800 bg-slate-900 px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-xs text-slate-200 space-y-2.5 sm:px-4 sm:space-y-3">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                  <span className="inline-flex shrink-0 items-center gap-1 mr-1 text-[11px] font-semibold text-emerald-300">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Filter:
                  </span>
                  {LJK_FILTER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={activeFilter === preset.id}
                      onClick={() => setActiveFilter(preset.id)}
                      className={`shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        activeFilter === preset.id
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end sm:gap-3">
                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cropCameraToFrame}
                      onChange={(e) => setCropCameraToFrame(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-emerald-500"
                    />
                    Potong sesuai kotak
                  </label>

                  <button
                    type="button"
                    onClick={() =>
                      setGuideOrientation((prev) =>
                        prev === 'landscape' ? 'portrait' : 'landscape',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    {guideOrientation === 'landscape' ? 'Bingkai: Lanskap' : 'Bingkai: Potret'}
                  </button>

                  {(videoDevices.length > 1 || isSafariBrowser) && (
                    <button
                      type="button"
                      onClick={() => void handleSwitchCamera()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                    >
                      <SwitchCamera className="h-3.5 w-3.5" />
                      Ganti Kamera
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setCameraFullscreen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                  >
                    {cameraFullscreen ? (
                      <>
                        <Minimize2 className="h-3.5 w-3.5" />
                        Kecilkan
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3.5 w-3.5" />
                        Layar Penuh
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={cameraStarting}
                  onClick={() => void captureFromCamera()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50 sm:flex-none sm:px-6 sm:py-2.5"
                >
                  <Camera className="h-4 w-4 shrink-0" />
                  Ambil Foto ({activeFilterPreset.label})
                </button>
                {cameraFullscreen && (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/40 bg-red-950/60 px-3.5 py-3 text-sm font-semibold text-red-200 hover:bg-red-900/70 sm:py-2.5"
                  >
                    <X className="h-4 w-4" />
                    <span className="hidden sm:inline">Tutup Kamera</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Score Summary Strip (Hairline Grid) */}
      {res && (
        <section
          aria-label="Ringkasan Nilai Siswa"
          className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-4"
        >
          <div className="bg-white p-3.5 sm:p-5">
            <p className="text-xs text-slate-500">Skor Pilihan Ganda</p>
            <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums sm:text-2xl">
              {res.pgScore}
              <span className="text-xs font-normal text-slate-400 sm:text-sm"> / {pgMax}</span>
            </p>
          </div>
          <div className="bg-white p-3.5 sm:p-5">
            <p className="text-xs text-slate-500">Skor Essay</p>
            <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums sm:text-2xl">
              {res.essayScore}
              <span className="text-xs font-normal text-slate-400 sm:text-sm"> / {essayMax}</span>
            </p>
          </div>
          <div className="bg-white p-3.5 sm:p-5">
            <p className="text-xs text-slate-500">Total Skor</p>
            <p className="mt-1 font-mono text-xl font-bold text-teal-700 tabular-nums sm:text-2xl">
              {res.totalScore}
              <span className="text-xs font-normal text-slate-400 sm:text-sm"> / {res.maxTotalScore}</span>
            </p>
          </div>
          <div className="bg-white p-3.5 sm:p-5">
            <p className="text-xs text-slate-500">Nilai Akhir (KKM {examConfig.passingGrade})</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-900 tabular-nums sm:text-2xl">
                {normalized100}
              </span>
              <span
                className={`text-xs font-semibold ${
                  isPassed ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {isPassed ? 'Tuntas' : 'Remedial'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Split Preview + Detailed Grading */}
      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Scanned Sheet Preview */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 xl:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Pratinjau Lembar Jawaban
            </h2>
            {res?.detectedSheetName && (
              <span className="text-xs text-slate-500 truncate max-w-[160px] sm:max-w-[200px]">
                OCR Nama: {res.detectedSheetName}
              </span>
            )}
          </div>

          {stagedImageUrl ? (
            stagedMimeType === 'application/pdf' ? (
              <div className="mt-4 flex min-h-[240px] sm:min-h-[320px] flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-6 text-center">
                <FileText className="h-10 w-10 text-teal-700" />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  {stagedFileName || 'Lembar Jawaban (PDF)'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Berkas PDF LJK siap dipindai langsung menggunakan Gemini OCR.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                  <img
                    src={stagedImageUrl}
                    alt={`Lembar jawaban ${student.name}`}
                    referrerPolicy="no-referrer"
                    className="max-h-[400px] sm:max-h-[540px] w-full object-contain"
                  />
                </div>

                {/* Post-capture / Upload Image Filter & Rotate Controls */}
                {rawImageUrl && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                        <SlidersHorizontal className="h-3.5 w-3.5 text-teal-700" />
                        Filter LJK:
                      </span>
                      <button
                        type="button"
                        disabled={isApplyingFilter}
                        onClick={() => {
                          const nextRot = (rotationDeg + 90) % 360;
                          setRotationDeg(nextRot);
                          void applyFilterToRaw(rawImageUrl, activeFilter, nextRot, false);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 sm:px-2 sm:py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        <RotateCw className="h-3 w-3" />
                        Putar 90°
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {LJK_FILTER_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={isApplyingFilter}
                          aria-pressed={activeFilter === preset.id}
                          onClick={() => {
                            setActiveFilter(preset.id);
                            void applyFilterToRaw(rawImageUrl, preset.id, rotationDeg, false);
                          }}
                          className={`rounded-md px-2.5 py-2 sm:py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            activeFilter === preset.id
                              ? 'bg-teal-700 text-white font-semibold'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          ) : (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileUpload(e.dataTransfer.files?.[0]);
              }}
              className="mt-4 flex min-h-[240px] sm:min-h-[360px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 sm:p-6 text-center"
            >
              <Upload className="h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-medium text-slate-800">
                Seret foto/PDF LJK ke sini, ambil lewat kamera, atau buat sampel LJK
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Mendukung format JPG, PNG, WebP, dan PDF untuk koreksi PG serta tulisan tangan Essay.
              </p>
              <button
                type="button"
                onClick={handleGenerateDemoSheet}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                Muat Sampel LJK Siap Uji
              </button>
            </div>
          )}
        </section>

        {/* Right: PG + Essay Detailed Breakdown */}
        <section className="space-y-4 sm:space-y-6 xl:col-span-7">
          {/* PG Breakdown */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Hasil Pilihan Ganda ({examConfig.pgQuestions.length} Soal)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Klik huruf A–{visibleOptions[visibleOptions.length - 1]} jika ingin mengoreksi pembacaan OCR secara manual.
                </p>
              </div>
              {res && (
                <span className="shrink-0 font-mono text-xs font-semibold text-slate-700 tabular-nums">
                  {res.pgResults.filter((r) => r.isCorrect).length}/{res.pgResults.length} benar
                </span>
              )}
            </div>

            {!res ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Belum ada hasil pemindaian OCR untuk {student.name}. Klik "Scan &amp; Koreksi OCR" setelah memuat gambar LJK.
              </div>
            ) : (
              <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
                {res.pgResults.map((item) => (
                  <div
                    key={item.number}
                    className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:px-5"
                  >
                    <div className="flex items-center gap-2.5 sm:gap-3">
                      <span className="w-7 font-mono text-xs font-semibold text-slate-500 tabular-nums sm:w-8">
                        #{String(item.number).padStart(2, '0')}
                      </span>
                      <div className="flex items-center gap-1">
                        {visibleOptions.map((opt) => {
                          const isSelected = item.detectedAnswer === opt;
                          const isKey = item.correctAnswer === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => handleOverridePG(item.number, opt)}
                              aria-label={`Ubah jawaban soal ${item.number} menjadi ${opt}`}
                              className={`h-8 w-8 rounded-md font-mono text-xs font-semibold transition-colors sm:h-7 sm:w-7 ${
                                isSelected
                                  ? item.isCorrect
                                    ? 'bg-emerald-700 text-white'
                                    : 'bg-red-600 text-white'
                                  : isKey
                                    ? 'border border-emerald-400 bg-emerald-50 text-emerald-800'
                                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 text-xs sm:gap-4">
                      <span className="font-mono text-slate-500">
                        Kunci: <strong className="text-slate-900">{item.correctAnswer}</strong>
                      </span>
                      <span
                        className={`inline-flex w-14 items-center gap-1 font-medium sm:w-16 ${
                          item.isCorrect ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {item.isCorrect ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Benar
                          </>
                        ) : (
                          <>
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            Salah
                          </>
                        )}
                      </span>
                      <span className="w-10 text-right font-mono font-semibold text-slate-900 tabular-nums sm:w-12">
                        +{item.score}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Essay Breakdown */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900">
                  Hasil OCR &amp; Penilaian Essay ({examConfig.essayQuestions.length} Soal)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Penilaian otomatis berbasis konsep AI &amp; kata kunci, atau sesuaikan skor secara manual.
                </p>
              </div>
              {res && res.essayResults.length > 0 && (
                <button
                  type="button"
                  disabled={isRegradingEssay}
                  onClick={handleRegradeEssaysWithAI}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50 whitespace-nowrap"
                >
                  {isRegradingEssay ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Nilai Ulang Essay (AI)
                </button>
              )}
            </div>

            {!res ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Hasil transkripsi dan penilaian essay akan tampil di sini setelah scan OCR selesai.
              </div>
            ) : res.essayResults.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Ujian ini tidak memiliki soal Essay.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {res.essayResults.map((er) => {
                  const keyInfo = examConfig.essayQuestions.find(
                    (eq) => eq.number === er.number,
                  );
                  const mode = normalizeEssayGradingMode(
                    er.gradingMode || keyInfo?.gradingMode,
                  );
                  const modeLabel =
                    mode === 'konsep'
                      ? 'Konsep AI'
                      : mode === 'kata_kunci'
                        ? 'Kata Kunci'
                        : 'Kombinasi Konsep & Kata Kunci';
                  const matched = er.matchedKeywords ?? [];
                  const missing = er.missingKeywords ?? [];

                  return (
                    <div key={er.number} className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-semibold text-slate-900">
                              Essay No. {er.number}
                              {keyInfo?.prompt ? ` — ${keyInfo.prompt}` : ''}
                            </p>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              {modeLabel}
                            </span>
                          </div>
                          {keyInfo?.rubric && (
                            <p className="mt-0.5 text-xs text-slate-500">
                              Rubrik: {keyInfo.rubric}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <label
                            htmlFor={`essay-score-${er.number}`}
                            className="text-xs font-medium text-slate-600"
                          >
                            Skor:
                          </label>
                          <input
                            id={`essay-score-${er.number}`}
                            type="number"
                            min={0}
                            max={er.maxWeight}
                            step="0.5"
                            value={er.score}
                            onChange={(e) =>
                              handleOverrideEssayScore(
                                er.number,
                                Number(e.target.value) || 0,
                              )
                            }
                            className="w-20 rounded-lg border border-slate-200 px-2.5 py-1 text-right font-mono text-base sm:text-sm font-semibold text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
                          />
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            / {er.maxWeight}
                          </span>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor={`essay-text-${er.number}`}
                          className="block text-xs font-medium text-slate-600"
                        >
                          Transkripsi Jawaban Siswa (OCR):
                        </label>
                        <textarea
                          id={`essay-text-${er.number}`}
                          rows={2}
                          value={er.transcribedText}
                          onChange={(e) =>
                            handleOverrideEssayText(er.number, e.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-base sm:text-xs leading-relaxed text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                        />
                      </div>

                      {(matched.length > 0 || missing.length > 0) && (
                        <div className="flex flex-wrap gap-3 text-[11px]">
                          {matched.length > 0 && (
                            <span className="text-emerald-700">
                              <strong>Kata kunci terpenuhi:</strong> {matched.join(', ')}
                            </span>
                          )}
                          {missing.length > 0 && (
                            <span className="text-amber-700">
                              <strong>Belum terlihat:</strong> {missing.join(', ')}
                            </span>
                          )}
                        </div>
                      )}

                      {er.conceptScoreNote && (
                        <p className="text-xs text-teal-800">
                          <strong className="font-medium">Penilaian Konsep AI:</strong>{' '}
                          {er.conceptScoreNote}
                        </p>
                      )}

                      <p className="text-xs text-slate-600">
                        <strong className="font-medium text-slate-800">Evaluasi:</strong>{' '}
                        {er.feedback}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmSheetWriteOpen}
        title={`Rekam nilai ${student.name} ke Google Sheets?`}
        description={`Aplikasi akan menulis atau memperbarui baris siswa (NIS ${student.nis}) pada tab "${sheetConnection?.sheetTitle}" di "${sheetConnection?.spreadsheetTitle}".`}
        details={
          res
            ? [
                `Skor PG: ${res.pgScore}/${pgMax}`,
                `Skor Essay: ${res.essayScore}/${essayMax}`,
                `Total Skor: ${res.totalScore}/${res.maxTotalScore} (Nilai: ${normalized100})`,
              ]
            : undefined
        }
        confirmLabel="Ya, Rekam Sekarang"
        loading={isSyncingSheet}
        onConfirm={handleConfirmManualSheetWrite}
        onCancel={() => setConfirmSheetWriteOpen(false)}
      />

      <LjkFormatModal
        open={formatModalOpen}
        examConfig={examConfig}
        template={templateSettings}
        onUpdateTemplate={onUpdateTemplateSettings}
        onClose={() => setFormatModalOpen(false)}
      />
    </div>
  );
}

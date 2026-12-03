export type LjkImageFilterId =
  | 'ljk_scan'
  | 'bw_high_contrast'
  | 'color_enhanced'
  | 'original';

export interface LjkFilterPreset {
  id: LjkImageFilterId;
  label: string;
  shortDesc: string;
  videoFilterClass: string;
}

export const LJK_FILTER_PRESETS: LjkFilterPreset[] = [
  {
    id: 'ljk_scan',
    label: 'Filter Scan LJK',
    shortDesc: 'Kertas cerah, bulatan & tulisan kontras tinggi',
    videoFilterClass: 'contrast-125 brightness-110 saturate-110',
  },
  {
    id: 'bw_high_contrast',
    label: 'Hitam-Putih Tajam',
    shortDesc: 'Hilangkan bayangan & cahaya kuning (OMR)',
    videoFilterClass: 'grayscale contrast-150 brightness-110',
  },
  {
    id: 'color_enhanced',
    label: 'Warna Jernih',
    shortDesc: 'Garis hijau LJK tetap tajam & cerah',
    videoFilterClass: 'contrast-110 brightness-105 saturate-125',
  },
  {
    id: 'original',
    label: 'Asli',
    shortDesc: 'Tanpa filter warna tambahan',
    videoFilterClass: '',
  },
];

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Computes a centered crop rectangle matching the 2-half Landscape LJK Sumatif
 * aspect ratio (1800:1260 = 10:7) within a captured video/image frame.
 */
export function computeLjkCropRect(
  sourceWidth: number,
  sourceHeight: number,
  targetAspect = 1800 / 1260,
  guideCoverage = 0.88,
): CropRect {
  const w = Math.max(1, Math.round(sourceWidth));
  const h = Math.max(1, Math.round(sourceHeight));
  const coverage = Math.min(1, Math.max(0.5, guideCoverage));

  let sw = Math.round(w * coverage);
  let sh = Math.round(sw / targetAspect);

  if (sh > Math.round(h * coverage)) {
    sh = Math.round(h * coverage);
    sw = Math.round(sh * targetAspect);
  }

  sw = Math.min(w, Math.max(1, sw));
  sh = Math.min(h, Math.max(1, sh));

  return {
    sx: Math.max(0, Math.round((w - sw) / 2)),
    sy: Math.max(0, Math.round((h - sh) / 2)),
    sw,
    sh,
  };
}

/**
 * Computes the exact source crop rectangle matching what a user sees inside an
 * object-cover `<video>` viewport when the LJK guide fills widthCoverage × heightCoverage
 * of the camera preview.
 */
export function computeVisibleCoverCropRect(
  sourceWidth: number,
  sourceHeight: number,
  viewWidth: number,
  viewHeight: number,
  widthCoverage = 0.96,
  heightCoverage = 0.95,
): CropRect {
  const swSrc = Math.max(1, Math.round(sourceWidth));
  const shSrc = Math.max(1, Math.round(sourceHeight));
  const vw = Math.max(1, Math.round(viewWidth));
  const vh = Math.max(1, Math.round(viewHeight));
  const covW = Math.min(1, Math.max(0.5, widthCoverage));
  const covH = Math.min(1, Math.max(0.5, heightCoverage));

  const coverScale = Math.max(vw / swSrc, vh / shSrc);
  const visibleSourceW = vw / coverScale;
  const visibleSourceH = vh / coverScale;

  const cropW = Math.min(swSrc, Math.max(1, Math.round(visibleSourceW * covW)));
  const cropH = Math.min(shSrc, Math.max(1, Math.round(visibleSourceH * covH)));

  return {
    sx: Math.max(0, Math.round((swSrc - cropW) / 2)),
    sy: Math.max(0, Math.round((shSrc - cropH) / 2)),
    sw: cropW,
    sh: cropH,
  };
}

/**
 * Fits a target aspect-ratio rectangle (default 1800:1260 = 10:7 LJK Sumatif)
 * cleanly inside a viewfinder container with padding.
 */
export function fitAspectBoxInsideBounds(
  containerWidth: number,
  containerHeight: number,
  targetAspect = 1800 / 1260,
  maxWidthRatio = 0.94,
  maxHeightRatio = 0.9,
): { width: number; height: number } {
  const cw = Math.max(1, containerWidth);
  const ch = Math.max(1, containerHeight);
  const maxW = cw * maxWidthRatio;
  const maxH = ch * maxHeightRatio;

  let width = maxW;
  let height = width / targetAspect;
  if (height > maxH) {
    height = maxH;
    width = height * targetAspect;
  }

  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

/**
 * Maps an exact DOM box (offset & size relative to `<video>`) onto native video
 * source coordinates when `<video>` uses CSS `object-cover`.
 */
export function computeElementBoxCoverCropRect(
  sourceWidth: number,
  sourceHeight: number,
  videoViewWidth: number,
  videoViewHeight: number,
  boxOffsetX: number,
  boxOffsetY: number,
  boxWidth: number,
  boxHeight: number,
): CropRect {
  const swSrc = Math.max(1, Math.round(sourceWidth));
  const shSrc = Math.max(1, Math.round(sourceHeight));
  const vw = Math.max(1, videoViewWidth);
  const vh = Math.max(1, videoViewHeight);

  const coverScale = Math.max(vw / swSrc, vh / shSrc);
  const renderedW = swSrc * coverScale;
  const renderedH = shSrc * coverScale;
  const clipOffsetX = (renderedW - vw) / 2;
  const clipOffsetY = (renderedH - vh) / 2;

  const rawSx = Math.round((boxOffsetX + clipOffsetX) / coverScale);
  const rawSy = Math.round((boxOffsetY + clipOffsetY) / coverScale);
  const rawSw = Math.round(boxWidth / coverScale);
  const rawSh = Math.round(boxHeight / coverScale);

  const sx = Math.max(0, Math.min(swSrc - 1, rawSx));
  const sy = Math.max(0, Math.min(shSrc - 1, rawSy));
  const sw = Math.max(1, Math.min(swSrc - sx, rawSw));
  const sh = Math.max(1, Math.min(shSrc - sy, rawSh));

  return { sx, sy, sw, sh };
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

/**
 * Applies fast, deterministic per-pixel image enhancement tailored for LJK sheets
 * (whitening paper backgrounds while darkening filled bubbles & handwriting ink).
 */
export function applyLjkPixelFilter(
  rgba: Uint8ClampedArray,
  filterId: LjkImageFilterId,
): Uint8ClampedArray {
  if (filterId === 'original') return rgba;

  if (filterId === 'bw_high_contrast') {
    for (let i = 0; i < rgba.length; i += 4) {
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      // Stretch levels: <=45 -> 0, >=198 -> 255 with crisp midtone S-curve
      let t = (lum - 45) / (198 - 45);
      if (t < 0) t = 0;
      if (t > 1) t = 1;
      const curved = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const out = clampByte(curved * 255);
      rgba[i] = out;
      rgba[i + 1] = out;
      rgba[i + 2] = out;
    }
    return rgba;
  }

  if (filterId === 'ljk_scan') {
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const isGreenFormInk = g > r + 10 && g > b + 6;

      // Push near-white paper pixels / faint watermarks cleanly toward white
      if (lum > 188) {
        rgba[i] = clampByte(r + (255 - r) * 0.6);
        rgba[i + 1] = clampByte(g + (255 - g) * 0.6);
        rgba[i + 2] = clampByte(b + (255 - b) * 0.6);
        continue;
      }

      // Keep printed green LJK borders/unfilled letters crisp green without turning them black
      if (isGreenFormInk) {
        rgba[i] = clampByte(r + 14);
        rgba[i + 1] = clampByte(g + 10);
        rgba[i + 2] = clampByte(b + 12);
        continue;
      }

      // Darken student pencil/pen marks (dark neutral graphite or blue/black ink)
      if (lum < 140) {
        const stretch = clampByte(((lum - 32) * 255) / (215 - 32));
        const factor = lum < 95 ? 0.55 : 0.78;
        rgba[i] = clampByte(Math.min(r, stretch) * factor);
        rgba[i + 1] = clampByte(Math.min(g, stretch) * factor);
        rgba[i + 2] = clampByte(Math.min(b, stretch) * factor);
      } else {
        rgba[i] = clampByte(((r - 20) * 255) / (230 - 20));
        rgba[i + 1] = clampByte(((g - 20) * 255) / (230 - 20));
        rgba[i + 2] = clampByte(((b - 20) * 255) / (230 - 20));
      }
    }
    return rgba;
  }

  // 'color_enhanced'
  for (let i = 0; i < rgba.length; i += 4) {
    const nr = clampByte(((rgba[i] - 16) * 255) / (238 - 16));
    const ng = clampByte(((rgba[i + 1] - 16) * 255) / (238 - 16));
    const nb = clampByte(((rgba[i + 2] - 16) * 255) / (238 - 16));
    rgba[i] = nr;
    rgba[i + 1] = ng;
    rgba[i + 2] = nb;
  }
  return rgba;
}

export async function processLjkImageDataUrl(
  rawDataUrl: string,
  options: {
    filterId: LjkImageFilterId;
    cropToLjkFrame?: boolean;
    customCropRect?: CropRect;
    guideCoverage?: number;
    rotationDeg?: number;
    maxEdge?: number;
    jpegQuality?: number;
  },
): Promise<string> {
  if (typeof document === 'undefined') return rawDataUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const crop = options.customCropRect
          ? options.customCropRect
          : options.cropToLjkFrame
            ? computeLjkCropRect(
                img.width || 1,
                img.height || 1,
                1800 / 1260,
                options.guideCoverage ?? 0.96,
              )
            : { sx: 0, sy: 0, sw: img.width || 1, sh: img.height || 1 };

        const rot = (((options.rotationDeg ?? 0) % 360) + 360) % 360;
        const swapped = rot === 90 || rot === 270;

        const maxEdge = options.maxEdge ?? 1600;
        const scale = Math.min(1, maxEdge / Math.max(crop.sw, crop.sh));
        const drawW = Math.max(1, Math.round(crop.sw * scale));
        const drawH = Math.max(1, Math.round(crop.sh * scale));

        const canvas = document.createElement('canvas');
        canvas.width = swapped ? drawH : drawW;
        canvas.height = swapped ? drawW : drawH;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(
          img,
          crop.sx,
          crop.sy,
          crop.sw,
          crop.sh,
          -drawW / 2,
          -drawH / 2,
          drawW,
          drawH,
        );
        ctx.restore();

        if (options.filterId !== 'original') {
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          applyLjkPixelFilter(imageData.data, options.filterId);
          ctx.putImageData(imageData, 0, 0);
        }

        const quality = options.jpegQuality ?? 0.85;
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

/**
 * Generates an enlarged, high-resolution JPEG crop of the Multiple Choice (PG)
 * quadrant on 2-half landscape LJK sheets so Vision OCR reads every bubble clearly.
 * Returns null if the image is not a landscape 2-half sheet.
 */
export async function extractLjkPgCropDataUrl(
  imageDataUrl: string,
): Promise<string | null> {
  if (typeof document === 'undefined' || !imageDataUrl.startsWith('data:image/')) {
    return null;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.width || 0;
      const h = img.height || 0;
      // Only extract left-half PG quadrant when sheet is clearly landscape (e.g. 2-half LJK)
      if (w < 400 || h < 250 || w < h * 1.15) {
        resolve(null);
        return;
      }

      // Cover left half from ~36% down to ~96% vertically (includes section header + all 4 PG columns)
      const sx = Math.round(w * 0.01);
      const sy = Math.round(h * 0.36);
      const sw = Math.round(w * 0.52);
      const sh = Math.round(h * 0.60);

      const targetW = Math.min(1200, Math.max(900, Math.round(sw * 1.4)));
      const targetH = Math.round((sh / sw) * targetW);

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(null);
    img.src = imageDataUrl;
  });
}

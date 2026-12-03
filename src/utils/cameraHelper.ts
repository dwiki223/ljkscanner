export function detectIosDevice(userAgent?: string, platform?: string, maxTouchPoints?: number): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const plat = platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const touch = maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0);

  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (plat === 'MacIntel' && touch > 1)
  );
}

export function detectSafariBrowser(
  userAgent?: string,
  vendor?: string,
  platform?: string,
  maxTouchPoints?: number,
): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const vnd = vendor ?? (typeof navigator !== 'undefined' ? navigator.vendor : '');
  if (!ua) return false;

  // All browsers on iOS/iPadOS run on WebKit and share Safari camera/storage behavior
  if (detectIosDevice(ua, platform, maxTouchPoints)) {
    return true;
  }

  const hasSafariToken = /Safari/i.test(ua);
  const isChromiumOrOther = /Chrome|Chromium|CriOS|FxiOS|Edg|EdgiOS|OPR|Opera|Android/i.test(ua);
  const isAppleVendor = !vnd || /Apple/i.test(vnd);

  return hasSafariToken && !isChromiumOrOther && isAppleVendor;
}

export function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function buildCameraConstraintCandidates(
  deviceId?: string,
  isSafari = false,
): MediaStreamConstraints[] {
  if (deviceId) {
    return [
      {
        video: {
          deviceId: { exact: deviceId },
          width: { ideal: isSafari ? 1280 : 1920 },
          height: { ideal: isSafari ? 720 : 1080 },
        },
        audio: false,
      },
      {
        video: { deviceId: { exact: deviceId } },
        audio: false,
      },
      {
        video: true,
        audio: false,
      },
    ];
  }

  if (isSafari) {
    return [
      {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      },
      {
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      },
      {
        video: { facingMode: 'environment' },
        audio: false,
      },
      {
        video: true,
        audio: false,
      },
    ];
  }

  return [
    {
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    },
    {
      video: { facingMode: 'environment' },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];
}

/**
 * Checks whether an RGBA buffer (e.g. from canvas.getImageData) is completely
 * black/blank (a known Safari/WebKit failure mode when GPU video textures fail).
 */
export function isCanvasFrameBlack(rgba: Uint8ClampedArray): boolean {
  if (!rgba || rgba.length < 4) return true;

  let maxChannel = 0;
  let totalLuma = 0;
  let sampleCount = 0;
  const stride = Math.max(4, Math.floor(rgba.length / 4 / 256) * 4);

  for (let i = 0; i + 2 < rgba.length; i += stride) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    if (r > maxChannel) maxChannel = r;
    if (g > maxChannel) maxChannel = g;
    if (b > maxChannel) maxChannel = b;
    totalLuma += 0.299 * r + 0.587 * g + 0.114 * b;
    sampleCount++;
  }

  if (sampleCount === 0) return true;
  const avgLuma = totalLuma / sampleCount;
  return maxChannel <= 6 && avgLuma <= 3;
}

export function isVideoFrameBlack(video: HTMLVideoElement): boolean {
  if (typeof document === 'undefined') return false;
  if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || video.readyState < 2) {
    return false;
  }

  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 24;
    probeCanvas.height = 18;
    const ctx = probeCanvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, probeCanvas.width, probeCanvas.height);
    const data = ctx.getImageData(0, 0, probeCanvas.width, probeCanvas.height).data;
    return isCanvasFrameBlack(data);
  } catch {
    return false;
  }
}

export async function requestSafariCookiesAndStorageAccess(): Promise<{
  cookieWritten: boolean;
  storageAccessGranted: boolean;
}> {
  let storageAccessGranted = true;

  if (typeof document !== 'undefined') {
    const docWithStorage = document as Document & {
      hasStorageAccess?: () => Promise<boolean>;
      requestStorageAccess?: () => Promise<void>;
    };

    if (typeof docWithStorage.requestStorageAccess === 'function') {
      try {
        await docWithStorage.requestStorageAccess();
        storageAccessGranted = true;
      } catch {
        storageAccessGranted = false;
      }
    } else if (typeof docWithStorage.hasStorageAccess === 'function') {
      try {
        storageAccessGranted = await docWithStorage.hasStorageAccess();
      } catch {
        storageAccessGranted = false;
      }
    }

    try {
      const isSecure = typeof window !== 'undefined' && window.location.protocol === 'https:';
      const sameSitePart = isSecure && isInsideIframe() ? 'SameSite=None; Secure' : 'SameSite=Lax';
      document.cookie = `ljkscan_safari_access=1; path=/; max-age=2592000; ${sameSitePart}`;
    } catch {
      // ignore cookie write errors in sandboxed iframes
    }
  }

  let cookieWritten = false;
  try {
    cookieWritten =
      typeof document !== 'undefined' &&
      (document.cookie.includes('ljkscan_safari_access=1') || navigator.cookieEnabled);
  } catch {
    cookieWritten = false;
  }

  return { cookieWritten, storageAccessGranted };
}

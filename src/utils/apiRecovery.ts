export interface ParsedNonJsonMarker {
  status: number;
  snippet: string;
}

export const SESSION_REFRESH_MESSAGE =
  'Sesi pratinjau aplikasi perlu disegarkan. Klik "Muat Ulang Halaman" atau refresh browser ini lalu klik Scan LJK kembali.';

export function isAuthBridgeUrl(url: string): boolean {
  return url.includes('__cookie_check') || url.includes('applet-auth-bridge');
}

export function isAuthBridgeBody(rawText: string): boolean {
  const lower = rawText.toLowerCase();
  return lower.includes('__cookie_check') || lower.includes('applet-auth-bridge');
}

export function isPageNotFoundBody(rawText: string): boolean {
  const lower = rawText.toLowerCase();
  return (
    lower.includes('the page could not be found') ||
    lower.includes('page not found') ||
    lower.includes('cannot post /api') ||
    lower.includes('cannot get /api')
  );
}

export function parseNonJsonMarker(message: string): ParsedNonJsonMarker | null {
  if (!message.startsWith('NON_JSON_HTTP_')) return null;
  const match = message.match(/^NON_JSON_HTTP_(\d+)::(.*)$/);
  if (!match) return null;
  return {
    status: Number(match[1] || 0),
    snippet: match[2] || '',
  };
}

export function resolveApiCandidateUrls(
  apiPath: string,
  href?: string,
  origin?: string,
): string[] {
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const relativePath = normalizedPath.replace(/^\/+/, '');
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const resolvedHref =
    href ?? (typeof window !== 'undefined' ? window.location.href : '');

  if (!resolvedOrigin || resolvedOrigin === 'null') {
    return [normalizedPath];
  }

  const candidates: string[] = [];
  const addCandidate = (urlStr: string) => {
    if (urlStr && !candidates.includes(urlStr)) {
      candidates.push(urlStr);
    }
  };

  try {
    addCandidate(new URL(normalizedPath, resolvedOrigin).toString());
  } catch {
    addCandidate(normalizedPath);
  }

  if (resolvedHref) {
    try {
      const currentUrl = new URL(resolvedHref);
      const pathDir = currentUrl.pathname.endsWith('/')
        ? currentUrl.pathname
        : currentUrl.pathname.slice(0, currentUrl.pathname.lastIndexOf('/') + 1);
      if (pathDir && pathDir !== '/') {
        const subBase = `${currentUrl.origin}${pathDir}`;
        addCandidate(new URL(relativePath, subBase).toString());
      }
    } catch {
      // ignore invalid href
    }
  }

  return candidates;
}

function isPlaceholderObjectString(text: string): boolean {
  const t = text.trim();
  return t === '' || t === '[object Object]' || t === 'Error: [object Object]';
}

/**
 * Safely converts any thrown value, API payload error object, or JSON-wrapped
 * error string into a clean human-readable message. Never returns "[object Object]"
 * or raw English 404 proxy pages ("The page could not be found").
 */
export function extractReadableErrorMessage(
  input: unknown,
  fallback = 'Terjadi kesalahan saat memproses permintaan.',
  depth = 0,
): string {
  if (depth > 4 || input == null) return fallback;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (isPlaceholderObjectString(trimmed)) return fallback;

    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      trimmed.includes('{"error":')
    ) {
      const jsonStart = trimmed.indexOf('{');
      if (jsonStart >= 0) {
        try {
          const parsed = JSON.parse(trimmed.slice(jsonStart)) as unknown;
          const extracted = extractReadableErrorMessage(parsed, '', depth + 1);
          if (extracted && !isPlaceholderObjectString(extracted)) {
            return extracted;
          }
        } catch {
          // keep trimmed string
        }
      }
    }
    if (
      trimmed.includes('API_KEY_INVALID') ||
      trimmed.toLowerCase().includes('api key not valid') ||
      trimmed.toLowerCase().includes('api key expired')
    ) {
      return 'API Key Gemini pada server tidak valid atau kedaluwarsa. Periksa kembali GEMINI_API_KEY di Environment Variables lalu klik Redeploy.';
    }
    if (
      trimmed.includes('RESOURCE_EXHAUSTED') ||
      trimmed.includes('exceeded your current quota') ||
      trimmed.includes('GenerateRequestsPerDay')
    ) {
      return 'Kuota gratis harian Gemini AI untuk API key ini sudah habis sementara (batas Free Tier tercapai). Gunakan API key Google AI Studio lain atau aktifkan billing, lalu coba pindai kembali.';
    }
    if (isPageNotFoundBody(trimmed)) {
      return formatApiRecoveryError({
        backendReachable: false,
        status: 404,
        snippet: '',
      });
    }
    return trimmed;
  }

  if (input instanceof Error) {
    const msg = extractReadableErrorMessage(input.message, '', depth + 1);
    if (msg && !isPlaceholderObjectString(msg)) return msg;
    const causeMsg = extractReadableErrorMessage(
      (input as Error & { cause?: unknown }).cause,
      '',
      depth + 1,
    );
    return causeMsg || fallback;
  }

  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['error', 'message', 'detail', 'details', 'statusText', 'reason']) {
      if (obj[key] !== undefined && obj[key] !== null) {
        const nested = extractReadableErrorMessage(obj[key], '', depth + 1);
        if (nested && !isPlaceholderObjectString(nested)) {
          return nested;
        }
      }
    }
    try {
      const serialized = JSON.stringify(obj);
      if (serialized && serialized !== '{}' && serialized !== '[]') {
        return serialized.slice(0, 260);
      }
    } catch {
      return fallback;
    }
    return fallback;
  }

  const primitive = String(input).trim();
  return isPlaceholderObjectString(primitive) ? fallback : primitive;
}

export const MAX_SERVERLESS_PAYLOAD_BYTES = 3_400_000;

export function estimateJsonPayloadBytes(payload: unknown): number {
  try {
    const serialized = JSON.stringify(payload);
    return typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(serialized).length
      : serialized.length;
  } catch {
    return 0;
  }
}

function isVercelGatewaySnippet(snippet: string): boolean {
  const lower = snippet.toLowerCase();
  return (
    lower.includes('a server error has occurred') ||
    lower.includes('function_invocation_failed') ||
    lower.includes('function_invocation_timeout') ||
    lower.includes('an error occurred with your deployment')
  );
}

export function formatApiRecoveryError(params: {
  backendReachable: boolean;
  status: number;
  snippet: string;
}): string {
  const { backendReachable, status, snippet } = params;
  const cleanSnippet =
    snippet &&
    !isPageNotFoundBody(snippet) &&
    !isVercelGatewaySnippet(snippet) &&
    !snippet.startsWith('<')
      ? snippet
      : '';
  const quotedSnippet = cleanSnippet ? `: "${cleanSnippet}"` : '';

  if (!backendReachable && (status === 404 || status === 0)) {
    return 'Endpoint server OCR (/api/ocr/grade) belum aktif pada alamat web ini (HTTP 404). Jika Anda menjalankan web yang dideploy (seperti Vercel), pastikan folder /api ikut terdeploy bersama GEMINI_API_KEY lalu Redeploy; atau klik "Muat Ulang Halaman" jika membuka pratinjau AI Studio.';
  }

  if (status === 504 || status === 502 || isVercelGatewaySnippet(snippet)) {
    return `Waktu pemrosesan OCR AI di server habis atau fungsi server sementara terputus (HTTP ${status || 504}). Klik tombol "Scan & Koreksi OCR" sekali lagi atau aktifkan Filter Scan LJK sebelum memindai.`;
  }

  return `Koneksi ke server AI sempat terputus atau waktu pemrosesan habis (HTTP ${status || 504}${quotedSnippet}). Muat ulang (Refresh) halaman lalu klik tombol scan sekali lagi.`;
}

export function isReloadRequiredError(message: string | null): boolean {
  if (!message) return false;
  return (
    message.includes('HTTP 404') ||
    message.includes('Sesi pratinjau aplikasi') ||
    message.includes('Muat Ulang Halaman')
  );
}

export async function parseApiJson<T = Record<string, unknown>>(
  response: Response,
): Promise<T> {
  if (
    response.type === 'opaqueredirect' ||
    response.status === 0 ||
    (response.redirected && isAuthBridgeUrl(response.url))
  ) {
    throw new Error(SESSION_REFRESH_MESSAGE);
  }

  const rawText = await response.text();
  try {
    return JSON.parse(rawText) as T;
  } catch {
    if (isAuthBridgeBody(rawText)) {
      throw new Error(SESSION_REFRESH_MESSAGE);
    }
    if (response.status === 413) {
      throw new Error(
        'Ukuran foto/berkas LJK terlalu besar untuk dikirim ke server. Terapkan filter LJK atau perkecil ukuran file.',
      );
    }
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 100);
    throw new Error(`NON_JSON_HTTP_${response.status || 0}::${snippet}`);
  }
}

export async function postApiJsonWithRecovery<T = Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>,
  buildCompactFallbackBody?: () => Promise<Record<string, unknown>>,
  fetchImpl: typeof fetch = fetch,
  onRetryAttempt?: () => void,
): Promise<{ response: Response; payload: T }> {
  const candidateUrls = resolveApiCandidateUrls(url);
  const healthUrls = resolveApiCandidateUrls('/api/health');

  const sendOnce = async (targetUrl: string, payloadBody: Record<string, unknown>) => {
    const response = await fetchImpl(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      credentials: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
      body: JSON.stringify(payloadBody),
    });
    const payload = await parseApiJson<T>(response);
    return { response, payload };
  };

  let firstErr: unknown;
  for (let i = 0; i < candidateUrls.length; i++) {
    try {
      const result = await sendOnce(candidateUrls[i], body);
      if (
        result.response.status === 502 ||
        result.response.status === 503 ||
        result.response.status === 504
      ) {
        onRetryAttempt?.();
        await new Promise((r) => setTimeout(r, 1800));
        const retryBody = buildCompactFallbackBody ? await buildCompactFallbackBody() : body;
        return await sendOnce(candidateUrls[i], retryBody);
      }
      return result;
    } catch (err: unknown) {
      firstErr = err;
      const msg = extractReadableErrorMessage(err, '');
      const marker = parseNonJsonMarker(msg);
      // If we hit a non-JSON 404 on first candidate and have a subpath-relative candidate, try it immediately
      if (marker && i < candidateUrls.length - 1) {
        continue;
      }
      break;
    }
  }

  const errMsg =
    firstErr instanceof Error
      ? firstErr.message
      : extractReadableErrorMessage(firstErr, '');
  const firstMarker = parseNonJsonMarker(errMsg);
  if (!firstMarker) {
    throw new Error(extractReadableErrorMessage(firstErr, 'Koneksi ke server gagal.'));
  }

  let latestStatus = firstMarker.status;
  let latestSnippet = firstMarker.snippet;

  const probeHealth = async (): Promise<{
    reachable: boolean;
    authRedirect: boolean;
    workingUrlIndex: number;
  }> => {
    for (let idx = 0; idx < healthUrls.length; idx++) {
      try {
        const healthRes = await fetchImpl(healthUrls[idx], {
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'manual',
          headers: { Accept: 'application/json' },
        });
        if (
          healthRes.type === 'opaqueredirect' ||
          healthRes.status === 0 ||
          (healthRes.redirected && isAuthBridgeUrl(healthRes.url))
        ) {
          return { reachable: false, authRedirect: true, workingUrlIndex: 0 };
        }
        const healthText = await healthRes.text();
        if (isAuthBridgeBody(healthText)) {
          return { reachable: false, authRedirect: true, workingUrlIndex: 0 };
        }
        if (healthRes.ok) {
          const healthData = JSON.parse(healthText) as { ok?: boolean };
          if (healthData?.ok) {
            return { reachable: true, authRedirect: false, workingUrlIndex: idx };
          }
        }
      } catch {
        // try next candidate
      }
    }
    return { reachable: false, authRedirect: false, workingUrlIndex: 0 };
  };

  let probe = await probeHealth();
  if (probe.authRedirect) {
    throw new Error(SESSION_REFRESH_MESSAGE);
  }

  // Brief retry in case dev server / Cloud Run instance just finished restarting
  if (!probe.reachable) {
    await new Promise((r) => setTimeout(r, 700));
    probe = await probeHealth();
    if (probe.authRedirect) {
      throw new Error(SESSION_REFRESH_MESSAGE);
    }
  }

  if (probe.reachable) {
    await new Promise((r) => setTimeout(r, 350));
    const retryTarget =
      candidateUrls[probe.workingUrlIndex] ?? candidateUrls[0] ?? url;
    try {
      const retryBody = buildCompactFallbackBody ? await buildCompactFallbackBody() : body;
      return await sendOnce(retryTarget, retryBody);
    } catch (retryErr: unknown) {
      const retryRawMsg =
        retryErr instanceof Error
          ? retryErr.message
          : extractReadableErrorMessage(retryErr, '');
      const retryMarker = parseNonJsonMarker(retryRawMsg);
      if (!retryMarker) {
        throw new Error(extractReadableErrorMessage(retryErr, 'Koneksi ke server gagal.'));
      }
      latestStatus = retryMarker.status || latestStatus;
      latestSnippet = retryMarker.snippet || latestSnippet;
    }
  }

  throw new Error(
    formatApiRecoveryError({
      backendReachable: probe.reachable,
      status: latestStatus,
      snippet: latestSnippet,
    }),
  );
}

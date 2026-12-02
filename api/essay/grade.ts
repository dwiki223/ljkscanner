import {
  formatServerErrorMessage,
  processEssayGradeRequest,
  readServerlessJsonBody,
  sendServerlessJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../../server/ocrEngine.ts';

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse,
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendServerlessJson(res, 405, { error: 'Metode HTTP tidak didukung. Gunakan POST.' });
    return;
  }

  try {
    const body = await readServerlessJsonBody(req);
    const out = await processEssayGradeRequest(body);
    sendServerlessJson(res, out.status, out.body);
  } catch (err: unknown) {
    const msg = formatServerErrorMessage(err, 'Payload penilaian essay tidak dapat dibaca.');
    sendServerlessJson(res, 400, { error: msg });
  }
}

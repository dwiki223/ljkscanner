import {
  isServerGeminiConfigured,
  sendServerlessJson,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../server/ocrEngine.ts';

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse,
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  sendServerlessJson(res, 200, {
    ok: true,
    runtime: process.env.VERCEL ? 'vercel' : 'node',
    aiConfigured: isServerGeminiConfigured(),
  });
}

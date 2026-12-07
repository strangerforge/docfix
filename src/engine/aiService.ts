import { BoundingBox, OcrLanguage, TextRegion } from '../types';
import { loadImage } from './filters';

interface GeminiModelEntry {
  name?: string;
  supportedGenerationMethods?: string[];
}

interface DiscoveredModels {
  visionModels: string[];
  imageEditModels: string[];
  fetchedAt: number;
}

const discoveredCache = new Map<string, DiscoveredModels>();
const workingVisionModelCache = new Map<string, string>();
const workingImageModelCache = new Map<string, string>();

const FALLBACK_VISION_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-flash-latest',
  'gemini-2.0-flash'
];

const FALLBACK_IMAGE_MODELS = [
  'gemini-2.5-flash-image-preview',
  'gemini-2.5-flash-image',
  'gemini-2.0-flash-exp-image-generation'
];

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = 30000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Yapay zeka servisi zaman aşımına uğradı. İnternet bağlantınızı kontrol edin.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    return { mimeType: 'image/png', base64: dataUrl };
  }
  return { mimeType: match[1], base64: match[2] };
}

function parseVersionNumber(modelId: string): number {
  const m = modelId.match(/gemini-(\d+)(?:\.(\d+))?/i);
  if (!m) return 0;
  return Number(m[1]) * 100 + Number(m[2] || 0);
}

function scoreVisionModel(id: string): number {
  const low = id.toLowerCase();
  // Exclude models that are not standard text/vision generateContent models
  if (
    low.includes('embedding') ||
    low.includes('imagen') ||
    low.includes('veo') ||
    low.includes('tts') ||
    low.includes('audio') ||
    low.includes('live') ||
    low.includes('robotics') ||
    low.includes('computer-use') ||
    low.includes('image-generation') ||
    low.includes('-image') ||
    low.includes('aqa') ||
    low.includes('bisect')
  ) {
    return -1000;
  }
  if (!low.startsWith('gemini-')) return -500;
  if (low === 'gemini-flash-latest') return 9500;
  if (low === 'gemini-flash-lite-latest') return 9200;

  let score = parseVersionNumber(low) * 10;
  if (low.includes('flash')) score += 400;
  if (low.includes('lite')) score -= 40;
  if (low.includes('pro')) score += 200;
  if (low.includes('exp') || low.includes('preview')) score -= 30;
  // Deprioritize older 1.x / 2.0 generations
  if (parseVersionNumber(low) <= 200) score -= 500;
  return score;
}

function scoreImageEditModel(id: string): number {
  const low = id.toLowerCase();
  if (!low.startsWith('gemini-') || !low.includes('image')) return -1000;
  let score = parseVersionNumber(low) * 10;
  if (low.includes('flash')) score += 250;
  if (low.includes('pro')) score += 150;
  if (low.includes('exp')) score -= 100;
  return score;
}

function uniqueStrings(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = item.replace(/^models\//, '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/**
 * Queries Google's ListModels endpoint for the user's API key so DocFix
 * automatically selects active, currently-supported Gemini models even as
 * Google retires older model versions.
 */
async function discoverAvailableModels(apiKey: string): Promise<DiscoveredModels> {
  const key = apiKey.trim();
  const cached = discoveredCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
    return cached;
  }

  let discoveredVision: string[] = [];
  let discoveredImage: string[] = [];

  try {
    const res = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
      { headers: { 'x-goog-api-key': key } },
      15000
    );

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new Error(
        'API anahtarı geçersiz veya yetkisiz görünüyor. Google AI Studio üzerinden aldığınız anahtarı kontrol edin.'
      );
    }

    if (res.ok) {
      const json = (await res.json()) as { models?: GeminiModelEntry[] };
      const usable = (json.models ?? [])
        .filter((m) =>
          (m.supportedGenerationMethods ?? []).includes('generateContent')
        )
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter(Boolean);

      discoveredVision = usable
        .filter((id) => scoreVisionModel(id) > 0)
        .sort((a, b) => scoreVisionModel(b) - scoreVisionModel(a));

      discoveredImage = usable
        .filter((id) => scoreImageEditModel(id) > 0)
        .sort((a, b) => scoreImageEditModel(b) - scoreImageEditModel(a));
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('API anahtarı geçersiz')) {
      throw err;
    }
    // Network/CORS hiccup during ListModels: fall through cleanly to curated fallbacks
  }

  const result: DiscoveredModels = {
    visionModels: uniqueStrings([
      ...(workingVisionModelCache.has(key) ? [workingVisionModelCache.get(key)!] : []),
      ...discoveredVision,
      ...FALLBACK_VISION_MODELS
    ]),
    imageEditModels: uniqueStrings([
      ...(workingImageModelCache.has(key) ? [workingImageModelCache.get(key)!] : []),
      ...discoveredImage,
      ...FALLBACK_IMAGE_MODELS
    ]),
    fetchedAt: Date.now()
  };

  discoveredCache.set(key, result);
  return result;
}

/**
 * Tests the user's Gemini API key and returns the active vision model name
 * (used by the "Bağlantıyı Test Et" button in Settings).
 */
export async function testGeminiConnection(
  apiKey: string
): Promise<{ ok: boolean; message: string; model?: string }> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, message: 'Lütfen önce API anahtarını yapıştırın.' };
  }
  if (!navigator.onLine) {
    return { ok: false, message: 'İnternet bağlantısı yok.' };
  }

  discoveredCache.delete(key);
  workingVisionModelCache.delete(key);

  try {
    const models = await discoverAvailableModels(key);
    let lastErr = '';
    for (const model of models.visionModels.slice(0, 6)) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Reply with OK' }] }],
            generationConfig: { maxOutputTokens: 8 }
          })
        },
        15000
      );
      if (res.ok) {
        workingVisionModelCache.set(key, model);
        return {
          ok: true,
          model,
          message: `Bağlantı başarılı! Kullanılan güncel model: ${model}`
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          message: 'API anahtarı geçersiz veya yetkisiz. Lütfen anahtarınızı kontrol edin.'
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          message:
            'API anahtarı doğru ancak anlık kullanım kotası dolu. Biraz bekleyip tekrar deneyin.'
        };
      }
      lastErr = `${model} (${res.status})`;
    }
    return {
      ok: false,
      message: `Uygun bir Gemini modeline ulaşılamadı (${lastErr}).`
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error ? err.message : 'Bağlantı testi sırasında hata oluştu.'
    };
  }
}

/**
 * Optional Internet High-Quality AI Mode (Google Gemini Vision) for detecting
 * Turkish and English text on tilted, shadowed, or intricately patterned documents.
 * Automatically discovers active models and retries if an older model returns 404.
 */
export async function runAiOcr(
  imageDataUrl: string,
  lang: OcrLanguage,
  apiKey: string
): Promise<TextRegion[]> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error(
      'Yapay zeka modu için Ayarlar bölümünden Gemini API anahtarını girmelisiniz.'
    );
  }
  if (!navigator.onLine) {
    throw new Error(
      'İnternet bağlantısı yok. Cihaz (Çevrimdışı) moduna geçebilirsiniz.'
    );
  }

  const img = await loadImage(imageDataUrl);
  const { mimeType, base64 } = stripDataUrlPrefix(imageDataUrl);

  const langDesc =
    lang === 'tur'
      ? 'Turkish'
      : lang === 'eng'
      ? 'English'
      : 'Turkish and English';

  const prompt = `Detect all readable ${langDesc} text segments in this photographed document image.
Split separate form fields or columns into separate items so each editable value can be clicked independently.
Return ONLY valid JSON array (no markdown fences) where each item has:
- "text": exact text preserving Turkish characters (ç, ğ, ı, İ, ö, ş, ü)
- "box_2d": [ymin, xmin, ymax, xmax] normalized from 0 to 1000.`;

  const { visionModels } = await discoverAvailableModels(key);
  let payload: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null = null;
  let lastStatus = 0;
  let lastBody = '';

  for (const model of visionModels.slice(0, 8)) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inlineData: { mimeType, data: base64 } }
              ]
            }
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json'
          }
        })
      },
      35000
    );

    if (response.ok) {
      workingVisionModelCache.set(key, model);
      payload = await response.json();
      break;
    }

    lastStatus = response.status;
    lastBody = await response.text().catch(() => '');

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        'API anahtarı geçersiz veya yetkisiz. Ayarlar bölümünden anahtarınızı kontrol edin.'
      );
    }
    if (response.status === 429) {
      throw new Error(
        'Yapay zeka kullanım kotası geçici olarak doldu. Kısa süre bekleyebilir veya ücretsiz Cihaz (Çevrimdışı) moduna geçebilirsiniz.'
      );
    }
    // On 404 (retired/unavailable model) or 400 (unsupported feature on this model), try next candidate!
    if (response.status === 404 || response.status === 400) {
      continue;
    }
  }

  if (!payload) {
    throw new Error(
      `Yapay zeka servisi yanıt vermedi (${lastStatus}). Ayarlar'dan "Bağlantıyı Test Et" ile anahtarınızı kontrol edin. ${lastBody.slice(0, 120)}`
    );
  }

  const rawText: string =
    payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? '[]';

  let parsed: Array<{ text?: string; box_2d?: [number, number, number, number] }> = [];
  try {
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('Yapay zeka çıktısı okunamadı. Lütfen tekrar deneyin.');
  }

  const regions: TextRegion[] = [];
  let seq = 0;

  for (const item of parsed) {
    if (!item.text || !Array.isArray(item.box_2d) || item.box_2d.length !== 4) continue;
    const [ymin, xmin, ymax, xmax] = item.box_2d;
    const x = Math.max(0, Math.round((xmin / 1000) * img.naturalWidth));
    const y = Math.max(0, Math.round((ymin / 1000) * img.naturalHeight));
    const x2 = Math.min(img.naturalWidth, Math.round((xmax / 1000) * img.naturalWidth));
    const y2 = Math.min(img.naturalHeight, Math.round((ymax / 1000) * img.naturalHeight));
    const w = x2 - x;
    const h = y2 - y;
    if (w < 6 || h < 6) continue;

    regions.push({
      id: `ai-${++seq}-${Date.now()}`,
      text: item.text.trim(),
      bbox: { x, y, width: w, height: h },
      confidence: 98,
      source: 'ai'
    });
  }

  return regions;
}

/**
 * Optional Internet AI Mode: sends ONLY a cropped context window around the
 * target region to an active Gemini Image Editing model to reconstruct intricate
 * patterned backgrounds seamlessly, then composites the result back onto the canvas.
 * Automatically discovers active image models and gracefully returns false (falling
 * back to our high-precision local engine) if the user's tier lacks image-edit access.
 */
export async function runAiPatchEdit(
  ctx: CanvasRenderingContext2D,
  bbox: BoundingBox,
  action: 'delete' | 'replace',
  oldText: string,
  newText: string,
  apiKey: string
): Promise<boolean> {
  const key = apiKey.trim();
  if (!key || !navigator.onLine) return false;

  const canvasW = ctx.canvas.width;
  const canvasH = ctx.canvas.height;

  const padX = Math.max(48, Math.round(bbox.width * 0.6));
  const padY = Math.max(48, Math.round(bbox.height * 1.4));
  const sx = Math.max(0, Math.floor(bbox.x - padX));
  const sy = Math.max(0, Math.floor(bbox.y - padY));
  const sw = Math.min(canvasW - sx, Math.ceil(bbox.width + padX * 2));
  const sh = Math.min(canvasH - sy, Math.ceil(bbox.height + padY * 2));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) return false;
  cropCtx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, sw, sh);

  const cropDataUrl = cropCanvas.toDataURL('image/png');
  const { mimeType, base64 } = stripDataUrlPrefix(cropDataUrl);

  const instruction =
    action === 'delete'
      ? `Remove ONLY the text "${oldText}" in the center of this cropped document image and naturally reconstruct the exact patterned background texture, fine lines, and lighting behind it. Do not alter anything else outside the removed text.`
      : `Replace ONLY the text "${oldText}" in the center of this cropped document image with "${newText}". Match the exact existing font style, character size, weight, condensed width, letter spacing, ink color, slight paper softness, and preserve the exact patterned background lines and texture behind it. Do not alter anything else.`;

  try {
    const { imageEditModels } = await discoverAvailableModels(key);

    for (const model of imageEditModels.slice(0, 4)) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;

      const response = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: instruction },
                  { inlineData: { mimeType, data: base64 } }
                ]
              }
            ],
            generationConfig: {
              responseModalities: ['IMAGE', 'TEXT']
            }
          })
        },
        40000
      );

      if (!response.ok) {
        if (response.status === 404 || response.status === 400) continue;
        return false;
      }

      const payload = await response.json();
      const parts = payload?.candidates?.[0]?.content?.parts ?? [];
      const imgPart = parts.find(
        (p: { inlineData?: { data?: string; mimeType?: string } }) =>
          p.inlineData?.data
      );
      if (!imgPart?.inlineData?.data) continue;

      workingImageModelCache.set(key, model);

      const resultUrl = `data:${imgPart.inlineData.mimeType || 'image/png'};base64,${imgPart.inlineData.data}`;
      const resultImg = await loadImage(resultUrl);

      const temp = document.createElement('canvas');
      temp.width = sw;
      temp.height = sh;
      const tCtx = temp.getContext('2d');
      if (!tCtx) return false;
      tCtx.drawImage(resultImg, 0, 0, sw, sh);

      const innerPad = 6;
      const ix = Math.max(0, Math.floor(bbox.x - sx - innerPad));
      const iy = Math.max(0, Math.floor(bbox.y - sy - innerPad));
      const iw = Math.min(sw - ix, Math.ceil(bbox.width + innerPad * 2));
      const ih = Math.min(sh - iy, Math.ceil(bbox.height + innerPad * 2));

      // Feather 5px along patch perimeter so AI replacement blends invisibly into paper
      const dstData = ctx.getImageData(sx + ix, sy + iy, iw, ih);
      const srcData = tCtx.getImageData(ix, iy, iw, ih);
      const feather = Math.min(5, Math.floor(Math.min(iw, ih) / 4));
      for (let y = 0; y < ih; y++) {
        const dy = Math.min(y, ih - 1 - y);
        for (let x = 0; x < iw; x++) {
          const dx = Math.min(x, iw - 1 - x);
          const edgeDist = Math.min(dx, dy);
          const alpha = feather > 0 && edgeDist < feather ? (edgeDist + 1) / (feather + 1) : 1;
          const p = (y * iw + x) * 4;
          dstData.data[p] = Math.round(srcData.data[p] * alpha + dstData.data[p] * (1 - alpha));
          dstData.data[p + 1] = Math.round(srcData.data[p + 1] * alpha + dstData.data[p + 1] * (1 - alpha));
          dstData.data[p + 2] = Math.round(srcData.data[p + 2] * alpha + dstData.data[p + 2] * (1 - alpha));
        }
      }
      ctx.putImageData(dstData, sx + ix, sy + iy);
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

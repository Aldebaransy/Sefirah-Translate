// Gemini generateContent istemcisi: eşzamanlılık sınırı, günlük sınır, kontrollü yeniden deneme.
import { MODELS, addTokens, getKey, reserveRequest } from './store.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MAX_PARALLEL = 3;
const MAX_ATTEMPTS = 4;
const TIMEOUT = 120000;
const MAX_WAIT = 60000;

export class ApiError extends Error {
  // fatal: kuyruk durmalı (anahtar, kota, günlük sınır). Değilse yalnızca bu parça başarısızdır.
  constructor(code, message, fatal = false) {
    super(message);
    this.code = code;
    this.fatal = fatal;
  }
}

let active = 0;
const waiting = [];
let beat = null;
async function acquire() {
  if (active >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
  else active++;
  // Chrome, boşta kalan hizmet çalışanını 30 sn'de kapatır; istek sürerken uyanık tut.
  beat ??= setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
}
function release() {
  const next = waiting.shift();
  if (next) next();
  else if (--active === 0) { clearInterval(beat); beat = null; }
}

const sleep = (ms, signal) =>
  new Promise((res, rej) => {
    const stop = () => { clearTimeout(t); rej(new ApiError('cancelled', 'Durduruldu')); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); res(); }, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });

function retryAfter(res, body, attempt) {
  const info = body?.error?.details?.find((d) => String(d['@type']).endsWith('RetryInfo'));
  const fromBody = parseFloat(info?.retryDelay) * 1000;
  const fromHeader = parseFloat(res?.headers.get('retry-after')) * 1000;
  const asked = fromBody || fromHeader || 0;
  return Math.max(asked, 1500 * 2 ** attempt) + Math.random() * 500;
}

const isDailyQuota = (body) =>
  !!body?.error?.details?.some((d) => d.violations?.some((v) => /PerDay/i.test(`${v.quotaId} ${v.quotaMetric}`)));

// parts: generateContent içerik parçaları. JSON olarak çözülmüş yanıtı döndürür.
export async function generate({ model, system, parts, schema, signal }) {
  const key = await getKey();
  if (!key) throw new ApiError('nokey', 'Önce Gemini API anahtarını gir.', true);
  await acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new ApiError('cancelled', 'Durduruldu');
      if (!(await reserveRequest())) {
        throw new ApiError('limit', 'Belirlediğin günlük istek sınırı doldu.', true);
      }
      const last = attempt >= MAX_ATTEMPTS - 1;
      let res, body;
      try {
        res = await fetch(`${ENDPOINT}${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          credentials: 'omit',
          signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: schema,
              maxOutputTokens: 16384,
              thinkingConfig: { thinkingLevel: MODELS[model].thinking },
            },
          }),
        });
        body = await res.json().catch(() => null);
      } catch {
        if (signal?.aborted) throw new ApiError('cancelled', 'Durduruldu');
        if (last) throw new ApiError('network', 'Gemini\'ye ulaşılamadı. İnternet bağlantını denetle.', true);
        await sleep(retryAfter(null, null, attempt), signal);
        continue;
      }

      if (res.ok) {
        await addTokens(model, body?.usageMetadata);
        return parse(body);
      }
      if (res.status === 400 && /API key/i.test(body?.error?.message || '')) {
        throw new ApiError('badkey', 'API anahtarı geçersiz.', true);
      }
      if (res.status === 401 || res.status === 403) {
        throw new ApiError('badkey', 'API anahtarı reddedildi. Anahtarı ve iznini denetle.', true);
      }
      if (res.status === 404) throw new ApiError('model', 'Seçili Gemini modeli bulunamadı. Ayarlardan diğerini seç.', true);
      if (res.status === 429) {
        const wait = retryAfter(res, body, attempt);
        if (isDailyQuota(body)) throw new ApiError('quota', 'Gemini günlük kotan doldu.', true);
        if (last || wait > MAX_WAIT) throw new ApiError('quota', 'Gemini istek kotası doldu. Biraz sonra yeniden başlat.', true);
        await sleep(wait, signal);
        continue;
      }
      if (res.status >= 500) {
        if (last) throw new ApiError('server', 'Gemini şu an yoğun. Biraz sonra yeniden başlat.', true);
        await sleep(retryAfter(res, body, attempt), signal);
        continue;
      }
      throw new ApiError('request', `Gemini isteği kabul etmedi (HTTP ${res.status}).`, true);
    }
  } finally {
    release();
  }
}

function parse(body) {
  const cand = body?.candidates?.[0];
  if (body?.promptFeedback?.blockReason || !cand) throw new ApiError('blocked', 'Gemini bu görseli çevirmeyi reddetti.');
  const text = (cand.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  if (cand.finishReason && cand.finishReason !== 'STOP') {
    throw new ApiError(cand.finishReason === 'MAX_TOKENS' ? 'truncated' : 'blocked', 'Gemini yanıtı tamamlamadı.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('badjson', 'Gemini yanıtı okunamadı.');
  }
}

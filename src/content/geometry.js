// Saf geometri ve metin yardımcıları (DOM yok; Node testlerinde de çalışır).
(() => {
  const W = (globalThis.WTC ??= {});

  // Gemini kutusu [ymin,xmin,ymax,xmax] 0-1000 → piksel {x0,y0,x1,y1}
  function toPixels(box, w, h) {
    let [y0, x0, y1, x1] = box;
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (x0 > x1) [x0, x1] = [x1, x0];
    const c = (v, m) => Math.min(m, Math.max(0, v));
    return { x0: c((x0 * w) / 1000, w), y0: c((y0 * h) / 1000, h), x1: c((x1 * w) / 1000, w), y1: c((y1 * h) / 1000, h) };
  }

  const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

  // Kesişim / küçük kutunun alanı: iç içe kutularda da 1'e yaklaşır.
  function overlap(a, b) {
    const i = area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
    const m = Math.min(area(a), area(b));
    return m > 0 ? i / m : 0;
  }

  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  /* İki blok aynı yazı mı? Örtüşen parçalardan gelen tekrarları bulur. Büyük bir yazının kutusuna
     düşen kısa bir efekt aynı yazı değildir: metin benzemiyorsa kutular da birbirine yakın olmalı. */
  function sameBlock(a, b) {
    const o = overlap(a.box, b.box);
    if (o <= 0.15) return false;
    const [p, q] = [norm(a.original), norm(b.original)];
    if (p && q && (p.includes(q) || q.includes(p))) return true;
    const [m, n] = [area(a.box), area(b.box)];
    return o > 0.6 && Math.min(m, n) / Math.max(m, n) > 0.5;
  }
  const sameText = (a, b) => norm(a.original) === norm(b.original) && overlap(a.box, b.box) > 0.15;
  // Model metni çevirmeden aynen mi döndürdü? Kısa ünlem ve özel adlar aynı kalabilir.
  const isEcho = (en, tr) => en.trim().split(/\s+/).length >= 3 && norm(en).length >= 10 && norm(en) === norm(tr);

  /* Görseli dikey çekirdek parçalara böler. Her parça, sınıra denk gelen yazı
     bütün görünsün diye komşu alandan ctx kadar fazlasını içerir. */
  function planChunks(w, h, { maxRatio = 1.9, ctx = 0.35, hasPrev = false, hasNext = false } = {}) {
    const n = Math.max(1, Math.ceil(h / (w * maxRatio)));
    const step = h / n;
    const pad = Math.round(w * ctx);
    return Array.from({ length: n }, (_, i) => {
      const core0 = Math.round(i * step);
      const core1 = Math.round((i + 1) * step);
      return {
        core0, core1,
        y0: i > 0 ? Math.max(0, core0 - pad) : hasPrev ? -pad : 0,
        y1: i < n - 1 ? Math.min(h, core1 + pad) : hasNext ? h + pad : h,
      };
    });
  }

  const VOWEL = /[aeıiİoöuüâîûə]/i;
  // Türkçe ve Azerbaycanca heceleme: her hecede bir ünlü; ünlüden önceki tek ünsüz sonraki heceye geçer.
  function syllables(word) {
    const ch = [...word];
    const v = ch.map((c, i) => (VOWEL.test(c) ? i : -1)).filter((i) => i >= 0);
    const cuts = v.slice(1).map((i, k) => (i - v[k] > 1 ? i - 1 : i));
    const out = [];
    let s = 0;
    for (const c of [...cuts, ch.length]) { out.push(ch.slice(s, c).join('')); s = c; }
    return out.filter(Boolean);
  }

  // Çince ve Japonca sözcük arası boşluksuzdur: her harften sonra bölünebilir, ama kapanış
  // işareti ve küçük kana satır başına, açılış işareti satır sonuna düşmez.
  const CJK = /[「『（〈《【“‘(\[]*(?:[A-Za-z0-9À-ɏ]+|.)[、。，．・：；！？!?…‥ー〜～」』）〉》】”’)\],.:;—々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ]*/gsu;
  const characters = (word) => word.match(CJK) || [];
  // Aynı metnin sözcükleri: sınır, hem sözcük hem de yukarıdaki kurala göre bölünebilen yerdedir.
  function cjkWords(text, lang) {
    const ends = new Set([...new Intl.Segmenter(lang, { granularity: 'word' }).segment(text)].map((s) => s.index + s.segment.length));
    const out = [];
    let word = '', at = 0;
    for (const c of characters(text)) {
      word += c; at += c.length;
      if (ends.has(at)) { out.push(word); word = ''; }
    }
    return word ? [...out, word] : out;
  }

  /* Dilin yerleşim kuralları. split: sığmayan sözcük nasıl bölünür (hyphen: hece ve tire,
     char: tiresiz, her harfte). words: boşluksuz yazıda sözcükleri ayırmak için dil kodu. font: harfleri
     sıradan yazı tiplerinde eksik olan diller için yazı tipi; serif: aynı dilde tırnaklı yazı için. */
  const LANG_RULES = {
    tr: { split: 'hyphen' },
    az: { split: 'hyphen' },
    ja: { split: 'char', words: 'ja', font: '"Yu Gothic UI", Meiryo, "Hiragino Sans", "Noto Sans JP", sans-serif', serif: '"Yu Mincho", "MS Mincho", "Hiragino Mincho ProN", "Noto Serif JP", "Yu Gothic UI", serif' },
    zh: { split: 'char', words: 'zh', font: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif', serif: 'SimSun, "Songti SC", "Noto Serif SC", serif' },
    ko: { split: 'char', font: '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif', serif: 'Batang, AppleMyungjo, "Noto Serif KR", "Malgun Gothic", serif' },
    ar: { rtl: true, font: '"Segoe UI", "Noto Sans Arabic", Tahoma, sans-serif', serif: '"Times New Roman", "Noto Naskh Arabic", serif' },
    vi: { font: '"Segoe UI", "Noto Sans", Arial, sans-serif', serif: 'Cambria, "Times New Roman", "Noto Serif", serif' },
  };
  // Özgün yazı tümü büyük harfse çeviri de öyle olur. Özgün metinde de geçen
  // adlar (çeviride baş harfi büyük olanlar) İngilizce kuralıyla büyür: Lily → LILY, LİLY değil.
  function matchCase(original, translation, lang) {
    const caps = original.match(/\p{L}/gu) || [];
    if (caps.length < 2 || /\p{Ll}/u.test(original) || !/\p{Ll}/u.test(translation)) return translation;
    const same = new Set((original.match(/[\p{L}\p{N}]+/gu) || []).map((w) => w.toLowerCase()));
    return translation.replace(/[\p{L}\p{N}]+/gu, (w) => (/^\p{Lu}/u.test(w) && same.has(w.toLowerCase()) ? w.toUpperCase() : w.toLocaleUpperCase(lang)));
  }
  const langRules = (lang) => LANG_RULES[lang] || {};

  Object.assign(W, { toPixels, overlap, sameBlock, sameText, isEcho, planChunks, syllables, characters, cjkWords, langRules, matchCase });
})();

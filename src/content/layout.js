/* Çeviriyi, satır satır ölçülmüş boş alana sığan en büyük puntoyla yerleştirir.
   Alan balonun biçimini izlediği için oval balonda üst ve alt satırlar kısalır. */
(() => {
  const W = (globalThis.WTC ??= {});
  const LINE = 1.2;

  function widthFor(area, y0, y1) {
    let m = Infinity;
    const a = Math.max(0, Math.floor(y0 - area.top)), b = Math.min(area.half.length - 1, Math.ceil(y1 - area.top) - 1);
    for (let i = a; i <= b; i++) if (area.half[i] < m) m = area.half[i];
    return m === Infinity ? 0 : m * 2;
  }

  // units: [{t, w, glue, bare}] glue=true ise önceki parçaya boşluksuz (hece) bağlanır; bare ise tire konmaz.
  function flow(units, widths, size, m) {
    const lines = [];
    let i = 0;
    for (const max of widths) {
      let text = '', w = 0;
      while (i < units.length) {
        const u = units[i];
        const lead = text && !u.glue ? m.space : 0;
        const next = units[i + 1];
        const hy = next?.glue && !next.bare ? m.hyphen : 0;
        if ((w + lead + u.w + hy) * size > max && !(next?.glue && fitsWhole(units, i, w + lead, size, max))) break;
        text += (lead ? ' ' : '') + u.t;
        w += lead + u.w;
        i++;
      }
      if (!text) return null;
      if (units[i]?.glue && !units[i].bare) { text += '-'; w += m.hyphen; }
      lines.push({ text, w: w * size });
      if (i === units.length) return lines;
    }
    return null;
  }
  // Kalan heceler de aynı satıra sığıyorsa tire payı gerekmez.
  function fitsWhole(units, i, w, size, max) {
    for (let k = i; k < units.length && (k === i || units[k].glue); k++) w += units[k].w;
    return w * size <= max;
  }

  function attempt(units, area, size, m) {
    const lh = size * LINE;
    const room = area.y1 - area.y0;
    // Son satırın altındaki boşluk harf taşımaz; satır aralığı kadar pay bırakılabilir.
    const maxN = Math.min(units.length, Math.floor((room + lh * 0.25) / lh));
    for (let n = 1; n <= maxN; n++) {
      const h = n * lh;
      const y0 = Math.min(Math.max(area.cy - h / 2, area.y0 - lh * 0.12), area.y1 + lh * 0.13 - h);
      const widths = Array.from({ length: n }, (_, k) =>
        widthFor(area, Math.max(area.y0, y0 + k * lh + lh * 0.1), Math.min(area.y1, y0 + (k + 1) * lh - lh * 0.1)));
      let best = flow(units, widths, size, m);
      if (!best) continue;
      if (best.length < n) continue;
      // Satırları dengele: aynı satır sayısını koruyan en dar genişlik.
      let lo = 0.4, hi = 1;
      for (let k = 0; k < 7; k++) {
        const mid = (lo + hi) / 2;
        const cap = Math.max(...widths) * mid;
        const r = flow(units, widths.map((v) => Math.min(v, cap)), size, m);
        if (r) { best = r; hi = mid; } else lo = mid;
      }
      return {
        size,
        lines: best.map((l, k) => ({ text: l.text, w: l.w, x: area.cx, y: y0 + k * lh + lh / 2 + (m.cap * size) / 2 })),
      };
    }
    return null;
  }

  // m: 1px puntoya göre ölçüler {width(text), space, hyphen, cap}
  function fitText(text, area, { max, min, soft }, m, rules = { split: 'hyphen' }) {
    const words = text.split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const bare = rules.split === 'char';
    const cut = (w) => (bare ? W.characters(w) : rules.split === 'hyphen' && [...w].length > 5 ? W.syllables(w) : rules.split === 'any' ? w.match(/.{1,4}/gsu) : [w]);
    const split = words.flatMap((w) => cut(w).map((t, i) => ({ t, w: m.width(t), glue: i > 0, bare })));
    const whole = words.flatMap((w) => (rules.words ? W.cjkWords(w, rules.words) : [w]).map((t, i) => ({ t, w: m.width(t), glue: i > 0, bare })));
    for (let s = max; s >= soft; s *= 0.96) { const r = attempt(whole, area, s, m); if (r) return r; }
    for (let s = soft; s >= min; s *= 0.96) {
      const r = attempt(whole, area, s, m) || attempt(split, area, s, m);
      if (r) return r;
    }
    return null;
  }

  Object.assign(W, { fitText });
})();

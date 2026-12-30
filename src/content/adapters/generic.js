/* Tanınmayan siteler için genel uyarlayıcı. Yeni bir site eklemek için
   webtoons.js'i örnek al, dosyayı popup.js'teki FILES listesinde bundan önceye koy. */
(() => {
  const W = (globalThis.WTC ??= {});
  const big = (el) => {
    const r = el.getBoundingClientRect();
    return el.complete && el.naturalWidth >= 400 && el.naturalHeight >= 300 && r.width >= 280 && r.height >= 200;
  };
  function strip() {
    // En çok büyük görseli barındıran sütun okuyucudur.
    const cols = new Map();
    for (const el of document.images) {
      if (!big(el)) continue;
      const r = el.getBoundingClientRect();
      const k = Math.round((r.left + r.width / 2) / 40);
      if (!cols.has(k)) cols.set(k, []);
      cols.get(k).push(el);
    }
    return [...cols.values()].sort((a, b) => b.length - a.length)[0] || [];
  }
  function common(els) {
    let p = els[0]?.parentElement;
    while (p && !els.every((e) => p.contains(e))) p = p.parentElement;
    return p;
  }
  (W.adapters ??= []).push({
    id: 'generic',
    matches: () => strip().length > 0,
    container: () => common(strip()) || document.body,
    images: () => strip().map((el) => ({ el, url: el.currentSrc || el.src })),
    chapter: () => location.pathname + location.search,
    series: () => '',
    textRoots: () => [document.querySelector('main, article, [role=main]') || document.body],
    textSkip: 'nav, header, footer, aside',
  });
})();

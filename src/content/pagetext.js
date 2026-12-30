// Görünür HTML metinlerini yerinde çevirir. Form, menü ve hesap alanlarına dokunmaz.
(() => {
  const W = (globalThis.WTC ??= {});
  const SKIP = 'script, style, noscript, textarea, input, select, option, code, pre, svg, canvas, iframe, form, [contenteditable=""], [contenteditable=true], [translate=no], .notranslate, [data-webtoon-cevirmen], [class*="login" i], [class*="account" i], [class*="profile" i], [class*="nick" i], [class*="user" i]';

  class PageText {
    constructor(adapter) {
      this.adapter = adapter;
      this.nodes = new Map(); // metin düğümü -> {orig, tr}
      this.shown = true;
    }

    collect(limit = 40) {
      const out = [];
      const vh = innerHeight;
      let chars = 0;
      const skip = `${SKIP}, ${this.adapter.textSkip}`;
      for (const root of this.adapter.textRoots()) {
        const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
          acceptNode: (n) => (n.nodeType === 1 ? (n.matches(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
        });
        for (let n; (n = it.nextNode());) {
          const known = this.nodes.get(n);
          if (known && (n.nodeValue === known.tr || n.nodeValue === known.orig)) continue;
          const t = n.nodeValue.trim();
          if (t.length < 2 || t.length > 1500 || !/[A-Za-z]{2}/.test(t)) continue;
          const p = n.parentElement;
          const r = p.getBoundingClientRect();
          if (!r.width || r.bottom < 0 || r.top > vh || !p.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          if (out.length >= limit || chars + t.length > 4000) return out;
          chars += t.length;
          out.push(n);
        }
      }
      return out;
    }

    async run(ask) {
      const nodes = this.collect();
      if (!nodes.length) return;
      const orig = nodes.map((n) => n.nodeValue);
      const res = await ask(orig.map((t) => t.trim()));
      nodes.forEach((n, i) => {
        if (n.nodeValue !== orig[i]) return; // bu arada sayfa değiştirdi
        const t = res[i] ? orig[i].replace(orig[i].trim(), () => res[i]) : orig[i];
        this.nodes.set(n, { orig: orig[i], tr: t });
        if (this.shown) n.nodeValue = t;
      });
    }

    show(on) {
      this.shown = on;
      for (const [n, v] of this.nodes) {
        if (!n.isConnected) { this.nodes.delete(n); continue; }
        if (n.nodeValue === (on ? v.orig : v.tr)) n.nodeValue = on ? v.tr : v.orig;
      }
    }
  }
  W.PageText = PageText;
})();

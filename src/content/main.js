// Orkestratör: hangi parçanın ne zaman çevrileceğine karar verir. Sayfayı kaydırmaz, yenilemez.
(() => {
  const W = (globalThis.WTC ??= {});
  if (W.alive?.()) return;
  W.alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };

  const NEAR = 4;            // çevrilmemiş parça bu kadar ekran yaklaşınca sıradaki istek gider
  const AHEAD = 7;         // isteği doldurmak için en çok bu kadar ekran ileriye bakılır
  const MAX_JOBS = 3;
  const PER_REQUEST = 3;     // bir istekte en çok kaç parça
  const LOW = 0.35;           // bunun altındaki güvende orijinal korunur
  const SEND_WIDTH = 1200;

  const S = {
    phase: 'idle',           // idle | running | stopped | error
    original: false, message: '', cfg: null,
    adapter: null, layer: null, text: null, chapter: '',
    lang: '',                // sayfanın çevrildiği dil; ayar değişse de istekler bununla gider
    chunks: new Map(),       // img -> {w, h, list:[chunk]}
    picked: null,            // otomatik kapalıyken başlatma anında görünen parçalar
    lines: new Map(), glossary: new Map(),
    jobs: 0, run: 0, textBusy: false,
    counts: { blocks: 0, low: 0, nofit: 0, failed: 0 },
  };

  async function call(type, data = {}) {
    const r = await chrome.runtime.sendMessage({ type, ...data });
    if (!r) throw Object.assign(new Error('Eklenti yanıt vermedi. Sayfayı yenileyip yeniden dene.'), { fatal: true });
    if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code, fatal: r.fatal });
    return r.data;
  }

  // ---- Görseller -----------------------------------------------------------
  const bitmaps = new Map(); // url -> Promise<ImageBitmap>; son kullanılan birkaçı tutulur
  function bitmap(url) {
    let p = bitmaps.get(url);
    if (!p) {
      p = fetch(url, { credentials: 'omit' })
        .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
        .then(createImageBitmap);
      p.catch(() => bitmaps.delete(url));
    } else bitmaps.delete(url);
    bitmaps.set(url, p);
    if (bitmaps.size > 8) {
      const [k, old] = bitmaps.entries().next().value;
      bitmaps.delete(k);
      old.then((b) => setTimeout(() => b.close(), 5000)).catch(() => {});
    }
    return p;
  }

  function sizeOf(it) {
    const el = it.el;
    if (el.complete && el.naturalWidth > 50 && (el.currentSrc || el.src) === it.url) return [el.naturalWidth, el.naturalHeight];
    const [w, h] = [parseFloat(el.getAttribute('width')), parseFloat(el.getAttribute('height'))];
    return w > 50 && h > 50 ? [Math.round(w), Math.round(h)] : null;
  }

  const touching = (a, b) => {
    if (!a || !b) return false;
    const [r, q] = [a.el.getBoundingClientRect(), b.el.getBoundingClientRect()];
    return Math.abs(q.top - r.bottom) <= 2 && Math.abs(q.left - r.left) <= 2 && Math.abs(q.width - r.width) <= 2;
  };

  function chunksOf(items, i) {
    const it = items[i];
    let e = S.chunks.get(it.el);
    if (e && e.url === it.url) return e;
    const size = sizeOf(it);
    if (!size) return null;
    const [prev, next] = [items[i - 1], items[i + 1]];
    const hasPrev = touching(prev, it) && !!sizeOf(prev), hasNext = touching(it, next) && !!sizeOf(next);
    e = { url: it.url, w: size[0], h: size[1] };
    e.list = W.planChunks(e.w, e.h, { hasPrev, hasNext }).map((c, k) => ({
      ...c, it, prev: hasPrev && k === 0 ? prev : null, next: hasNext && c.y1 > e.h ? next : null,
      entry: e, order: i + k / 100, state: 'new',
    }));
    S.chunks.set(it.el, e);
    return e;
  }

  // Parçayı komşu görsellerin kenarlarıyla birlikte tek tuvalde birleştirir.
  async function compose(c) {
    const { w, h } = c.entry;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = c.y1 - c.y0;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, canvas.height);
    const main = await bitmap(c.it.url);
    const put = (b, top, height) => g.drawImage(b, 0, top - c.y0, w, height);
    put(main, 0, h);
    for (const n of [c.prev, c.next]) {
      if (!n) continue;
      const b = await bitmap(n.url).catch(() => null);
      if (!b) continue;
      const bh = (b.height * w) / b.width;
      put(b, n === c.prev ? -bh : h, bh);
    }
    c.pixels = g.getImageData(0, 0, w, canvas.height);
    const d = await crypto.subtle.digest('SHA-256', c.pixels.data);
    c.hash = `${w}x${canvas.height}:` + Array.from(new Uint8Array(d), (v) => v.toString(16).padStart(2, '0')).join('');
    c.canvas = canvas;
  }

  async function encode(c) {
    let cv = c.canvas;
    if (cv.width > SEND_WIDTH) {
      const s = document.createElement('canvas');
      s.width = SEND_WIDTH; s.height = Math.round((cv.height * SEND_WIDTH) / cv.width);
      const g = s.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cv, 0, 0, s.width, s.height);
      cv = s;
    }
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9));
    const url = await new Promise((res, rej) => {
      const f = new FileReader();
      f.onload = () => res(f.result); f.onerror = () => rej(f.error);
      f.readAsDataURL(blob);
    });
    return { hash: c.hash, mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
  }

  // ---- Sonucu yerleştirme --------------------------------------------------
  function apply(c, res, finish = true) {
    const { w, h } = c.entry;
    const H = c.pixels.height;
    const all = res.blocks.map((b) => ({ ...b, box: W.toPixels(b.box, w, H), lines: b.original.split('\n').length }));
    const said = [];
    for (const b of all) {
      const mid = (b.box.y0 + b.box.y1) / 2 + c.y0;
      if (mid < c.core0 - 12 || mid >= c.core1 + 12) continue; // komşu parçanın işi
      if (!b.translation || b.confidence < LOW) { S.counts.low++; continue; }
      const a = W.analyze(c.pixels, b, all.filter((o) => o !== b).map((o) => o.box));
      if (!a) { S.counts.low++; continue; } // kutuda yazı yok: konum güvenilmez
      const up = (v) => ({ ...v, y0: v.y0 + c.y0, y1: v.y1 + c.y0 });
      const block = {
        ...b, ...a, box: up(a.box),
        patch: a.patch && { ...a.patch, y: a.patch.y + c.y0 },
        area: { ...up(a.area), cy: a.area.cy + c.y0, top: a.area.top + c.y0 },
      };
      if (S.layer.has(c.it.el, w, h, block)) continue;
      if (S.layer.add(c.it.el, w, h, block, S.cfg.fontScale)) S.counts.blocks++;
      else S.counts.nofit++;
      said.push({ en: b.original.replace(/\s+/g, ' '), tr: b.translation });
    }
    S.lines.set(c.order, [...(S.lines.get(c.order) || []), ...said]);
    for (const g of res.glossary || []) if (!S.glossary.has(g.source.toLowerCase())) S.glossary.set(g.source.toLowerCase(), g);
    if (finish) { c.state = 'done'; c.pixels = c.canvas = null; }
  }

  const context = (order) => ({
    series: S.adapter.series(),
    context: [...S.lines].filter(([o]) => o < order).sort((a, b) => a[0] - b[0]).flatMap(([, l]) => l).slice(-10),
    glossary: [...S.glossary.values()].slice(-60),
  });

  // ---- Kuyruk --------------------------------------------------------------
  function wanted() {
    const items = S.adapter.images();
    const vh = innerHeight;
    const end = vh * (1 + (S.cfg.auto ? AHEAD : 0));
    const out = [];
    items.forEach((it, i) => {
      const r = it.el.getBoundingClientRect();
      if (!r.width || r.bottom < (S.cfg.auto ? -vh : 0) || r.top > end) return;
      const e = chunksOf(items, i);
      if (!e) return;
      const k = r.height / e.h;
      for (const c of e.list) {
        const [t, b] = [r.top + c.core0 * k, r.top + c.core1 * k];
        if (b < (S.cfg.auto ? -vh : 0) || t > end || (S.picked && !S.picked.has(c))) continue;
        c.visible = t < vh && b > 0;
        c.near = t < vh * (1 + NEAR);
        out.push(c);
      }
    });
    return out;
  }

  const live = (run) => S.phase === 'running' && S.run === run;

  async function pump() {
    if (S.phase !== 'running' || S.original) return;
    if (!W.alive()) { S.phase = 'stopped'; return; }
    if (S.adapter.chapter() !== S.chapter) { stop(); return; }
    const run = S.run;

    while (S.jobs < MAX_JOBS && live(run) && !S.original) {
      const todo = wanted().filter((c) => c.state === 'new').sort((a,b) => Number(b.visible)-Number(a.visible) || a.order-b.order);
      if (!todo.some((c) => c.near)) break;
      // Görünen parçalar az parçalı, dolayısıyla hızlı istekle; ileridekiler toplu gider.
      const seen = todo.filter((c) => c.visible);
      const batch = seen.length ? seen.slice(0, 1) : todo.slice(0, PER_REQUEST);
      batch.forEach((c) => (c.state = 'busy'));
      S.jobs++;
      work(batch, run).finally(() => { S.jobs--; badge(); schedule(); });
    }
    if (!S.jobs && !wanted().some(c => c.state === 'new' && c.near)) pumpText(run);
    badge();
  }

  async function work(batch, run) {
    try {
      const ready = [];
      await Promise.all(batch.map(async (c) => {
        try {
          await compose(c);
          if (W.isBlank(c.pixels)) { c.state = 'done'; c.pixels = c.canvas = null; } else ready.push(c);
        } catch {
          fail(c, 'Bu sitenin görselleri okunamadı.');
        }
      }));
      if (!ready.length) return;
      ready.sort((a, b) => a.order - b.order);
      const hit = await call('cacheGet', { hashes: ready.map((c) => c.hash), lang: S.lang });
      const miss = [];
      const repairs = [];
      ready.forEach((c, i) => { if (S.run !== run) return; if (hit[i]) accept(c, hit[i], repairs); else miss.push(c); });
      if (!miss.length) { await repair(repairs, run); return; }
      if (!live(run)) { release(miss); return; }
      const items = await Promise.all(miss.map(encode));
      const res = await call('translateImages', { items, lang: S.lang, context: context(miss[0].order) });
      if (S.run !== run) return;
      miss.forEach((c, i) => (res[i]?.error || !res[i] ? fail(c, res[i]?.error || "Missing response") : accept(c, res[i], repairs)));
      await repair(repairs, run);
    } catch (e) {
      if (S.run !== run) return;
      release(batch);
      if (e.code === 'cancelled') return;
      halt(e);
    }
  }
  function accept(c,res,repairs) {
    const boxes = res.blocks.filter(b=>b.translation && b.confidence>=LOW).map(b=>W.toPixels(b.box,c.pixels.width,c.pixels.height));
    // Only pay for a second look when local evidence suggests an omission.
    const omitted = res.blocks.some(b=>!b.translation && b.confidence>=0.35) || W.missingText(c.pixels, boxes);
    apply(c,res,!omitted);
    if(omitted) repairs.push({c,res});
  }
  async function repair(entries,run) {
    if(!entries.length || !live(run)) {release(entries.map(e=>e.c));return;}
    try {
      const hashes=entries.map(e=>e.c.hash+':repair');
      const cached=await call('cacheGet',{hashes,lang:S.lang});
      for(let i=0;i<entries.length;i++){
        const {c,res}=entries[i];
        if(!live(run)) break;
        let result=cached[i];
        if(!result){
          const item=await encode(c);item.hash=hashes[i];
          result=(await call('translateImages',{items:[item],lang:S.lang,context:{...context(c.order),
            repair:res.blocks.map(b=>({box:b.box,original:b.original,translated:!!b.translation}))}}))[0];
        }
        if(!live(run))break;
        if(result&&!result.error) {
          const existing=res.blocks.filter(b=>b.translation&&b.confidence>=LOW);
          const unique=result.blocks.filter(b=>!existing.some(o=>W.sameBlock(
            {...o,box:W.toPixels(o.box,1000,1000)}, {...b,box:W.toPixels(b.box,1000,1000)})));
          apply(c,{...result,blocks:unique});
        } else {c.state='done';c.pixels=c.canvas=null;}
      }
    } catch(e){
      if(live(run)) {
        S.message='Atlanan bazı yazılar yeniden denetlenemedi.';
        if(e.fatal) halt(e);
      }
    } finally {
      for(const {c} of entries)if(c.state==='busy'&&S.run===run){c.state='done';c.pixels=c.canvas=null;}
    }
  }
  const release = (list) => list.forEach((c) => { if (c.state === 'busy') { c.state = 'new'; c.pixels = c.canvas = null; } });
  function fail(c, msg) { c.state = 'failed'; c.pixels = c.canvas = null; S.counts.failed++; S.message = msg; }

  function halt(e) {
    abandon(); // anahtar veya kota hatasında sıradaki istekler de gitmesin
    S.phase = 'error';
    S.message = W.alive() ? e.message : 'Eklenti güncellendi. Sayfayı yenileyip yeniden başlat.';
    badge();
  }

  async function pumpText(run) {
    if (!S.cfg.pageText || S.textBusy) return;
    S.textBusy = true;
    try {
      await S.text.run((texts) => call('translateTexts', { texts, lang: S.lang }));
    } catch (e) {
      if (S.run === run && e.fatal && e.code !== 'cancelled') halt(e);
    } finally { S.textBusy = false; }
  }

  let timer = 0;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = 0; pump(); }, 65);
  }
  addEventListener('scroll', schedule, { passive: true, capture: true });
  addEventListener('resize', schedule, { passive: true });
  // Kaydırma olmadan sonradan beliren başlık, yorum ve görseller için seyrek denetim.
  setInterval(() => { if (S.phase === 'running' && !S.original && !document.hidden) schedule(); }, 700);

  // ---- Komutlar ------------------------------------------------------------
  function progress() {
    if (!S.adapter) return { done: 0, total: 0 };
    let done = 0, total = 0;
    for (const e of S.chunks.values()) for (const c of e.list) {
      if (c.state === 'new' && S.phase !== 'running') continue;
      total++;
      if (c.state === 'done' || c.state === 'failed') done++;
    }
    return { done, total, images: S.adapter.images().length };
  }
  function badge() {
    if (!W.alive()) return;
    const text = S.phase === 'error' ? '!' : S.phase === 'running' ? (S.jobs ? '…' : S.original ? '' : '✓') : '';
    chrome.runtime.sendMessage({ type: 'badge', text, error: S.phase === 'error' }).catch(() => {});
  }
  const snapshot = () => ({
    phase: S.phase, original: S.original, message: S.message, busy: S.jobs > 0,
    progress: progress(), counts: S.counts, site: S.adapter?.id || null,
  });

  async function start() {
    S.cfg = await call('config');
    if (!S.cfg.hasKey) { S.phase = 'error'; S.message = 'Önce Gemini API anahtarını gir.'; return; }
    const adapter = W.adapters.find((a) => a.matches());
    if (!adapter) { S.phase = 'error'; S.message = 'Bu sayfada webtoon görseli bulunamadı.'; return; }
    if (!S.layer || S.chapter !== adapter.chapter() || !S.layer.host.isConnected || S.lang !== S.cfg.lang) {
      if (S.layer) reset();
      S.adapter = adapter;
      S.chapter = adapter.chapter();
      S.lang = S.cfg.lang;
      S.layer = new W.Layer(adapter.container(), S.lang);
      S.text = new W.PageText(adapter);
    }
    // Başarısız parçalar yalnızca kullanıcı yeniden başlatınca bir daha denenir.
    const again = S.phase === 'running'; // sürerken basılırsa giden istekler korunur
    for (const e of S.chunks.values()) for (const c of e.list) if (c.state === 'failed' || (!again && c.state === 'busy')) c.state = 'new';
    S.counts.failed = 0;
    if (!again) S.run++;
    S.phase = 'running'; S.message = '';
    pick();
    toggle(false);
  }
  // Süren işi bırakır ve sayfayı orijinal hâline döndürür.
  function reset() {
    abandon();
    S.layer.destroy();
    S.text.show(false);
    S.layer = S.text = S.adapter = null;
    S.phase = 'idle'; S.original = false; S.message = '';
    S.chunks.clear(); S.lines.clear(); S.glossary.clear();
    S.counts = { blocks: 0, low: 0, nofit: 0, failed: 0 };
    badge();
  }
  function pick() {
    S.picked = null;
    if (!S.cfg.auto) S.picked = new Set(wanted());
  }
  function abandon() {
    S.run++;
    for (const e of S.chunks.values()) release(e.list);
    if (W.alive()) chrome.runtime.sendMessage({ type: 'cancel' }).catch(() => {});
  }
  function stop() {
    abandon();
    if (S.phase === 'running') S.phase = 'stopped';
    badge();
  }
  function toggle(original) {
    S.original = original;
    S.layer?.show(!original);
    S.text?.show(!original);
    if (original && W.alive()) badge(); else schedule();
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    const run = {
      start, stop,
      toggle: () => toggle(!S.original),
      state: () => {},
      settings: async () => {
        const old = S.cfg;
        S.cfg = await call('config');
        if (!S.layer) return;
        if (S.lang !== S.cfg.lang) return reset();
        if (old.fontScale !== S.cfg.fontScale) S.layer.rescale(S.cfg.fontScale);
        if (old.auto !== S.cfg.auto) pick();
        schedule();
      },
    }[msg?.cmd];
    if (!run) return;
    Promise.resolve(run()).catch(halt).then(() => reply(snapshot()));
    return true;
  });
})();

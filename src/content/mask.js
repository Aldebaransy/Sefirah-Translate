/* Piksel çözümlemesi. Yazıyı "kutuyu beyaza boyayarak" değil, harf piksellerini
   tek tek bulup yalnızca onları zemin rengiyle doldurarak kaldırır. Balon
   çizgisine veya çizime değen hiçbir piksel maskeye girmez. */
(() => {
  const W = (globalThis.WTC ??= {});
  const TOL = 40;          // zeminden bu kadar sapan piksel "mürekkep" sayılır
  const TOL_OBST = 60;     // yerleşimde engel sayılması için gereken sapma

  const clampBox = (b, w, h) => ({
    x0: Math.max(0, Math.floor(b.x0)), y0: Math.max(0, Math.floor(b.y0)),
    x1: Math.min(w, Math.ceil(b.x1)), y1: Math.min(h, Math.ceil(b.y1)),
  });
  const grow = (b, dx, dy = dx) => ({ x0: b.x0 - dx, y0: b.y0 - dy, x1: b.x1 + dx, y1: b.y1 + dy });

  function dominant(img, b, hole) {
    const { data, width } = img;
    const out = (x, y) => !hole || x < hole.x0 || x >= hole.x1 || y < hole.y0 || y >= hole.y1;
    const bins = new Uint32Array(4096);
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0, i = (y * width + x) * 4; x < b.x1; x++, i += 4) {
        if (out(x, y)) bins[((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4)]++;
      }
    }
    let best = 0;
    for (let i = 1; i < 4096; i++) if (bins[i] > bins[best]) best = i;
    const seed = [((best >> 8) & 15) * 16 + 8, ((best >> 4) & 15) * 16 + 8, (best & 15) * 16 + 8];
    // Kovanın çevresindeki piksellerin ortalaması gerçek zemin rengini verir.
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0, i = (y * width + x) * 4; x < b.x1; x++, i += 4) {
        if (out(x, y) && Math.abs(data[i] - seed[0]) < 20 && Math.abs(data[i + 1] - seed[1]) < 20 && Math.abs(data[i + 2] - seed[2]) < 20) {
          sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; n++;
        }
      }
    }
    return sum.map((s) => Math.round(s / Math.max(1, n)));
  }

  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const unhex = (s) => (s ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) : null);
  const readable = (bg) => (lum(bg) > 0.35 ? [17, 17, 17] : [255, 255, 255]);
  const quantile = (arr, q) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * q))];

  function components(ink, w, h) {
    const label = new Int32Array(w * h);
    const list = [];
    const stack = [];
    for (let s = 0; s < ink.length; s++) {
      if (!ink[s] || label[s]) continue;
      const id = list.length + 1;
      const c = { id, n: 0, x0: w, y0: h, x1: 0, y1: 0, edge: false };
      label[s] = id;
      stack.push(s);
      while (stack.length) {
        const p = stack.pop();
        const x = p % w, y = (p / w) | 0;
        c.n++;
        if (x < c.x0) c.x0 = x; if (x + 1 > c.x1) c.x1 = x + 1;
        if (y < c.y0) c.y0 = y; if (y + 1 > c.y1) c.y1 = y + 1;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) c.edge = true;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (ink[q] && !label[q]) { label[q] = id; stack.push(q); }
        }
      }
      list.push(c);
    }
    return { label, list };
  }

  /* img: {data,width,height} parça görüntüsü; block: {box(px), type, color, lines}
     others: aynı parçadaki diğer blokların kutuları.
     Dönüş: null (kutuda yazı yok) ya da {mode, box, patch, color, bg, glyph, area}
     area: yerleşim için satır satır kullanılabilir yarı genişlik. */
  function analyze(img, block, others = []) {
    const { data, width, height } = img;
    const box = clampBox(block.box, width, height);
    const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
    if (bw < 6 || bh < 6) return null;
    const lineH = bh / Math.max(1, block.lines || 1);
    let bg;
    const dev = (i) => Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2]));
    const share = (b, hole) => {
      let n = 0, all = 0;
      for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) {
        if (hole && x >= hole.x0 && x < hole.x1 && y >= hole.y0 && y < hole.y1) continue;
        all++;
        if (dev((y * width + x) * 4) <= TOL) n++;
      }
      return all ? n / all : 0;
    };
    // Zemin rengi önce kutunun hemen çevresinden: kalın harfli dar kutuda
    // harf rengi, kutunun içindeki en yaygın renk olabilir.
    const ring = clampBox(grow(box, 4), width, height);
    bg = dominant(img, ring, box);
    if (!(share(ring, box) >= 0.6 && share(box) >= 0.3)) {
      bg = dominant(img, box);
      // Kutunun içindeki baskın renk çevresinde yoksa o zemin değil, dolgun harflerin rengidir.
      if (share(box) < 0.45 || share(ring, box) < 0.3) return overlay(img, block, box, bg, lineH);
    }

    // --- Harfleri bul ---
    const balloon = ['speech','thought','narration','system'].includes(block.type);
    const m = Math.max(16, Math.min(100, lineH * 1.5));
    const win = clampBox(grow(box, balloon ? Math.max(m, bw * 1.25, lineH * 4) : m,
      balloon ? Math.max(m, bh * 1.0) : m), width, height);
    const ww = win.x1 - win.x0, wh = win.y1 - win.y0;
    const ink = new Uint8Array(ww * wh);
    for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
      if (dev(((y + win.y0) * width + x + win.x0) * 4) > TOL) ink[y * ww + x] = 1;
    }
    const { label, list } = components(ink, ww, wh);
    const inBox = new Uint32Array(list.length + 1);
    const inOther = new Uint32Array(list.length + 1);
    const hits = others.map((o) => clampBox(o, width, height));
    for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
      const id = label[y * ww + x];
      if (!id) continue;
      const X = x + win.x0, Y = y + win.y0;
      if (X >= box.x0 && X < box.x1 && Y >= box.y0 && Y < box.y1) inBox[id]++;
      else if (hits.some((o) => X >= o.x0 && X < o.x1 && Y >= o.y0 && Y < o.y1)) inOther[id]++;
    }
    const canvasEdge = (c) =>
      (c.x0 === 0 && win.x0 > 0) || (c.y0 === 0 && win.y0 > 0) || (c.x1 === ww && win.x1 < width) || (c.y1 === wh && win.y1 < height);
    const isFrame = (c) => {
      const [cw, ch] = [c.x1 - c.x0, c.y1 - c.y0];
      return cw > bw * 0.6 && ch > Math.max(bh * 0.6, lineH * 1.1) && c.n / (cw * ch) < 0.2;
    };
    const text = new Set();
    for (const c of list) {
      if (canvasEdge(c) || isFrame(c) || c.y1 - c.y0 > lineH * 2.2) continue;
      if (inBox[c.id] / c.n >= 0.5) text.add(c);
    }
    if (!text.size) return null;
    // Kutu dar geldiyse aynı satırda, aynı boyda devam eden harfleri de al.
    const heights = [...text].map((c) => c.y1 - c.y0).filter((v) => v > lineH * 0.25);
    const glyph = heights.length ? quantile(heights, 0.6) : lineH * 0.6;
    for (let changed = true; changed;) {
      changed = false;
      for (const c of list) {
        if (text.has(c) || canvasEdge(c) || isFrame(c) || inOther[c.id] / c.n > 0.3) continue;
        const ch = c.y1 - c.y0;
        if (ch < glyph * 0.6 || ch > glyph * 1.4 || c.x1 - c.x0 > glyph * 2) continue;
        for (const t of text) {
          const gap = Math.max(t.x0 - c.x1, c.x0 - t.x1);
          const vo = Math.min(t.y1, c.y1) - Math.max(t.y0, c.y0);
          if (gap <= glyph * 0.7 && vo > Math.min(ch, t.y1 - t.y0) * 0.6) { text.add(c); changed = true; break; }
        }
      }
    }
    // A tightly cropped or shifted OCR box can miss whole words/lines.
    // Use the actual closed, flat balloon interior, not just OCR coordinates.
    if (balloon && share(box) > 0.5) {
      const region = enclosedInterior(ink, ww, wh, box, win);
      if (region && !hits.some(o => {
        const x = Math.round((o.x0 + o.x1)/2 - win.x0), y = Math.round((o.y0 + o.y1)/2 - win.y0);
        return y >= 0 && y < wh && x > region.left[y] && x < region.right[y];
      })) {
        for (const c of list) {
          if (text.has(c) || canvasEdge(c) || inOther[c.id] || isFrame(c)) continue;
          const ch = c.y1-c.y0, cw = c.x1-c.x0;
          if (ch > glyph*2.0 || cw > glyph*5 || c.n < 2) continue;
          let inside = true;
          for (let y=c.y0; y<c.y1; y++) {
            if (c.x0 <= region.left[y]+2 || c.x1 >= region.right[y]-1) { inside=false; break; }
          }
          if (inside) text.add(c);
        }
      }
    }
    const tb = { x0: ww, y0: wh, x1: 0, y1: 0 };
    let inkCount = 0;
    const isText = new Uint8Array(list.length + 1);
    for (const c of text) {
      isText[c.id] = 1; inkCount += c.n;
      tb.x0 = Math.min(tb.x0, c.x0); tb.y0 = Math.min(tb.y0, c.y0);
      tb.x1 = Math.max(tb.x1, c.x1); tb.y1 = Math.max(tb.y1, c.y1);
    }
    if (inkCount < bw * bh * 0.01) return null;
    // Kutudaki mürekkebin çoğu çizimse (yazı çizime değiyorsa) silme; katman göster.
    let foreign = 0;
    for (const c of list) if (!isText[c.id]) foreign += inBox[c.id];
    if (foreign > inkCount * 0.6) return overlay(img, block, box, bg, lineH);

    // --- Maske: harfler + kenar yumuşatma payı ---
    const r = Math.max(2, Math.round(glyph * 0.1));
    const p = clampBox({ x0: tb.x0 - r, y0: tb.y0 - r, x1: tb.x1 + r, y1: tb.y1 + r }, ww, wh);
    const pw = p.x1 - p.x0, ph = p.y1 - p.y0;
    const mask = new Uint8Array(pw * ph);
    for (let y = p.y0; y < p.y1; y++) for (let x = p.x0; x < p.x1; x++) {
      if (!isText[label[y * ww + x]]) continue;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 1) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < p.x0 || ny < p.y0 || nx >= p.x1 || ny >= p.y1) continue;
        const id = label[ny * ww + nx];
        if (!id || isText[id]) mask[(ny - p.y0) * pw + nx - p.x0] = 1;
      }
    }
    const rgba = fill(img, mask, pw, ph, p.x0 + win.x0, p.y0 + win.y0, bg, dev);

    // --- Yazı rengi: ölçülen pikseller; modelin rengi piksellerde varsa o tercih edilir ---
    const want = unhex(block.color);
    const near = [], strong = [];
    for (const c of text) for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) {
      if (label[y * ww + x] !== c.id) continue;
      const i = ((y + win.y0) * width + x + win.x0) * 4;
      strong.push([dev(i), i]);
      if (want && Math.max(Math.abs(data[i] - want[0]), Math.abs(data[i + 1] - want[1]), Math.abs(data[i + 2] - want[2])) < 60) {
        near.push([dev(i), i]);
      }
    }
    // Yumuşatılmış kenar pikselleri rengi soldurur; zemine en uzak pikseller harfin gerçek rengidir.
    const core = (list) => {
      const cut = quantile(list.map((s) => s[0]), 0.7);
      const top = list.filter((s) => s[0] >= cut);
      return [0, 1, 2].map((c) => top.reduce((a, [, i]) => a + data[i + c], 0) / top.length);
    };
    let color = core(near.length > strong.length * 0.2 ? near : strong);
    if (contrast(color, bg) < 2) color = readable(bg);

    const abs = { x0: tb.x0 + win.x0, y0: tb.y0 + win.y0, x1: tb.x1 + win.x0, y1: tb.y1 + win.y0 };
    return {
      mode: 'flat',
      box: abs,
      patch: { x: p.x0 + win.x0, y: p.y0 + win.y0, w: pw, h: ph, rgba },
      bg: hex(bg),
      color: hex(color),
      glyph: quantile(heights.length ? heights : [glyph], 0.8),
      area: freeArea(img, block, abs, hits, dev, (X, Y) => {
        const x = X - win.x0, y = Y - win.y0;
        return x >= 0 && y >= 0 && x < ww && y < wh && isText[label[y * ww + x]] === 1;
      }, glyph),
    };
  }

  // Flood only background connected to the recognized lettering.
  // Reject open regions to protect artwork outside a balloon.
  function enclosedInterior(ink, w, h, box, win) {
    const x0=Math.round((box.x0+box.x1)/2-win.x0), y0=Math.round((box.y0+box.y1)/2-win.y0);
    let seed=-1;
    for (let r=0; r<Math.min(32, Math.max(w,h)) && seed<0; r++) {
      for (let y=Math.max(0,y0-r); y<=Math.min(h-1,y0+r) && seed<0; y++)
        for(let x=Math.max(0,x0-r); x<=Math.min(w-1,x0+r); x++)
          if (!ink[y*w+x]) {seed=y*w+x; break;}
    }
    if(seed<0 || w*h>3000000) return null;
    const seen=new Uint8Array(w*h), q=new Int32Array(w*h);
    const left=new Int32Array(h).fill(w), right=new Int32Array(h).fill(-1);
    let count=1, i=0; q[0]=seed; seen[seed]=1;
    while(i<count) {
      const p=q[i++], x=p%w, y=(p/w)|0;
      if(x===0 || y===0 || x===w-1 || y===h-1) return null;
      left[y]=Math.min(left[y],x); right[y]=Math.max(right[y],x);
      for(const n of [p-1,p+1,p-w,p+w]) if(!ink[n]&&!seen[n]) {seen[n]=1;q[count++]=n;}
    }
    if(count < (box.x1-box.x0)*(box.y1-box.y0)*0.45) return null;
    return {left,right};
  }

  // Maskeyi doldurur: düz zeminde tek renk, geçişli zeminde kenardan içe doğru ortalama.
  function fill(img, mask, w, h, ox, oy, bg, dev) {
    const { data, width } = img;
    const out = new Uint8ClampedArray(w * h * 4);
    let n = 0, s2 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) continue;
      const d = dev(((y + oy) * width + x + ox) * 4);
      if (d <= TOL) { n++; s2 += d * d; }
    }
    const solid = n < 20 || Math.sqrt(s2 / n) < 6;
    const col = new Float32Array(w * h * 3);
    const known = new Uint8Array(w * h);
    if (!solid) {
      for (let k = 0; k < w * h; k++) {
        if (mask[k]) continue;
        const i = ((((k / w) | 0) + oy) * width + (k % w) + ox) * 4;
        if (dev(i) > TOL) continue;
        known[k] = 1;
        col[k * 3] = data[i]; col[k * 3 + 1] = data[i + 1]; col[k * 3 + 2] = data[i + 2];
      }
      let todo = [];
      for (let k = 0; k < w * h; k++) if (mask[k]) todo.push(k);
      while (todo.length) {
        const done = [], rest = [];
        for (const k of todo) {
          const x = k % w, y = (k / w) | 0;
          let c = 0, a = 0, b = 0, d = 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const q = ny * w + nx;
            if (known[q]) { c++; a += col[q * 3]; b += col[q * 3 + 1]; d += col[q * 3 + 2]; }
          }
          if (c) done.push([k, a / c, b / c, d / c]); else rest.push(k);
        }
        if (!done.length) { for (const k of rest) { col.set(bg, k * 3); } break; }
        for (const [k, a, b, d] of done) { known[k] = 1; col[k * 3] = a; col[k * 3 + 1] = b; col[k * 3 + 2] = d; }
        todo = rest;
      }
    }
    for (let k = 0; k < w * h; k++) {
      if (!mask[k]) continue;
      for (let c = 0; c < 3; c++) out[k * 4 + c] = solid ? bg[c] : col[k * 3 + c];
      out[k * 4 + 3] = 255;
    }
    return out;
  }

  /* Yazının merkezinden sağa ve sola tarayarak her satırda balon çizgisine,
     çizime veya komşu yazıya kadar olan boşluğu ölçer. */
  function freeArea(img, block, tb, others, dev, isOwn, glyph) {
    const { width, height } = img;
    const balloon = block.type === 'speech' || block.type === 'thought';
    const tw = tb.x1 - tb.x0, th = tb.y1 - tb.y0;
    const lim = clampBox(
      grow(tb, balloon ? Math.max(tw * 0.6, glyph * 2) : Math.max(tw * 0.2, glyph), balloon ? Math.max(th * 0.7, glyph * 1.5) : Math.max(th * 0.5, glyph)),
      width, height,
    );
    const cx = (tb.x0 + tb.x1) / 2, cy = (tb.y0 + tb.y1) / 2;
    const X = Math.round(cx), Y = Math.round(cy);
    const pad = Math.max(3, glyph * (balloon ? 0.45 : 0.25));
    const blocked = (x, y) =>
      others.some((o) => x >= o.x0 - 4 && x < o.x1 + 4 && y >= o.y0 - 4 && y < o.y1 + 4) ||
      (dev((y * width + x) * 4) > TOL_OBST && !isOwn(x, y));
    const half = new Float32Array(lim.y1 - lim.y0);
    const scan = (y) => {
      if (blocked(X, y)) return 0;
      let l = X, r = X;
      while (l - 1 >= lim.x0 && !blocked(l - 1, y)) l--;
      while (r + 1 < lim.x1 && !blocked(r + 1, y)) r++;
      return Math.max(0, Math.min(cx - l, r + 1 - cx) - pad);
    };
    let y0 = Y, y1 = Y;
    for (let y = Y; y >= lim.y0; y--) { const v = scan(y); if (v <= 0) break; half[y - lim.y0] = v; y0 = y; }
    for (let y = Y + 1; y < lim.y1; y++) { const v = scan(y); if (v <= 0) break; half[y - lim.y0] = v; y1 = y; }
    return { cx, cy, y0: y0 + pad * 0.6, y1: y1 + 1 - pad * 0.6, top: lim.y0, half };
  }

  // Karmaşık zemin: çizimi silmeden yazının üstüne okunur bir katman.
  function overlay(img, block, box, bg, lineH) {
    const sfx = block.type === 'sfx';
    const want = unhex(block.color);
    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    const color = sfx ? want || [255, 255, 255] : want && contrast(want, bg) >= 4 ? want : readable(bg);
    const top = sfx ? Math.max(box.y0, box.y1 - Math.max(h * 0.4, 24)) : box.y0;
    const half = new Float32Array(Math.ceil(box.y1 - top) + 1).fill(w / 2 - (sfx ? 0 : 4));
    return {
      mode: sfx ? 'outline' : 'panel',
      box, patch: null,
      bg: hex(bg), color: hex(color),
      outline: hex(readable(color)),
      glyph: Math.min(sfx ? 34 : lineH * 0.62, lineH),
      area: { cx: (box.x0 + box.x1) / 2, cy: (top + box.y1) / 2, y0: top, y1: box.y1, top, half },
    };
  }

  // Parça tümüyle tek renkse API'ye göndermeye gerek yok.
  function isBlank(img) {
    const { data, width, height } = img;
    const lo = [255, 255, 255], hi = [0, 0, 0];
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) { if (data[i + c] < lo[c]) lo[c] = data[i + c]; if (data[i + c] > hi[c]) hi[c] = data[i + c]; }
      if (hi[0] - lo[0] > 24 || hi[1] - lo[1] > 24 || hi[2] - lo[2] > 24) return false;
    }
    return true;
  }

  // Cheap, conservative second-look hint: several aligned dark glyphs on a light
  // background outside all returned OCR boxes. Not an OCR engine.
  function missingText(img, blocks) {
    const {data,width,height}=img;
    const step=Math.max(1, Math.ceil(width/640));
    const w=Math.floor(width/step), h=Math.floor(height/step);
    if(w*h>1800000) return false;
    const ink=new Uint8Array(w*h);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const i=(y*step*width+x*step)*4;
      if(Math.max(data[i],data[i+1],data[i+2])<130) ink[y*w+x]=1;
    }
    const {list}=components(ink,w,h);
    const rows=new Map();
    for(const c of list) {
      const cw=c.x1-c.x0,ch=c.y1-c.y0;
      if(c.edge||ch<5||ch>34||cw<2||cw>ch*1.7||c.n<6||c.n/(cw*ch)<0.12) continue;
      const x=(c.x0+c.x1)*step/2,y=(c.y0+c.y1)*step/2;
      // Give detected boxes generous slack: remnants are handled by balloon cleanup.
      if(blocks.some(b=>x>=b.x0-40*step&&x<=b.x1+40*step&&y>=b.y0-28*step&&y<=b.y1+28*step)) continue;
      let light=0,total=0;
      for(let yy=Math.max(0,c.y0-3);yy<Math.min(h,c.y1+3);yy++)
        for(let xx=Math.max(0,c.x0-3);xx<Math.min(w,c.x1+3);xx++) {
          if(xx>=c.x0&&xx<c.x1&&yy>=c.y0&&yy<c.y1) continue;
          const i=(yy*step*width+xx*step)*4;total++;
          if(Math.min(data[i],data[i+1],data[i+2])>200) light++;
        }
      if(light/total<0.7)continue;
      const row=Math.round(c.y1/5);
      if(!rows.has(row))rows.set(row,[]);
      rows.get(row).push(c);
    }
    for(const [row,cs] of rows) {
      const line=[...cs,...(rows.get(row+1)||[])].sort((a,b)=>a.x0-b.x0);
      let count=1;
      for(let i=1;i<line.length;i++){
        const a=line[i-1],b=line[i],ah=a.y1-a.y0,bh=b.y1-b.y0;
        count=(b.x0-a.x1<=Math.max(ah,bh)*1.5&&b.x0>=a.x0&&Math.min(ah,bh)>=Math.max(ah,bh)*0.6)?count+1:1;
        if(count>=5)return true;
      }
    }
    return false;
  }
  Object.assign(W, { analyze, isBlank, contrast, unhex, missingText });
})();

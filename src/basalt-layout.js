// The board's smart layout: a pure function from cards and links to new positions.
// Rules, in order of importance:
//  1. a frame stays one block: its cards are laid out inside it, frames never overlap;
//  2. the order a person already made is kept (numbered frame titles, then reading order); links only refine it;
//  3. free cards that sat above or below everything stay a header or a footer across the whole width;
//  4. long blocks are folded into several columns so that the whole board fits a wide screen as large as possible.
(() => {
  "use strict";
  const PAD = 24, HEAD = 64;
  let GAP = 24, COLGAP = 24, BLOCKGAP = 36, BANDGAP = 36, LAYERGAP = 76;
  // the distances between cards and blocks, scaled by one number chosen in the layout panel
  const spaced = (k, fn) => { const keep = [GAP, COLGAP, BLOCKGAP, BANDGAP, LAYERGAP]; k = Math.max(0.5, Math.min(3, +k || 1)); [GAP, COLGAP, BLOCKGAP, BANDGAP, LAYERGAP] = keep.map((v) => Math.round(v * k)); try { return fn(); } finally { [GAP, COLGAP, BLOCKGAP, BANDGAP, LAYERGAP] = keep; } };
  const SHAPES = { wide: { w: 1700, h: 860, rows: 3 }, square: { w: 1200, h: 1200, rows: 5 }, phone: { w: 390, h: 800, rows: 99 } };

  const cx = (n) => n.x + n.w / 2, cy = (n) => n.y + n.h / 2;
  const inside = (n, g) => cx(n) >= g.x && cx(n) <= g.x + g.w && cy(n) >= g.y && cy(n) <= g.y + g.h;

  // reading order: rows from top to bottom, left to right inside a row
  function reading(list) {
    const byTop = list.slice().sort((a, b) => a.y - b.y || a.x - b.x), rows = [];
    for (const n of byTop) { const r = rows[rows.length - 1]; if (r && n.y < r.top + Math.max(80, r.h * 0.5)) r.items.push(n); else rows.push({ top: n.y, h: n.h, items: [n] }); }
    return [].concat(...rows.map((r) => r.items.sort((a, b) => a.x - b.x || a.y - b.y)));
  }
  // columns from left to right, top to bottom inside a column: how cards inside a frame are usually read
  function columnOrder(list) {
    const cols = [];
    for (const n of list.slice().sort((a, b) => a.x - b.x || a.y - b.y)) { const c = cols.find((q) => Math.abs(cx(n) - q.cx) < Math.max(n.w, q.w) * 0.6); if (c) c.items.push(n); else cols.push({ cx: cx(n), w: n.w, items: [n] }); }
    return [].concat(...cols.map((c) => c.items.sort((a, b) => a.y - b.y)));
  }
  // topological order that stays as close as it can to the order given (cycles are simply passed over)
  function follow(order, edges) {
    const at = new Map(order.map((n, i) => [n.id, i])), need = new Map(order.map((n) => [n.id, 0])), out = new Map(order.map((n) => [n.id, []]));
    for (const e of edges) if (at.has(e.a) && at.has(e.b) && e.a !== e.b) { out.get(e.a).push(e.b); need.set(e.b, need.get(e.b) + 1); }
    const left = new Set(order.map((n) => n.id)), res = [];
    let last = null;
    while (left.size) {
      // a card that continues the chain just placed goes right under it; otherwise the first free one in the given order
      let pick = null;
      if (last) for (const id of out.get(last)) if (left.has(id) && !need.get(id) && (pick === null || at.get(id) < at.get(pick))) pick = id;
      if (pick === null) for (const n of order) if (left.has(n.id) && !need.get(n.id)) { pick = n.id; break; }
      if (pick === null) for (const n of order) if (left.has(n.id)) { pick = n.id; break; }
      left.delete(pick); res.push(order[at.get(pick)]); last = pick;
      for (const id of out.get(pick)) need.set(id, need.get(id) - 1);
    }
    return res;
  }
  // cut an ordered list into the fewest columns not taller than the limit, then level them
  function fold(list, limit) {
    const cut = (lim) => { const cols = [[]]; let h = 0; for (const n of list) { const add = (h ? GAP : 0) + n.h; if (h && h + add > lim) { cols.push([n]); h = n.h; } else { cols[cols.length - 1].push(n); h += add; } } return cols; };
    const k = cut(limit).length;
    let lo = Math.max(...list.map((n) => n.h)), hi = Math.max(lo, limit);
    while (hi - lo > 4) { const mid = (lo + hi) / 2; if (cut(mid).length <= k) hi = mid; else lo = mid; }
    return cut(hi);
  }
  const colHeight = (c) => c.reduce((s, n) => s + n.h, 0) + GAP * (c.length - 1);
  function stackBlock(list, limit, framed) {
    const pad = framed ? PAD : 0, head = framed ? HEAD : 0;
    if (!list.length) return { w: 340 + pad * 2, h: head + 120, put: [] };
    const cols = fold(list, limit), put = []; let x = pad, tall = 0;
    for (const c of cols) { const cw = Math.max(...c.map((n) => n.w)); let y = head; for (const n of c) { put.push([n.id, x + (cw - n.w) / 2, y]); y += n.h + GAP; } tall = Math.max(tall, colHeight(c)); x += cw + COLGAP; }
    return { w: x - COLGAP + pad, h: head + tall + pad, put };
  }
  // free linked cards: levels left to right along the links, neighbours pulled level with each other
  function layered(list, edges) {
    const ids = new Set(list.map((n) => n.id)), by = new Map(list.map((n) => [n.id, n])), out = new Map(list.map((n) => [n.id, []])), inn = new Map(list.map((n) => [n.id, []]));
    const order = reading(list), state = new Map(), all = edges.filter((e) => ids.has(e.a) && ids.has(e.b) && e.a !== e.b), next = new Map(list.map((n) => [n.id, []]));
    for (const e of all) next.get(e.a).push(e.b);
    const visit = (root) => { const st = [[root, 0]]; state.set(root, 1); while (st.length) { const top = st[st.length - 1], to = next.get(top[0])[top[1]++]; if (to === undefined) { state.set(top[0], 2); st.pop(); continue; } if (state.get(to) === 1) continue; if (!out.get(top[0]).includes(to)) { out.get(top[0]).push(to); inn.get(to).push(top[0]); } if (!state.get(to)) { state.set(to, 1); st.push([to, 0]); } } };
    const targets = new Set(all.map((e) => e.b));
    for (const n of order.filter((n) => !targets.has(n.id)).concat(order)) if (!state.get(n.id)) visit(n.id);
    const level = new Map(), need = new Map(list.map((n) => [n.id, inn.get(n.id).length])), q = order.filter((n) => !need.get(n.id)).map((n) => n.id);
    q.forEach((id) => level.set(id, 0));
    for (let i = 0; i < q.length; i++) for (const to of out.get(q[i])) { level.set(to, Math.max(level.get(to) || 0, level.get(q[i]) + 1)); need.set(to, need.get(to) - 1); if (!need.get(to)) q.push(to); }
    for (const n of list) if (!inn.get(n.id).length && out.get(n.id).length) level.set(n.id, Math.min(...out.get(n.id).map((t) => level.get(t))) - 1);
    const levels = []; for (const n of order) { const l = Math.max(0, level.get(n.id) || 0); (levels[l] = levels[l] || []).push(n.id); }
    const L = levels.filter(Boolean), pos = new Map();
    const reindex = () => L.forEach((col) => col.forEach((id, i) => pos.set(id, i))); reindex();
    const near = (id) => inn.get(id).concat(out.get(id));
    for (let sweep = 0; sweep < 6; sweep++) for (const col of sweep % 2 ? L.slice().reverse() : L) { const key = new Map(col.map((id) => { const ns = near(id).map((t) => pos.get(t)).sort((a, b) => a - b), m = ns.length >> 1; return [id, ns.length ? (ns.length % 2 ? ns[m] : (ns[m - 1] + ns[m]) / 2) : pos.get(id)]; })); col.sort((a, b) => key.get(a) - key.get(b)); col.forEach((id, i) => pos.set(id, i)); }
    const top = new Map(); for (const col of L) { let y = 0; for (const id of col) { top.set(id, y); y += by.get(id).h + GAP; } }
    for (let sweep = 0; sweep < 8; sweep++) for (const col of sweep % 2 ? L.slice().reverse() : L) {
      // each card wants to sit level with its neighbours; the column keeps its order and its gaps
      const want = col.map((id) => { const ns = near(id); return ns.length ? ns.reduce((s, t) => s + top.get(t) + by.get(t).h / 2, 0) / ns.length - by.get(id).h / 2 : top.get(id); });
      const blocks = [];
      col.forEach((id, i) => { let b = { first: i, items: [i], y: want[i] }; const place = (bb) => { let off = 0, sum = 0; for (const k of bb.items) { sum += want[k] - off; off += by.get(col[k]).h + GAP; } bb.y = sum / bb.items.length; bb.size = off; }; place(b); while (blocks.length && blocks[blocks.length - 1].y + blocks[blocks.length - 1].size > b.y) { const p = blocks.pop(); b = { items: p.items.concat(b.items), y: 0 }; place(b); } blocks.push(b); });
      for (const b of blocks) { let y = b.y; for (const k of b.items) { top.set(col[k], y); y += by.get(col[k]).h + GAP; } }
    }
    const widths = L.map((col) => Math.max(...col.map((id) => by.get(id).w)));
    const span = widths.reduce((a, w) => a + w + LAYERGAP, -LAYERGAP), min0 = Math.min(...list.map((n) => top.get(n.id)));
    const tall = Math.max(...list.map((n) => top.get(n.id) - min0 + n.h));
    const parts = L.length < 6 ? 1 : Math.max(1, Math.min(4, Math.round(Math.sqrt(span / (tall * 2.2))))), chunks = [[]];
    let acc = 0;
    L.forEach((col, i) => { if (chunks[chunks.length - 1].length && acc + widths[i] / 2 > (span / parts) * chunks.length && chunks.length < parts) chunks.push([]); chunks[chunks.length - 1].push(i); acc += widths[i] + LAYERGAP; });
    const put = []; let yOff = 0, wide = 0;
    for (const chunk of chunks) {
      const ids2 = [].concat(...chunk.map((i) => L[i])), min = Math.min(...ids2.map((id) => top.get(id))); let x = 0, h = 0;
      for (const i of chunk) { for (const id of L[i]) { const y = top.get(id) - min; put.push([id, x + (widths[i] - by.get(id).w) / 2, yOff + y]); h = Math.max(h, y + by.get(id).h); } x += widths[i] + LAYERGAP; }
      wide = Math.max(wide, x - LAYERGAP); yOff += h + LAYERGAP;
    }
    return { w: wide, h: yOff - LAYERGAP, put };
  }
  function components(list, edges) {
    const by = new Map(list.map((n) => [n.id, n])), adj = new Map(list.map((n) => [n.id, []]));
    for (const e of edges) if (by.has(e.a) && by.has(e.b)) { adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); }
    const seen = new Set(), res = [];
    for (const n of list) { if (seen.has(n.id)) continue; const comp = [], st = [n.id]; seen.add(n.id); while (st.length) { const v = st.pop(); comp.push(by.get(v)); for (const t of adj.get(v)) if (!seen.has(t)) { seen.add(t); st.push(t); } } res.push(comp); }
    return res;
  }

  // put the blocks in one or several rows; frames of one row get one height
  function rows(blocks, count) {
    if (count <= 1) return [blocks];
    const total = blocks.reduce((s, b) => s + b.w + BLOCKGAP, 0), res = [[]]; let acc = 0;
    for (const b of blocks) { if (res[res.length - 1].length && acc + b.w / 2 > (total / count) * res.length && res.length < count) res.push([]); res[res.length - 1].push(b); acc += b.w + BLOCKGAP; }
    return res;
  }
  function measure(rs) {
    let w = 0, h = 0;
    for (const r of rs) { w = Math.max(w, r.reduce((s, b) => s + b.w, 0) + BLOCKGAP * (r.length - 1)); h += Math.max(...r.map((b) => b.h)) + BLOCKGAP; }
    return { w, h: h - BLOCKGAP };
  }

  // nodes: {id,x,y,w,h,group,frame,locked}; edges: {a,b}. Returns {cards: Map id -> {x,y,w?,h?}, frames: Map id -> {x,y,w,h}}
  function smart(nodes, edges, opts) {
    const mode = (opts && SHAPES[opts.mode] && opts.mode) || "wide", SCREEN = SHAPES[mode], phone = mode === "phone";
    const frames = nodes.filter((n) => n.group), cards = nodes.filter((n) => !n.group && !n.locked), out = { cards: new Map(), frames: new Map(), members: new Map() };
    if (!cards.length && !frames.length) return out;
    const member = new Map();
    for (const n of cards) { let g = n.frame ? frames.find((f) => f.id === n.frame) : null; if (!g) g = frames.filter((f) => inside(n, f)).sort((a, b) => a.w * a.h - b.w * b.h)[0]; if (g) member.set(n.id, g.id); }
    const inFrame = new Map(frames.map((f) => [f.id, cards.filter((n) => member.get(n.id) === f.id)]));
    let free = cards.filter((n) => !member.has(n.id));
    // header and footer: unlinked free cards that sat wholly above or below the rest
    const linked = new Set(); for (const e of edges) { linked.add(e.a); linked.add(e.b); }
    let head = [], foot = [];
    const body = frames.concat(free.filter((n) => linked.has(n.id)));
    if (body.length) {
      const top = Math.min(...body.map((n) => n.y)), bottom = Math.max(...body.map((n) => n.y + n.h));
      head = free.filter((n) => !linked.has(n.id) && cy(n) < top); foot = free.filter((n) => !linked.has(n.id) && cy(n) > bottom);
      const band = new Set(head.concat(foot).map((n) => n.id)); free = free.filter((n) => !band.has(n.id));
    }
    // the blocks of the body: every frame, every linked group of free cards, and the loose cards together
    const source = [];
    for (const f of frames) { const list = follow(columnOrder(inFrame.get(f.id)), edges); source.push({ frame: f, list, x: f.x, y: f.y, w: f.w, h: f.h, title: String(f.title || "") }); }
    const groups = components(free, edges), loose = [].concat(...groups.filter((c) => c.length === 1));
    for (const comp of groups.filter((c) => c.length > 1)) source.push({ graph: comp, x: Math.min(...comp.map((n) => n.x)), y: Math.min(...comp.map((n) => n.y)), w: 340, h: Math.max(...comp.map((n) => n.y + n.h)) - Math.min(...comp.map((n) => n.y)), title: "" });
    if (loose.length) source.push({ list: columnOrder(loose), x: Math.min(...loose.map((n) => n.x)), y: Math.min(...loose.map((n) => n.y)), w: 340, h: 200, title: "", loose: true });
    const num = (b) => { const m = /^\s*#*\s*(\d+)/.exec(b.title); return m ? +m[1] : null; };
    const read = reading(source.map((b, i) => ({ id: i, x: b.x, y: b.y, w: b.w, h: b.h }))).map((n) => source[n.id]);
    const ordered = read.filter((b) => num(b) !== null).sort((a, b) => num(a) - num(b)).concat(read.filter((b) => num(b) === null));
    // try every column height and one to three rows, keep what fills a wide screen with the largest cards
    const allHeights = ordered.filter((b) => b.list && b.list.length).map((b) => colHeight(b.list));
    const lowest = Math.max(120, ...cards.map((n) => n.h)), highest = Math.max(lowest, ...allHeights, lowest);
    let best = null;
    // on a phone every block is one column under the previous one: you only scroll down
    if (phone) {
      const built = ordered.map((b) => Object.assign({ src: b }, stackBlock(b.graph ? follow(reading(b.graph), edges) : b.list, 1e12, !!b.frame)));
      const wide = Math.max(340 + PAD * 2, ...built.map((b) => b.w));
      for (const b of built) { const dx = (wide - b.w) / 2; b.w = wide; b.put = b.put.map(([id, px, py]) => [id, px + dx, py]); }
      const rs = built.map((b) => [b]); best = { score: 1, rs, m: measure(rs) };
    }
    for (let step = 0; !phone && step <= 40; step++) {
      const limit = lowest + ((highest - lowest) * step) / 40;
      const built = ordered.map((b) => Object.assign({ src: b }, b.graph ? layered(b.graph, edges) : stackBlock(b.list, limit, !!b.frame)));
      for (let count = 1; count <= Math.min(SCREEN.rows, built.length || 1); count++) {
        const rs = rows(built, count), m = measure(rs), bandH = (head.length ? Math.max(...head.map((n) => n.h)) + BANDGAP : 0) + (foot.length ? Math.max(...foot.map((n) => n.h)) + BANDGAP : 0);
        const fit = Math.min(SCREEN.w / Math.max(1, m.w), SCREEN.h / Math.max(1, m.h + bandH));
        const waste = 1 - built.reduce((s, b) => s + b.w * b.h, 0) / Math.max(1, m.w * m.h);
        const score = fit * (1 - waste * 0.18) * (1 - (count - 1) * 0.03);
        if (!best || score > best.score + 1e-9) best = { score, rs, m };
      }
    }
    const origin = { x: Math.min(...nodes.map((n) => n.x)), y: Math.min(...nodes.map((n) => n.y)) };
    const total = phone ? best.m.w : Math.max(best.m.w, ...[head, foot].map((band) => band.reduce((s, n) => s + Math.min(n.w, 420), 0) + BLOCKGAP * Math.max(0, band.length - 1)));
    const bodyWidth = body.length ? Math.max(...body.map((n) => n.x + n.w)) - Math.min(...body.map((n) => n.x)) : 0;
    const placeBand = (band, y) => {
      if (!band.length) return 0;
      if (phone) { let at = 0; for (const n of reading(band)) { out.cards.set(n.id, { x: origin.x, y: origin.y + y + at, w: Math.round(total), h: n.h }); at += n.h + GAP; } return at - GAP + BANDGAP; }
      const list = reading(band), high = Math.max(...list.map((n) => n.h)), widest = list.slice().sort((a, b) => b.w - a.w)[0];
      const keep = !!(opts && opts.keep), level = !keep || list.every((n) => high - n.h <= 12), wasAcross = widest.w >= 0.7 * bodyWidth;
      const others = list.filter((n) => n !== widest).reduce((s, n) => s + n.w, 0), rest = total - others - BLOCKGAP * (list.length - 1);
      // a banner (clearly the widest) takes what the others leave; otherwise the cards keep their widths, centred
      // when sizes are to be kept, only a header that already ran across the board keeps running across it
      const stretch = (!keep || wasAcross) && widest.w >= 600 && rest >= 600 && (list.length === 1 || widest.w >= 1.5 * Math.max(...list.filter((n) => n !== widest).map((n) => n.w)));
      let x = stretch ? 0 : Math.max(0, (total - list.reduce((s, n) => s + n.w, 0) - BLOCKGAP * (list.length - 1)) / 2);
      for (const n of list) { const w = stretch && n === widest ? rest : n.w; out.cards.set(n.id, { x: origin.x + x, y: origin.y + y, w, h: level ? high : n.h }); x += w + BLOCKGAP; }
      return high + BANDGAP;
    };
    let y = placeBand(head, 0);
    for (const r of best.rs) {
      const rowH = Math.max(...r.map((b) => b.h)), rowW = r.reduce((s, b) => s + b.w, 0) + BLOCKGAP * (r.length - 1);
      // rows end flush: the frames of a short row share the spare width, their cards stay centred inside
      const framed = r.filter((b) => b.src.frame).length, spare = total - rowW, share = framed ? spare / framed : 0;
      const flush = share > 0 && r.every((b) => !b.src.frame || share <= Math.min(b.w * 0.12, 90));
      if (flush) for (const b of r) if (b.src.frame) { b.w += share; b.put = b.put.map(([id, px, py]) => [id, px + share / 2, py]); }
      let x = flush ? 0 : Math.max(0, spare / 2);
      for (const b of r) {
        if (b.src.frame) out.frames.set(b.src.frame.id, { x: origin.x + x, y: origin.y + y, w: b.w, h: rowH });
        for (const [id, px, py] of b.put) { out.cards.set(id, { x: origin.x + x + px, y: origin.y + y + py }); if (b.src.frame) out.members.set(id, b.src.frame.id); }
        x += b.w + BLOCKGAP;
      }
      y += rowH + BLOCKGAP;
    }
    placeBand(foot, y - BLOCKGAP + BANDGAP);
    for (const m of [out.cards, out.frames]) for (const p of m.values()) for (const k of Object.keys(p)) p[k] = Math.round(p[k]);
    return out;
  }

  // the cards inside one frame, laid out in as many columns as they already stand in; the frame keeps its corner
  function frame(box, members, edges) {
    const list = follow(columnOrder(members), edges); if (!list.length) return null;
    const columns = []; for (const n of members) if (!columns.some((x) => Math.abs(cx(n) - x) < n.w * 0.6)) columns.push(cx(n));
    const k = Math.max(1, Math.min(columns.length, list.length)), total = colHeight(list), low = Math.max(...list.map((n) => n.h));
    let limit = total;
    for (let l = low; l <= total; l += 8) if (fold(list, l).length <= k) { limit = l; break; }
    const b = stackBlock(list, limit, true), w = Math.max(b.w, 340 + PAD * 2), dx = (w - b.w) / 2;
    return { frame: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(w), h: Math.round(b.h) }, cards: new Map(b.put.map(([id, x, y]) => [id, { x: Math.round(box.x + x + dx), y: Math.round(box.y + y) }])) };
  }

  // ---------------------------------------------------------------- links: right angles through the gaps between cards
  const OUT = 16, KEEP = 9, TURN = 46, CROWD = 0.55;
  const SIDES = ["r", "l", "b", "t"], VEC = { r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] };
  const portOf = (n, side, f) => (side === "r" ? [n.x + n.w, n.y + n.h * f] : side === "l" ? [n.x, n.y + n.h * f] : side === "b" ? [n.x + n.w * f, n.y + n.h] : [n.x + n.w * f, n.y]);
  const stubOf = (pt, side) => [Math.round(pt[0] + VEC[side][0] * OUT), Math.round(pt[1] + VEC[side][1] * OUT)];
  function lines(values) { const v = values.map(Math.round).sort((a, b) => a - b), res = []; for (const q of v) if (!res.length || q - res[res.length - 1] > 0) res.push(q); const mids = []; for (let i = 1; i < res.length; i++) if (res[i] - res[i - 1] > 18) mids.push(Math.round((res[i] + res[i - 1]) / 2)); return res.concat(mids).sort((a, b) => a - b); }
  function grid(cards, extra) {
    const xs = [], ys = [];
    for (const n of cards) { xs.push(n.x - OUT, n.x + n.w + OUT, n.x + n.w / 2); ys.push(n.y - OUT, n.y + n.h + OUT, n.y + n.h / 2); }
    for (const [x, y] of extra) { xs.push(x); ys.push(y); }
    const X = lines(xs), Y = lines(ys);
    X.unshift(X[0] - 40); X.push(X[X.length - 1] + 40); Y.unshift(Y[0] - 40); Y.push(Y[Y.length - 1] + 40);
    const W = X.length, H = Y.length, hz = new Uint8Array(W * H), vt = new Uint8Array(W * H); // 1: the step to the right / downwards is closed
    const low = (a, v) => { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m] < v) l = m + 1; else h = m; } return l; };
    for (const n of cards) {
      const x1 = n.x - KEEP, x2 = n.x + n.w + KEEP, y1 = n.y - KEEP, y2 = n.y + n.h + KEEP;
      for (let j = low(Y, y1 + 0.5); j < H && Y[j] < y2; j++) for (let i = Math.max(0, low(X, x1) - 1); i < W - 1 && X[i] < x2; i++) if (X[i + 1] > x1) hz[j * W + i] = 1;
      for (let i = low(X, x1 + 0.5); i < W && X[i] < x2; i++) for (let j = Math.max(0, low(Y, y1) - 1); j < H - 1 && Y[j] < y2; j++) if (Y[j + 1] > y1) vt[j * W + i] = 1;
    }
    const ix = new Map(X.map((v, i) => [v, i])), iy = new Map(Y.map((v, i) => [v, i]));
    return { X, Y, W, H, hz, vt, ix, iy, usedH: new Uint8Array(W * H), usedV: new Uint8Array(W * H) };
  }
  // shortest way with few turns, from any of the starts to any of the goals; 0 right, 1 left, 2 down, 3 up
  function find(g, starts, goals) {
    const { X, Y, W, H } = g, N = W * H * 4, cost = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1);
    const goal = new Map(); for (const q of goals) goal.set((q.j * W + q.i) * 4 + (q.dir ^ 1), q);
    const gx = goals.reduce((a, q) => a + X[q.i], 0) / goals.length, gy = goals.reduce((a, q) => a + Y[q.j], 0) / goals.length;
    const spreadX = Math.max(...goals.map((q) => Math.abs(X[q.i] - gx))), spreadY = Math.max(...goals.map((q) => Math.abs(Y[q.j] - gy)));
    const est = (i, j) => Math.max(0, Math.abs(X[i] - gx) - spreadX) + Math.max(0, Math.abs(Y[j] - gy) - spreadY);
    const heap = [], push = (k, p) => { heap.push([p, k]); let i = heap.length - 1; while (i) { const u = (i - 1) >> 1; if (heap[u][0] <= heap[i][0]) break; [heap[u], heap[i]] = [heap[i], heap[u]]; i = u; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let m = i; const a = 2 * i + 1, b = a + 1; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const startOf = new Map();
    for (const q of starts) { const k = (q.j * W + q.i) * 4 + q.dir; cost[k] = q.cost || 0; startOf.set(k, q); push(k, cost[k] + est(q.i, q.j)); }
    let bestEnd = -1;
    while (heap.length) {
      const [prio, k] = pop(), cell = k >> 2, dir = k & 3, i = cell % W, j = (cell - i) / W;
      if (prio > cost[k] + est(i, j) + 0.001) continue;
      if (goal.has(k)) { bestEnd = k; break; }
      for (let d = 0; d < 4; d++) {
        if (d === (dir ^ 1)) continue;
        let ni = i, nj = j, step, used, at;
        if (d === 0) { if (i >= W - 1 || g.hz[cell]) continue; ni++; step = X[ni] - X[i]; at = cell; used = g.usedH; }
        else if (d === 1) { if (i <= 0 || g.hz[cell - 1]) continue; ni--; step = X[i] - X[ni]; at = cell - 1; used = g.usedH; }
        else if (d === 2) { if (j >= H - 1 || g.vt[cell]) continue; nj++; step = Y[nj] - Y[j]; at = cell; used = g.usedV; }
        else { if (j <= 0 || g.vt[cell - W]) continue; nj--; step = Y[j] - Y[nj]; at = cell - W; used = g.usedV; }
        const nk = (nj * W + ni) * 4 + d, c = cost[k] + step * (1 + CROWD * Math.min(3, used[at])) + (d === dir ? 0 : TURN);
        if (c < cost[nk]) { cost[nk] = c; from[nk] = k; push(nk, c + est(ni, nj)); }
      }
    }
    if (bestEnd < 0) return null;
    const path = []; let k = bestEnd; while (k >= 0) { path.push(k); if (from[k] < 0) break; k = from[k]; }
    path.reverse();
    for (let q = 1; q < path.length; q++) { const a = path[q - 1] >> 2, b = path[q] >> 2, lo = Math.min(a, b); if (Math.abs(a - b) === 1) g.usedH[lo]++; else g.usedV[lo]++; }
    return { points: path.map((q) => { const cell = q >> 2, i = cell % W; return [X[i], Y[(cell - i) / W]]; }), start: startOf.get(path[0]), end: goal.get(bestEnd) };
  }
  function tidyPath(pts) {
    const res = [];
    for (const q of pts) { const a = res[res.length - 2], b = res[res.length - 1]; if (b && b[0] === q[0] && b[1] === q[1]) continue; if (a && b && ((a[0] === b[0] && b[0] === q[0]) || (a[1] === b[1] && b[1] === q[1]))) res[res.length - 1] = q; else res.push(q); }
    return res;
  }
  const cuts = (cards, a, b) => cards.some((n) => Math.max(a[0], b[0]) > n.x - 3 && Math.min(a[0], b[0]) < n.x + n.w + 3 && Math.max(a[1], b[1]) > n.y - 3 && Math.min(a[1], b[1]) < n.y + n.h + 3);
  // lines that would lie on top of each other are moved a few points apart
  function separate(paths, cards) {
    const segs = [];
    for (const p of paths) for (let i = 1; i < p.length - 2; i++) { const a = p[i], b = p[i + 1], vert = a[0] === b[0]; segs.push({ p, i, vert, at: vert ? a[0] : a[1], lo: Math.min(vert ? a[1] : a[0], vert ? b[1] : b[0]), hi: Math.max(vert ? a[1] : a[0], vert ? b[1] : b[0]) }); }
    segs.sort((a, b) => a.vert - b.vert || a.at - b.at || a.lo - b.lo);
    const done = new Set();
    for (let i = 0; i < segs.length; i++) {
      if (done.has(i)) continue; const group = [segs[i]]; done.add(i); let hi = segs[i].hi;
      for (let j = i + 1; j < segs.length && segs[j].vert === segs[i].vert && segs[j].at - segs[i].at < 5; j++) if (!done.has(j) && segs[j].lo < hi - 6 && segs[j].hi > segs[i].lo + 6) { group.push(segs[j]); done.add(j); hi = Math.max(hi, segs[j].hi); }
      if (group.length < 2) continue;
      const mean = (q) => { const a = q.p[q.i - 1], b = q.p[q.i + 2], k = q.vert ? 0 : 1; return a[k] + b[k]; };
      group.sort((a, b) => mean(a) - mean(b));
      group.forEach((q, n) => { const shift = Math.round((n - (group.length - 1) / 2) * 7), k = q.vert ? 0 : 1, a = q.p[q.i].slice(), b = q.p[q.i + 1].slice(); a[k] += shift; b[k] += shift; if (!shift || cuts(cards, a, b)) return; q.p[q.i] = a; q.p[q.i + 1] = b; });
    }
  }
  // cards: {id,x,y,w,h}; links: {id,a,b}. Returns Map id -> {points, sa, sb}; empty when the board is too big to route
  function route(cards, links) {
    const res = new Map(), by = new Map(cards.map((n) => [n.id, n]));
    const todo = links.filter((e) => by.has(e.a) && by.has(e.b) && e.a !== e.b);
    if (!todo.length || cards.length > 260 || todo.length > 220) return res;
    const length = (e) => Math.abs(cx(by.get(e.a)) - cx(by.get(e.b))) + Math.abs(cy(by.get(e.a)) - cy(by.get(e.b)));
    todo.sort((a, b) => length(a) - length(b));
    // pass one: which sides each link wants
    const first = grid(cards, []), sides = new Map();
    const ends = (g, n, side, pt, penalty) => { const st = stubOf(pt, side), i = g.ix.get(st[0]), j = g.iy.get(st[1]); return i === undefined || j === undefined ? null : { i, j, dir: SIDES.indexOf(side), side, pt, cost: penalty || 0 }; };
    for (const e of todo) {
      const A = by.get(e.a), B = by.get(e.b);
      const r = find(first, SIDES.map((sd) => ends(first, A, sd, portOf(A, sd, 0.5))).filter(Boolean), SIDES.map((sd) => ends(first, B, sd, portOf(B, sd, 0.5))).filter(Boolean));
      if (r) sides.set(e.id, { a: r.start.side, b: r.end.side });
    }
    // pass two: several links on one side get their own places along it; two facing ends are lined up into one straight stroke
    const groups = new Map();
    for (const e of todo) { const sd = sides.get(e.id); if (!sd) continue; for (const [end, card, other] of [["a", e.a, e.b], ["b", e.b, e.a]]) { const key = card + "|" + sd[end]; if (!groups.has(key)) groups.set(key, []); groups.get(key).push({ e, end, other: by.get(other) }); } }
    const place = new Map();
    for (const [key, list] of groups) { const side = key.slice(key.lastIndexOf("|") + 1), flat = side === "t" || side === "b"; list.sort((u, v) => (flat ? cx(u.other) - cx(v.other) : cy(u.other) - cy(v.other))); list.forEach((q, i) => place.set(q.e.id + q.end, { f: (i + 1) / (list.length + 1), alone: list.length === 1 })); }
    const ports = new Map();
    for (const e of todo) {
      const sd = sides.get(e.id); if (!sd) continue; const A = by.get(e.a), B = by.get(e.b), pa = place.get(e.id + "a"), pb = place.get(e.id + "b");
      const p = portOf(A, sd.a, pa.f), q = portOf(B, sd.b, pb.f);
      const facing = (sd.a === "r" && sd.b === "l") || (sd.a === "l" && sd.b === "r") ? 1 : (sd.a === "b" && sd.b === "t") || (sd.a === "t" && sd.b === "b") ? 0 : -1;
      if (facing >= 0) {
        const lo = facing ? Math.max(A.y, B.y) : Math.max(A.x, B.x), hi = facing ? Math.min(A.y + A.h, B.y + B.h) : Math.min(A.x + A.w, B.x + B.w);
        if (hi - lo > 40) { const clamp = (v) => Math.max(lo + 16, Math.min(hi - 16, v)); if (pa.alone && pb.alone) p[facing] = q[facing] = (lo + hi) / 2; else if (pa.alone) p[facing] = clamp(q[facing]); else if (pb.alone) q[facing] = clamp(p[facing]); }
      }
      ports.set(e.id, { a: [Math.round(p[0]), Math.round(p[1])], b: [Math.round(q[0]), Math.round(q[1])], sa: sd.a, sb: sd.b });
    }
    const extra = []; for (const q of ports.values()) extra.push(stubOf(q.a, q.sa), stubOf(q.b, q.sb));
    const second = grid(cards, extra);
    for (const e of todo) {
      const q = ports.get(e.id); if (!q) continue;
      const r = find(second, [ends(second, by.get(e.a), q.sa, q.a)].filter(Boolean), [ends(second, by.get(e.b), q.sb, q.b)].filter(Boolean));
      if (r) res.set(e.id, { points: tidyPath([q.a].concat(r.points, [q.b])), sa: q.sa, sb: q.sb });
    }
    separate(Array.from(res.values(), (v) => v.points), cards);
    for (const v of res.values()) v.points = tidyPath(v.points).map((q) => [Math.round(q[0]), Math.round(q[1])]);
    return res;
  }
  // an SVG path with rounded corners, and the middle of the longest stretch (for the label)
  function pathD(pts, radius) {
    let d = "M" + pts[0][0] + " " + pts[0][1];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1], r1 = Math.hypot(b[0] - a[0], b[1] - a[1]), r2 = Math.hypot(c[0] - b[0], c[1] - b[1]), r = Math.min(radius || 12, r1 / 2, r2 / 2);
      if (r < 1) { d += " L" + b[0] + " " + b[1]; continue; }
      d += " L" + (b[0] - ((b[0] - a[0]) / r1) * r) + " " + (b[1] - ((b[1] - a[1]) / r1) * r) + " Q" + b[0] + " " + b[1] + " " + (b[0] + ((c[0] - b[0]) / r2) * r) + " " + (b[1] + ((c[1] - b[1]) / r2) * r);
    }
    const z = pts[pts.length - 1]; d += " L" + z[0] + " " + z[1];
    let best = 0, mid = { x: pts[0][0], y: pts[0][1] }, total = 0;
    for (let i = 1; i < pts.length; i++) { const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); total += len; if (len > best) { best = len; mid = { x: (pts[i][0] + pts[i - 1][0]) / 2, y: (pts[i][1] + pts[i - 1][1]) / 2 }; } }
    return { d, mid, length: total };
  }
  // a stored route stays good only while both cards are where it was laid for
  const stamp = (a, b) => [a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h].map(Math.round).join(",");

  // a handful of cards put in order where they are: linked ones along their links, the rest in an even grid in reading order
  function pack(list, edges) {
    const groups = components(list, edges), linked = groups.filter((c) => c.length > 1), loose = reading([].concat(...groups.filter((c) => c.length === 1))), cards = new Map();
    let y = 0, wide = 0;
    for (const comp of linked) { const b = layered(comp, edges); for (const [id, x, py] of b.put) cards.set(id, { x: Math.round(x), y: Math.round(y + py) }); y += b.h + GAP * 2; wide = Math.max(wide, b.w); }
    if (loose.length) {
      // as many columns as the cards already stand in, but not a ribbon
      const rowsNow = []; for (const n of loose) { const r = rowsNow.find((q) => Math.abs(cy(n) - q.cy) < Math.max(n.h, q.h) * 0.5); if (r) r.n++; else rowsNow.push({ cy: cy(n), h: n.h, n: 1 }); }
      const wanted = Math.max(...rowsNow.map((r) => r.n)), cols = Math.max(1, Math.min(wanted > 1 ? wanted : Math.ceil(Math.sqrt(loose.length)), 5, loose.length));
      const colW = Math.max(...loose.map((n) => n.w));
      for (let i = 0; i < loose.length; i += cols) { const row = loose.slice(i, i + cols); row.forEach((n, k) => cards.set(n.id, { x: Math.round(k * (colW + COLGAP)), y: Math.round(y) })); y += Math.max(...row.map((n) => n.h)) + GAP; }
    }
    return cards;
  }

  // ---------------------------------------------------------------- the other shapes: trees, a radial map, a circle, a grid
  const size = (n) => (n.w + n.h) / 2;
  // pushes cards that still lie on each other apart along the shorter way
  function unstack(list, pos, gap) {
    for (let it = 0; it < 300; it++) {
      let moved = false;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], p = pos.get(a.id), q = pos.get(b.id);
        const dx = q.x + b.w / 2 - (p.x + a.w / 2), dy = q.y + b.h / 2 - (p.y + a.h / 2), ox = (a.w + b.w) / 2 + gap - Math.abs(dx), oy = (a.h + b.h) / 2 + gap - Math.abs(dy);
        if (ox <= 0.5 || oy <= 0.5) continue;
        moved = true;
        if (ox < oy) { const k = (ox / 2) * (dx < 0 ? -1 : 1); p.x -= k; q.x += k; } else { const k = (oy / 2) * (dy < 0 ? -1 : 1); p.y -= k; q.y += k; }
      }
      if (!moved) break;
    }
  }
  const boxed = (list, pos) => {
    const x = Math.min(...list.map((n) => pos.get(n.id).x)), y = Math.min(...list.map((n) => pos.get(n.id).y));
    let w = 0, h = 0; for (const n of list) { const p = pos.get(n.id); p.x -= x; p.y -= y; w = Math.max(w, p.x + n.w); h = Math.max(h, p.y + n.h); }
    return { w, h, pos };
  };
  function radial(comp, edges, rootId, gap) {
    const by = new Map(comp.map((n) => [n.id, n])), und = new Map(comp.map((n) => [n.id, []])), has = new Set();
    for (const e of edges) if (by.has(e.a) && by.has(e.b) && e.a !== e.b) { und.get(e.a).push(e.b); und.get(e.b).push(e.a); has.add(e.b); }
    const byDegree = (l) => l.slice().sort((a, b) => und.get(b.id).length - und.get(a.id).length);
    const root = by.has(rootId) ? rootId : (byDegree(comp.filter((n) => !has.has(n.id)))[0] || byDegree(comp)[0]).id;
    const depth = new Map([[root, 0]]), kids = new Map(comp.map((n) => [n.id, []])), q = [root];
    for (let i = 0; i < q.length; i++) for (const t of und.get(q[i])) if (!depth.has(t)) { depth.set(t, depth.get(q[i]) + 1); kids.get(q[i]).push(t); q.push(t); }
    const weight = new Map(); for (let i = q.length - 1; i >= 0; i--) { const k = kids.get(q[i]); weight.set(q[i], k.length ? k.reduce((s, c) => s + weight.get(c), 0) : size(by.get(q[i])) + gap); }
    const angle = new Map(), span = new Map([[root, [-Math.PI, Math.PI]]]);
    for (const id of q) {
      const [a0, a1] = span.get(id), k = kids.get(id), total = k.reduce((s, c) => s + weight.get(c), 0); angle.set(id, (a0 + a1) / 2);
      let at = a0; for (const c of k) { const part = ((a1 - a0) * weight.get(c)) / total; span.set(c, [at, at + part]); at += part; }
    }
    const rings = []; for (const id of q) (rings[depth.get(id)] = rings[depth.get(id)] || []).push(id);
    const radius = [0];
    for (let d = 1; d < rings.length; d++) {
      const reach = (l) => Math.max(...l.map((id) => size(by.get(id)))) / 2;
      let r = radius[d - 1] + reach(rings[d - 1]) + reach(rings[d]) + gap * 2;
      if (rings[d].length > 1) r = Math.max(r, Math.min(r * 2.2, rings[d].reduce((s, id) => s + size(by.get(id)) + gap, 0) / (2 * Math.PI)));
      radius[d] = r;
    }
    const pos = new Map(); for (const id of q) { const n = by.get(id), r = radius[depth.get(id)], a = angle.get(id); pos.set(id, { x: Math.cos(a) * r * 1.2 - n.w / 2, y: Math.sin(a) * r - n.h / 2 }); }
    unstack(comp, pos, gap);
    tighten(comp, pos, root, gap);
    return boxed(comp, pos);
  }
  // each card, nearest first, slides toward the centre card while it keeps its distance from all the others
  function tighten(list, pos, rootId, gap) {
    const by = new Map(list.map((n) => [n.id, n])), r = by.get(rootId), c = { x: pos.get(rootId).x + r.w / 2, y: pos.get(rootId).y + r.h / 2 };
    const centre = (n) => ({ x: pos.get(n.id).x + n.w / 2, y: pos.get(n.id).y + n.h / 2 }), far = (n) => Math.hypot(centre(n).x - c.x, centre(n).y - c.y);
    const free = (n, x, y) => list.every((o) => { if (o === n) return true; const q = pos.get(o.id); return x >= q.x + o.w + gap - 0.5 || x + n.w + gap - 0.5 <= q.x || y >= q.y + o.h + gap - 0.5 || y + n.h + gap - 0.5 <= q.y; });
    for (let pass = 0; pass < 3; pass++) for (const n of list.filter((q) => q.id !== rootId).sort((a, b) => far(a) - far(b))) {
      const p = pos.get(n.id), from = centre(n); let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2, x = c.x + (from.x - c.x) * (1 - mid) - n.w / 2, y = c.y + (from.y - c.y) * (1 - mid) - n.h / 2; if (free(n, x, y)) lo = mid; else hi = mid; }
      if (lo > 0.001) { p.x = c.x + (from.x - c.x) * (1 - lo) - n.w / 2; p.y = c.y + (from.y - c.y) * (1 - lo) - n.h / 2; }
    }
  }
  function tree(comp, edges, down) {
    const list = down ? comp.map((n) => ({ id: n.id, x: n.y, y: n.x, w: n.h, h: n.w })) : comp;
    const b = layered(list, edges), pos = new Map(b.put.map(([id, x, y]) => [id, down ? { x: y, y: x } : { x, y }]));
    return boxed(comp, pos);
  }
  function circle(list, edges, gap, mainId) {
    // the main card, or the one most cards hang on, stands in the middle; the rest go round it in the order of their links
    const degree = new Map(list.map((n) => [n.id, 0])); for (const e of edges) { if (degree.has(e.a) && degree.has(e.b) && e.a !== e.b) { degree.set(e.a, degree.get(e.a) + 1); degree.set(e.b, degree.get(e.b) + 1); } }
    const busiest = list.slice().sort((a, b) => degree.get(b.id) - degree.get(a.id))[0];
    const hub = list.find((n) => n.id === mainId) || (list.length > 3 && degree.get(busiest.id) >= Math.max(3, (list.length - 1) * 0.6) ? busiest : null);
    const order = follow(reading(list.filter((n) => n !== hub)), edges), pos = new Map();
    if (hub) pos.set(hub.id, { x: -hub.w / 2, y: -hub.h / 2 });
    if (!order.length) return boxed(list, pos);
    const apart = (a, p, b, q) => p.x >= q.x + b.w + gap || p.x + a.w + gap <= q.x || p.y >= q.y + b.h + gap || p.y + a.h + gap <= q.y;
    const STRETCH = 1.35, at = (n, R, t) => ({ x: Math.cos(t) * R * STRETCH - n.w / 2, y: Math.sin(t) * R - n.h / 2 });
    const TAU = Math.PI * 2, START = -Math.PI / 2;
    // goes round at radius R giving every card the first angle at which it touches nobody; extra spreads them evenly
    const around = (R, extra) => {
      const placed = []; let t = START;
      for (let i = 0; i < order.length; i++) {
        const n = order[i];
        const clear = (a) => { const p = at(n, R, a); if (hub && !apart(n, p, hub, pos.get(hub.id))) return false; return placed.every((q) => apart(n, p, q.n, q.p)); };
        if (i) { const step = Math.min(0.02, 14 / (R * STRETCH)); let a = t + extra; while (!clear(a) && a < START + TAU) a += step; if (a >= START + TAU) return null; let lo = Math.max(t, a - step), hi = a; for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (clear(m)) hi = m; else lo = m; } t = hi; } else if (!clear(t)) return null;
        placed.push({ n, p: at(n, R, t), t });
      }
      return placed;
    };
    let lo = Math.max(...order.map((n) => n.h)) / 2, hi = Math.max(lo * 2, order.reduce((a, n) => a + size(n) + gap, 0) / 3);
    for (let i = 0; i < 12 && !around(hi, 0); i++) hi *= 1.5;
    for (let i = 0; i < 22 && hi - lo > 4; i++) { const m = (lo + hi) / 2; if (around(m, 0)) hi = m; else lo = m; }
    // what is left of the full turn is shared out between the neighbours
    let best = around(hi, 0), a = 0, b = TAU / order.length;
    for (let i = 0; best && i < 20; i++) { const m = (a + b) / 2, got = around(hi, m); const last = got && got[got.length - 1]; if (got && last.t + m <= START + TAU + 0.001 && (got.length < 2 || apart(last.n, last.p, got[0].n, got[0].p))) { best = got; a = m; } else b = m; }
    if (!best) { const b2 = even(list, edges); return b2; }
    for (const q of best) pos.set(q.n.id, q.p);
    return boxed(list, pos);
  }
  function even(list, edges, columns) {
    const order = follow(reading(list), edges);
    const stack = (cols) => {
      const column = Array.from({ length: cols }, () => ({ h: 0, w: 0, items: [] }));
      // reading order goes along the top, then each next card goes to the column that ends highest (leftmost of equals)
      for (const n of order) { let to = column[0]; for (const k of column) if (k.h < to.h - 24) to = k; to.items.push([n, to.h]); to.h += n.h + GAP; to.w = Math.max(to.w, n.w); }
      const pos = new Map(); let x = 0, h = 0;
      for (const k of column) { if (!k.items.length) continue; for (const [n, y] of k.items) pos.set(n.id, { x: x + (k.w - n.w) / 2, y }); x += k.w + COLGAP; h = Math.max(h, k.h - GAP); }
      return { pos, w: x - COLGAP, h };
    };
    if (columns) return boxed(order, stack(Math.max(1, Math.min(order.length, columns))).pos);
    // as many columns as let the whole grid be shown largest on a wide screen, with the least left empty
    const area = order.reduce((a, n) => a + n.w * n.h, 0); let best = null;
    for (let cols = 1; cols <= Math.min(order.length, 14); cols++) { const g = stack(cols), score = Math.min(1700 / Math.max(1, g.w), 860 / Math.max(1, g.h)) * (0.75 + 0.25 * Math.min(1, area / Math.max(1, g.w * g.h))); if (!best || score > best.score + 1e-9) best = { score, g }; }
    return boxed(order, best.g.pos);
  }
  // the tree seen from one card: along the arrows first, then whatever hangs on the rest; children in their present order
  function spanning(comp, edges, rootId, down) {
    const by = new Map(comp.map((n) => [n.id, n])), out = new Map(comp.map((n) => [n.id, []])), und = new Map(comp.map((n) => [n.id, []])), into = new Map(comp.map((n) => [n.id, 0]));
    for (const e of edges) if (by.has(e.a) && by.has(e.b) && e.a !== e.b) { out.get(e.a).push(e.b); und.get(e.a).push(e.b); und.get(e.b).push(e.a); into.set(e.b, into.get(e.b) + 1); }
    const busiest = (l) => l.slice().sort((a, b) => out.get(b.id).length - out.get(a.id).length || und.get(b.id).length - und.get(a.id).length)[0];
    const root = by.has(rootId) ? rootId : (busiest(comp.filter((n) => !into.get(n.id))) || busiest(comp)).id;
    const kids = new Map(comp.map((n) => [n.id, []])), seen = new Set([root]), q = [root];
    const across = (id) => (down ? cx(by.get(id)) : cy(by.get(id)));
    const take = (from, list) => { for (const t of list.filter((t) => !seen.has(t)).sort((a, b) => across(a) - across(b))) { if (seen.has(t)) continue; seen.add(t); kids.get(from).push(t); q.push(t); } };
    for (let i = 0; i < q.length; i++) take(q[i], out.get(q[i]));
    // cards that only point into the tree join it where they point
    for (let i = 0; i < q.length; i++) take(q[i], und.get(q[i]));
    return { root, kids, by };
  }
  // a tidy tree: each card beside the middle of its own children, no two subtrees ever overlap. grow: 1 right/down, -1 left/up
  function grow(tree, ids, rootBox, down, dir, pos) {
    const { kids, by } = tree, along = (n) => (down ? n.h : n.w), across = (n) => (down ? n.w : n.h);
    const span = new Map(), depthOf = new Map(), order = [], stack = ids.map((id) => [id, 1]);
    while (stack.length) { const [id, d] = stack.pop(); depthOf.set(id, d); order.push(id); for (const k of kids.get(id)) stack.push([k, d + 1]); }
    for (let i = order.length - 1; i >= 0; i--) { const id = order[i], ks = kids.get(id); span.set(id, Math.max(across(by.get(id)), ks.reduce((a, k) => a + span.get(k), 0) + GAP * Math.max(0, ks.length - 1))); }
    const wide = []; for (const id of order) wide[depthOf.get(id)] = Math.max(wide[depthOf.get(id)] || 0, along(by.get(id)));
    const at = [0]; let edge = along(rootBox) / 2; for (let d = 1; d < wide.length; d++) { at[d] = edge + LAYERGAP + wide[d] / 2; edge = at[d] + wide[d] / 2; }
    const total = ids.reduce((a, k) => a + span.get(k), 0) + GAP * Math.max(0, ids.length - 1);
    const todo = []; let from = -total / 2; for (const id of ids) { todo.push([id, from]); from += span.get(id) + GAP; }
    while (todo.length) {
      const [id, start] = todo.pop(), n = by.get(id), mid = start + span.get(id) / 2, a = dir * at[depthOf.get(id)];
      pos.set(id, down ? { x: mid - n.w / 2, y: a - n.h / 2 } : { x: a - n.w / 2, y: mid - n.h / 2 });
      const ks = kids.get(id); let s0 = mid - (ks.reduce((t, k) => t + span.get(k), 0) + GAP * Math.max(0, ks.length - 1)) / 2;
      for (const k of ks) { todo.push([k, s0]); s0 += span.get(k) + GAP; }
    }
    return total;
  }
  function rooted(comp, edges, rootId, down) {
    const t = spanning(comp, edges, rootId, down), r = t.by.get(t.root), pos = new Map([[t.root, { x: -r.w / 2, y: -r.h / 2 }]]);
    grow(t, t.kids.get(t.root), r, down, 1, pos);
    return boxed(comp, pos);
  }
  // the map that grows both ways from its centre: the branches are dealt to the two sides so that both come out equally tall
  function mind(comp, edges, rootId) {
    const t = spanning(comp, edges, rootId, false), r = t.by.get(t.root), first = t.kids.get(t.root);
    const weight = (id) => { const ks = t.kids.get(id); return ks.length ? Math.max(t.by.get(id).h, ks.reduce((a, k) => a + weight(k), 0) + GAP * (ks.length - 1)) : t.by.get(id).h; };
    const all = first.reduce((a, k) => a + weight(k), 0), right = [], left = []; let got = 0;
    for (const id of first) { const w = weight(id); if (got + w / 2 <= all / 2 || !right.length) { right.push(id); got += w; } else left.push(id); }
    const pos = new Map([[t.root, { x: -r.w / 2, y: -r.h / 2 }]]);
    grow(t, right, r, false, 1, pos); grow(t, left, r, false, -1, pos);
    return boxed(comp, pos);
  }
  // what kind of board this is, so that the smart choice can say what it saw
  function analyze(nodes, edges) {
    const frames = nodes.filter((n) => n.group).length, cards = nodes.filter((n) => !n.group && !n.locked);
    if (frames) return { kind: "frames" };
    const groups = components(cards, edges), linked = groups.filter((c) => c.length > 1);
    if (!linked.length) return { kind: "loose" };
    const big = linked.slice().sort((a, b) => b.length - a.length)[0];
    if (big.length < Math.max(3, cards.length * 0.6)) return { kind: "groups" };
    const inside = new Set(big.map((n) => n.id)), links = edges.filter((e) => inside.has(e.a) && inside.has(e.b) && e.a !== e.b);
    const pairs = new Set(links.map((e) => (e.a < e.b ? e.a + " " + e.b : e.b + " " + e.a))).size;
    if (pairs > big.length - 1 + Math.floor(big.length * 0.15)) return { kind: "net" };
    const t = spanning(big, links, "", false), most = Math.max(...Array.from(t.kids.values(), (k) => k.length));
    if (most <= 1) return { kind: "chain" };
    return { kind: t.kids.get(t.root).length >= 4 && big.length >= 9 ? "mind" : "tree", root: t.root };
  }

  // blocks of unlinked groups side by side, in rows no wider than a screen shape allows
  function shelve(blocks) {
    blocks.sort((a, b) => (b.first ? 1 : 0) - (a.first ? 1 : 0) || b.h * b.w - a.h * a.w);
    const area = blocks.reduce((s, b) => s + (b.w + BLOCKGAP) * (b.h + BLOCKGAP), 0), limit = Math.max(...blocks.map((b) => b.w), Math.sqrt(area * 1.8));
    const pos = new Map(); let x = 0, y = 0, tall = 0, wide = 0;
    for (const b of blocks) { if (x && x + b.w > limit) { x = 0; y += tall + BLOCKGAP; tall = 0; } for (const [id, p] of b.pos) pos.set(id, { x: x + p.x, y: y + p.y }); x += b.w + BLOCKGAP; wide = Math.max(wide, x - BLOCKGAP); tall = Math.max(tall, b.h); }
    return { w: wide, h: y + tall, pos };
  }
  // type: lr, td, radial, circle, grid, pack. Returns {w, h, pos: Map id -> {x, y}} counted from the top left corner
  function shape(list, edges, o) {
    if (!list.length) return { w: 0, h: 0, pos: new Map() };
    const type = (o && o.type) || "pack";
    return spaced(o && o.space, () => {
      let b;
      const main = o && o.root;
      if (type === "grid") b = even(list, edges, o.columns);
      else if (type === "circle") b = circle(list, edges, GAP, main);
      else if (type === "pack") { const m = pack(list, edges), pos = new Map(); for (const [id, p] of m) pos.set(id, { x: p.x, y: p.y }); b = boxed(list, pos); }
      else {
        const groups = components(list, edges), linked = groups.filter((c) => c.length > 1), loose = [].concat(...groups.filter((c) => c.length === 1));
        const holds = (c) => !!main && c.some((n) => n.id === main);
        // trees are drawn as trees; a web of many cross links is better in layers, unless a main card says where to start
        const treeLike = (c) => { const ids = new Set(c.map((n) => n.id)); return new Set(edges.filter((e) => ids.has(e.a) && ids.has(e.b) && e.a !== e.b).map((e) => (e.a < e.b ? e.a + " " + e.b : e.b + " " + e.a))).size <= c.length - 1 + Math.floor(c.length * 0.15); };
        const blocks = linked.map((c) => Object.assign(type === "radial" ? radial(c, edges, main, GAP) : type === "mind" ? mind(c, edges, holds(c) ? main : "") : holds(c) || treeLike(c) ? rooted(c, edges, holds(c) ? main : "", type === "td") : tree(c, edges, type === "td"), { first: holds(c) }));
        if (loose.length) blocks.push(even(loose, edges));
        b = blocks.length === 1 ? blocks[0] : shelve(blocks);
      }
      for (const p of b.pos.values()) { p.x = Math.round(p.x); p.y = Math.round(p.y); }
      return b;
    });
  }

  // ---------------------------------------------------------------- combed links: many arrows of one card leave it as a few
  // trunks and part on the way. Pure geometry, worked out whenever the links are drawn, so it follows the cards.
  const OPPOSITE = { r: "l", l: "r", t: "b", b: "t" };
  const mid2 = (n) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });
  const sideTo = (from, to) => { const dx = to.x - from.x, dy = to.y - from.y; return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "r" : "l") : (dy > 0 ? "b" : "t"); };
  const onSide = (n, side, f) => { const q = portOf(n, side, f); return { x: q[0], y: q[1] }; };
  // cuts the ring of directions into runs: cards of one run lie close in direction, and the runs are of comparable size
  function split(around, want) {
    const n = around.length; if (want <= 1) return [around.map((q) => q.t)]; if (want >= n) return around.map((q) => [q.t]);
    const gaps = around.map((q, i) => ({ i, g: (i === n - 1 ? around[0].a + Math.PI * 2 : around[i + 1].a) - q.a })).sort((a, b) => b.g - a.g || a.i - b.i);
    // very many arrows: cut at the widest empty angles, which is quick and good enough there
    if (n > 40) { const cuts = new Set(gaps.slice(0, want).map((q) => q.i)), from = (gaps[0].i + 1) % n, res = [[]]; for (let k = 0; k < n; k++) { const i = (from + k) % n; res[res.length - 1].push(around[i].t); if (cuts.has(i) && k < n - 1) res.push([]); } return res; }
    const share = n / want; let best = null;
    // the ring is opened at one of its widest gaps in turn, and the best split of that line is found exactly
    for (const open of gaps.slice(0, Math.min(8, n))) {
      const from = (open.i + 1) % n, line = [], ang = []; let last = -Infinity;
      for (let k = 0; k < n; k++) { const q = around[(from + k) % n]; let a = q.a; while (a < last) a += Math.PI * 2; last = a; line.push(q.t); ang.push(a); }
      const S = [0], Q = [0]; for (const a of ang) { S.push(S[S.length - 1] + a); Q.push(Q[Q.length - 1] + a * a); }
      const cost = (i, j) => { const m = j - i, sum = S[j] - S[i]; return Q[j] - Q[i] - (sum * sum) / m + 0.35 * ((m - share) / share) ** 2; };
      const T = [[0].concat(Array(n).fill(Infinity))], from2 = [];
      for (let k = 1; k <= want; k++) { T[k] = Array(n + 1).fill(Infinity); from2[k] = []; for (let j = k; j <= n; j++) for (let i = k - 1; i < j; i++) { const c = T[k - 1][i] + cost(i, j); if (c < T[k][j]) { T[k][j] = c; from2[k][j] = i; } } }
      if (!best || T[want][n] < best.c - 1e-9) { const res = []; for (let k = want, j = n; k > 0; k--) { const i = from2[k][j]; res.unshift(line.slice(i, j)); j = i; } best = { c: T[want][n], res }; }
    }
    return best.res;
  }
  // targets: [{id, x, y, w, h}]; count: 0 = as many trunks as there are directions (at most three); elbow: right angles.
  // Returns Map id -> {d, p, q, c1, c2, mid, junction, trunk, lead, size}
  function comb(src, targets, count, elbow) {
    const res = new Map(); if (targets.length < 2) return res;
    const C = mid2(src);
    // by direction round the card, measured in the card's own proportions
    const around = targets.map((t) => { const m = mid2(t); return { t, a: Math.atan2((m.y - C.y) / Math.max(1, src.h), (m.x - C.x) / Math.max(1, src.w)) }; }).sort((a, b) => a.a - b.a || (a.t.id < b.t.id ? -1 : 1));
    const sides = new Set(targets.map((t) => sideTo(C, mid2(t)))), want = Math.max(1, Math.min(targets.length, count || Math.min(3, sides.size)));
    // "by direction" is taken literally: one trunk for each side the cards stand on
    const groups = !count && sides.size <= 3 ? SIDES.map((side) => around.filter((q) => sideTo(C, mid2(q.t)) === side).map((q) => q.t)) : split(around, want);
    const made = groups.filter((g) => g.length).map((list) => { const c = { x: list.reduce((a, t) => a + mid2(t).x, 0) / list.length, y: list.reduce((a, t) => a + mid2(t).y, 0) / list.length }; return { list, c, side: sideTo(C, c) }; });
    for (const side of SIDES) {
      const here = made.filter((g) => g.side === side); here.sort((a, b) => (side === "t" || side === "b" ? a.c.x - b.c.x : a.c.y - b.c.y));
      here.forEach((g, i) => { g.f = (i + 1) / (here.length + 1); });
    }
    for (const g of made) {
      const v = VEC[g.side], flat = v[0] !== 0, P = onSide(src, g.side, g.f);
      // how far each card lies ahead of the side the trunk leaves from
      const ahead = (t) => (g.side === "r" ? t.x - P.x : g.side === "l" ? P.x - (t.x + t.w) : g.side === "b" ? t.y - P.y : P.y - (t.y + t.h));
      const front = g.list.map(ahead).filter((d) => d > 24), reach = front.length ? Math.max(28, Math.min(170, Math.min(...front) * (g.list.length > 1 ? 0.45 : 0.3))) : 36;
      const J = { x: P.x + v[0] * reach, y: P.y + v[1] * reach };
      g.list.forEach((t, i) => {
        const entry = ahead(t) > 24 ? OPPOSITE[g.side] : sideTo(mid2(t), J), Q = onSide(t, entry, 0.5), n = VEC[entry];
        let d, c1, c2, mid;
        if (elbow) {
          const corner = entry === OPPOSITE[g.side] ? [flat ? [J.x, Q.y] : [Q.x, J.y]] : n[0] === 0 ? (flat ? [[Q.x, J.y]] : [[J.x, J.y + (Q.y - J.y) / 2], [Q.x, J.y + (Q.y - J.y) / 2]]) : (flat ? [[J.x + (Q.x - J.x) / 2, J.y], [J.x + (Q.x - J.x) / 2, Q.y]] : [[J.x, Q.y]]);
          const pts = tidyPath([[P.x, P.y], [J.x, J.y]].concat(corner, [[Q.x, Q.y]]).map((q) => [Math.round(q[0]), Math.round(q[1])])), path = pathD(pts, 12);
          d = path.d; mid = path.mid; c1 = pts[1]; c2 = pts[pts.length - 2];
        } else {
          const h = Math.max(24, Math.min(220, Math.hypot(Q.x - J.x, Q.y - J.y) * 0.5));
          const room = (axis) => Math.max(18, Math.min(h, Math.abs((Q.x - J.x) * axis[0] + (Q.y - J.y) * axis[1]) * 0.9)), h1 = room(v), h2 = room(n);
          c1 = [J.x + v[0] * h1, J.y + v[1] * h1]; c2 = [Q.x + n[0] * h2, Q.y + n[1] * h2];
          d = "M" + P.x + " " + P.y + " L" + J.x + " " + J.y + " C" + c1[0] + " " + c1[1] + " " + c2[0] + " " + c2[1] + " " + Q.x + " " + Q.y;
          mid = { x: (J.x + 3 * c1[0] + 3 * c2[0] + Q.x) / 8, y: (J.y + 3 * c1[1] + 3 * c2[1] + Q.y) / 8 };
        }
        res.set(t.id, { d, p: P, q: Q, c1, c2, mid, junction: J, trunk: "M" + P.x + " " + P.y + " L" + J.x + " " + J.y, lead: i === 0 && g.list.length > 1, size: g.list.length });
      });
    }
    return res;
  }
  // a card's setting: "" none, "auto" or "1".."4", with "e" added for right angles
  const combOpts = (v) => { const m = /^(auto|[1-4])(e?)$/.exec(String(v || "")); return m ? { count: m[1] === "auto" ? 0 : +m[1], elbow: !!m[2] } : null; };

  const api = { analyze, comb, combOpts, smart: (n, e, o) => spaced(o && o.space, () => smart(n, e, o)), frame: (g, m, e, k) => spaced(k, () => frame(g, m, e)), pack, shape, route, pathD, stamp, PAD, HEAD };
  if (typeof window !== "undefined") window.__bsLayout = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();

// The board's smart layout: a pure function from cards and links to new positions.
// Rules, in order of importance:
//  1. a frame stays one block: its cards are laid out inside it, frames never overlap;
//  2. the order a person already made is kept (numbered frame titles, then reading order); links only refine it;
//  3. free cards that sat above or below everything stay a header or a footer across the whole width;
//  4. long blocks are folded into several columns so that the whole board fits a wide screen as large as possible.
(() => {
  "use strict";
  const GAP = 28, COLGAP = 24, PAD = 24, HEAD = 64, BLOCKGAP = 48, BANDGAP = 48, LAYERGAP = 96;
  const SCREEN = { w: 1700, h: 860 };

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
  function smart(nodes, edges) {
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
    for (let step = 0; step <= 40; step++) {
      const limit = lowest + ((highest - lowest) * step) / 40;
      const built = ordered.map((b) => Object.assign({ src: b }, b.graph ? layered(b.graph, edges) : stackBlock(b.list, limit, !!b.frame)));
      for (let count = 1; count <= Math.min(3, built.length || 1); count++) {
        const rs = rows(built, count), m = measure(rs), bandH = (head.length ? Math.max(...head.map((n) => n.h)) + BANDGAP : 0) + (foot.length ? Math.max(...foot.map((n) => n.h)) + BANDGAP : 0);
        const fit = Math.min(SCREEN.w / Math.max(1, m.w), SCREEN.h / Math.max(1, m.h + bandH));
        const waste = 1 - built.reduce((s, b) => s + b.w * b.h, 0) / Math.max(1, m.w * m.h);
        const score = fit * (1 - waste * 0.18) * (1 - (count - 1) * 0.03);
        if (!best || score > best.score + 1e-9) best = { score, rs, m };
      }
    }
    const origin = { x: Math.min(...nodes.map((n) => n.x)), y: Math.min(...nodes.map((n) => n.y)) };
    const total = Math.max(best.m.w, ...[head, foot].map((band) => band.reduce((s, n) => s + Math.min(n.w, 420), 0) + BLOCKGAP * Math.max(0, band.length - 1)));
    const placeBand = (band, y) => {
      if (!band.length) return 0;
      const list = reading(band), high = Math.max(...list.map((n) => n.h)), widest = list.slice().sort((a, b) => b.w - a.w)[0];
      const others = list.filter((n) => n !== widest).reduce((s, n) => s + n.w, 0), rest = total - others - BLOCKGAP * (list.length - 1);
      // a banner (clearly the widest) takes what the others leave; otherwise the cards keep their widths, centred
      const stretch = widest.w >= 600 && rest >= 600 && (list.length === 1 || widest.w >= 1.5 * Math.max(...list.filter((n) => n !== widest).map((n) => n.w)));
      let x = stretch ? 0 : Math.max(0, (total - list.reduce((s, n) => s + n.w, 0) - BLOCKGAP * (list.length - 1)) / 2);
      for (const n of list) { const w = stretch && n === widest ? rest : n.w; out.cards.set(n.id, { x: origin.x + x, y: origin.y + y, w, h: high }); x += w + BLOCKGAP; }
      return high + BANDGAP;
    };
    let y = placeBand(head, 0);
    for (const r of best.rs) {
      const rowH = Math.max(...r.map((b) => b.h)), rowW = r.reduce((s, b) => s + b.w, 0) + BLOCKGAP * (r.length - 1);
      // rows end flush: the frames of a short row share the spare width, their cards stay centred inside
      const framed = r.filter((b) => b.src.frame).length, spare = total - rowW, share = framed ? spare / framed : 0;
      const flush = share > 0 && r.every((b) => !b.src.frame || share <= b.w * 0.45);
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

  const api = { smart };
  if (typeof window !== "undefined") window.__bsLayout = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();

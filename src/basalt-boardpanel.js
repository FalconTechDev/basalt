// The layout panel of the board, in three tabs. Everything chosen in it is seen on the board itself at once and is
// one draft for all the tabs: "Применить" keeps it (the panel stays open), "Отменить" puts the board back as it was
// at the last "Применить", and closing the panel with a draft asks first.
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const PALETTE = ["#b07a52", "#6f8fb8", "#78a36b", "#a77bb5", "#c2995a", "#b8666a", "#5f9e9a", "#8d86c4"];
  const TYPES = [["smart", "Умная", "lucide-wand-sparkles"], ["keep", "Не двигать", "lucide-pin"], ["lr", "Дерево →", "lucide-git-fork"], ["td", "Дерево ↓", "lucide-git-branch"], ["mind", "Карта мыслей", "lucide-network"], ["radial", "Радиальная", "lucide-orbit"], ["circle", "По кругу", "lucide-circle-dashed"], ["grid", "Сетка", "lucide-layout-grid"], ["origin", "Как было", "lucide-history"]];
  const DEFAULTS = { type: "keep", space: 1, inside: "keep", size: "keep", arrows: "keep", line: "keep", head: "keep", ecolor: "keep", ccolor: "keep", width: 0 };
  // only what changes nothing by itself is remembered. Moving, resizing, recolouring and arrows are asked for anew each time
  const KEPT = ["space", "inside"];
  const remembered = () => { try { const j = JSON.parse(localStorage.getItem("board-layout-opts") || "{}"), o = Object.assign({}, DEFAULTS); for (const k of KEPT) if (typeof j[k] === typeof DEFAULTS[k]) o[k] = j[k]; return o; } catch (e) { return Object.assign({}, DEFAULTS); } };
  const remember = (o) => { try { const j = {}; for (const k of KEPT) j[k] = o[k]; localStorage.setItem("board-layout-opts", JSON.stringify(j)); } catch (e) { /* private */ } };
  const hex = (c) => /^#[0-9a-f]{3,8}$/i.test(c || "");
  const inside = (n, g) => { const x = n.x + n.w / 2, y = n.y + n.h / 2; return x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h; };

  // ---------------------------------------------------------------- the original view
  // Every card remembers where it stood before the board was first rebuilt, and where the rebuild put it ("lo").
  // While all cards still stand where the rebuild put them, every further layout starts from the original, so trying
  // one kind after another never builds on the previous result. Once somebody moves a card by hand, the board as it is
  // becomes the new original.
  function originOf(view) {
    const res = new Map(); let same = true;
    for (const [id, m] of view.yn.entries()) {
      const v = String(m.get("lo") || "").split(",").map(Number); if (v.length !== 8 || v.some((q) => !isFinite(q))) return null;
      const now = [m.get("x"), m.get("y"), m.get("w"), m.get("h")]; if (now.some((q, i) => Math.abs(q - v[4 + i]) > 2)) return null;
      res.set(id, { x: v[0], y: v[1], w: v[2], h: v[3] }); if (now.some((q, i) => Math.abs(q - v[i]) > 2)) same = false;
    }
    return same ? null : res;
  }

  // ---------------------------------------------------------------- working out the plan: nothing here writes to the board
  async function plan(view, o) {
    const L = window.__bsLayout, live = view.layNodes(), edges = view.layEdges(), now = new Map(live.map((n) => [n.id, n]));
    // a rebuild starts from the original view; "keep" works on what is seen now
    const origin = o.from !== "now" && o.type !== "keep" ? originOf(view) : null;
    const chosenNow = o.scope === "pick" ? new Set(o.picked) : null;
    const nodes = live.map((n) => { const q = origin && (!chosenNow || chosenNow.has(n.id) || chosenNow.has(n.frame)) && origin.get(n.id); return q ? Object.assign({}, n, { x: q.x, y: q.y, w: q.w, h: n.group ? q.h : view.yn.get(n.id).get("fold") ? n.h : q.h }) : Object.assign({}, n); });
    const by = new Map(nodes.map((n) => [n.id, n]));
    const frames = nodes.filter((n) => n.group), cards = nodes.filter((n) => !n.group);
    // which frame each card lives in
    const home = new Map(); for (const n of cards) { let g = n.frame && by.get(n.frame); if (!g || !g.group) g = frames.filter((f) => inside(n, f)).sort((a, b) => a.w * a.h - b.w * b.h)[0]; if (g) home.set(n.id, g.id); }
    const picked = o.scope === "pick" ? new Set(Array.from(o.picked).filter((i) => by.has(i))) : new Set(nodes.map((n) => n.id));
    // a picked frame brings its cards with it
    for (const [id, f] of home) if (picked.has(f)) picked.add(id);
    const target = new Set(Array.from(picked).filter((i) => !by.get(i).locked));
    const out = { pos: new Map(), members: new Map(), colors: new Map(), widths: !!o.width, edges: new Map(), routes: new Map(), target, nodes, links: edges, after: null, arrows: o.arrows, empty: !target.size };
    const work = nodes.map((n) => Object.assign({}, n)), at = new Map(work.map((n) => [n.id, n]));
    if (o.width) for (const n of work) if (!n.group && target.has(n.id)) n.w = o.width;
    // sizes set by hand are kept: "grow" only makes a card taller when its text would not fit, "fit" follows the text
    if (o.size === "fit" && !o.width && o.type !== "origin") {
      // width and height are chosen together
      const wide = work.filter((n) => target.has(n.id) && !n.group && n.w >= 600);
      const best = await view.fitSizes(work.filter((n) => target.has(n.id) && !(n.w >= 600)).map((n) => n.id));
      for (const [id, q] of best) { const n = at.get(id); n.w = q.w; n.h = q.h; }
      for (const [id, h] of await view.fitHeights(wide.map((n) => n.id))) at.get(id).h = h;
      out.widths = true;
    } else if (o.size !== "keep" && o.type !== "origin") {
      const widths = o.width ? new Map(work.filter((n) => !n.group && target.has(n.id)).map((n) => [n.id, n.w])) : null;
      const hs = await view.fitHeights(work.filter((n) => target.has(n.id)).map((n) => n.id), widths);
      for (const [id, h] of hs) { const n = at.get(id); n.h = o.size === "fit" ? h : Math.max(n.h, h); }
    }
    const main = o.main && target.has(o.main) && at.get(o.main) && !at.get(o.main).group ? o.main : "";
    let type = o.type, root = o.root || main;
    const units = frames.filter((f) => target.has(f.id)).map((f) => f.id);
    const loose = cards.filter((n) => target.has(n.id) && !(home.has(n.id) && target.has(home.get(n.id)))).map((n) => n.id);
    const moving = units.length + loose.length, whole = o.scope !== "pick";
    const x0 = Math.min(...(moving ? units.concat(loose) : nodes.map((n) => n.id)).map((i) => by.get(i).x)), y0 = Math.min(...(moving ? units.concat(loose) : nodes.map((n) => n.id)).map((i) => by.get(i).y));
    const set = (id, q) => { const n = at.get(id); Object.assign(n, q); out.pos.set(id, { x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h) }); };

    const still = type === "keep" && o.size === "keep" && !o.width;
    const allFree = loose.every((i) => !home.has(i));
    // the smart choice on a board without frames: look at what the links form and take the shape that suits it
    if (type === "smart" && !units.length) {
      const part = loose.map((i) => at.get(i)), seen = L.analyze(part, edges); out.seen = seen.kind;
      if (seen.kind === "tree" || seen.kind === "mind" || (main && seen.kind !== "loose")) {
        if (seen.kind === "mind") type = "mind";
        else { const score = (t) => { const b = L.shape(part, edges, { type: t, space: o.space, root: main }); return Math.min(1700 / Math.max(1, b.w), 860 / Math.max(1, b.h)); }; type = score("lr") >= score("td") ? "lr" : "td"; }
        root = main || seen.root || "";
      }
    } else if (type === "smart") out.seen = "frames";
    out.type = type;
    if (still) { /* places and sizes stay exactly as they are */ }
    else if (type === "keep" || type === "origin") {
      // nothing is rearranged: only what differs from the board as it is now gets written (see below)
      for (const id of target) set(id, {});
    } else if (moving && type === "smart" && (whole || (units.length && allFree))) {
      const part = work.filter((n) => target.has(n.id)), r = L.smart(part, edges, { mode: "wide", space: o.space, keep: o.size !== "fit" });
      const px = Math.min(...part.map((n) => n.x)), py = Math.min(...part.map((n) => n.y));
      for (const [id, q] of r.frames) set(id, q);
      for (const [id, q] of r.cards) { set(id, q); const f = r.members.get(id); if (f) out.members.set(id, f); else if (!home.has(id) || target.has(home.get(id))) out.members.set(id, ""); }
      if (!whole) shift(x0 - px, y0 - py);
    } else if (moving > (whole ? 0 : 1)) {
      // frames travel as one block; inside they stay as they are, or are put in order
      const held = new Map();
      for (const f of units) {
        const box = at.get(f), list = cards.filter((n) => home.get(n.id) === f).map((n) => at.get(n.id)), free = list.filter((n) => !n.locked);
        let rel = new Map(list.map((n) => [n.id, { x: n.x - box.x, y: n.y - box.y }]));
        if (o.inside !== "keep" && free.length) {
          if (o.inside === "same" && type !== "smart") { const b = L.shape(free, edges, { type, space: o.space, root }); rel = new Map(Array.from(b.pos, ([id, p]) => [id, { x: p.x + L.PAD, y: p.y + L.HEAD }])); box.w = Math.max(388, b.w + L.PAD * 2); box.h = b.h + L.HEAD + L.PAD; }
          else { const r = L.frame(box, free, edges, o.space); if (r) { rel = new Map(Array.from(r.cards, ([id, p]) => [id, { x: p.x - r.frame.x, y: p.y - r.frame.y }])); box.w = r.frame.w; box.h = r.frame.h; } }
        } else if (o.size !== "keep" && list.length) box.h = Math.max(box.h, ...list.map((n) => rel.get(n.id).y + n.h + L.PAD));
        held.set(f, rel);
      }
      const unitOf = (id) => (home.has(id) && held.has(home.get(id)) ? home.get(id) : id), every = units.concat(loose);
      // unlinked free cards that stood wholly above or below everything else are the header and the footer: the shape is
      // built from the rest, and they are laid across the top and the bottom of it
      const tied = new Set(); for (const e of edges) { tied.add(e.a); tied.add(e.b); }
      let top = [], bottom = [];
      if (whole) {
        const free = loose.filter((i) => !home.has(i) && !tied.has(i) && i !== main), core = every.filter((i) => !free.includes(i));
        if (core.length > 1) { const y1 = Math.min(...core.map((i) => by.get(i).y)), y2 = Math.max(...core.map((i) => by.get(i).y + by.get(i).h)), mid = (i) => by.get(i).y + by.get(i).h / 2; top = free.filter((i) => mid(i) < y1); bottom = free.filter((i) => mid(i) > y2); }
      }
      const banded = new Set(top.concat(bottom)), ids = every.filter((i) => !banded.has(i));
      const seen = new Set(), links = [];
      for (const e of edges) { const a = unitOf(e.a), b = unitOf(e.b), k = a + ">" + b; if (a !== b && !seen.has(k)) { seen.add(k); links.push({ id: e.id, a, b }); } }
      // the whole board is one block; of a chosen part, what lies in one frame is arranged in that frame and never leaves it
      const batches = new Map();
      for (const id of ids) { const key = whole || held.has(id) ? "" : home.get(id) || ""; if (!batches.has(key)) batches.set(key, []); batches.get(key).push(id); }
      for (const [frame, batch] of batches) {
        if (!whole && batch.length < 2) continue;
        const bx = Math.min(...batch.map((i) => by.get(i).x)), byy = Math.min(...batch.map((i) => by.get(i).y));
        const shaped = L.shape(batch.map((i) => at.get(i)), links, { type: type === "smart" ? "pack" : type, space: o.space, root: root ? unitOf(root) : "" });
        // part of the board: the block must not land on what was not chosen, so it steps down below it
        let dy = 0;
        if (!whole) {
          const mineNow = new Set(batch);
          const walls = work.filter((n) => !mineNow.has(n.id) && !view.hidIn(n.id) && (frame ? !n.group && home.get(n.id) === frame : n.group ? !batch.some((i) => home.get(i) === n.id) : !home.has(n.id)));
          const boxes = batch.map((i) => ({ p: shaped.pos.get(i), n: at.get(i) }));
          for (let i = 0; i < 300; i++) { let push = 0; for (const b of boxes) for (const w of walls) if (bx + b.p.x < w.x + w.w + 12 && bx + b.p.x + b.n.w + 12 > w.x && byy + dy + b.p.y < w.y + w.h + 12 && byy + dy + b.p.y + b.n.h + 12 > w.y) push = Math.max(push, w.y + w.h + 28 - (byy + dy + b.p.y)); if (!push) break; dy += push; }
          if (dy > 0) out.pushed = true;
        }
        for (const id of batch) { const p = shaped.pos.get(id); set(id, { x: (whole ? x0 : bx) + p.x, y: (whole ? y0 : byy) + dy + p.y }); const rel = held.get(id); if (rel) for (const [cid, r] of rel) { if (at.get(cid).locked) continue; set(cid, { x: (whole ? x0 : bx) + p.x + r.x, y: (whole ? y0 : byy) + dy + p.y + r.y }); out.members.set(cid, id); } }
      }
      if (banded.size) {
        const gap = Math.round(36 * o.space), x1 = Math.min(...ids.map((i) => at.get(i).x)), y1 = Math.min(...ids.map((i) => at.get(i).y)), x2 = Math.max(...ids.map((i) => at.get(i).x + at.get(i).w)), y2 = Math.max(...ids.map((i) => at.get(i).y + at.get(i).h));
        const lay = (list, above) => {
          if (!list.length) return; const row = list.slice().sort((a, b) => by.get(a).x - by.get(b).x).map((i) => at.get(i)), total = row.reduce((a, n) => a + n.w, 0) + gap * (row.length - 1), high = Math.max(...row.map((n) => n.h));
          let x = (x1 + x2) / 2 - total / 2; for (const n of row) { set(n.id, { x, y: above ? y1 - gap - high : y2 + gap }); x += n.w + gap; }
        };
        lay(top, true); lay(bottom, false);
      }
      if (whole) for (const id of loose) if (home.has(id)) out.members.set(id, home.get(id));
    } else if (moving) for (const id of loose) set(id, {});
    function shift(dx, dy) { for (const [id, p] of out.pos) { p.x += Math.round(dx); p.y += Math.round(dy); Object.assign(at.get(id), p); } }

    // the main card does not move: everything else is placed around it
    if (main && type !== "keep" && type !== "origin" && out.pos.has(main)) {
      const dx = by.get(main).x - out.pos.get(main).x, dy = by.get(main).y - out.pos.get(main).y;
      if (dx || dy) for (const [id, p] of out.pos) { p.x += Math.round(dx); p.y += Math.round(dy); const n = at.get(id); n.x = p.x; n.y = p.y; }
    }

    // when only sizes changed, the cards stay in their places: inside each frame a card that grew pushes its neighbours
    // down (or to the right, if they stood beside it), and the frame is then drawn closely round them again
    if (type === "keep" && o.size !== "keep" && out.pos.size) {
      const touch = (p, q, gap) => p.x < q.x + q.w + gap && p.x + p.w + gap > q.x && p.y < q.y + q.h + gap && p.y + p.h + gap > q.y;
      const houses = new Map(); for (const n of work) if (!n.group && !view.hidIn(n.id)) { const k = home.get(n.id) || ""; if (!houses.has(k)) houses.set(k, []); houses.get(k).push(n); }
      for (const [key, list] of houses) {
        list.sort((p, q) => by.get(p.id).y - by.get(q.id).y || by.get(p.id).x - by.get(q.id).x);
        const placed = [];
        for (const n of list) {
          for (let i = 0; i < 100 && !n.locked; i++) {
            const w = placed.find((q) => touch(n, q, 10) && !touch(by.get(n.id), by.get(q.id), 0)); if (!w) break;
            const beside = by.get(n.id).x >= by.get(w.id).x + by.get(w.id).w - 4 && by.get(n.id).y < by.get(w.id).y + by.get(w.id).h * 0.5;
            if (beside) n.x = w.x + w.w + 24; else n.y = w.y + w.h + 24;
          }
          placed.push(n); if (out.pos.has(n.id) || n.x !== by.get(n.id).x || n.y !== by.get(n.id).y) set(n.id, {});
        }
        const g = key && at.get(key);
        if (g && !g.locked && list.some((n) => out.pos.has(n.id))) {
          const x1 = Math.min(...list.map((n) => n.x)) - L.PAD, y1 = Math.min(...list.map((n) => n.y)) - L.HEAD, x2 = Math.max(...list.map((n) => n.x + n.w)) + L.PAD, y2 = Math.max(...list.map((n) => n.y + n.h)) + L.PAD;
          set(g.id, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }); for (const n of list) out.members.set(n.id, key);
        }
      }
    }

    // a frame that stayed in place grows around cards of its own that moved
    for (const f of still ? [] : frames) {
      if (target.has(f.id) || f.locked) continue; const mine = work.filter((n) => !n.group && home.get(n.id) === f.id); if (!mine.some((n) => out.pos.has(n.id))) continue;
      const g = at.get(f.id), x1 = Math.min(g.x, ...mine.map((n) => n.x - L.PAD)), y1 = Math.min(g.y, ...mine.map((n) => n.y - L.HEAD)), x2 = Math.max(g.x + g.w, ...mine.map((n) => n.x + n.w + L.PAD)), y2 = Math.max(g.y + g.h, ...mine.map((n) => n.y + n.h + L.PAD));
      if (x1 < g.x || y1 < g.y || x2 > g.x + g.w || y2 > g.y + g.h) set(f.id, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      for (const n of mine) if (out.pos.has(n.id)) out.members.set(n.id, f.id);
    }
    // after a part was rebuilt a frame may have grown or a card come to rest on a neighbour: the neighbours make way,
    // each frame together with its cards. What did not overlap before must not overlap now.
    if ((!whole || type === "keep") && out.pos.size) {
      const blocks = work.filter((n) => !view.hidIn(n.id) && (n.group || !home.has(n.id)));
      const hit = (p, q, gap) => p.x < q.x + q.w + gap && p.x + p.w + gap > q.x && p.y < q.y + q.h + gap && p.y + p.h + gap > q.y;
      const was = (i, j) => hit(by.get(i), by.get(j), 0);
      // what was rebuilt keeps its place first, the rest follows in reading order
      const changed = (n) => out.pos.has(n.id);
      // tops that differ by less than a card are one row, read from left to right
      const rowOf = new Map(); let rowTop = -1e9, row = 0; for (const n of blocks.slice().sort((p, q) => by.get(p.id).y - by.get(q.id).y)) { if (by.get(n.id).y > rowTop + 120) { row++; rowTop = by.get(n.id).y; } rowOf.set(n.id, row); }
      blocks.sort((p, q) => changed(q) - changed(p) || rowOf.get(p.id) - rowOf.get(q.id) || by.get(p.id).x - by.get(q.id).x);
      const placed = [];
      for (const n of blocks) {
        const from = { x: n.x, y: n.y };
        if (!n.locked) for (let i = 0; i < 200; i++) {
          const w = placed.find((q) => hit(n, q, 12) && !was(n.id, q.id)); if (!w) break;
          const right = w.x + w.w + 32 - n.x, below = w.y + w.h + 32 - n.y, sideways = by.get(n.id).x >= by.get(w.id).x + by.get(w.id).w - 1;
          if (sideways && right > 0) n.x += right; else n.y += below;
        }
        placed.push(n);
        const dx = n.x - from.x, dy = n.y - from.y; if (!dx && !dy) continue;
        out.pushed = true; set(n.id, {});
        if (n.group) for (const c of work) if (!c.group && home.get(c.id) === n.id) { c.x += dx; c.y += dy; set(c.id, {}); out.members.set(c.id, n.id); }
      }
    }
    out.after = work;
    // what is written is exactly what differs from the board as it stands
    if (type === "keep" || type === "origin" || origin) {
      for (const n of work) {
        const l = now.get(n.id), differs = Math.abs(n.x - l.x) > 0.5 || Math.abs(n.y - l.y) > 0.5 || Math.abs(n.w - l.w) > 0.5 || Math.abs(n.h - l.h) > 0.5;
        if (differs) set(n.id, {}); else out.pos.delete(n.id);
      }
      out.pushed = out.pushed && out.pos.size > 0;
    }

    // ---- the look
    const mine = work.filter((n) => !n.group && target.has(n.id)), inScope = new Set(mine.map((n) => n.id));
    if (o.ccolor !== "keep") {
      if (o.ccolor === "frame") { const order = frames.slice().sort((a, b) => a.y - b.y || a.x - b.x); order.forEach((f, i) => { if (target.has(f.id)) out.colors.set(f.id, PALETTE[i % PALETTE.length]); }); for (const n of mine) { const i = order.findIndex((f) => f.id === (out.members.get(n.id) || home.get(n.id))); out.colors.set(n.id, i < 0 ? "" : PALETTE[i % PALETTE.length]); } }
      else if (o.ccolor === "level" || o.ccolor === "branch") {
        const next = new Map(mine.map((n) => [n.id, []])), has = new Set();
        for (const e of edges) if (inScope.has(e.a) && inScope.has(e.b) && e.a !== e.b) { next.get(e.a).push(e.b); has.add(e.b); }
        const level = new Map(), branch = new Map(); let seq = 0;
        const starts = mine.filter((n) => n.id === root).concat(mine.filter((n) => !has.has(n.id)), mine);
        for (const s of starts) {
          if (level.has(s.id)) continue; level.set(s.id, 0); branch.set(s.id, next.get(s.id).length ? -1 : seq++); const q = [s.id];
          for (let i = 0; i < q.length; i++) for (const t of next.get(q[i])) if (!level.has(t)) { level.set(t, level.get(q[i]) + 1); branch.set(t, branch.get(q[i]) < 0 ? seq++ : branch.get(q[i])); q.push(t); }
        }
        for (const n of mine) { const i = o.ccolor === "level" ? level.get(n.id) : branch.get(n.id); out.colors.set(n.id, i < 0 ? PALETTE[0] : PALETTE[(i + (o.ccolor === "branch" ? 1 : 0)) % PALETTE.length]); }
      } else for (const n of mine) out.colors.set(n.id, o.ccolor === "none" ? "" : o.ccolor);
      for (const [id, c] of out.colors) if (((view.yn.get(id) && view.yn.get(id).get("color")) || "") === c) out.colors.delete(id);
    }
    const colorOf = (id) => (out.colors.has(id) ? out.colors.get(id) : (view.yn.get(id) && view.yn.get(id).get("color")) || "");
    for (const e of edges) {
      if (!(inScope.has(e.a) || inScope.has(e.b) || target.has(e.a) || target.has(e.b))) continue;
      const p = {};
      if (o.arrows === "curve" || o.arrows === "straight" || o.arrows === "elbow") p.sh = o.arrows === "curve" ? "" : o.arrows;
      if (o.line !== "keep") p.ls = o.line === "solid" ? "" : o.line;
      if (o.head !== "keep") p.ad = o.head === "end" ? "" : o.head;
      if (o.ecolor !== "keep") p.ec = o.ecolor === "none" ? "" : o.ecolor === "source" ? colorOf(e.a) : o.ecolor;
      if (o.arrows === "route" || Object.keys(p).some((k) => ((view.ye.get(e.id) && view.ye.get(e.id).get(k)) || "") !== p[k])) out.edges.set(e.id, p);
    }
    if (o.arrows === "route") { const routed = L.route(work.filter((n) => !n.group && !view.hidIn(n.id)), edges); for (const id of out.edges.keys()) if (routed.has(id)) out.routes.set(id, routed.get(id)); }
    return out;
  }

  // ---------------------------------------------------------------- the row of bundle choices, used here and by the board
  const BUNDLES = [["", "Врозь", [[4, 12, 34, 3], [4, 12, 34, 12], [4, 12, 34, 21]]], ["auto", "По сторонам", null], ["1", "1 пучок", null], ["2", "2 пучка", null], ["3", "3 пучка", null], ["4", "4 пучка", null]];
  // a small drawing of what the choice does: the number of trunks must be readable at a glance, so it is drawn as a scheme
  function bundlePicture(value, elbow) {
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", "0 0 64 40"); svg.setAttribute("class", "osb-comb-pic");
    const add = (tag, at) => { const el = document.createElementNS(NS, tag); for (const k in at) el.setAttribute(k, at[k]); svg.appendChild(el); };
    const curve = (x1, y1, x2, y2) => (elbow ? "M" + x1 + " " + y1 + " V" + y2 + " H" + x2 : "M" + x1 + " " + y1 + " C" + (x1 + (x2 - x1) * 0.55) + " " + y1 + " " + (x1 + (x2 - x1) * 0.45) + " " + y2 + " " + x2 + " " + y2);
    const dot = (x, y) => add("rect", { x, y: y - 2, width: 7, height: 4, rx: 1.4, class: "d" });
    if (!value) for (const y of [4, 12, 20, 28, 36]) { add("path", { d: curve(10, 20 + (y - 20) * 0.14, 51, y), class: "l" }); dot(52, y); }
    else {
      const k = value === "auto" ? 0 : +value;
      if (!k) {
        // one trunk to each side: right, up, down
        for (const [tx, ty, ends] of [[26, 20, [[50, 12], [50, 20], [50, 28]]]]) { add("path", { d: "M10 20 H" + tx, class: "t" }); add("circle", { cx: tx, cy: ty, r: 2.4, class: "k" }); for (const [x, y] of ends) { add("path", { d: curve(tx, ty, x, y), class: "l" }); dot(x + 1, y); } }
        for (const dir of [-1, 1]) { const ky = 20 + dir * 11; add("path", { d: "M6 " + (20 + dir * 6) + " V" + ky, class: "t" }); add("circle", { cx: 6, cy: ky, r: 2.4, class: "k" }); for (const x of [16, 28]) { add("path", { d: elbow ? "M6 " + ky + " V" + (ky + dir * 4) + " H" + x : "M6 " + ky + " C6 " + (ky + dir * 6) + " " + (x - 6) + " " + (ky + dir * 5) + " " + x + " " + (ky + dir * 5), class: "l" }); dot(x, ky + dir * 5); } }
      } else {
        const gap = 36 / k;
        for (let i = 0; i < k; i++) {
          const y = 2 + gap * i + gap / 2, y0 = 20 + (k > 1 ? (i - (k - 1) / 2) * Math.min(3, 8 / k) : 0), spread = Math.min(8, gap * 0.34), ends = k === 1 ? [-12, -4, 4, 12] : [-spread, spread];
          add("path", { d: curve(10, y0, 29, y), class: "t" }); add("circle", { cx: 29, cy: y, r: k > 2 ? 1.9 : 2.4, class: "k" });
          for (const e of ends) { add("path", { d: curve(29, y, 51, y + e), class: "l" }); dot(52, y + e); }
        }
      }
    }
    add("rect", { x: 2, y: 14, width: 8, height: 12, rx: 2, class: "s" });
    return svg;
  }
  // get() gives the setting now ("", "auto", "2e", or null when the chosen cards differ); put(value) applies one
  function bundleChooser(host, get, put) {
    const api = window.__bsApi, box = host.createDiv({ cls: "osb-comb" });
    const draw = () => {
      box.empty(); const cur = get(), elbow = !!cur && cur.endsWith("e"), base = cur === null ? null : cur.replace(/e$/, "");
      const grid = box.createDiv({ cls: "osb-comb-grid" });
      for (const [v, text] of BUNDLES) { const b = grid.createEl("button", { cls: "osb-comb-tile" + (base === v ? " is-on" : ""), attr: { "data-comb": v, "aria-pressed": String(base === v) } }); b.appendChild(bundlePicture(v, elbow)); b.createSpan({ text }); b.onclick = () => { put(v ? v + (elbow ? "e" : "") : ""); draw(); }; }
      const row = box.createDiv({ cls: "osb-comb-shape" }); row.createSpan({ text: "Развилки" });
      for (const [e, text, icon] of [[false, "Плавные", "lucide-spline"], [true, "Углом", "lucide-corner-down-right"]]) { const b = row.createEl("button", { cls: !!base && elbow === e ? "is-on" : "" }); api.setIcon(b.createSpan(), icon); b.createSpan({ text }); b.onclick = () => { put((base || "auto") + (e ? "e" : "")); draw(); }; }
    };
    draw(); return draw;
  }

  // ---------------------------------------------------------------- the panel
  function open(view, init) {
    if (view.ro || !window.__bsLayout) return null;
    if (view._pv) { if (init) view._pv.set(init); return view._pv; }
    if (view.yn.size < 2) { new window.__bsApi.Notice("Расставлять нечего"); return null; }
    const api = window.__bsApi, root = view.root, camKeep = Object.assign({}, view.cam);
    const chosen = new Set(Array.from(view.sel).filter((i) => view.yn.get(i)));
    const savedMain = (view.ym && view.ym.get("layoutMain")) || "";
    const o = Object.assign(remembered(), { tab: "place", scope: chosen.size ? "pick" : "all", picked: chosen, root: "", main: view.yn.get(savedMain) ? savedMain : "", from: "origin", aiming: false }, init || {});
    if (o.type === "origin" && !originOf(view)) o.type = "smart";
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("class", "osb-pv"); view.world.appendChild(svg);
    const markLayer = document.createElementNS(NS, "g"); svg.appendChild(markLayer);
    const panel = root.createDiv({ cls: "osb-lp" });
    for (const t of ["pointerdown", "dblclick", "wheel", "contextmenu", "click"]) panel.addEventListener(t, (ev) => ev.stopPropagation());
    root.classList.add("is-laying"); view.select(new Set());
    let cur = null, turn = 0, timer = 0;
    const titleOf = (m) => String((m && m.get("text")) || "").split("\n").map((q) => q.replace(/^[#>\-*\s]+/, "").replace(/\*\*|`|\[\[|\]\]/g, "").trim()).find(Boolean) || "";
    const head = panel.createDiv({ cls: "osb-lp-head" }); api.setIcon(head.createSpan({ cls: "osb-lp-icon" }), "lucide-layout-dashboard"); head.createDiv({ cls: "osb-lp-title", text: "Умная раскладка" });
    const xb = head.createEl("button", { cls: "osb-lp-close", attr: { title: "Закрыть (Esc)", "aria-label": "Закрыть" } }); api.setIcon(xb, "lucide-x");
    const tabs = panel.createDiv({ cls: "osb-lp-tabs", attr: { role: "tablist" } });
    const body = panel.createDiv({ cls: "osb-lp-body" });
    const foot = panel.createDiv({ cls: "osb-lp-foot" }), info = foot.createDiv({ cls: "osb-lp-info" }), row = foot.createDiv({ cls: "osb-lp-btns" });
    const no = row.createEl("button", { text: "Отменить" }), yes = row.createEl("button", { text: "Применить", cls: "mod-cta" });
    const syncers = [], sync = () => syncers.forEach((f) => f());
    for (const [v, text, icon] of [["place", "Расстановка", "lucide-layout-grid"], ["look", "Оформление", "lucide-palette"], ["tools", "Инструменты", "lucide-wrench"]]) { const b = tabs.createEl("button", { cls: "osb-lp-tab", attr: { "data-tab": v, role: "tab" } }); api.setIcon(b.createSpan(), icon); b.createSpan({ text }); b.onclick = () => set({ tab: v }); syncers.push(() => { b.classList.toggle("is-on", o.tab === v); b.setAttribute("aria-selected", String(o.tab === v)); }); }

    const section = (tab, title) => { const s = body.createDiv({ cls: "osb-lp-sec" }); if (title) s.createDiv({ cls: "osb-lp-h", text: title }); const tabsOf = tab.split(" "); syncers.push(() => { s.style.display = tabsOf.includes(o.tab) ? "" : "none"; }); return s; };
    const seg = (host, key, list, cls) => { const box = host.createDiv({ cls: "osb-lp-seg " + (cls || "") }); const bs = list.map(([v, text, icon]) => { const b = box.createEl("button", { cls: "osb-lp-b", attr: { "data-v": String(v) } }); if (icon) api.setIcon(b.createSpan(), icon); b.createSpan({ text }); b.onclick = () => set({ [key]: v }); return [v, b]; }); syncers.push(() => bs.forEach(([v, b]) => b.classList.toggle("is-on", o[key] === v))); return box; };
    const label = (host, text) => host.createDiv({ cls: "osb-lp-l", text });
    const swatches = (host, key, words) => {
      const box = host.createDiv({ cls: "osb-lp-sw" }), bs = [];
      for (const [v, text] of words) { const b = box.createEl("button", { cls: "osb-lp-b", text, attr: { "data-v": v } }); b.onclick = () => set({ [key]: v }); bs.push([v, b]); }
      const dots = box.createDiv({ cls: "osb-lp-dots" });
      for (const c of PALETTE) { const b = dots.createEl("button", { cls: "osb-lp-dot", attr: { title: c, "data-v": c } }); b.style.background = c; b.onclick = () => set({ [key]: c }); bs.push([c, b]); }
      syncers.push(() => bs.forEach(([v, b]) => b.classList.toggle("is-on", o[key] === v)));
    };

    // ================= choosing cards: on every tab
    const what = section("place look tools");
    const scopeBox = seg(what, "scope", [["all", "Вся доска"], ["pick", "Выбранное"]], "is-two");
    syncers.push(() => { scopeBox.style.display = o.tab === "tools" ? "none" : ""; });
    const pickBox = what.createDiv({ cls: "osb-lp-pick" });
    const countLine = pickBox.createDiv({ cls: "osb-lp-count" });
    syncers.push(() => countLine.setText(o.picked.size ? "Выбрано: " + o.picked.size : "Щелчок по карточке · Shift + мышь — область"));
    const tools = pickBox.createDiv({ cls: "osb-lp-tools" });
    const tool = (text, tip, fn) => { const b = tools.createEl("button", { text, attr: { title: tip } }); b.onclick = () => { fn(); set({ picked: o.picked }); }; };
    tool("Все", "Выбрать всё", () => { for (const id of view.yn.keys()) if (!view.hidIn(id)) o.picked.add(id); });
    tool("Ничего", "Снять выбор", () => o.picked.clear());
    tool("+ связанные", "Добавить всё, что связано с выбранным", () => { const links = view.layEdges(); for (let n = -1; n !== o.picked.size;) { n = o.picked.size; for (const e of links) { if (o.picked.has(e.a)) o.picked.add(e.b); if (o.picked.has(e.b)) o.picked.add(e.a); } } });
    const byColor = pickBox.createDiv({ cls: "osb-lp-bycolor" });
    const drawByColor = () => {
      byColor.empty(); const groups = new Map(); view.yn.forEach((m, id) => { if (!m.get("group") && !view.hidIn(id)) { const k = m.get("color") || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(id); } });
      if (groups.size < 2) return; byColor.createSpan({ text: "По цвету" });
      for (const [color, ids] of groups) { const all = ids.every((i) => o.picked.has(i)); const b = byColor.createEl("button", { cls: "osb-lp-dot" + (all ? " is-on" : "") + (color ? "" : " is-none"), attr: { title: "Карточек этого цвета: " + ids.length } }); if (color) b.style.background = color; b.onclick = () => { for (const i of ids) if (all) o.picked.delete(i); else o.picked.add(i); set({ picked: o.picked }); }; }
    };
    syncers.push(drawByColor);
    const frameList = view.layNodes().filter((n) => n.group).sort((a, b) => a.title.localeCompare(b.title, "ru", { numeric: true }));
    const chips = pickBox.createDiv({ cls: "osb-lp-chips" });
    for (const f of frameList) { const b = chips.createEl("button", { cls: "osb-lp-chip", text: f.title.split("\n")[0].replace(/^#+\s*/, "").slice(0, 28) || "Рамка" }); b.onclick = () => { if (o.picked.has(f.id)) { o.picked.delete(f.id); for (const id of view.membersOf(f.id)) o.picked.delete(id); } else o.picked.add(f.id); set({ picked: o.picked }); }; syncers.push(() => b.classList.toggle("is-on", o.picked.has(f.id))); }
    syncers.push(() => { pickBox.style.display = o.tab === "tools" || o.scope === "pick" ? "" : "none"; });

    // ================= tab: placing
    const fromSec = section("place"); label(fromSec, "Строить от").classList.add("is-first");
    seg(fromSec, "from", [["origin", "Исходного вида"], ["now", "Того, что сейчас"]]);
    syncers.push(() => { if (o.tab === "place") fromSec.style.display = originOf(view) ? "" : "none"; });

    const how = section("place", "Тип раскладки"); const typeGrid = seg(how, "type", TYPES, "is-grid");
    syncers.push(() => { const b = typeGrid.querySelector('[data-v="origin"]'); if (b) b.style.display = originOf(view) ? "" : "none"; });
    const mainBox = how.createDiv(); label(mainBox, "Главная карточка");
    const mainRow = mainBox.createDiv({ cls: "osb-lp-main" });
    const mainSel = mainRow.createEl("select", { cls: "dropdown" });
    mainSel.createEl("option", { text: "Не выбрана", attr: { value: "" } });
    const named = Array.from(view.yn.entries()).filter(([, m]) => !m.get("group") && titleOf(m)).map(([id, m]) => [id, titleOf(m).slice(0, 40)]).sort((a, b) => a[1].localeCompare(b[1], "ru", { numeric: true }));
    for (const [id, t] of named) mainSel.createEl("option", { text: t, attr: { value: id } });
    const aim = mainBox.createEl("button", { cls: "osb-lp-wide osb-lp-aim" }); api.setIcon(aim.createSpan(), "lucide-crosshair"); const aimText = aim.createSpan();
    const putMain = (id) => { if (view.ym) { if (id) view.ym.set("layoutMain", id); else view.ym.delete("layoutMain"); } view.markMain(); set({ main: id, aiming: false }); };
    mainSel.onchange = () => putMain(mainSel.value); aim.onclick = () => set({ aiming: !o.aiming });
    syncers.push(() => { mainSel.value = o.main; aim.classList.toggle("is-on", o.aiming); aimText.setText(o.aiming ? "Щёлкните по карточке… (Esc — отмена)" : "Выбрать щелчком по доске"); root.classList.toggle("is-aiming", o.aiming); });

    if (frameList.length) { const box = how.createDiv(); label(box, "Карточки внутри рамок"); seg(box, "inside", [["keep", "Не трогать"], ["tidy", "Столбцами"], ["same", "Тем же типом"]]); syncers.push(() => { box.style.display = ["smart", "keep", "origin"].includes(o.type) ? "none" : ""; }); }
    const spaceBox = how.createDiv(); label(spaceBox, "Расстояния"); const slide = spaceBox.createDiv({ cls: "osb-lp-slide" }), range = slide.createEl("input", { attr: { type: "range", min: "0.5", max: "2.5", step: "0.1" } }), rv = slide.createSpan();
    range.oninput = () => set({ space: +range.value }); syncers.push(() => { range.value = String(o.space); rv.setText("×" + (+o.space).toFixed(1)); spaceBox.style.display = o.type === "keep" || o.type === "origin" ? "none" : ""; });

    // ================= tab: looks
    const look = section("look", "Карточки");
    label(look, "Размеры").classList.add("is-first"); seg(look, "size", [["keep", "Как есть"], ["grow", "Под текст"], ["fit", "Подогнать"]]);
    label(look, "Ширина"); seg(look, "width", [[0, "Как есть"], [240, "Узкие"], [320, "Средние"], [440, "Широкие"]]);
    label(look, "Цвет"); swatches(look, "ccolor", [["keep", "Как есть"], ["frame", "По рамкам"], ["level", "По уровням"], ["branch", "По веткам"], ["none", "Без цвета"]]);
    const lines = section("look", "Стрелки");
    label(lines, "Форма").classList.add("is-first"); seg(lines, "arrows", [["route", "В обход"], ["curve", "Плавные"], ["elbow", "Уголком"], ["straight", "Прямые"], ["keep", "Как есть"]]);
    label(lines, "Линия"); seg(lines, "line", [["keep", "Как есть"], ["solid", "Сплошная"], ["dash", "Пунктир"], ["dot", "Точки"]]);
    label(lines, "Наконечник"); seg(lines, "head", [["keep", "Как есть"], ["end", "В конце"], ["both", "С двух сторон"], ["none", "Без него"]]);
    label(lines, "Цвет"); swatches(lines, "ecolor", [["keep", "Как есть"], ["source", "Как у карточки"], ["none", "Обычный"]]);
    const reset = section("look"); const rb = reset.createEl("button", { cls: "osb-lp-wide", text: "Вернуть настройки по умолчанию" }); rb.onclick = () => set(Object.assign({}, DEFAULTS));

    // ================= tab: tools. They work on the board as it stands, at once, and the panel stays
    const targets = (cardsOnly) => { const ids = o.picked.size ? Array.from(o.picked) : Array.from(view.yn.keys()); return ids.filter((i) => { const m = view.yn.get(i); return m && !view.hidIn(i) && !(cardsOnly && m.get("group")); }); };
    // ---- the draft: what the tools changed, with the value each thing had before the panel touched it
    const NODE_KEYS = ["x", "y", "w", "h", "color", "frame", "comb", "lo", "fold", "br"], EDGE_KEYS = ["sh", "ls", "ad", "ec", "sa", "sb", "rt", "rk"];
    const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
    const snapshot = () => { const res = new Map(); for (const [kind, map, keys] of [["n", view.yn, NODE_KEYS], ["e", view.ye, EDGE_KEYS]]) for (const [id, m] of map.entries()) res.set(kind + id, keys.map((k) => m.get(k))); return res; };
    // two records of the same shape ("n<id> <key>" -> { kind, id, key, from, to }): the draft is everything not yet
    // applied; the layer is what the chosen settings wrote, so that another choice replaces it instead of piling up
    const draft = new Map(), layer = new Map();
    const note = (book, before, now) => {
      for (const [full, vals] of now) {
        const was = before.get(full); if (!was) continue; const kind = full[0], id = full.slice(1), keys = kind === "n" ? NODE_KEYS : EDGE_KEYS;
        keys.forEach((key, i) => { if (same(was[i], vals[i])) return; const tag = full + " " + key, entry = book.get(tag); if (entry) { entry.to = vals[i]; if (same(entry.from, entry.to)) book.delete(tag); } else book.set(tag, { kind, id, key, from: was[i], to: vals[i] }); });
      }
    };
    // runs something that changes the board (at once, not async) and remembers what it changed
    const track = (fn, alsoLayer) => { view.flush(); const before = snapshot(); fn(); view.flush(); const now = snapshot(); note(draft, before, now); if (alsoLayer) note(layer, before, now); };
    const draftCount = () => new Set(Array.from(draft.values()).filter((q) => q.key !== "lo").map((q) => q.kind + q.id)).size;
    const redraw = () => { view._brVer = (view._brVer || 0) + 1; view.fullDirty = true; view.sync(); };
    // puts back what is still as this panel left it; what someone else changed since is not touched
    const revert = (book) => {
      if (!book.size || !view.doc) { book.clear(); return; }
      view.um && view.um.stopCapturing();
      view.doc.transact(() => { for (const q of book.values()) { const m = (q.kind === "n" ? view.yn : view.ye).get(q.id); if (!m || !same(m.get(q.key), q.to)) continue; if (q.from === undefined) m.delete(q.key); else m.set(q.key, q.from); } });
      view.um && view.um.stopCapturing(); book.clear();
    };
    const discard = () => { turn++; clearTimeout(timer); layer.clear(); if (!draft.size) return; view.animate(); revert(draft); redraw(); };
    const LAYER_KEYS = ["type", "size", "width", "ccolor", "arrows", "line", "head", "ecolor"];
    // keeps what the settings have done and shows them as untouched again, so that nothing done later can take it back
    const settle = () => { turn++; clearTimeout(timer); layer.clear(); for (const k of LAYER_KEYS) o[k] = DEFAULTS[k]; };
    const settingsOn = () => LAYER_KEYS.some((k) => o[k] !== DEFAULTS[k]);

    // the settings as they are now, written over the board without what they wrote the last time
    let queue = Promise.resolve();
    function recompose(look) {
      const mine = ++turn;
      queue = queue.then(async () => {
        if (mine !== turn || view._pv !== st) return;
        const places = (list) => list.some((q) => q.kind === "n" && "xywh".includes(q.key));
        let moved = places(Array.from(layer.values()));
        if (layer.size) { view.animate(); track(() => { revert(layer); redraw(); }); }
        cur = null;
        if (settingsOn()) {
          const next = await plan(view, o); if (mine !== turn || view._pv !== st) return;
          cur = next; if (next.pos.size) moved = true;
          if (!next.empty) track(() => view.applyPlan(next, true), true);
        }
        sync(); paint(); if (moved && look) fitNow();
      }).catch((er) => { console.error("[board] layout", er); new api.Notice("Не удалось построить раскладку"); });
      return queue;
    }

    // after a tool: what the settings had done becomes part of the draft, and their choices are cleared
    const after = () => { cur = null; drawByColor(); sync(); paint(); };
    const edit = (fn, move) => { settle(); track(() => { if (move) view.animate(); view.um && view.um.stopCapturing(); view.doc.transact(fn); view.um && view.um.stopCapturing(); view.syncEdges(); }); after(); };
    // for the actions of the board that work by themselves, some of them over several frames
    const act0 = async (fn) => { settle(); view.flush(); const before = snapshot(); await fn(); view.flush(); note(draft, before, snapshot()); after(); };

    const textSec = section("tools"); const textBtn = textSec.createEl("button", { cls: "osb-lp-wide osb-lp-showtext" }); let shortIds = [];
    const countShort = async () => { const short = await view.hiddenText(); if (view._pv !== st) return; shortIds = Array.from(short.keys()); textSec.classList.toggle("is-empty", !shortIds.length); textBtn.setText("Показать весь текст (" + shortIds.length + ")"); };
    textSec.classList.add("is-empty"); textBtn.onclick = () => { view.um && view.um.stopCapturing(); view.animate(); act0(() => view.showAllText(shortIds)).then(() => { view.um && view.um.stopCapturing(); countShort(); }); };

    const paintSec = section("tools", "Покрасить");
    const paintRow = paintSec.createDiv({ cls: "osb-lp-dots" });
    const recolor = (c) => { if (!o.picked.size) { new api.Notice("Сначала выберите карточки"); return; } const ids = targets(false); edit(() => { for (const id of ids) { const m = view.yn.get(id); if ((m.get("color") || "") !== c) m.set("color", c); } }); };
    for (const c of PALETTE) { const b = paintRow.createEl("button", { cls: "osb-lp-dot", attr: { title: "Покрасить выбранное", "data-paint": c } }); b.style.background = c; b.onclick = () => recolor(c); }
    const none = paintRow.createEl("button", { cls: "osb-lp-dot is-none", attr: { title: "Убрать цвет", "data-paint": "" } }); none.onclick = () => recolor("");
    const own = paintRow.createEl("input", { cls: "osb-lp-own", attr: { type: "color", title: "Свой цвет" } }); own.value = "#b07a52"; own.addEventListener("change", () => recolor(own.value));

    // where every card stood before any tool moved it: the original view if the board still remembers it, else the view
    // the panel was opened on
    const takeStart = () => { const known = originOf(view); return new Map(Array.from(view.yn.entries(), ([id, m]) => [id, (known && known.get(id)) || { x: m.get("x"), y: m.get("y"), w: m.get("w"), h: m.get("h") }])); };
    let start = takeStart();
    let layered = false;
    const keepStart = () => { for (const [id, m] of view.yn.entries()) { const q = start.get(id); if (q) m.set("lo", [q.x, q.y, q.w, q.h, m.get("x"), m.get("y"), m.get("w"), m.get("h")].map(Math.round).join(",")); } };

    const alignSec = section("tools", "Выровнять выбранные");
    const align = (kind) => {
      const ids = targets(true).filter((i) => !view.yn.get(i).get("locked")); if (ids.length < 2 || (!o.picked.size && kind !== "snap")) { new api.Notice("Выберите хотя бы две карточки"); return; }
      const list = ids.map((i) => { const m = view.yn.get(i), q = (!layered && start.get(i)) || { x: m.get("x"), y: m.get("y"), w: m.get("w"), h: m.get("h") }; return { id: i, m, x: q.x, y: q.y, w: q.w, h: m.get("fold") ? view.effH(m) : q.h, from: q }; });
      const min = (k) => Math.min(...list.map((n) => n[k])), mid = (l) => { const v = l.slice().sort((a, b) => a - b); return v[v.length >> 1]; };
      const put = new Map(list.map((n) => [n.id, {}])), set1 = (n, k, v) => { put.get(n.id)[k] = Math.round(v); };
      if (kind === "left") for (const n of list) set1(n, "x", min("x"));
      else if (kind === "right") { const r = Math.max(...list.map((n) => n.x + n.w)); for (const n of list) set1(n, "x", r - n.w); }
      else if (kind === "centerx") { const c = mid(list.map((n) => n.x + n.w / 2)); for (const n of list) set1(n, "x", c - n.w / 2); }
      else if (kind === "top") for (const n of list) set1(n, "y", min("y"));
      else if (kind === "bottom") { const b = Math.max(...list.map((n) => n.y + n.h)); for (const n of list) set1(n, "y", b - n.h); }
      else if (kind === "centery") { const c = mid(list.map((n) => n.y + n.h / 2)); for (const n of list) set1(n, "y", c - n.h / 2); }
      else if (kind === "samew") { const w = Math.max(...list.map((n) => n.w)); for (const n of list) set1(n, "w", w); }
      else if (kind === "sameh") { const h = Math.max(...list.map((n) => n.h)); for (const n of list) if (!n.m.get("fold")) set1(n, "h", h); }
      else if (kind === "spreadx" || kind === "spready") { const k = kind === "spreadx" ? "x" : "y", size = k === "x" ? "w" : "h", sorted = list.slice().sort((a, b) => a[k] - b[k]); const span = sorted[sorted.length - 1][k] + sorted[sorted.length - 1][size] - sorted[0][k], free = span - sorted.reduce((a, n) => a + n[size], 0), gap = sorted.length > 1 ? Math.max(12, free / (sorted.length - 1)) : 0; let at = sorted[0][k]; for (const n of sorted) { set1(n, k, at); at += n[size] + gap; } }
      // cards that almost line up are lined up: nothing travels farther than a few dozen points
      else if (kind === "snap") { for (const k of ["x", "y"]) { const sorted = list.slice().sort((a, b) => a[k] - b[k]); let run = [sorted[0]]; const close = () => { if (run.length > 1) { const v = mid(run.map((n) => n[k])); for (const n of run) set1(n, k, v); } }; for (const n of sorted.slice(1)) { if (n[k] - run[0][k] <= 40) run.push(n); else { close(); run = [n]; } } close(); } }
      // each card takes its starting place with this one change; the frames around them are measured from their own start too
      const frames = new Set(ids.map((i) => view.yn.get(i).get("frame")).filter((f) => f && view.yn.get(f)));
      edit(() => {
        for (const n of list) { const q = Object.assign({ x: n.from.x, y: n.from.y, w: n.from.w }, n.m.get("fold") ? {} : { h: n.from.h }, put.get(n.id)); for (const k in q) if (n.m.get(k) !== Math.round(q[k])) n.m.set(k, Math.round(q[k])); }
        if (!layered) for (const f of frames) { const m = view.yn.get(f), q = start.get(f); if (q) for (const k of ["x", "y", "w", "h"]) if (m.get(k) !== q[k]) m.set(k, q[k]); }
        view.refitFrames(ids);
        keepStart();
      }, true);
      after();
    };
    const grid = alignSec.createDiv({ cls: "osb-lp-align" });
    for (const [kind, tip, icon] of [["left", "По левому краю", "lucide-align-start-vertical"], ["centerx", "По центру по горизонтали", "lucide-align-center-vertical"], ["right", "По правому краю", "lucide-align-end-vertical"], ["top", "По верхнему краю", "lucide-align-start-horizontal"], ["centery", "По центру по вертикали", "lucide-align-center-horizontal"], ["bottom", "По нижнему краю", "lucide-align-end-horizontal"], ["spreadx", "Равные промежутки по горизонтали", "lucide-align-horizontal-distribute-center"], ["spready", "Равные промежутки по вертикали", "lucide-align-vertical-distribute-center"], ["samew", "Одинаковая ширина", "lucide-move-horizontal"], ["sameh", "Одинаковая высота", "lucide-move-vertical"]]) { const b = grid.createEl("button", { attr: { title: tip, "aria-label": tip, "data-align": kind } }); api.setIcon(b, icon); b.onclick = () => align(kind); }
    const snapBtn = alignSec.createEl("button", { cls: "osb-lp-wide", text: "Подравнять почти ровные ряды и колонки", attr: { "data-align": "snap" } }); snapBtn.onclick = () => align("snap");
    { const l = alignSec.createEl("label", { cls: "osb-pvck osb-lp-layer" }), box = l.createEl("input", { attr: { type: "checkbox" } }); l.createSpan({ cls: "osb-pvsw" }); l.createSpan({ text: "Накладывать на предыдущее" }); box.onchange = () => { layered = box.checked; }; }

    const arrowSec = section("tools", "Пучки стрелок");
    // without a choice: the real fans (three arrows and more); a board that has none gets its cards with two
    const fans = () => { const all = targets(true); if (o.picked.size) return all.filter((i) => view.outCount(i) >= 2); const big = all.filter((i) => view.outCount(i) >= 3); return big.length ? big : all.filter((i) => view.outCount(i) >= 2); };
    const drawBundles = bundleChooser(arrowSec, () => { const v = new Set(fans().map((i) => view.yn.get(i).get("comb") || "")); return v.size === 1 ? Array.from(v)[0] : null; }, (value) => { const ids = fans(); if (!ids.length) { new api.Notice("Нужны карточки, из которых выходит несколько стрелок"); return; } act0(() => view.setComb(ids, value)); });
    syncers.push(() => drawBundles());
    label(arrowSec, "Форма стрелок выбранного");
    const shapes = arrowSec.createDiv({ cls: "osb-lp-seg" });
    for (const [v, text] of [["route", "В обход"], ["", "Плавные"], ["elbow", "Уголком"], ["straight", "Прямые"]]) { const b = shapes.createEl("button", { cls: "osb-lp-b", text, attr: { "data-shape": v } }); b.onclick = () => {
      const set1 = new Set(targets(true)), links = view.layEdges().filter((e) => set1.has(e.a) || set1.has(e.b)); if (!links.length) { new api.Notice("У выбранного нет связей"); return; }
      const nodes = view.layNodes().filter((n) => !n.group && !view.hidIn(n.id)), by = new Map(nodes.map((n) => [n.id, n])), routes = v === "route" ? window.__bsLayout.route(nodes, view.layEdges()) : null;
      edit(() => { for (const e of links) { const m = view.ye.get(e.id); if (!m) continue; if (routes) view.putRoute(e.id, routes.get(e.id), by); else { m.set("sh", v); for (const k of ["sa", "sb", "rt", "rk"]) if (m.get(k) != null) m.delete(k); } } });
    }; }

    const more = section("tools", "Доска");
    const act = (text, icon, fn) => { const b = more.createEl("button", { cls: "osb-lp-wide" }); api.setIcon(b.createSpan(), icon); b.createSpan({ text }); b.onclick = () => fn(b); return b; };
    act("Свернуть всё", "lucide-chevrons-down-up", () => act0(() => view.foldEverything(true)).then(fitNow));
    act("Развернуть всё", "lucide-chevrons-up-down", () => act0(() => view.foldEverything(false)).then(fitNow));
    const back = act("Вернуть исходный вид", "lucide-history", async () => { const p = await plan(view, Object.assign({}, o, { scope: "all", type: "origin", size: "keep", width: 0, ccolor: "keep", arrows: "curve", line: "keep", head: "keep", ecolor: "keep" })); await act0(() => view.applyPlan(p, true)); fitNow(); });
    syncers.push(() => { back.style.display = originOf(view) ? "" : "none"; });
    if (!frameList.length) act("Раскладка по типам карточек…", "lucide-tags", (b) => { const mn = new api.Menu(), ids = o.picked.size > 1 ? Array.from(o.picked) : null; const it = (t, ic, fn) => mn.addItem((i) => i.setTitle(t).setIcon(ic).onClick(() => act0(fn))); it("По типам карточек", "lucide-tags", () => view.layoutTyped({ dir: "lr", levels: view.typesList().map((q) => [q.n]), gap: "normal", order: "links" }, ids)); for (const pr of view.presetsList()) it(pr.name, "lucide-layout-template", () => view.layoutTyped(pr, ids)); it("Свои пресеты…", "lucide-sliders-horizontal", () => view.presetsDialog()); const r = b.getBoundingClientRect(); mn.showAtPosition({ x: r.left, y: r.bottom }); });


    // ================= the outline of what is chosen, and the footer
    const mk = (tag, at, parent) => { const el = document.createElementNS(NS, tag); for (const k in at) el.setAttribute(k, at[k]); parent.appendChild(el); return el; };
    const choosing = () => o.tab === "tools" || o.scope === "pick";
    function paint() {
      markLayer.textContent = "";
      for (const n of view.layNodes()) {
        if (view.hidIn(n.id)) continue;
        if (choosing() && o.picked.has(n.id)) mk("rect", { x: n.x - 4, y: n.y - 4, width: n.w + 8, height: n.h + 8, rx: 10, class: "pv-mark" }, markLayer);
        if (o.main === n.id && o.tab === "place") mk("text", { x: n.x, y: n.y - 10, class: "pv-star" }, markLayer).textContent = "★ главная";
      }
      const aimed = o.aiming && over ? view.layNodes().find((n) => n.id === over) : null;
      if (aimed) mk("rect", { x: aimed.x - 5, y: aimed.y - 5, width: aimed.w + 10, height: aimed.h + 10, rx: 11, class: "pv-aim" }, markLayer);
      const made = draftCount();
      info.setText(o.aiming ? "Щёлкните по главной карточке" : made ? "Не применено: " + made : "");
      foot.classList.toggle("is-dirty", !!made);
      yes.disabled = !made; no.disabled = !made;
    }
    function fit(list) {
      if (!list.length) return;
      const x1 = Math.min(...list.map((n) => n.x)), y1 = Math.min(...list.map((n) => n.y)), x2 = Math.max(...list.map((n) => n.x + n.w)), y2 = Math.max(...list.map((n) => n.y + n.h));
      const side = panel.offsetWidth + 20, W = Math.max(200, root.clientWidth - side), H = root.clientHeight;
      const k = Math.max(0.05, Math.min(1.2, (W - 60) / (x2 - x1 || 1), (H - 130) / (y2 - y1 || 1)));
      view.camTo({ x: (x1 + x2) / 2 + side / 2 / k, y: (y1 + y2) / 2 - 10 / k, k });
    }
    const fitNow = () => setTimeout(() => { if (view._pv === st) fit(view.layNodes().filter((n) => !view.hidIn(n.id))); }, 30);

    const PLAN_KEYS = LAYER_KEYS.concat(["space", "inside", "from", "main", "root"]);
    function set(patch) {
      const keys = Object.keys(patch);
      // another set of cards: what was done to the earlier one stays done
      if (("picked" in patch || "scope" in patch) && layer.size) settle();
      Object.assign(o, patch);
      if (keys.includes("tab")) o.aiming = false;
      remember(o); sync(); paint();
      if (!keys.some((k) => PLAN_KEYS.includes(k))) return;
      clearTimeout(timer);
      if (keys.length === 1 && keys[0] === "space") timer = setTimeout(() => recompose(true), 140);
      else recompose(true);
    }

    // ---- on the board: a click on a card or on a frame's title chooses it; Shift + drag takes an area
    const toggleId = (id) => {
      if (o.picked.has(id)) { o.picked.delete(id); const m = view.yn.get(id); if (m && m.get("group")) for (const c of view.membersOf(id)) o.picked.delete(c); }
      else o.picked.add(id);
    };
    const at = (ev) => { const q = view.pt(ev); return view.worldPt(q.sx, q.sy); };
    const hitOf = (p) => {
      const list = view.layNodes().filter((n) => !view.hidIn(n.id) && p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h);
      return list.filter((n) => !n.group).pop() || list.filter((n) => n.group && p.y <= n.y + 56).pop() || null;
    };
    // the board itself, not a button or a pop-up that lies on top of it
    const onBoard = (ev) => root.contains(ev.target) && !panel.contains(ev.target) && !(ev.target.closest && ev.target.closest(".osb-lp-ask, .osb-bar, .osb-bottom, .osb-rail, .osb-search, .osb-zoom, button, input, .osb-br, .osb-gfold, .osb-peek, .osb-combpop"));
    let down = null, band = null;
    const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    const onDown = (ev) => {
      if (ev.button !== 0 || !onBoard(ev)) return;
      const p = at(ev), n = hitOf(p);
      if (o.aiming) { if (n && !n.group) { stop(ev); putMain(n.id); } return; }
      if (ev.shiftKey) { stop(ev); down = { area: true, at: p }; band = mk("rect", { class: "pv-lasso" }, svg); return; }
      if (n) { stop(ev); down = { id: n.id, x: ev.clientX, y: ev.clientY }; }
    };
    let over = "";
    const onHover = (ev) => { const n = o.aiming && onBoard(ev) ? hitOf(at(ev)) : null, id = n && !n.group ? n.id : ""; if (id !== over) { over = id; paint(); } };
    root.addEventListener("pointermove", onHover, true);
    const onDbl = (ev) => { if (onBoard(ev) && hitOf(at(ev))) stop(ev); };
    const onMove = (ev) => { if (!down || !down.area) return; const w = at(ev), a = down.at; down.to = w; band.setAttribute("x", Math.min(a.x, w.x)); band.setAttribute("y", Math.min(a.y, w.y)); band.setAttribute("width", Math.abs(w.x - a.x)); band.setAttribute("height", Math.abs(w.y - a.y)); };
    const onUp = (ev) => {
      const d = down; down = null; if (!d) return;
      if (d.area) { if (band) { band.remove(); band = null; } if (!d.to) return; const x1 = Math.min(d.at.x, d.to.x), y1 = Math.min(d.at.y, d.to.y), x2 = Math.max(d.at.x, d.to.x), y2 = Math.max(d.at.y, d.to.y); for (const n of view.layNodes()) if (!view.hidIn(n.id) && (n.group ? n.x >= x1 && n.y >= y1 && n.x + n.w <= x2 && n.y + n.h <= y2 : n.x < x2 && n.x + n.w > x1 && n.y < y2 && n.y + n.h > y1)) o.picked.add(n.id); }
      else if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) toggleId(d.id); else return;
      // choosing a card turns "the whole board" into "what is chosen"
      set(o.tab !== "tools" && o.scope !== "pick" ? { scope: "pick", picked: o.picked } : { picked: o.picked });
    };
    root.addEventListener("pointerdown", onDown, true); root.addEventListener("dblclick", onDbl, true); window.addEventListener("pointermove", onMove, true); window.addEventListener("pointerup", onUp, true);
    // cards move under the outline: by the animation, or by somebody else in a shared board
    let markRaf = 0; const watch = () => { if (!markRaf) markRaf = requestAnimationFrame(() => { markRaf = 0; if (view._pv === st) paint(); }); };
    const watched = view.yn; watched.observeDeep(watch);

    const onKey = (ev) => {
      if (!root.isConnected) { close(false); return; } if (app.workspace.activeLeaf && app.workspace.activeLeaf.view !== view) return; if (document.querySelector(".modal-container, .menu, .bm-pop, .bs-select-pop, .bpal-pop")) return;
      if (ev.key === "Escape") { stop(ev); if (asking) closeAsk(); else if (o.aiming) set({ aiming: false }); else leave(); }
      else if (asking) { if (ev.key !== "Tab" && ev.key !== "Enter" && ev.key !== " ") stop(ev); }
      else if (ev.key === "Delete" || ev.key === "Backspace") { if (!(ev.target && /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName))) stop(ev); }
      else if (ev.key === "Enter" && !(ev.target && /BUTTON|SELECT|INPUT/.test(ev.target.tagName))) { stop(ev); if (!yes.disabled) apply(); }
    };
    // closes the panel. Whatever was not applied is put back
    function close(restore) {
      if (view._pv !== st) return; discard(); view._pv = null; watched.unobserveDeep(watch); root.removeEventListener("pointermove", onHover, true); root.classList.remove("is-aiming"); closeAsk(); svg.remove(); panel.remove(); root.classList.remove("is-laying");
      window.removeEventListener("keydown", onKey, true); root.removeEventListener("pointerdown", onDown, true); root.removeEventListener("dblclick", onDbl, true); window.removeEventListener("pointermove", onMove, true); window.removeEventListener("pointerup", onUp, true);
      if (restore) view.camTo(camKeep);
    }
    // keeps everything done so far; the panel stays
    function apply() {
      return queue.then(() => {
        if (view._pv !== st || !draft.size) return;
        settle(); draft.clear(); view.um && view.um.stopCapturing(); start = takeStart(); cur = null; sync(); paint();
        new api.Notice("Применено. Отменить: Ctrl+Z");
      });
    }
    let asking = null;
    function closeAsk() { if (asking) { asking.remove(); asking = null; } }
    // the cross and Escape: ask first if anything would be lost. The question covers the whole board
    function leave() {
      const made = draftCount();
      if (!made) { close(false); return; }
      closeAsk();
      const box = (asking = root.createDiv({ cls: "osb-lp-ask", attr: { role: "alertdialog", "aria-modal": "true" } })), card = box.createDiv({ cls: "osb-lp-askcard" });
      for (const t of ["pointerdown", "dblclick", "wheel", "contextmenu", "click"]) box.addEventListener(t, (ev) => ev.stopPropagation());
      api.setIcon(card.createDiv({ cls: "osb-lp-askic" }), "lucide-triangle-alert");
      card.createDiv({ cls: "osb-lp-askh", text: "Изменения не применены" });
      card.createDiv({ cls: "osb-lp-askl", text: "Изменено элементов: " + made + ". Без применения они пропадут." });
      const btns = card.createDiv({ cls: "osb-lp-askbtns" });
      for (const [text, cls, fn] of [["Применить и выйти", "mod-cta", () => apply().then(() => close(false))], ["Выйти без изменений", "osb-lp-drop", () => close(true)], ["Остаться", "", null]]) { const b = btns.createEl("button", { text, cls }); b.onclick = () => { closeAsk(); if (fn) fn(); }; }
      btns.firstElementChild.focus();
    }
    const st = view._pv = { close, set, opts: o, discard, leave, apply, get plan() { return cur; }, get pending() { return draftCount(); }, idle: () => queue };
    xb.onclick = () => leave(); yes.onclick = () => apply();
    no.onclick = () => { queue = queue.then(() => { settle(); discard(); start = takeStart(); after(); fitNow(); }); };
    window.addEventListener("keydown", onKey, true); view.register(() => close(false));
    setTimeout(() => { if (view._pv === st) countShort().catch(() => {}); }, 400);
    sync(); paint();
    if (settingsOn()) recompose(true); else fitNow();
    return st;
  }

  window.__bsLayoutPanel = { open, plan, originOf, bundleChooser, DEFAULTS };
})();

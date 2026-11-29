// The layout panel of the board: what to rebuild, which shape, how it looks. The result is drawn over the board
// before anything changes; the positions come from basalt-layout.js, the writing is done by the board (applyPlan).
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const PALETTE = ["#b07a52", "#6f8fb8", "#78a36b", "#a77bb5", "#c2995a", "#b8666a", "#5f9e9a", "#8d86c4"];
  const TYPES = [["smart", "Умная", "lucide-wand-sparkles"], ["lr", "Дерево →", "lucide-git-fork"], ["td", "Дерево ↓", "lucide-git-branch"], ["radial", "Радиальная", "lucide-orbit"], ["circle", "По кругу", "lucide-circle-dashed"], ["grid", "Сетка", "lucide-layout-grid"]];
  const DEFAULTS = { type: "smart", space: 1, inside: "keep", heights: true, arrows: "route", line: "keep", head: "keep", ecolor: "keep", ccolor: "keep", width: 0 };
  const KEPT = Object.keys(DEFAULTS);
  const remembered = () => { try { const j = JSON.parse(localStorage.getItem("board-layout-opts") || "{}"), o = Object.assign({}, DEFAULTS); for (const k of KEPT) if (typeof j[k] === typeof DEFAULTS[k]) o[k] = j[k]; return o; } catch (e) { return Object.assign({}, DEFAULTS); } };
  const remember = (o) => { try { const j = {}; for (const k of KEPT) j[k] = o[k]; localStorage.setItem("board-layout-opts", JSON.stringify(j)); } catch (e) { /* private */ } };
  const hex = (c) => /^#[0-9a-f]{3,8}$/i.test(c || "");
  const inside = (n, g) => { const x = n.x + n.w / 2, y = n.y + n.h / 2; return x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h; };

  // ---------------------------------------------------------------- working out the plan: nothing here writes to the board
  async function plan(view, o) {
    const L = window.__bsLayout, nodes = view.layNodes(), edges = view.layEdges(), by = new Map(nodes.map((n) => [n.id, n]));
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
    if (o.heights || o.width) {
      const widths = o.width ? new Map(work.filter((n) => !n.group && target.has(n.id)).map((n) => [n.id, n.w])) : null;
      if (o.heights) { const hs = await view.fitHeights(work.filter((n) => target.has(n.id)).map((n) => n.id), widths); for (const [id, h] of hs) at.get(id).h = h; }
    }
    const units = frames.filter((f) => target.has(f.id)).map((f) => f.id);
    const loose = cards.filter((n) => target.has(n.id) && !(home.has(n.id) && target.has(home.get(n.id)))).map((n) => n.id);
    const moving = units.length + loose.length, whole = o.scope !== "pick";
    const x0 = Math.min(...(moving ? units.concat(loose) : nodes.map((n) => n.id)).map((i) => by.get(i).x)), y0 = Math.min(...(moving ? units.concat(loose) : nodes.map((n) => n.id)).map((i) => by.get(i).y));
    const set = (id, q) => { const n = at.get(id); Object.assign(n, q); out.pos.set(id, { x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h) }); };

    const allFree = loose.every((i) => !home.has(i));
    if (moving && o.type === "smart" && (whole || (units.length && allFree))) {
      const part = work.filter((n) => target.has(n.id)), r = L.smart(part, edges, { mode: "wide", space: o.space });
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
          if (o.inside === "same" && o.type !== "smart") { const b = L.shape(free, edges, { type: o.type, space: o.space, root: o.root }); rel = new Map(Array.from(b.pos, ([id, p]) => [id, { x: p.x + L.PAD, y: p.y + L.HEAD }])); box.w = Math.max(388, b.w + L.PAD * 2); box.h = b.h + L.HEAD + L.PAD; }
          else { const r = L.frame(box, free, edges, o.space); if (r) { rel = new Map(Array.from(r.cards, ([id, p]) => [id, { x: p.x - r.frame.x, y: p.y - r.frame.y }])); box.w = r.frame.w; box.h = r.frame.h; } }
        } else if (o.heights && list.length) box.h = Math.max(box.h, ...list.map((n) => rel.get(n.id).y + n.h + L.PAD));
        held.set(f, rel);
      }
      const unitOf = (id) => (home.has(id) && held.has(home.get(id)) ? home.get(id) : id), ids = units.concat(loose);
      const seen = new Set(), links = [];
      for (const e of edges) { const a = unitOf(e.a), b = unitOf(e.b), k = a + ">" + b; if (a !== b && !seen.has(k)) { seen.add(k); links.push({ id: e.id, a, b }); } }
      // the whole board is one block; of a chosen part, what lies in one frame is arranged in that frame and never leaves it
      const batches = new Map();
      for (const id of ids) { const key = whole || held.has(id) ? "" : home.get(id) || ""; if (!batches.has(key)) batches.set(key, []); batches.get(key).push(id); }
      for (const [frame, batch] of batches) {
        if (!whole && batch.length < 2) continue;
        const bx = Math.min(...batch.map((i) => by.get(i).x)), byy = Math.min(...batch.map((i) => by.get(i).y));
        const shaped = L.shape(batch.map((i) => at.get(i)), links, { type: o.type === "smart" ? "pack" : o.type, space: o.space, root: o.root ? unitOf(o.root) : "" });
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
      if (whole) for (const id of loose) if (home.has(id)) out.members.set(id, home.get(id));
    } else if (moving) for (const id of loose) set(id, {});
    function shift(dx, dy) { for (const [id, p] of out.pos) { p.x += Math.round(dx); p.y += Math.round(dy); Object.assign(at.get(id), p); } }

    // a frame that stayed in place grows around cards of its own that moved
    for (const f of frames) {
      if (target.has(f.id) || f.locked) continue; const mine = work.filter((n) => !n.group && home.get(n.id) === f.id); if (!mine.some((n) => out.pos.has(n.id))) continue;
      const g = at.get(f.id), x1 = Math.min(g.x, ...mine.map((n) => n.x - L.PAD)), y1 = Math.min(g.y, ...mine.map((n) => n.y - L.HEAD)), x2 = Math.max(g.x + g.w, ...mine.map((n) => n.x + n.w + L.PAD)), y2 = Math.max(g.y + g.h, ...mine.map((n) => n.y + n.h + L.PAD));
      if (x1 < g.x || y1 < g.y || x2 > g.x + g.w || y2 > g.y + g.h) set(f.id, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      for (const n of mine) if (out.pos.has(n.id)) out.members.set(n.id, f.id);
    }
    // after a part was rebuilt a frame may have grown or a card come to rest on a neighbour: the neighbours make way,
    // each frame together with its cards. What did not overlap before must not overlap now.
    if (!whole && out.pos.size) {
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

    // ---- the look
    const mine = work.filter((n) => !n.group && target.has(n.id)), inScope = new Set(mine.map((n) => n.id));
    if (o.ccolor !== "keep") {
      if (o.ccolor === "frame") { const order = frames.slice().sort((a, b) => a.y - b.y || a.x - b.x); order.forEach((f, i) => { if (target.has(f.id)) out.colors.set(f.id, PALETTE[i % PALETTE.length]); }); for (const n of mine) { const i = order.findIndex((f) => f.id === (out.members.get(n.id) || home.get(n.id))); out.colors.set(n.id, i < 0 ? "" : PALETTE[i % PALETTE.length]); } }
      else if (o.ccolor === "level" || o.ccolor === "branch") {
        const next = new Map(mine.map((n) => [n.id, []])), has = new Set();
        for (const e of edges) if (inScope.has(e.a) && inScope.has(e.b) && e.a !== e.b) { next.get(e.a).push(e.b); has.add(e.b); }
        const level = new Map(), branch = new Map(); let seq = 0;
        const starts = mine.filter((n) => n.id === o.root).concat(mine.filter((n) => !has.has(n.id)), mine);
        for (const s of starts) {
          if (level.has(s.id)) continue; level.set(s.id, 0); branch.set(s.id, next.get(s.id).length ? -1 : seq++); const q = [s.id];
          for (let i = 0; i < q.length; i++) for (const t of next.get(q[i])) if (!level.has(t)) { level.set(t, level.get(q[i]) + 1); branch.set(t, branch.get(q[i]) < 0 ? seq++ : branch.get(q[i])); q.push(t); }
        }
        for (const n of mine) { const i = o.ccolor === "level" ? level.get(n.id) : branch.get(n.id); out.colors.set(n.id, i < 0 ? PALETTE[0] : PALETTE[(i + (o.ccolor === "branch" ? 1 : 0)) % PALETTE.length]); }
      } else for (const n of mine) out.colors.set(n.id, o.ccolor === "none" ? "" : o.ccolor);
    }
    const colorOf = (id) => (out.colors.has(id) ? out.colors.get(id) : (view.yn.get(id) && view.yn.get(id).get("color")) || "");
    for (const e of edges) {
      if (!(inScope.has(e.a) || inScope.has(e.b) || target.has(e.a) || target.has(e.b))) continue;
      const p = {};
      if (o.arrows === "curve" || o.arrows === "straight" || o.arrows === "elbow") p.sh = o.arrows === "curve" ? "" : o.arrows;
      if (o.line !== "keep") p.ls = o.line === "solid" ? "" : o.line;
      if (o.head !== "keep") p.ad = o.head === "end" ? "" : o.head;
      if (o.ecolor !== "keep") p.ec = o.ecolor === "none" ? "" : o.ecolor === "source" ? colorOf(e.a) : o.ecolor;
      out.edges.set(e.id, p);
    }
    if (o.arrows === "route") { const routed = L.route(work.filter((n) => !n.group && !view.hidIn(n.id)), edges); for (const id of out.edges.keys()) if (routed.has(id)) out.routes.set(id, routed.get(id)); }
    return out;
  }

  // ---------------------------------------------------------------- the panel
  function open(view, init) {
    if (view.ro || !window.__bsLayout) return null;
    if (view._pv) { if (init) view._pv.set(init); return view._pv; }
    if (view.yn.size < 2) { new window.__bsApi.Notice("Расставлять нечего"); return null; }
    const api = window.__bsApi, root = view.root, camKeep = Object.assign({}, view.cam);
    const chosen = new Set(Array.from(view.sel).filter((i) => view.yn.get(i)));
    const o = Object.assign(remembered(), { scope: chosen.size ? "pick" : "all", picked: chosen, root: "", choosing: false }, init || {});
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("class", "osb-pv"); view.world.appendChild(svg);
    const frameLayer = document.createElementNS(NS, "g"), linkLayer = document.createElementNS(NS, "g"), cardLayer = document.createElementNS(NS, "g"); svg.append(frameLayer, linkLayer, cardLayer);
    const panel = root.createDiv({ cls: "osb-lp" });
    for (const t of ["pointerdown", "dblclick", "wheel", "contextmenu", "click"]) panel.addEventListener(t, (ev) => ev.stopPropagation());
    root.classList.add("is-previewing"); view.select(new Set());
    const els = new Map(); let cur = null, turn = 0, timer = 0;

    const head = panel.createDiv({ cls: "osb-lp-head" }); api.setIcon(head.createSpan({ cls: "osb-lp-icon" }), "lucide-layout-dashboard"); const ht = head.createDiv(); ht.createDiv({ cls: "osb-lp-title", text: "Умная раскладка" }); ht.createDiv({ cls: "osb-lp-sub", text: "Доска не изменится, пока не нажмёте «Применить»" });
    const body = panel.createDiv({ cls: "osb-lp-body" });
    const foot = panel.createDiv({ cls: "osb-lp-foot" }), info = foot.createDiv({ cls: "osb-lp-info" }), row = foot.createDiv({ cls: "osb-lp-btns" });
    const no = row.createEl("button", { text: "Отмена" }), yes = row.createEl("button", { text: "Применить", cls: "mod-cta" });

    const section = (title) => { const s = body.createDiv({ cls: "osb-lp-sec" }); if (title) s.createDiv({ cls: "osb-lp-h", text: title }); return s; };
    const syncers = [];
    const seg = (host, key, list, cls) => { const box = host.createDiv({ cls: "osb-lp-seg " + (cls || "") }); const bs = list.map(([v, text, icon]) => { const b = box.createEl("button", { cls: "osb-lp-b", attr: { "data-v": String(v) } }); if (icon) api.setIcon(b.createSpan(), icon); b.createSpan({ text }); b.onclick = () => set({ [key]: v }); return [v, b]; }); syncers.push(() => bs.forEach(([v, b]) => b.classList.toggle("is-on", o[key] === v))); return box; };
    const label = (host, text) => host.createDiv({ cls: "osb-lp-l", text });
    const toggle = (host, key, text) => { const l = host.createEl("label", { cls: "osb-pvck" }), c = l.createEl("input", { attr: { type: "checkbox" } }); l.createSpan({ cls: "osb-pvsw" }); l.createSpan({ text }); c.onchange = () => set({ [key]: c.checked }); syncers.push(() => { c.checked = !!o[key]; }); };
    const swatches = (host, key, words) => {
      const box = host.createDiv({ cls: "osb-lp-sw" }), bs = [];
      for (const [v, text] of words) { const b = box.createEl("button", { cls: "osb-lp-b", text, attr: { "data-v": v } }); b.onclick = () => set({ [key]: v }); bs.push([v, b]); }
      const dots = box.createDiv({ cls: "osb-lp-dots" });
      for (const c of PALETTE) { const b = dots.createEl("button", { cls: "osb-lp-dot", attr: { title: c, "data-v": c } }); b.style.background = c; b.onclick = () => set({ [key]: c }); bs.push([c, b]); }
      syncers.push(() => bs.forEach(([v, b]) => b.classList.toggle("is-on", o[key] === v)));
    };

    // ---- what
    const what = section("Что перестроить"); seg(what, "scope", [["all", "Всю доску"], ["pick", "Только выбранное"]], "is-two");
    const pickBox = what.createDiv({ cls: "osb-lp-pick" });
    const chooseBtn = pickBox.createEl("button", { cls: "osb-lp-choose" });
    chooseBtn.onclick = () => set({ choosing: !o.choosing });
    const tools = pickBox.createDiv({ cls: "osb-lp-tools" });
    const tool = (text, tip, fn) => { const b = tools.createEl("button", { text, attr: { title: tip } }); b.onclick = () => { fn(); set({ picked: o.picked }); }; };
    tool("Все", "Выбрать всё", () => { for (const id of view.yn.keys()) if (!view.hidIn(id)) o.picked.add(id); });
    tool("Ничего", "Снять выбор", () => o.picked.clear());
    tool("+ связанные", "Добавить всё, что связано с выбранным", () => { const links = view.layEdges(); for (let n = -1; n !== o.picked.size;) { n = o.picked.size; for (const e of links) { if (o.picked.has(e.a)) o.picked.add(e.b); if (o.picked.has(e.b)) o.picked.add(e.a); } } });
    const chips = pickBox.createDiv({ cls: "osb-lp-chips" });
    const frameList = view.layNodes().filter((n) => n.group).sort((a, b) => a.title.localeCompare(b.title, "ru", { numeric: true }));
    for (const f of frameList) { const b = chips.createEl("button", { cls: "osb-lp-chip", text: f.title.split("\n")[0].replace(/^#+\s*/, "").slice(0, 28) || "Рамка" }); b.onclick = () => { if (o.picked.has(f.id)) { o.picked.delete(f.id); for (const id of view.membersOf(f.id)) o.picked.delete(id); } else o.picked.add(f.id); set({ picked: o.picked }); }; syncers.push(() => b.classList.toggle("is-on", o.picked.has(f.id))); }
    pickBox.createDiv({ cls: "osb-lp-hint", text: "Щёлкайте по карточкам и заголовкам рамок. Shift + протянуть мышью выделяет область." });
    syncers.push(() => { pickBox.style.display = o.scope === "pick" ? "" : "none"; chooseBtn.setText(o.choosing ? "Готово, показать результат" : "Выбрать на доске · выбрано " + o.picked.size); chooseBtn.classList.toggle("mod-cta", o.choosing); });

    // ---- shape
    const how = section("Тип раскладки"); seg(how, "type", TYPES, "is-grid");
    const rootRow = how.createDiv(); label(rootRow, "Начинать с карточки"); const sel = rootRow.createEl("select", { cls: "dropdown" });
    const titleOf = (m) => String(m.get("text") || "").split("\n").map((q) => q.replace(/^[#>\-*\s]+/, "").replace(/\*\*|`|\[\[|\]\]/g, "").trim()).find(Boolean) || "";
    sel.createEl("option", { text: "Выбрать самому", attr: { value: "" } }); const linked = new Set(); for (const e of view.layEdges()) linked.add(e.a); for (const id of linked) { const m = view.yn.get(id); if (m && titleOf(m)) sel.createEl("option", { text: titleOf(m).slice(0, 40), attr: { value: id } }); }
    sel.onchange = () => set({ root: sel.value }); syncers.push(() => { rootRow.style.display = o.type === "radial" ? "" : "none"; sel.value = o.root; });
    if (frameList.length) { const box = how.createDiv(); label(box, "Карточки внутри рамок"); seg(box, "inside", [["keep", "Не трогать"], ["tidy", "Столбцами"], ["same", "Тем же типом"]]); syncers.push(() => { box.style.display = o.type === "smart" ? "none" : ""; }); }
    label(how, "Расстояния"); const slide = how.createDiv({ cls: "osb-lp-slide" }), range = slide.createEl("input", { attr: { type: "range", min: "0.5", max: "2.5", step: "0.1" } }), rv = slide.createSpan();
    range.oninput = () => set({ space: +range.value }); syncers.push(() => { range.value = String(o.space); rv.setText("×" + (+o.space).toFixed(1)); });

    // ---- look: cards
    const look = section("Карточки");
    toggle(look, "heights", "Высота по тексту");
    label(look, "Ширина"); seg(look, "width", [[0, "Как есть"], [240, "Узкие"], [320, "Средние"], [440, "Широкие"]]);
    label(look, "Цвет"); swatches(look, "ccolor", [["keep", "Как есть"], ["frame", "По рамкам"], ["level", "По уровням"], ["branch", "По веткам"], ["none", "Без цвета"]]);
    // ---- look: arrows
    const lines = section("Стрелки");
    label(lines, "Форма"); seg(lines, "arrows", [["route", "В обход"], ["curve", "Плавные"], ["elbow", "Уголком"], ["straight", "Прямые"], ["keep", "Как есть"]]);
    label(lines, "Линия"); seg(lines, "line", [["keep", "Как есть"], ["solid", "Сплошная"], ["dash", "Пунктир"], ["dot", "Точки"]]);
    label(lines, "Наконечник"); seg(lines, "head", [["keep", "Как есть"], ["end", "В конце"], ["both", "С двух сторон"], ["none", "Без него"]]);
    label(lines, "Цвет"); swatches(lines, "ecolor", [["keep", "Как есть"], ["source", "Как у карточки"], ["none", "Обычный"]]);

    // ---- more: folding and the older ways
    const more = section("Ещё");
    const act = (text, fn) => { const b = more.createEl("button", { cls: "osb-lp-wide", text }); b.onclick = () => fn(b); };
    act("Причесать стрелки в пучки", () => { close(true); view.combAll(true); });
    act("Расплести все пучки", () => { close(true); view.combAll(false); });
    act("Свернуть все ветки и рамки", () => { close(true); view.foldEverything(true); });
    act("Развернуть всё", () => { close(true); view.foldEverything(false); });
    if (!frameList.length) act("Раскладка по типам карточек…", (b) => { const mn = new api.Menu(), ids = o.scope === "pick" && o.picked.size > 1 ? Array.from(o.picked) : null; const it = (t, ic, fn) => mn.addItem((i) => i.setTitle(t).setIcon(ic).onClick(fn)); it("По типам карточек", "lucide-tags", () => { close(true); view.layoutTyped({ dir: "lr", levels: view.typesList().map((q) => [q.n]), gap: "normal", order: "links" }, ids); }); for (const pr of view.presetsList()) it(pr.name, "lucide-layout-template", () => { close(true); view.layoutTyped(pr, ids); }); it("Свои пресеты…", "lucide-sliders-horizontal", () => view.presetsDialog()); const r = b.getBoundingClientRect(); mn.showAtPosition({ x: r.left, y: r.bottom }); });
    act("Вернуть настройки по умолчанию", () => set(Object.assign({}, DEFAULTS)));

    // ---- the picture of the result
    const mk = (tag, at, parent) => { const el = document.createElementNS(NS, tag); for (const k in at) el.setAttribute(k, at[k]); parent.appendChild(el); return el; };
    function paint(refit) {
      const choosing = o.scope === "pick" && o.choosing, list = choosing || !cur ? view.layNodes() : cur.after, by = new Map(list.map((n) => [n.id, n]));
      const shown = new Set();
      for (const n of list) {
        if (view.hidIn(n.id)) continue; shown.add(n.id);
        let q = els.get(n.id);
        if (!q) {
          const g = document.createElementNS(NS, "g"); g.setAttribute("class", n.group ? "pv-g pv-isframe" : "pv-g"); g.dataset.id = n.id; (n.group ? frameLayer : cardLayer).appendChild(g);
          const box = mk("rect", { rx: n.group ? 8 : 6, class: n.group ? "pv-frame" : "pv-card" }, g), band = mk("rect", { rx: 4, class: n.group ? "pv-band" : "pv-head" }, g), text = mk("text", { x: n.group ? 16 : 12, y: n.group ? 32 : 46, class: n.group ? "pv-ft" : "pv-ct" }, g);
          q = { g, box, band, text }; els.set(n.id, q);
        }
        const m = view.yn.get(n.id), set0 = cur && !choosing && cur.colors.has(n.id) ? cur.colors.get(n.id) : (m && m.get("color")) || "", col = hex(set0) ? set0 : "#8a7766";
        q.g.style.transform = "translate(" + n.x + "px," + n.y + "px)"; q.g.style.display = "";
        q.box.style.width = n.w + "px"; q.box.style.height = n.h + "px"; q.band.style.width = n.w + "px"; q.band.style.height = (n.group ? 52 : 18) + "px";
        if (!n.group) { q.box.style.stroke = col; q.box.style.fill = "color-mix(in srgb," + col + " 16%,var(--background-primary))"; q.band.style.fill = "color-mix(in srgb," + col + " 45%,var(--background-primary))"; }
        else q.box.style.stroke = hex(set0) ? set0 : "";
        const title = m ? titleOf(m) : "", room = Math.floor(n.w / (n.group ? 11 : 10)); const t = title.length > room ? title.slice(0, room) + "…" : title; if (q.text.textContent !== t) q.text.textContent = t;
        const on = o.scope === "pick" && o.picked.has(n.id); q.g.classList.toggle("is-picked", on); q.g.classList.toggle("is-rest", o.scope === "pick" && !on && !(cur && cur.target.has(n.id)));
      }
      for (const [id, q] of els) if (!shown.has(id)) q.g.style.display = "none";
      linkLayer.textContent = "";
      for (const e of view.layEdges()) {
        const A = by.get(e.a), B = by.get(e.b), m = view.ye.get(e.id); if (!A || !B || !m || view.hidIn(e.a) || view.hidIn(e.b)) continue;
        const p = (cur && !choosing && cur.edges.get(e.id)) || {}, v = cur && !choosing && cur.routes.get(e.id), sh = "sh" in p ? p.sh : m.get("sh") || "", ls = "ls" in p ? p.ls : m.get("ls") || "", ec = "ec" in p ? p.ec : m.get("ec") || "", ad = "ad" in p ? p.ad : m.get("ad") || "";
        let d; if (v) d = window.__bsLayout.pathD(v.points, 12).d; else { const ca = { x: A.x + A.w / 2, y: A.y + A.h / 2 }, cb = { x: B.x + B.w / 2, y: B.y + B.h / 2 }, edge = (n, c, to) => { const dx = to.x - c.x, dy = to.y - c.y, k = Math.min(dx ? n.w / 2 / Math.abs(dx) : 1e9, dy ? n.h / 2 / Math.abs(dy) : 1e9); return { x: c.x + dx * k, y: c.y + dy * k }; }; d = view.edgePath(edge(A, ca, cb), edge(B, cb, ca), sh, "", "").d; }
        const path = mk("path", { d, class: "pv-link" }, linkLayer); if (hex(ec)) path.style.stroke = ec; if (ls) path.style.strokeDasharray = ls === "dash" ? "9 6" : "2 7"; if (ad !== "none") path.setAttribute("marker-end", "url(#osb-arrow)"); if (ad === "both") path.setAttribute("marker-start", "url(#osb-arrow)");
      }
      linkLayer.classList.remove("is-in"); void svg.getBoundingClientRect(); linkLayer.classList.add("is-in");
      if (refit) fit(list.filter((n) => !view.hidIn(n.id)));
      info.setText(choosing ? "Выбрано: " + o.picked.size : !cur || cur.empty ? "Ничего не выбрано" : o.scope === "pick" && cur.pos.size < 2 && !cur.edges.size && !cur.colors.size ? "Выберите хотя бы две карточки" : cur.pushed ? "Соседние блоки подвинуты, чтобы ничего не накрыть" : "Будет изменено карточек: " + Array.from(cur.target).filter((i) => view.yn.get(i) && !view.yn.get(i).get("group")).length);
      yes.disabled = choosing || !cur || cur.empty;
    }
    function fit(list) {
      if (!list.length) return;
      const x1 = Math.min(...list.map((n) => n.x)), y1 = Math.min(...list.map((n) => n.y)), x2 = Math.max(...list.map((n) => n.x + n.w)), y2 = Math.max(...list.map((n) => n.y + n.h));
      const side = panel.offsetWidth + 20, W = Math.max(200, root.clientWidth - side), H = root.clientHeight;
      const k = Math.max(0.05, Math.min(1.2, (W - 60) / (x2 - x1 || 1), (H - 130) / (y2 - y1 || 1)));
      view.camTo({ x: (x1 + x2) / 2 + side / 2 / k, y: (y1 + y2) / 2 - 10 / k, k });
    }
    async function rebuild(refit) {
      const mine = ++turn; yes.disabled = true;
      try { const next = await plan(view, o); if (mine !== turn || view._pv !== st) return; cur = next; paint(refit); }
      catch (er) { console.error("[board] layout", er); new api.Notice("Не удалось построить раскладку"); close(true); }
    }
    // choosing only moves the highlight; anything else rebuilds the picture
    function set(patch) {
      const before = o.scope + "|" + o.choosing;
      Object.assign(o, patch);
      if (patch.scope === "pick" && !o.picked.size) o.choosing = true;
      if (patch.scope === "all") o.choosing = false;
      remember(o); syncers.forEach((f) => f());
      const switched = before !== o.scope + "|" + o.choosing;
      clearTimeout(timer);
      if (o.scope === "pick" && o.choosing) { turn++; paint(switched); return; }
      if ("space" in patch && Object.keys(patch).length === 1) timer = setTimeout(() => rebuild(true), 120); else rebuild(!("picked" in patch) || switched);
    }

    // ---- choosing on the picture: a click on a card or on a frame's title; Shift + drag takes an area
    const toggleId = (id) => {
      if (o.picked.has(id)) { o.picked.delete(id); const m = view.yn.get(id); if (m && m.get("group")) for (const c of view.membersOf(id)) o.picked.delete(c); }
      else o.picked.add(id);
    };
    let down = null, band = null;
    const onDown = (ev) => {
      if (panel.contains(ev.target) || ev.button !== 0) return;
      if (o.scope !== "pick") return;
      const g = ev.target.closest && ev.target.closest(".pv-g"), q = view.pt(ev);
      if (ev.shiftKey) { ev.preventDefault(); ev.stopPropagation(); down = { area: true, at: view.worldPt(q.sx, q.sy) }; band = mk("rect", { class: "pv-lasso" }, svg); return; }
      if (g) { ev.preventDefault(); ev.stopPropagation(); down = { id: g.dataset.id, x: ev.clientX, y: ev.clientY }; }
    };
    const onMove = (ev) => { if (!down || !down.area) return; const q = view.pt(ev), w = view.worldPt(q.sx, q.sy), a = down.at; down.to = w; band.setAttribute("x", Math.min(a.x, w.x)); band.setAttribute("y", Math.min(a.y, w.y)); band.setAttribute("width", Math.abs(w.x - a.x)); band.setAttribute("height", Math.abs(w.y - a.y)); };
    const onUp = (ev) => {
      const d = down; down = null; if (!d) return;
      if (d.area) { if (band) { band.remove(); band = null; } if (!d.to) return; const x1 = Math.min(d.at.x, d.to.x), y1 = Math.min(d.at.y, d.to.y), x2 = Math.max(d.at.x, d.to.x), y2 = Math.max(d.at.y, d.to.y); const list = o.choosing || !cur ? view.layNodes() : cur.after; for (const n of list) if (!view.hidIn(n.id) && (n.group ? n.x >= x1 && n.y >= y1 && n.x + n.w <= x2 && n.y + n.h <= y2 : n.x < x2 && n.x + n.w > x1 && n.y < y2 && n.y + n.h > y1)) o.picked.add(n.id); }
      else if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) toggleId(d.id); else return;
      set({ picked: o.picked });
    };
    root.addEventListener("pointerdown", onDown, true); window.addEventListener("pointermove", onMove, true); window.addEventListener("pointerup", onUp, true);

    const onKey = (ev) => { if (!root.isConnected) { close(false); return; } if (app.workspace.activeLeaf && app.workspace.activeLeaf.view !== view) return; if (document.querySelector(".modal-container, .menu")) return; if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(true); } else if (ev.key === "Enter" && !(ev.target && ev.target.tagName === "BUTTON")) { ev.preventDefault(); ev.stopPropagation(); if (o.choosing) set({ choosing: false }); else if (!yes.disabled) yes.click(); } };
    function close(restore) {
      if (view._pv !== st) return; view._pv = null; clearTimeout(timer); turn++; svg.remove(); panel.remove(); root.classList.remove("is-previewing");
      window.removeEventListener("keydown", onKey, true); root.removeEventListener("pointerdown", onDown, true); window.removeEventListener("pointermove", onMove, true); window.removeEventListener("pointerup", onUp, true);
      if (restore) view.camTo(camKeep);
    }
    const st = view._pv = { close, set, opts: o, get plan() { return cur; }, apply: () => { const ready = cur; if (!ready || ready.empty) return; close(false); view.applyPlan(ready); } };
    no.onclick = () => close(true); yes.onclick = () => st.apply();
    window.addEventListener("keydown", onKey, true); view.register(() => close(false));
    syncers.forEach((f) => f());
    if (o.scope === "pick" && o.picked.size < 2) { o.choosing = true; syncers.forEach((f) => f()); paint(true); } else rebuild(true);
    return st;
  }

  window.__bsLayoutPanel = { open, plan, DEFAULTS };
})();

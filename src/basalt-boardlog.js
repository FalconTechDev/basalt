// The board's log, the way a git client shows one. Each line of "Активность" carries what it changed, so it can be
// looked at (hover) and taken back by itself; the version history shows each saved version as a picture with what
// differs from the board as it is now.
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const SKIP = new Set(["lastBy", "lastAt", "lastColor"]);
  const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  const plain = (s) => String(s || "").replace(/^\s*#{1,6}\s+/gm, "").replace(/\*\*|`|\[\[|\]\]/g, "");
  const title = (s, n) => { const t = plain(s).split("\n").map((q) => q.trim()).find(Boolean) || "без текста"; return t.length > (n || 40) ? t.slice(0, n || 40) + "…" : t; };
  const el = (tag, at, parent) => { const q = document.createElementNS(NS, tag); for (const k in at) q.setAttribute(k, at[k]); if (parent) parent.appendChild(q); return q; };

  const read = (m) => { if (!m || !m.forEach) return null; const o = {}; m.forEach((v, k) => { if (!SKIP.has(k)) o[k] = v && typeof v.toString === "function" && v.constructor && v.insert ? v.toString() : v; }); return o; };

  // ---------------------------------------------------------------- remembering what changed
  // keeps the last seen state of every card and arrow; what the person at this computer changes waits in "pending"
  // until the line of the activity list it belongs to is written
  function watch(view) {
    unwatch(view);
    const log = (view._log = { shadow: new Map(), pending: new Map(), offs: [] });
    for (const [kind, map] of [["n", view.yn], ["e", view.ye]]) {
      for (const [id, m] of map.entries()) log.shadow.set(kind + id, read(m));
      const fn = (events, tr) => {
        const ids = new Set();
        for (const e of events) { if (e.target === map) for (const k of e.changes.keys.keys()) ids.add(k); else if (e.path.length) ids.add(e.path[0]); }
        const now = Date.now();
        for (const id of ids) {
          const tag = kind + id, before = log.shadow.has(tag) ? log.shadow.get(tag) : null, cur = read(map.get(id));
          if (cur) log.shadow.set(tag, cur); else log.shadow.delete(tag);
          if (!tr.local) continue;
          if (view.um && tr.origin === view.um) { log.pending.delete(tag); continue; }
          let p = log.pending.get(tag);
          // an old change nobody wrote a line about must not be counted into a new one (typing may take long)
          if (p && now - p.t > 20000 && p.b && p.a && p.b.text === p.a.text) p = null;
          if (p) { p.a = cur; p.t = now; } else log.pending.set(tag, { kind, id, b: before, a: cur, t: now });
        }
      };
      map.observeDeep(fn); log.offs.push(() => map.unobserveDeep(fn));
    }
  }
  function unwatch(view) { if (view._log) { for (const f of view._log.offs) try { f(); } catch (e) { /* the document is gone */ } view._log = null; } }

  const PICK = { move: ["x", "y", "w", "h", "frame", "lo"], color: ["color"], edit: ["text", "h"] };
  // takes out of "pending" what a line of this kind is about, as [kind, id, before, after] with only the changed keys
  function take(view, kind, id, note) {
    const log = view._log; if (!log) return [];
    const one = id && !/^\d+ карточ/.test(note || ""), out = [];
    const ends = (p) => { const q = p.b || p.a; return q && (q.a === id || q.b === id); };
    for (const [tag, p] of Array.from(log.pending)) {
      const born = !p.b && p.a, gone = p.b && !p.a;
      let ok = false, keys = null;
      if (kind === "add") ok = born && (!one || (p.kind === "n" ? p.id === id : ends(p)));
      else if (kind === "del") ok = gone && (!one || (p.kind === "n" ? p.id === id : ends(p)));
      else if (kind === "link") ok = p.kind === "e" && born;
      else if (kind === "unlink") ok = p.kind === "e" && gone;
      else if (PICK[kind]) { ok = p.kind === "n" && p.b && p.a && (!one || p.id === id); keys = PICK[kind]; }
      else ok = true;
      if (!ok) continue;
      if (born || gone) { out.push([p.kind, p.id, p.b, p.a]); log.pending.delete(tag); continue; }
      const b = {}, a = {}; let n = 0;
      for (const k of keys || new Set(Object.keys(p.b || {}).concat(Object.keys(p.a || {})))) if (!same(p.b[k], p.a[k])) { b[k] = p.b[k] === undefined ? null : p.b[k]; a[k] = p.a[k] === undefined ? null : p.a[k]; n++; }
      if (n) out.push([p.kind, p.id, b, a]);
      // what the line did not take stays for another one
      const rest = Object.keys(p.a).concat(Object.keys(p.b)).some((k) => !(k in a) && !same(p.b[k], p.a[k]));
      if (rest && keys) { for (const k in a) p.b[k] = p.a[k]; } else log.pending.delete(tag);
    }
    return out;
  }
  // two lines of one action (typing, dragging) become one: the first "before", the last "after"
  function merge(old, add) {
    const by = new Map((old || []).map((r) => [r[0] + r[1], r]));
    for (const r of add) { const q = by.get(r[0] + r[1]); if (!q) by.set(r[0] + r[1], r); else if (q[2] && q[3] && r[2] && r[3]) by.set(r[0] + r[1], [r[0], r[1], Object.assign({}, r[2], q[2]), Object.assign({}, q[3], r[3])]); else by.set(r[0] + r[1], [r[0], r[1], q[2], r[3]]); }
    return Array.from(by.values());
  }
  // ---- what a line changed stays on this computer. The board file (and so everyone it is shared with or sent to) gets
  // only the line itself: the old texts of cards must not travel with it
  const keyOf = (view) => "board-log:" + ((view.doc && view.doc.getMap("meta").get("id")) || view.path || "");
  function store(view) {
    const key = keyOf(view); if (view._det && view._det.key === key) return view._det.all;
    let all = {}; try { all = JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch (e) { all = {}; }
    view._det = { key, all }; return all;
  }
  // only the latest lines stay able to be taken back, and the whole of it stays small
  function keep(view) {
    const all = store(view); let ids = Object.keys(all).sort((a, b) => all[b].t - all[a].t);
    for (const id of ids.slice(40)) delete all[id];
    ids = ids.slice(0, 40);
    for (let i = 0; i < 40; i++) {
      const body = JSON.stringify(all);
      if (body.length < 700000 || ids.length < 2) { try { localStorage.setItem(view._det.key, body); return; } catch (e) { if (ids.length < 2) return; } }
      delete all[ids.pop()];
    }
  }
  // a line of the list together with what this computer knows about it
  const full = (view, e) => { const own = e.q && store(view)[e.q]; return own ? Object.assign({}, e, { d: own.d, big: own.big }) : e; };
  // lines written with the changes inside them (an earlier build did that) are moved here and cleaned in the board
  function clean(view) {
    const f = view._feed; if (!f || !view.doc || view.ro) return;
    const list = f.toArray(); if (!list.some((e) => "d" in e || "big" in e)) return;
    const all = store(view);
    view.doc.transact(() => { list.forEach((e, i) => { if (!("d" in e || "big" in e)) return; if (e.q && e.d) all[e.q] = { d: e.d, big: false, t: e.t }; const q = Object.assign({}, e); delete q.d; delete q.big; f.delete(i, 1); f.insert(i, [q]); }); });
    keep(view);
  }
  // remembers the changes of the line "q" once the action that made them has finished
  function attach(view, q, kind, id, note) {
    setTimeout(() => {
      if (!view.doc || !view._feed) return;
      const recs = take(view, kind, id, note); if (!recs.length) return;
      const all = store(view), old = all[q];
      let d = merge(old && old.d, recs), big = false;
      if (d.length > 400 || JSON.stringify(d).length > 120000) { d = null; big = true; }
      all[q] = { d, big, t: Date.now() }; keep(view); view.renderFeedSoon();
    }, 0);
  }

  // ---------------------------------------------------------------- taking one line back
  // puts back only what is still the way that action left it; what was changed later is left alone and counted
  function revert(view, entry) {
    const api = window.__bsApi, Y = window.__bsY.Y;
    if (view.ro || !entry.d) return null;
    let done = 0, kept = 0; const touched = [];
    const mapOf = (k) => (k === "n" ? view.yn : view.ye);
    const create = (kind, id, val) => { const m = new Y.Map(); for (const k in val) if (k !== "text") m.set(k, val[k]); if (kind === "n") { const t = new Y.Text(); t.insert(0, val.text || ""); m.set("text", t); } mapOf(kind).set(id, m); };
    if (view._log) view._log.pending.clear();
    view.um && view.um.stopCapturing(); view.animate && view.animate();
    view.doc.transact(() => {
      const order = entry.d.slice().sort((p, q) => (p[0] === q[0] ? 0 : p[0] === "n" ? -1 : 1));
      for (const [kind, id, b, a] of order) {
        const map = mapOf(kind), m = map.get(id);
        if (!b) { // it was created: remove it, unless somebody has worked on it since
          if (!m) continue;
          if (kind === "n" && a && String(m.get("text") || "") !== String(a.text || "")) { kept++; continue; }
          map.delete(id); done++;
          if (kind === "n") for (const [eid, e] of Array.from(view.ye.entries())) if (e.get("a") === id || e.get("b") === id) view.ye.delete(eid);
        } else if (!a) { // it was removed: bring it back
          if (m) { kept++; continue; }
          if (kind === "e" && !(view.yn.get(b.a) && view.yn.get(b.b))) { kept++; continue; }
          create(kind, id, b); done++; if (kind === "n") touched.push(id);
        } else { // it was changed
          if (!m) { kept++; continue; }
          let some = false;
          for (const k in a) {
            const cur = k === "text" ? String(m.get(k) || "") : m.get(k);
            if (!same(cur, a[k])) { if (k !== "lo") kept++; continue; }
            if (k === "text") { const t = m.get(k); t.delete(0, t.length); t.insert(0, b[k] || ""); } else if (b[k] === null || b[k] === undefined) m.delete(k); else m.set(k, b[k]);
            some = true;
          }
          if (some) { done++; if (kind === "n") touched.push(id); }
        }
      }
    });
    view.um && view.um.stopCapturing(); view._brVer = (view._brVer || 0) + 1; view.fullDirty = true; view.sync(); view.syncEdges();
    if (done) view.feed("revert", null, label(entry));
    new api.Notice(!done ? "Откатывать нечего: это уже изменено позже" : kept ? "Откатил частично: изменённое позже оставлено как есть" : "Откатил. Вернуть: Ctrl+Z");
    return { done, kept };
  }

  const TXT = { add: (e) => "новая карточка «" + e.note + "»", edit: (e) => "правка «" + e.note + "»", move: (e) => "перемещена «" + e.note + "»", color: (e) => "цвет «" + e.note + "»", del: (e) => "удалена «" + e.note + "»", link: (e) => "связь " + e.note, unlink: () => "связь удалена", revert: (e) => "откат: " + e.note };
  function label(e) { const q = Object.assign({}, e, { note: plain(e.note) }); return TXT[q.kind] ? TXT[q.kind](q) : q.kind; }

  // everything a line can be found by: who, what was done, and the texts it changed, before and after
  function haystack(e) {
    const texts = (e.d || []).map((r) => ((r[2] && r[2].text) || "") + " " + ((r[3] && r[3].text) || "")).join(" ");
    return (e.who + " " + label(e) + " " + texts + " " + new Date(e.t).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })).toLowerCase().replace(/ё/g, "ё");
  }

  // ---------------------------------------------------------------- showing what a line changed
  // lines of two texts: the same ones are quiet, the others are marked as removed or added
  function lineDiff(x, y) {
    const a = String(x || "").split("\n").slice(0, 200), b = String(y || "").split("\n").slice(0, 200), n = a.length, m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < n || j < m) { if (i < n && j < m && a[i] === b[j]) { out.push([" ", a[i]]); i++; j++; } else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) out.push(["-", a[i++]]); else out.push(["+", b[j++]]); }
    return out;
  }
  function textBlock(host, rows) {
    const box = host.createDiv({ cls: "osb-diff-text" });
    for (const [s, t] of rows.slice(0, 14)) box.createDiv({ cls: s === "+" ? "is-add" : s === "-" ? "is-del" : "", text: (s === " " ? "  " : s + " ") + t });
    if (rows.length > 14) box.createDiv({ text: "  …ещё строк: " + (rows.length - 14) });
  }
  const swatch = (host, c) => { const s = host.createSpan({ cls: "osb-diff-sw" + (c ? "" : " is-none") }); if (c) s.style.background = c; };
  function fillDiff(view, box, e) {
    if (!e.d) { box.createDiv({ cls: "osb-diff-none", text: e.big ? "Подробности этой записи уже не хранятся" : "Для этой записи нет подробностей" }); return; }
    const name = (id) => { const m = view.yn.get(id), r = e.d.find((q) => q[0] === "n" && q[1] === id); return title(m ? String(m.get("text") || "") : r && ((r[2] && r[2].text) || (r[3] && r[3].text)), 24); };
    for (const [kind, id, b, a] of e.d.slice(0, 8)) {
      const item = box.createDiv({ cls: "osb-diff-item" });
      if (kind === "e") { const q = a || b; if (!b || !a) item.createDiv({ cls: b ? "is-del" : "is-add", text: (b ? "− связь " : "+ связь ") + "«" + name(q.a) + "» → «" + name(q.b) + "»" }); else item.createDiv({ text: "связь изменена" }); continue; }
      if (!b || !a) { item.createDiv({ cls: "osb-diff-h " + (b ? "is-del" : "is-add"), text: (b ? "− " : "+ ") + title((a || b).text) }); const t = (a || b).text; if (t) textBlock(item, String(t).split("\n").map((q) => [b ? "-" : "+", q])); continue; }
      item.createDiv({ cls: "osb-diff-h", text: name(id) });
      if ("text" in a) textBlock(item, lineDiff(b.text, a.text));
      if ("color" in a) { const r = item.createDiv({ cls: "osb-diff-row" }); r.createSpan({ text: "цвет" }); swatch(r, b.color); r.createSpan({ text: "→" }); swatch(r, a.color); }
      if ("x" in a || "y" in a) { const dx = Math.round((a.x != null ? a.x : 0) - (b.x != null ? b.x : 0)), dy = Math.round((a.y != null ? a.y : 0) - (b.y != null ? b.y : 0)); item.createDiv({ cls: "osb-diff-row", text: "сдвиг " + [dx ? (dx > 0 ? "→ " : "← ") + Math.abs(dx) : "", dy ? (dy > 0 ? "↓ " : "↑ ") + Math.abs(dy) : ""].filter(Boolean).join("  ") }); }
      if ("w" in a || ("h" in a && !("text" in a))) { const m = view.yn.get(id); item.createDiv({ cls: "osb-diff-row", text: "размер " + (b.w != null ? b.w : m ? m.get("w") : "?") + "×" + (b.h != null ? b.h : m ? m.get("h") : "?") + " → " + (a.w != null ? a.w : m ? m.get("w") : "?") + "×" + (a.h != null ? a.h : m ? m.get("h") : "?") }); }
    }
    if (e.d.length > 8) box.createDiv({ cls: "osb-diff-none", text: "…и ещё изменений: " + (e.d.length - 8) });
  }
  // on the board: dashed where it was, solid where it is
  function showOnBoard(view, e) {
    clearOnBoard(view); if (!e.d || !view.world) return;
    const svg = (view._ghost = el("svg", { class: "osb-ghost" }, view.world));
    for (const [kind, id, b, a] of e.d.slice(0, 200)) {
      if (kind !== "n") continue;
      const m = view.yn.get(id), cur = m ? { x: m.get("x"), y: m.get("y"), w: m.get("w"), h: m.get("h") } : null;
      const box = (q, cls) => { if (q && q.x != null && q.w != null) el("rect", { x: q.x - 3, y: q.y - 3, width: q.w + 6, height: q.h + 6, rx: 9, class: cls }, svg); };
      if (!a) box(b, "is-del");
      else if (!b) box(cur || a, "is-add");
      else { const was = Object.assign({}, cur, b); if (cur && ["x", "y", "w", "h"].some((k) => k in b && b[k] !== cur[k])) { box(was, "is-was"); el("line", { x1: was.x + was.w / 2, y1: was.y + was.h / 2, x2: cur.x + cur.w / 2, y2: cur.y + cur.h / 2, class: "is-way" }, svg); } box(cur, "is-now"); }
    }
  }
  function clearOnBoard(view) { if (view._ghost) { view._ghost.remove(); view._ghost = null; } }

  function hidePop(view) { clearTimeout(view._popT); if (view._pop) { view._pop.remove(); view._pop = null; } clearOnBoard(view); }
  const hideSoon = (view) => { clearTimeout(view._popT); view._popT = setTimeout(() => hidePop(view), 220); };
  function showPop(view, row, e) {
    hidePop(view);
    const pop = (view._pop = view.feedEl.createDiv({ cls: "osb-diff" }));
    pop.createDiv({ cls: "osb-diff-top", text: e.who + " · " + new Date(e.t).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) });
    const body = pop.createDiv({ cls: "osb-diff-body" }); fillDiff(view, body, e);
    if (e.d && !view.ro) { const b = pop.createEl("button", { cls: "osb-diff-undo", text: "Откатить это изменение" }); b.onclick = (ev) => { ev.stopPropagation(); hidePop(view); revert(view, e); }; }
    pop.onmouseenter = () => clearTimeout(view._popT); pop.onmouseleave = () => hideSoon(view);
    for (const t of ["pointerdown", "wheel", "dblclick"]) pop.addEventListener(t, (ev) => ev.stopPropagation());
    // beside the list, at the height of the line, never past the top or the bottom of the board
    const list = view.feedEl.getBoundingClientRect(), r = row.getBoundingClientRect(), root = view.root.getBoundingClientRect();
    const left = list.left - root.left > pop.offsetWidth + 12;
    pop.style.left = (left ? -pop.offsetWidth - 8 : list.width + 8) + "px";
    const top = Math.max(root.top + 8, Math.min(r.top - 10, root.bottom - pop.offsetHeight - 8));
    pop.style.top = top - list.top + "px";
    showOnBoard(view, e);
  }
  function decorate(view, row, e) {
    row.dataset.q = e.q || "";
    if (e.d && !view.ro) { const b = row.createSpan({ cls: "osb-fe-undo", attr: { title: "Откатить", role: "button" } }); window.__bsApi.setIcon(b, "lucide-undo-2"); b.onclick = (ev) => { ev.stopPropagation(); hidePop(view); revert(view, e); }; }
    row.onmouseenter = () => { clearTimeout(view._popT); view._popT = setTimeout(() => { if (row.isConnected) showPop(view, row, e); }, 140); };
    row.onmouseleave = () => hideSoon(view);
  }

  // ---------------------------------------------------------------- version history
  const NODE_CMP = ["x", "y", "w", "h", "color", "text"];
  function compare(from, to) {
    const A = new Map(from.nodes.map((n) => [n.id, n])), B = new Map(to.nodes.map((n) => [n.id, n]));
    const added = [], removed = [], changed = [];
    for (const [id, n] of B) { const o = A.get(id); if (!o) added.push(n); else if (NODE_CMP.some((k) => !same(o[k] || "", n[k] || ""))) changed.push([o, n]); }
    for (const [id, n] of A) if (!B.has(id)) removed.push(n);
    return { added, removed, changed };
  }
  const hex = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "#8a7766");
  function drawVersion(host, d, diff, pick) {
    host.empty();
    const svg = el("svg", { class: "osb-ver-svg", preserveAspectRatio: "xMidYMid meet" }, host);
    const all = d.nodes.concat(diff ? diff.added : []); if (!all.length) return;
    const x1 = Math.min(...all.map((n) => n.x)) - 40, y1 = Math.min(...all.map((n) => n.y)) - 40, x2 = Math.max(...all.map((n) => n.x + n.w)) + 40, y2 = Math.max(...all.map((n) => n.y + n.h)) + 40;
    const vb = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    const apply = () => svg.setAttribute("viewBox", vb.x + " " + vb.y + " " + vb.w + " " + vb.h); apply();
    const by = new Map(d.nodes.map((n) => [n.id, n]));
    // marks: what restoring would bring back, what it would take away, what it would change
    const back = new Set(diff ? diff.removed.map((n) => n.id) : []), edit = new Map(diff ? diff.changed.map(([o, n]) => [o.id, n]) : []);
    const card = (n, mark) => {
      const g = el("g", { class: (n.group ? "v-frame" : "v-card") + (mark ? " " + mark : "") }, svg);
      const r = el("rect", { x: n.x, y: n.y, width: n.w, height: n.h, rx: n.group ? 10 : 8 }, g); if (!n.group) { r.style.fill = "color-mix(in srgb," + hex(n.color) + " 20%,var(--background-primary))"; r.style.stroke = hex(n.color); }
      const size = n.group ? 22 : 16, room = Math.max(3, Math.floor((n.w - 20) / (size * 0.56)));
      const lines = plain(n.text).split("\n").map((q) => q.trim()).filter(Boolean).slice(0, n.group ? 1 : Math.max(1, Math.floor((n.h - 20) / 21)));
      lines.forEach((line, i) => { const t = el("text", { x: n.x + 12, y: n.y + 28 + i * 21, "font-size": size, class: i ? "v-sub" : "v-title" }, g); t.textContent = line.length > room ? line.slice(0, room) + "…" : line; });
      if (mark && pick) g.addEventListener("click", () => pick(n, mark));
    };
    for (const n of d.nodes.filter((q) => q.group)) card(n, back.has(n.id) ? "is-back" : edit.has(n.id) ? "is-edit" : "");
    for (const e of d.edges) { const a = by.get(e.a), b = by.get(e.b); if (a && b) el("line", { x1: a.x + a.w / 2, y1: a.y + a.h / 2, x2: b.x + b.w / 2, y2: b.y + b.h / 2, class: "v-edge" }, svg); }
    for (const n of d.nodes.filter((q) => !q.group)) card(n, back.has(n.id) ? "is-back" : edit.has(n.id) ? "is-edit" : "");
    if (diff) for (const n of diff.added) card(n, "is-gone");
    // wheel zooms about the pointer, dragging moves the picture
    svg.addEventListener("wheel", (ev) => { ev.preventDefault(); const r = svg.getBoundingClientRect(), s = Math.max(vb.w / r.width, vb.h / r.height), px = vb.x + vb.w / 2 + (ev.clientX - r.left - r.width / 2) * s, py = vb.y + vb.h / 2 + (ev.clientY - r.top - r.height / 2) * s, k = ev.deltaY > 0 ? 1.18 : 1 / 1.18; vb.x = px - (px - vb.x) * k; vb.y = py - (py - vb.y) * k; vb.w *= k; vb.h *= k; apply(); }, { passive: false });
    let drag = null;
    svg.addEventListener("pointerdown", (ev) => { drag = { x: ev.clientX, y: ev.clientY, vx: vb.x, vy: vb.y, moved: false }; });
    svg.addEventListener("pointermove", (ev) => { if (!drag || !(ev.buttons & 1)) return; const r = svg.getBoundingClientRect(), s = Math.max(vb.w / r.width, vb.h / r.height); if (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 4) return; if (!drag.moved) { drag.moved = true; svg.setPointerCapture(ev.pointerId); } vb.x = drag.vx - (ev.clientX - drag.x) * s; vb.y = drag.vy - (ev.clientY - drag.y) * s; apply(); });
    svg.addEventListener("pointerup", () => { drag = null; });
  }

  const dayOf = (t) => { const d = new Date(t), now = new Date(), y = new Date(now - 86400000); return d.toDateString() === now.toDateString() ? "Сегодня" : d.toDateString() === y.toDateString() ? "Вчера" : d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" }); };
  const timeOf = (t) => new Date(t).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const stats = (host, d) => {
    if (!d.added.length && !d.removed.length && !d.changed.length) { host.createSpan({ cls: "osb-ver-0", text: "без изменений" }); return; }
    if (d.added.length) host.createSpan({ cls: "is-add", text: "+" + d.added.length });
    if (d.removed.length) host.createSpan({ cls: "is-del", text: "−" + d.removed.length });
    if (d.changed.length) host.createSpan({ cls: "is-edit", text: "~" + d.changed.length });
  };

  async function historyDialog(view, restoreCopy) {
    const api = window.__bsApi, ad = app.vault.adapter, dir = view.histDir();
    const M = new api.Modal(app); M.modalEl.addClass("osb-ver"); M.titleEl.setText("История версий — " + view.getDisplayText()); const c = M.contentEl;
    const body = c.createDiv({ cls: "osb-ver-body" }), side = body.createDiv({ cls: "osb-ver-side" }), main = body.createDiv({ cls: "osb-ver-main" });
    const list = side.createDiv({ cls: "osb-ver-list" }), saveBtn = side.createEl("button", { text: "Сохранить версию сейчас" });
    const bar = main.createDiv({ cls: "osb-ver-bar" }), headline = bar.createDiv({ cls: "osb-ver-when" });
    const copyBtn = bar.createEl("button", { text: "Открыть копией" }), backBtn = bar.createEl("button", { text: "Восстановить", cls: "mod-cta" });
    const picture = main.createDiv({ cls: "osb-ver-pic" }), legend = main.createDiv({ cls: "osb-ver-legend" }), detail = main.createDiv({ cls: "osb-ver-detail" });
    let items = [], chosen = null;
    const show = (it) => {
      chosen = it; detail.empty(); detail.removeClass("is-open");
      for (const q of items) q.row.classList.toggle("is-on", q === it);
      const diff = compare(it.data, view.snapData());
      headline.empty(); headline.createDiv({ cls: "osb-ver-t", text: dayOf(it.t) + ", " + timeOf(it.t) }); headline.createDiv({ cls: "osb-ver-s", text: "Карточек: " + it.data.nodes.filter((n) => !n.group).length + " · связей: " + it.data.edges.length });
      drawVersion(picture, it.data, diff, (n, mark) => {
        detail.empty(); detail.addClass("is-open"); const now = view.snapData().nodes.find((q) => q.id === n.id);
        detail.createDiv({ cls: "osb-diff-h", text: mark === "is-back" ? "Вернётся: " + title(n.text) : mark === "is-gone" ? "Пропадёт: " + title(n.text) : "Изменится: " + title(n.text) });
        if (mark === "is-edit" && now) textBlock(detail, lineDiff(now.text, n.text)); else textBlock(detail, String(n.text || "").split("\n").map((q) => [mark === "is-back" ? "+" : "-", q]));
      });
      legend.empty(); legend.createSpan({ text: "Если восстановить:" });
      const tag = (cls, text, n) => { const s = legend.createSpan({ cls: "osb-ver-tag " + cls }); s.createSpan(); s.createSpan({ text: text + " " + n }); };
      tag("is-back", "вернётся", diff.removed.length); tag("is-gone", "пропадёт", diff.added.length); tag("is-edit", "изменится", diff.changed.length);
      backBtn.disabled = view.ro || (!diff.added.length && !diff.removed.length && !diff.changed.length);
    };
    const load = async () => {
      list.empty(); items = [];
      let files = []; try { if (await ad.exists(dir)) files = (await ad.list(dir)).files.sort(); } catch (e) { /* none */ }
      for (const f of files) { try { const data = JSON.parse(await ad.read(f)); items.push({ f, t: data.t || +f.replace(/^.*\//, "").replace(/\.json$/, ""), data }); } catch (e) { /* bad file */ } }
      items.reverse();
      const empty = !items.length; main.classList.toggle("is-empty", empty);
      if (empty) { list.createDiv({ cls: "osb-ver-none", text: "Сохранённых версий пока нет" }); picture.empty(); headline.empty(); legend.empty(); backBtn.disabled = copyBtn.disabled = true; return; }
      copyBtn.disabled = false;
      let day = "";
      items.forEach((it, i) => {
        const d = dayOf(it.t); if (d !== day) { day = d; list.createDiv({ cls: "osb-ver-day", text: d }); }
        const row = (it.row = list.createEl("button", { cls: "osb-ver-row" })); row.createSpan({ cls: "osb-ver-dot" }); row.createSpan({ cls: "osb-ver-time", text: timeOf(it.t) });
        const s = row.createSpan({ cls: "osb-ver-stats" }); if (items[i + 1]) stats(s, compare(items[i + 1].data, it.data)); else s.createSpan({ cls: "osb-ver-0", text: "первая" });
        row.onclick = () => show(it);
      });
      show(items[0]);
    };
    saveBtn.onclick = async () => { await view.snapshot(true); await load(); };
    backBtn.onclick = async () => { if (!chosen) return; try { const data = chosen.data; await view.snapshot(true); view.restoreSnap(data); M.close(); } catch (e) { console.error(e); new api.Notice("Не удалось восстановить версию"); } };
    copyBtn.onclick = async () => { if (chosen && await restoreCopy(chosen.data)) M.close(); };
    M.open(); await load();
  }

  window.__bsBoardLog = { full, clean, haystack, watch, unwatch, attach, revert, label, decorate, hidePop, historyDialog, compare, lineDiff };
})();

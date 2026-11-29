// Basalt's own drop-down lists and colour picker in place of the system ones. Every <select> and every
// input[type=color] in the app keeps working as before (same value, same input/change events): only what
// opens on top is ours. Loaded before the app so that Escape reaches an open list first.
(() => {
  "use strict";
  let open = null; // { select, pop, close, index, items }

  const usable = (el) => el && el.tagName === "SELECT" && !el.multiple && !(el.size > 1) && !el.disabled;
  const selectOf = (t) => (t && t.closest ? t.closest("select") : null);

  function close(focus) {
    const o = open; if (!o) return; open = null;
    o.pop.remove(); o.off(); o.select.classList.remove("is-open"); o.select.setAttribute("aria-expanded", "false");
    if (focus && o.select.isConnected) o.select.focus({ preventScroll: true });
  }
  function choose(i) {
    const o = open; if (!o) return; const opt = o.select.options[i]; if (!opt || opt.disabled) return;
    const changed = o.select.selectedIndex !== i, sel = o.select; close(true);
    if (!changed) return;
    sel.selectedIndex = i; sel.dispatchEvent(new Event("input", { bubbles: true })); sel.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function mark(i, scroll) {
    if (!open) return; open.index = i;
    for (const [k, el] of open.items) el.classList.toggle("selected", k === i);
    const el = open.items.get(i); if (el && scroll) el.scrollIntoView({ block: "nearest" });
  }
  function step(from, by) {
    const keys = Array.from(open.items.keys()).filter((k) => !open.select.options[k].disabled); if (!keys.length) return from;
    const at = keys.indexOf(from); return keys[at < 0 ? 0 : Math.max(0, Math.min(keys.length - 1, at + by))];
  }

  function show(select) {
    if (open && open.select === select) { close(true); return; }
    close(false);
    const doc = select.ownerDocument, win = doc.defaultView, pop = doc.createElement("div"); pop.className = "menu bs-select-pop"; pop.setAttribute("role", "listbox");
    const items = new Map(); let group = null;
    Array.from(select.options).forEach((opt, i) => {
      if (opt.hidden) return;
      const g = opt.parentElement && opt.parentElement.tagName === "OPTGROUP" ? opt.parentElement.label : null;
      if (g !== group) { group = g; if (g) { const h = doc.createElement("div"); h.className = "bs-select-group"; h.textContent = g; pop.appendChild(h); } }
      const row = doc.createElement("div"); row.className = "menu-item bs-select-item" + (opt.disabled ? " is-disabled" : "") + (i === select.selectedIndex ? " is-current" : ""); row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(i === select.selectedIndex));
      const text = doc.createElement("span"); text.className = "bs-select-text"; text.textContent = opt.label || opt.textContent; const tick = doc.createElement("span"); tick.className = "bs-select-tick";
      if (i === select.selectedIndex && window.__bsApi) window.__bsApi.setIcon(tick, "lucide-check");
      row.append(text, tick); row.addEventListener("pointermove", () => { if (open && open.index !== i) mark(i); }); row.addEventListener("click", (e) => { e.stopPropagation(); choose(i); });
      pop.appendChild(row); items.set(i, row);
    });
    // clicks inside the list belong to the list: nothing underneath (a dialog, the board) may react to them
    for (const t of ["pointerdown", "mousedown", "mouseup", "wheel", "contextmenu"]) pop.addEventListener(t, (e) => { e.stopPropagation(); if (t === "mousedown" || t === "contextmenu") e.preventDefault(); });
    doc.body.appendChild(pop);
    const r = select.getBoundingClientRect(), below = win.innerHeight - r.bottom - 12, above = r.top - 12;
    pop.style.minWidth = Math.ceil(r.width) + "px";
    const up = below < Math.min(pop.scrollHeight, 220) && above > below;
    pop.style.maxHeight = Math.max(120, Math.min(360, up ? above : below)) + "px";
    pop.style.left = Math.max(8, Math.min(r.left, win.innerWidth - pop.offsetWidth - 8)) + "px";
    pop.style.top = (up ? Math.max(8, r.top - pop.offsetHeight - 4) : r.bottom + 4) + "px";
    pop.classList.toggle("is-up", up);

    const outside = (e) => { if (!pop.contains(e.target) && e.target !== select) close(false); };
    const moved = (e) => { if (!pop.contains(e.target)) close(false); };
    const resized = () => close(false);
    doc.addEventListener("pointerdown", outside, true); doc.addEventListener("scroll", moved, true); win.addEventListener("resize", resized); win.addEventListener("blur", resized);
    const watch = win.setInterval(() => { if (!select.isConnected || !select.getClientRects().length) close(false); }, 300);
    open = { select, pop, items, index: select.selectedIndex, typed: "", typedAt: 0, off: () => { doc.removeEventListener("pointerdown", outside, true); doc.removeEventListener("scroll", moved, true); win.removeEventListener("resize", resized); win.removeEventListener("blur", resized); win.clearInterval(watch); } };
    select.classList.add("is-open"); select.setAttribute("aria-expanded", "true"); select.focus({ preventScroll: true });
    mark(select.selectedIndex, true);
  }

  function onKey(e) {
    if (open) {
      const k = e.key; let used = true;
      if (k === "Escape") close(true);
      else if (k === "ArrowDown") mark(step(open.index, 1), true);
      else if (k === "ArrowUp") mark(step(open.index, -1), true);
      else if (k === "Home") mark(step(open.index, -1e6), true);
      else if (k === "End") mark(step(open.index, 1e6), true);
      else if (k === "Enter" || k === " ") choose(open.index);
      else if (k === "Tab") { close(true); used = false; }
      else if (k.length === 1) { const now = Date.now(); open.typed = (now - open.typedAt < 700 ? open.typed : "") + k.toLowerCase(); open.typedAt = now; const hit = Array.from(open.items.keys()).find((i) => (open.select.options[i].label || "").toLowerCase().startsWith(open.typed)); if (hit !== undefined) mark(hit, true); }
      if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    const s = e.target; if (usable(s) && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp") && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopImmediatePropagation(); show(s); }
  }

  function onDown(e) {
    if (e.button !== 0) return;
    const s = selectOf(e.target); if (!usable(s)) return;
    e.preventDefault(); // this is what keeps the system list from opening
    show(s);
  }

  function onClick(e) {
    const i = e.target; if (!i || i.tagName !== "INPUT" || i.type !== "color" || i.disabled || !window.__bsColors) return;
    e.preventDefault(); e.stopPropagation();
    window.__bsColors.pick(i, i.value, (c) => { if (!c || c === i.value) return; i.value = c; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); }, { none: false });
  }

  const wired = new WeakSet();
  function wire(win) {
    if (!win || wired.has(win)) return; wired.add(win);
    win.addEventListener("keydown", onKey, true); win.addEventListener("mousedown", onDown, true); win.addEventListener("click", onClick, true);
  }
  wire(window);
  // windows pulled out of the main one get the same lists
  const boot = setInterval(() => { if (!window.app || !app.workspace || !app.workspace.on) return; clearInterval(boot); app.workspace.on("window-open", (w, win) => wire(win)); }, 500);

  window.__bsSelect = { show, close: () => close(false), get isOpen() { return !!open; } };
})();

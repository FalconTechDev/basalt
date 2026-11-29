// Basalt transparency of windows, dialogs, menus and floating panels: how much shows through (0 = solid) and of which kind.
//   __bsGlass.set(level)   level 0..1        __bsGlass.setType("glass" | "frost" | "clear" | "tint")
(() => {
  "use strict";
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
  const on = () => get("bs-glass-on", "1") !== "0";
  const level0 = () => { const v = parseFloat(get("bs-glass-level", "0.5")); return Math.max(0, Math.min(1, isNaN(v) ? 0.5 : v)); };
  // what each kind looks like is written in the styles (46-material.css); here only the kind and the strength are set
  const TYPES = ["glass", "frost", "clear"];
  const level = () => (on() ? level0() : 0);
  const type = () => { const t = get("bs-glass-type", "glass"); return TYPES.includes(t) ? t : "glass"; };
  function apply() { const r = document.documentElement, l = level(); r.style.setProperty("--bs-lvl", l.toFixed(3)); r.dataset.glass = l ? type() : "off"; }
  function setOn(v) { try { localStorage.setItem("bs-glass-on", v ? "1" : "0"); } catch (e) { /* private */ } apply(); }
  function set(l) { try { localStorage.setItem("bs-glass-level", String(l)); } catch (e) { /* private */ } apply(); }
  function setType(t) { try { localStorage.setItem("bs-glass-type", t); } catch (e) { /* private */ } apply(); }
  apply(); window.__bsGlass = { set, level: level0, apply, type, setType, on, setOn };
})();

// Basalt transparency of windows, dialogs, menus and floating panels: how much shows through (0 = solid) and of which kind.
//   __bsGlass.set(level)   level 0..1        __bsGlass.setType("glass" | "frost" | "clear" | "tint")
(() => {
  "use strict";
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
  const on = () => get("bs-glass-on", "1") !== "0";
  const level0 = () => { const v = parseFloat(get("bs-glass-level", "0.5")); return Math.max(0, Math.min(1, isNaN(v) ? 0.5 : v)); };
  // the shape of each kind is in the styles (46-material.css); the numbers a person can turn are here, kept per kind
  const TYPES = ["glass", "frost", "clear"];
  const DEFAULTS = {
    glass: { blur: 18, sat: 190, grain: 0, glare: 60, edge: 55, dim: 24, tint: 0, tintColor: "#b07a52" },
    frost: { blur: 48, sat: 115, grain: 45, glare: 0, edge: 30, dim: 32, tint: 0, tintColor: "#b07a52" },
    clear: { blur: 5, sat: 100, grain: 0, glare: 0, edge: 65, dim: 30, tint: 0, tintColor: "#b07a52" },
  };
  const LIMITS = { blur: [0, 80], sat: [50, 220], grain: [0, 100], glare: [0, 100], edge: [0, 100], dim: [0, 80], tint: [0, 60] };
  const level = () => (on() ? level0() : 0);
  const type = () => { const t = get("bs-glass-type", "glass"); return TYPES.includes(t) ? t : "glass"; };
  const stored = () => { try { const j = JSON.parse(get("bs-glass-tune", "{}")); return j && typeof j === "object" ? j : {}; } catch (e) { return {}; } };
  function tuneOf(kind) {
    const k = TYPES.includes(kind) ? kind : type(), out = Object.assign({}, DEFAULTS[k]), mine = stored()[k] || {};
    for (const key in LIMITS) if (typeof mine[key] === "number" && isFinite(mine[key])) out[key] = Math.max(LIMITS[key][0], Math.min(LIMITS[key][1], mine[key]));
    if (/^#[0-9a-f]{6}$/i.test(mine.tintColor || "")) out.tintColor = mine.tintColor;
    return out;
  }
  // fine grain is a tiny picture of noise; its strength is written into the picture
  const grain = (v) => (v ? 'url("data:image/svg+xml,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='160' height='160' filter='url(#n)' opacity='" + (v * 0.0019).toFixed(3) + "'/></svg>") + '")' : "linear-gradient(transparent, transparent)");
  function apply() {
    const r = document.documentElement, l = level(), t = tuneOf(), put = (k, v) => r.style.setProperty(k, v);
    put("--bs-lvl", l.toFixed(3)); put("--bs-blur-px", t.blur + "px"); put("--bs-sat", String(t.sat / 100)); put("--bs-glare", String(t.glare / 100)); put("--bs-edge", (6 + t.edge * 0.26).toFixed(1) + "%"); put("--bs-light", (t.edge * 0.0028).toFixed(3)); put("--bs-dim", String(t.dim / 100)); put("--bs-tint", t.tint + "%"); put("--bs-tint-c", t.tintColor); put("--bs-grain-img", grain(t.grain));
    r.dataset.glass = l ? type() : "off";
  }
  function setTune(patch, kind) { const k = TYPES.includes(kind) ? kind : type(), all = stored(); all[k] = Object.assign({}, all[k], patch); try { localStorage.setItem("bs-glass-tune", JSON.stringify(all)); } catch (e) { /* private */ } apply(); }
  function resetTune(kind) { const k = TYPES.includes(kind) ? kind : type(), all = stored(); delete all[k]; try { localStorage.setItem("bs-glass-tune", JSON.stringify(all)); } catch (e) { /* private */ } apply(); }
  function setOn(v) { try { localStorage.setItem("bs-glass-on", v ? "1" : "0"); } catch (e) { /* private */ } apply(); }
  function set(l) { try { localStorage.setItem("bs-glass-level", String(l)); } catch (e) { /* private */ } apply(); }
  function setType(t) { try { localStorage.setItem("bs-glass-type", t); } catch (e) { /* private */ } apply(); }
  apply(); window.__bsGlass = { set, level: level0, apply, type, setType, on, setOn, tune: tuneOf, setTune, resetTune, defaults: DEFAULTS, limits: LIMITS };
})();

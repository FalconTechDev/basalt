// Share one board as a web page: a small read-only server on this computer plus an SSH tunnel through localhost.run,
// so a link opens on a phone from anywhere while Basalt is running. Several boards can be shared at once: one server and
// one tunnel, each board under its own secret path. Nothing is served but the shared boards and the files the owner
// has added to a link, one by one.
(() => {
  "use strict";
  let host = null; // the server and the tunnel: { server, port, child, base, local }
  const boards = new Map(); // path -> { path, token, snapshot, assets, stats }
  const byToken = (t) => Array.from(boards.values()).find((b) => b.token === t) || null;
  const linkOf = (b) => (host && host.base && b ? host.base + "/" + b.token + "/" : "");
  const latest = () => Array.from(boards.values()).pop() || null;
  const nameOf = (path) => path.split("/").pop().replace(/\.board$/i, "");
  let making = null; // the board whose picture is being built: its pictures go to its own list

  const notice = (t, ms) => new window.__bsApi.Notice(t, ms || 4000);
  const copyText = (t) => { try { require("electron").clipboard.writeText(t); } catch (e) { navigator.clipboard.writeText(t); } };

  // ---------------------------------------------------------------- what the page gets
  const viewOf = (path) => { const all = app.workspace.getLeavesOfType("basalt-board").filter((x) => x.view && x.view.path === path && x.view.yn); all.sort((a, b) => (b === app.workspace.activeLeaf) - (a === app.workspace.activeLeaf) || (b.activeTime || 0) - (a.activeTime || 0)); return all.length ? all[0].view : null; };
  // a picture is sent once under its own address and cached by the browser, not repeated in every answer
  function asset(dataUrl) {
    const m = /^data:(image\/[a-z+.-]+);base64,(.*)$/is.exec(dataUrl); if (!m || !making) return "";
    const id = require("crypto").createHash("sha1").update(m[2]).digest("hex").slice(0, 24);
    if (!making.assets.has(id)) making.assets.set(id, { type: m[1].toLowerCase(), body: Buffer.from(m[2], "base64") });
    return "img/" + id;
  }
  function inkOf(view) {
    let arr = null; try { arr = view.inkArr(); } catch (e) { return []; }
    if (!arr) return [];
    const r = (v) => Math.round(v * 10) / 10, pt = (q) => [r(q[0]), r(q[1])];
    return arr.toArray().map((st) => { const o = { k: String(st.k || "pen"), c: /^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$/i.test(st.c || "") ? st.c : "", w: +st.w || 4 }; if (st.pts) o.pts = st.pts.map(pt); if (st.a) o.a = pt(st.a); if (st.b) o.b = pt(st.b); if (st.txt) o.txt = String(st.txt); return o; }).filter((o) => (o.pts && o.pts.length) || o.a);
  }
  function dataOf(view) {
    const nodes = [];
    view.yn.forEach((m, id) => {
      nodes.push({ id, x: m.get("x"), y: m.get("y"), w: m.get("w"), h: m.get("group") ? m.get("h") : view.effH(m), frame: m.get("frame") || "", fold: !!m.get("group") && view.foldedM(m), br: !m.get("group") && view.brFolded(m), comb: m.get("comb") || "", color: m.get("color") || "", text: m.get("text") ? m.get("text").toString() : "", img: /^data:image\//.test(m.get("img") || "") ? asset(m.get("img")) : "", kind: m.get("kind") || "", group: !!m.get("group") });
    });
    const links = []; view.ye.forEach((m) => links.push({ a: m.get("a"), b: m.get("b"), label: m.get("label") || "", sa: m.get("sa") || "", sb: m.get("sb") || "", sh: m.get("sh") || "", ls: m.get("ls") || "", ad: m.get("ad") || "", ec: m.get("ec") || "", rt: m.get("rt") || null, rk: m.get("rk") || "" }));
    // the board's own link layout, so the page draws them the way the app does
    const laid = view.embedEdges({ nodes, edges: links });
    const edges = laid.map((e) => { const i = Number(e.id.slice(1)), src = links[i] || {}; return { a: src.a, b: src.b, d: e.d, pq: e.pq, st: e.st, et: e.et, trunk: e.trunk || null, label: e.label, dash: e.dash, end: e.toEnd !== "none", start: e.fromEnd === "arrow", color: /^#[0-9a-f]{3,8}$/i.test(src.ec || "") ? src.ec : "" }; });
    return { title: view.getDisplayText(), nodes, edges, ink: inkOf(view) };
  }
  function snapshot(b) {
    if (!b) return "{}";
    const v = viewOf(b.path);
    if (v) { making = b; try { b.snapshot = JSON.stringify(dataOf(v)); } catch (e) { console.error("[board-web] snapshot", e); } making = null; }
    const body = b.snapshot || "{}";
    if (!b.files.size) return body;
    const list = JSON.stringify(Array.from(b.files.values(), (f) => ({ id: f.id, name: f.name, size: f.size })));
    return body === "{}" ? body : body.slice(0, -1) + ',"files":' + list + "}";
  }

  // ---------------------------------------------------------------- files handed out with a link
  const sizeText = (n) => (n < 1024 ? n + " Б" : n < 1048576 ? (n / 1024).toFixed(0) + " КБ" : n < 1073741824 ? (n / 1048576).toFixed(1) + " МБ" : (n / 1073741824).toFixed(2) + " ГБ");
  // only plain files, each added on purpose; a folder is never handed out
  function addFiles(path, list) {
    const b = boards.get(path); if (!b) return 0; const fs = require("fs"), p = require("path"); let added = 0, skipped = 0;
    for (const given of list || []) {
      try {
        const real = fs.realpathSync(String(given)), st = fs.statSync(real); if (!st.isFile()) { skipped++; continue; }
        if (Array.from(b.files.values()).some((f) => f.path === real)) continue;
        if (b.files.size >= 100) { skipped++; continue; }
        const id = require("crypto").randomBytes(12).toString("base64url"); b.files.set(id, { id, path: real, name: p.basename(String(given)), size: st.size, downloads: 0 }); added++;
      } catch (e) { skipped++; }
    }
    if (skipped) notice("Не добавлено: " + skipped + ". Раздавать можно только файлы, не больше 100 на ссылку", 6000);
    return added;
  }
  function dropStreams(b, id) { for (const q of Array.from(b.streams)) if (!id || q.id === id) { b.streams.delete(q); try { q.res.destroy(); } catch (e) { /* gone */ } } }
  function removeFile(path, id) { const b = boards.get(path); if (!b) return; b.files.delete(id); dropStreams(b, id); }
  // always as a download: nothing a guest gets here is ever opened as a page of the link
  function sendFile(req, res, b, f) {
    const fs = require("fs"); let st; try { st = fs.statSync(f.path); if (!st.isFile()) throw 0; } catch (e) { res.writeHead(404, { "Content-Type": "text/plain" }); res.end("not found"); return; }
    f.size = st.size;
    const plain = f.name.replace(/[^\x20-\x7e]|["\\]/g, "_"), full = encodeURIComponent(f.name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    const h = { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="' + plain + '"; filename*=UTF-8\'\'' + full, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "default-src 'none'; sandbox", "Accept-Ranges": "bytes" };
    // a broken download can be continued
    let from = 0, to = st.size - 1, code = 200; const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
    if (m && (m[1] || m[2])) {
      if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, st.size - Number(m[2]));
      if (from > to || from >= st.size) { res.writeHead(416, { "Content-Range": "bytes */" + st.size }); res.end(); return; }
      code = 206; h["Content-Range"] = "bytes " + from + "-" + to + "/" + st.size;
    }
    h["Content-Length"] = st.size ? to - from + 1 : 0; res.writeHead(code, h);
    if (!st.size) { f.downloads++; res.end(); return; }
    const stream = fs.createReadStream(f.path, { start: from, end: to }), q = { id: f.id, res }; b.streams.add(q);
    stream.on("error", () => res.destroy());
    res.on("finish", () => { if (to === st.size - 1) f.downloads++; });
    res.on("close", () => { b.streams.delete(q); stream.destroy(); });
    stream.pipe(res);
  }

  // ---------------------------------------------------------------- the page (self-contained, no outside requests)
  const PAGE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#17130f"><title>Basalt</title><style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}html,body{height:100%;overflow:hidden;background:#17130f;color:#ece4db;font:15px/1.3 ui-sans-serif,-apple-system,BlinkMacSystemFont,system-ui,"Segoe UI",Roboto,Inter,sans-serif;-webkit-text-size-adjust:100%}
#stage{position:fixed;inset:0;touch-action:none;cursor:grab;background-image:radial-gradient(rgba(143,128,114,.35) 1px,transparent 1px);background-size:24px 24px}
#world{position:absolute;left:0;top:0;transform-origin:0 0}
.card{position:absolute;display:flex;flex-direction:column;overflow:hidden;border-radius:6px;border:1.5px solid #3a2f26;background:#0f0c0a;box-shadow:0 2px 10px rgba(0,0,0,.25)}
.card.has{border-color:var(--c);background:color-mix(in srgb,var(--c) 10%,#0f0c0a)}
.grip{flex:none;height:22px;padding:0 6px;display:flex;align-items:center;background:rgba(58,47,38,.3)}
.card.has .grip{background:color-mix(in srgb,var(--c) 30%,transparent)}
.kind{font-size:11px;line-height:16px;background:#4a3c30;color:#fff;border-radius:2px;padding:0 6px;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.md{flex:1;min-height:0;overflow:hidden;padding:8px 12px;font-size:14px;line-height:21px;overflow-wrap:break-word}
.md>*:first-child{margin-top:0}.md>*:last-child{margin-bottom:0}
.fh{display:inline-flex;align-items:center;gap:8px;max-width:100%;background:none;border:0;color:inherit;font:inherit;padding:2px 6px;margin:-2px -6px;border-radius:5px;cursor:pointer}.fh:hover,.fh:active{background:rgba(255,255,255,.07)}.fh i{font-style:normal;display:inline-block;width:12px;color:#c88c5b}.fh span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.fh em{font-style:normal;font-size:12px;line-height:18px;min-width:22px;text-align:center;border-radius:9px;background:rgba(255,255,255,.1)}
.br{position:absolute;z-index:3;display:inline-flex;align-items:center;height:28px;padding:0 9px 0 11px;border-radius:14px;border:1px solid color-mix(in srgb,var(--c) 60%,#55463a);background:#17130f;color:#a79a8d;font:600 13px/1 ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer;transition:transform .15s ease}.br:active{transform:scale(.93)}.br s{display:inline-block;width:7px;height:7px;margin:0 1px 0 6px;border:solid currentColor;border-width:2px 0 0 2px;transform:translateY(2px) rotate(45deg);text-decoration:none}
.br.on{padding-left:8px;color:#ece4db;border-color:#c88c5b;background:#3a2a1d}.br.on s{border-color:#c88c5b;transform:translateY(-2px) rotate(225deg)}.br u{display:inline-flex;margin-right:6px;text-decoration:none}.br u i{width:9px;height:9px;border-radius:50%;box-shadow:0 0 0 1.5px #17130f}.br u i+i{margin-left:-3px}
.card.cut{overflow:hidden;box-shadow:0 5px 0 -3px #17130f,0 12px 0 -5px color-mix(in srgb,var(--c) 62%,#17130f),0 17px 0 -8px #17130f,0 24px 0 -11px color-mix(in srgb,var(--c) 38%,#17130f)}
.fading{pointer-events:none;z-index:5}
.frame.shut{background:color-mix(in srgb,var(--c) 18%,#1c1713);border-style:solid;box-shadow:0 2px 10px rgba(0,0,0,.25);overflow:hidden}
.frame{position:absolute;border-radius:6px;border:1.75px dashed var(--c);background:color-mix(in srgb,var(--c) 6%,transparent);padding:9px 13px;font-size:15px;font-weight:600}
h1,h2,h3,h4{font-weight:680;line-height:1.2;margin:0 0 16px}h1{font-size:23px}h2{font-size:20.5px}h3{font-size:18px}h4{font-size:16px}
p{margin:16px 0}ul{list-style:none;margin:16px 0}
li{position:relative;margin-left:22.5px;padding:1px 0}li:before{content:"";position:absolute;left:-14px;top:10px;width:4.5px;height:4.5px;border-radius:50%;background:#7d6f63}
li.task:before{display:none}li .box{position:absolute;left:-20px;top:4px;width:13px;height:13px;border:1px solid #7d6f63;border-radius:3px;font-size:10px;line-height:11px;text-align:center}li.done .box{background:#c88c5b;border-color:#c88c5b;color:#17130f}li.done{color:#a79a8d;text-decoration:line-through}
b{font-weight:600}table{border-collapse:collapse;margin:16px 0;font-size:15px;line-height:20px}td,th{border:1px solid #3a2f26;padding:4px 8px;text-align:left}th{font-weight:600}
pre{margin:16px 0;background:rgba(0,0,0,.35);border-radius:5px;padding:8px 10px;overflow:hidden;font-size:12.5px;line-height:18px;white-space:pre-wrap}code{font-family:Consolas,"SF Mono",monospace;font-size:12.25px;background:rgba(176,122,82,.12);border-radius:5px;padding:1px 5px}pre code{background:none;padding:0}
.md img{max-width:100%;max-height:100%;display:block;margin:0 auto;border-radius:4px}
svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
#bar{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:2px;padding:5px;background:rgba(23,19,15,.94);border:1px solid #3a2f26;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.45);max-width:calc(100% - 20px)}
#bar button{background:none;border:0;border-radius:5px;color:#ece4db;font:inherit;min-width:40px;height:38px;padding:0 12px}#bar button:active{background:#2a221b}
#name{max-width:40vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 12px;font-weight:600;border-right:1px solid #3a2f26;margin-right:4px}#state{color:#e0a070;padding:0 10px;font-size:13px}
#bar #files{color:#17130f;background:#c88c5b;font-weight:600;margin-right:4px}#files[hidden],#flist[hidden]{display:none}
#flist{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(72px + env(safe-area-inset-bottom));width:min(420px,calc(100% - 20px));max-height:min(60vh,480px);overflow:auto;padding:6px;background:#1c1713;border:1px solid #3a2f26;border-radius:10px;box-shadow:0 10px 36px rgba(0,0,0,.55);z-index:20}
#flist a{display:flex;align-items:center;gap:12px;padding:11px 10px;border-radius:7px;color:#ece4db;text-decoration:none}#flist a:hover,#flist a:active{background:#2a221b}#flist a span{flex:1;min-width:0;overflow-wrap:anywhere}#flist a em{flex:none;font-style:normal;font-size:12px;color:#a79a8d}#flist a b{flex:none;color:#c88c5b;font-size:18px}
</style></head><body><div id="stage"><div id="world"></div></div><div id="flist" hidden></div><div id="bar"><div id="name">…</div><button id="files" hidden></button><button id="fit">Всё</button><div id="state" hidden></div></div><script>
(()=>{const FIRST=/*FIRST*/null;const stage=document.getElementById("stage"),world=document.getElementById("world"),state=document.getElementById("state");let cam={x:0,y:0,k:1},box=null,last="",touched=false;
const esc=(s)=>String(s).replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const inline=(s)=>esc(s).replace(/\\*\\*(.+?)\\*\\*/g,"<b>$1</b>").replace(/\`([^\`]+)\`/g,"<code>$1</code>").replace(/~~(.+?)~~/g,"<s>$1</s>").replace(/\\[\\[([^\\]|]*\\|)?([^\\]]*)\\]\\]/g,"$2");
function md(t){const out=[],lines=String(t).split("\\n");let ul=false,code=null,rows=[];const flushUl=()=>{if(ul){out.push("</ul>");ul=false}},flushT=()=>{if(rows.length){out.push("<table>"+rows.map((r,i)=>"<tr>"+r.map((c)=>(i?"<td>":"<th>")+inline(c)+(i?"</td>":"</th>")).join("")+"</tr>").join("")+"</table>");rows=[]}};
for(const raw of lines){const s=raw.trim();if(code!==null){if(s.startsWith("\`\`\`")){out.push("<pre>"+esc(code.join("\\n"))+"</pre>");code=null}else code.push(raw);continue}
if(s.startsWith("\`\`\`")){flushUl();flushT();code=[];continue}
if(s.startsWith("|")){flushUl();if(!/^\\|[\\s:|-]+\\|?$/.test(s))rows.push(s.replace(/^\\||\\|$/g,"").split("|").map((c)=>c.trim()));continue}flushT();
let m;if(m=/^(#{1,4})\\s+(.*)$/.exec(s)){flushUl();out.push("<h"+m[1].length+">"+inline(m[2])+"</h"+m[1].length+">");continue}
if(m=/^(?:[-*+]|\\d+[.)])\\s+(?:\\[( |x|X)\\]\\s+)?(.*)$/.exec(s)){if(!ul){out.push("<ul>");ul=true}out.push(m[1]===undefined?"<li>"+inline(m[2])+"</li>":"<li class=\\"task"+(m[1]===" "?"":" done")+"\\"><span class=\\"box\\">"+(m[1]===" "?"":"✓")+"</span>"+inline(m[2])+"</li>");continue}
flushUl();if(s)out.push("<p>"+inline(s)+"</p>")}flushUl();flushT();if(code!==null)out.push("<pre>"+esc(code.join("\\n"))+"</pre>");return out.join("")}
const NS="http://www.w3.org/2000/svg",color=(c,f)=>/^#[0-9a-f]{3,8}$/i.test(c)?c:f;
// which frames this viewer has opened or closed himself; the rest follow the owner
const mine=new Map(),mineBr=new Map();let shown=null;const isShut=(n)=>mine.has(n.id)?mine.get(n.id):!!n.fold,isCut=(n)=>mineBr.has(n.id)?mineBr.get(n.id):!!n.br;
function links(d,by){const out=new Map(),into=new Map(),add=(m,k,v)=>{let l=m.get(k);if(!l)m.set(k,l=[]);l.push(v)};for(const e of d.edges)if(e.a!==e.b&&by.has(e.a)&&by.has(e.b)){add(out,e.a,e.b);add(into,e.b,e.a)}return{out,into}}
function branches(d,by,L){const hidden=new Map(),roots=d.nodes.filter((n)=>!n.group&&isCut(n)).map((n)=>n.id).sort();for(const root of roots){if(hidden.has(root))continue;const seen=new Set([root]),q=[root];for(let i=0;i<q.length;i++)for(const t of L.out.get(q[i])||[])if(!seen.has(t)){seen.add(t);q.push(t);if(!hidden.has(t))hidden.set(t,root)}}
for(const[id,r]of hidden){let top=r;for(let i=0;i<64&&hidden.has(top);i++)top=hidden.get(top);if(top!==r)hidden.set(id,top)}return hidden}
let holders=new Map();
function draw(d){const old=new Map();for(const el of world.querySelectorAll("[data-id]:not(.fading)"))old.set(el.dataset.id,{el,x:parseFloat(el.style.left),y:parseFloat(el.style.top),w:parseFloat(el.style.width),h:parseFloat(el.style.height)});shown=d;world.textContent="";holders=new Map();
const by=new Map(d.nodes.map((n)=>[n.id,n])),L=links(d,by),cut=branches(d,by,L),inFrame=(id)=>{const n=by.get(id),g=n&&!n.group&&n.frame&&by.get(n.frame);return g&&g.group&&isShut(g)?g.id:""},hid=(id)=>inFrame(id)||cut.get(id)||"";document.title=d.title+" · Basalt";document.getElementById("name").textContent=d.title;let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9;
const add=(n)=>{const el=document.createElement("div"),has=/^#[0-9a-f]{3,8}$/i.test(n.color||"");el.className=n.group?"frame":"card"+(has?" has":"");el.dataset.id=n.id;el.style.cssText="left:"+n.x+"px;top:"+n.y+"px;width:"+n.w+"px;height:"+n.h+"px";el.style.setProperty("--c",color(n.color,"#8a7766"));
if(n.group){const shut=isShut(n),b=document.createElement("button");b.className="fh";b.dataset.g=n.id;const i=document.createElement("i");i.textContent=shut?"▸":"▾";const t=document.createElement("span");t.textContent=n.text.split("\\n")[0].replace(/^#+\\s*/,"")||"Рамка";b.append(i,t);const c=d.nodes.filter((q)=>q.frame===n.id&&!q.group).length;const k=document.createElement("em");k.textContent=c;b.append(k);el.appendChild(b);if(shut){el.classList.add("shut");el.style.height="52px"}}else{const g=document.createElement("div");g.className="grip";if(n.kind){const k=document.createElement("span");k.className="kind";k.textContent=n.kind;g.appendChild(k)}const t=document.createElement("div");t.className="md";t.innerHTML=md(n.text);if(n.img){const i=new Image();i.src=n.img;t.appendChild(i)}el.append(g,t);}world.appendChild(el);x1=Math.min(x1,n.x);y1=Math.min(y1,n.y);x2=Math.max(x2,n.x+n.w);y2=Math.max(y2,n.y+(n.group&&isShut(n)?52:n.h));return el};

d.nodes.filter((n)=>n.group).forEach(add);
const svg=document.createElementNS(NS,"svg");svg.setAttribute("width",1);svg.setAttribute("height",1);world.appendChild(svg);
// a link of a hidden card goes to the frame's plaque instead; the app's own line is used when both ends are in sight
const rect=(id)=>{const n=by.get(id);return{x:n.x,y:n.y,w:n.w,h:n.group&&isShut(n)?52:n.h}};
const edge=(e)=>{if(cut.has(e.a)||cut.has(e.b))return null;const ha=inFrame(e.a),hb=inFrame(e.b),moved=ha||hb||(by.get(e.a)&&by.get(e.a).group)||(by.get(e.b)&&by.get(e.b).group);if(!moved)return e;const ia=ha||e.a,ib=hb||e.b;if(ia===ib||!by.get(ia)||!by.get(ib))return null;
const A=rect(ia),B=rect(ib),mid=(r)=>[r.x+r.w/2,r.y+r.h/2],at=(r,t)=>{const c=mid(r),dx=t[0]-c[0],dy=t[1]-c[1],k=Math.min(dx?r.w/2/Math.abs(dx):1e9,dy?r.h/2/Math.abs(dy):1e9);return[c[0]+dx*k,c[1]+dy*k]},p=at(A,mid(B)),q=at(B,mid(A)),flat=Math.abs(q[0]-p[0])>Math.abs(q[1]-p[1]),k=(flat?Math.abs(q[0]-p[0]):Math.abs(q[1]-p[1]))/2,c1=flat?[p[0]+Math.sign(q[0]-p[0])*k,p[1]]:[p[0],p[1]+Math.sign(q[1]-p[1])*k],c2=flat?[q[0]-Math.sign(q[0]-p[0])*k,q[1]]:[q[0],q[1]-Math.sign(q[1]-p[1])*k];
return Object.assign({},e,{d:"M"+p+" C"+c1+" "+c2+" "+q,pq:[p[0],p[1],q[0],q[1]],st:c1,et:c2,label:""})};
const seenLinks=new Set();
for(const raw of d.edges){const e=edge(raw);if(!e)continue;if(e!==raw){const key=(inFrame(raw.a)||raw.a)+">"+(inFrame(raw.b)||raw.b);if(seenLinks.has(key))continue;seenLinks.add(key)}const c=color(e.color,"#8f8072"),p=document.createElementNS(NS,"path");p.setAttribute("d",e.d);p.setAttribute("fill","none");p.setAttribute("stroke",c);p.setAttribute("stroke-width","2");if(e.dash==="dash")p.setAttribute("stroke-dasharray","9 6");if(e.dash==="dot")p.setAttribute("stroke-dasharray","2 7");svg.appendChild(p);
const head=(tx,ty,fx,fy)=>{const a=Math.atan2(ty-fy,tx-fx),h=document.createElementNS(NS,"path");h.setAttribute("d","M"+tx+" "+ty+"L"+(tx-12*Math.cos(a-.45))+" "+(ty-12*Math.sin(a-.45))+"L"+(tx-12*Math.cos(a+.45))+" "+(ty-12*Math.sin(a+.45))+"Z");h.setAttribute("fill",c);svg.appendChild(h)};
if(e.trunk){const t=document.createElementNS(NS,"path");t.setAttribute("d",e.trunk.d);t.setAttribute("fill","none");t.setAttribute("stroke",c);t.setAttribute("stroke-width",Math.min(6,2.4+e.trunk.size*.5));t.setAttribute("stroke-linecap","round");const k=document.createElementNS(NS,"circle");k.setAttribute("cx",e.trunk.x);k.setAttribute("cy",e.trunk.y);k.setAttribute("r",Math.min(6,3+e.trunk.size*.4));k.setAttribute("fill",c);svg.append(t,k)}
if(e.end)head(e.pq[2],e.pq[3],e.et[0],e.et[1]);if(e.start)head(e.pq[0],e.pq[1],e.st[0],e.st[1]);
if(e.label){const t=document.createElementNS(NS,"text");t.setAttribute("x",(e.pq[0]+e.pq[2])/2);t.setAttribute("y",(e.pq[1]+e.pq[3])/2-6);t.setAttribute("text-anchor","middle");t.setAttribute("fill","#a79a8d");t.setAttribute("font-size","13");t.textContent=e.label;svg.appendChild(t)}}
const cards=d.nodes.filter((n)=>!n.group&&!hid(n.id)).map((n)=>[n,add(n)]);
// the phone's fonts differ from the computer's: let a card grow rather than cut its text
for(const[n,el]of cards){const t=el.querySelector(".md"),over=t.scrollHeight-t.clientHeight;if(over>2){el.style.height=(n.h+over+10)+"px";y2=Math.max(y2,n.y+n.h+over+10)}}
// a tab on the lower edge of every card that has something after it
for(const[n,el]of cards){if(!L.out.has(n.id))continue;const on=isCut(n);let inside;if(on)inside=[...cut].filter(([,r])=>r===n.id).map(([k])=>k);else{const was=mineBr.get(n.id),had=mineBr.has(n.id);mineBr.set(n.id,true);inside=[...branches(d,by,L)].filter(([k,r])=>r===n.id&&!cut.has(k)).map(([k])=>k);if(had)mineBr.set(n.id,was);else mineBr.delete(n.id)}
if(!inside.length)continue;const b=document.createElement("button");b.className="br"+(on?" on":"");b.dataset.c=n.id;b.style.setProperty("--c",color(n.color,"#8a7766"));b.setAttribute("aria-label",(on?"Показать скрытые карточки: ":"Свернуть ветку: ")+inside.length);b.setAttribute("aria-expanded",String(!on));
if(on){el.classList.add("cut");const u=document.createElement("u"),cols=[];for(const k of inside){const c=color(by.get(k).color,"#8f8072");if(!cols.includes(c))cols.push(c);if(cols.length===4)break}for(const c of cols){const dot=document.createElement("i");dot.style.background=c;u.appendChild(dot)}b.appendChild(u)}
b.append(String(inside.length),document.createElement("s"));world.appendChild(b);b.style.left=(n.x+el.offsetWidth-16-b.offsetWidth)+"px";b.style.top=(n.y+el.offsetHeight-14)+"px"}
drawInk(d.ink||[],(x,y)=>{x1=Math.min(x1,x);y1=Math.min(y1,y);x2=Math.max(x2,x);y2=Math.max(y2,y)});
box=x2>=x1?{x1,y1,x2,y2}:null;if(old.size)play(old,d,by,L,hid,svg)}
// from the way the page looked to the way it looks now: cards move, hidden ones fly into what hides them, opened ones fly out
function play(old,d,by,L,hid,svg){if(!world.animate||matchMedia("(prefers-reduced-motion: reduce)").matches)return;const now=new Map();for(const el of world.querySelectorAll("[data-id]"))now.set(el.dataset.id,{el,x:parseFloat(el.style.left),y:parseFloat(el.style.top),w:parseFloat(el.style.width),h:parseFloat(el.style.height)});
const px=(r)=>({left:r.x+"px",top:r.y+"px",width:r.w+"px",height:r.h+"px"}),opt={duration:440,easing:"cubic-bezier(.3,.8,.25,1)"};let changed=false;if(now.size>400)return;
const lv=(root,id)=>{const m=new Map([[root,0]]),q=[root];for(let i=0;i<q.length;i++)for(const t of L.out.get(q[i])||[])if(!m.has(t)){m.set(t,m.get(q[i])+1);q.push(t)}return Math.min(7,Math.max(1,m.get(id)||1))};
const mouth=(r)=>[r.x+r.w-Math.min(44,r.w/2),r.y+r.h];
for(const[id,n]of now){const o=old.get(id);if(o){if(o.x!==n.x||o.y!==n.y||o.w!==n.w||o.h!==n.h){changed=true;n.el.animate([px(o),px(n)],opt)}continue}changed=true;
let holder="",frame=null;const queue=[id],seen=new Set(queue);for(let i=0;i<queue.length&&!holder;i++)for(const f of L.into.get(queue[i])||[]){if(old.has(f)&&now.has(f)){holder=f;break}if(!seen.has(f)){seen.add(f);queue.push(f)}}
const node=by.get(id);if(!holder&&node&&node.frame&&old.has(node.frame))frame=old.get(node.frame);const h=holder?old.get(holder):frame;if(!h)continue;const at=holder?mouth(h):[h.x+h.w/2,h.y+26],delay=holder?(lv(holder,id)-1)*70:0;
n.el.animate([Object.assign(px(n),{transform:"translate("+(at[0]-n.x-n.w/2)+"px,"+(at[1]-n.y-n.h/2)+"px) scale(.2)",opacity:0}),Object.assign(px(n),{transform:"none",opacity:1})],Object.assign({},opt,{delay,fill:"backwards",easing:"cubic-bezier(.2,.8,.2,1)"}))}
const leaving=[];for(const[id,o]of old){if(now.has(id)||!by.has(id))continue;let t=hid(id);for(let i=0;i<12&&t&&!now.has(t);i++)t=hid(t);const to=now.get(t),isFrame=to&&by.get(t).group;leaving.push({o,to,isFrame,depth:to&&!isFrame?lv(t,id):1})}
const deepest=Math.max(1,...leaving.map((q)=>q.depth));
for(const q of leaving){changed=true;const o=q.o,at=q.to?(q.isFrame?[q.to.x+q.to.w/2,q.to.y+26]:mouth(q.to)):[o.x,o.y],delay=(deepest-q.depth)*45;o.el.classList.add("fading");world.appendChild(o.el);const a=o.el.animate([{transform:"none",opacity:1},{opacity:.85,offset:.45},{transform:"translate("+(at[0]-o.x-o.w/2)+"px,"+(at[1]-o.y-o.h/2)+"px) scale(.08)",opacity:0}],{duration:380,delay,easing:"cubic-bezier(.55,0,.25,1)",fill:"both"});const drop=()=>o.el.remove();a.onfinish=drop;setTimeout(drop,delay+800)}
if(changed&&svg)svg.animate([{opacity:0},{opacity:0,offset:.4},{opacity:1}],{duration:600})}
// hand drawing, the way the app builds it
function drawInk(list,grow){if(!list.length)return;const svg=document.createElementNS(NS,"svg");svg.setAttribute("width",1);svg.setAttribute("height",1);
svg.innerHTML='<defs><marker id="ia" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>';world.appendChild(svg);
const mk=(n,a)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);return e};
for(const st of list){const c=st.c||"#ece4db";let e;
if(st.k==="t"){const sz=12+(st.w||4)*2;e=mk("text",{x:st.a[0],y:st.a[1],"font-size":sz,"dominant-baseline":"hanging",fill:c});String(st.txt||"").split("\\n").forEach((ln,i)=>{const t=mk("tspan",{x:st.a[0],dy:i?sz*1.25:0});t.textContent=ln||" ";e.appendChild(t)});grow(st.a[0],st.a[1]);grow(st.a[0]+sz*6,st.a[1]+sz*2);svg.appendChild(e);continue}
if(st.pts){const p=st.pts;let d="M"+p[0][0]+" "+p[0][1];if(p.length===1)d+=" l0.01 0";for(let i=1;i<p.length-1;i++)d+=" Q"+p[i][0]+" "+p[i][1]+" "+(p[i][0]+p[i+1][0])/2+" "+(p[i][1]+p[i+1][1])/2;if(p.length>1)d+=" L"+p[p.length-1][0]+" "+p[p.length-1][1];e=mk("path",{d});for(const q of p)grow(q[0],q[1])}
else{const a=st.a,b=st.b||st.a;grow(a[0],a[1]);grow(b[0],b[1]);if(st.k==="line"||st.k==="arrow"){e=mk("line",{x1:a[0],y1:a[1],x2:b[0],y2:b[1]});if(st.k==="arrow")e.setAttribute("marker-end","url(#ia)")}else if(st.k==="rect")e=mk("rect",{x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),width:Math.abs(b[0]-a[0]),height:Math.abs(b[1]-a[1]),rx:6});else e=mk("ellipse",{cx:(a[0]+b[0])/2,cy:(a[1]+b[1])/2,rx:Math.abs(b[0]-a[0])/2,ry:Math.abs(b[1]-a[1])/2})}
e.setAttribute("fill","none");e.setAttribute("stroke",c);e.setAttribute("stroke-width",st.k==="hl"?(st.w||4)*3:(st.w||4));e.setAttribute("stroke-linecap","round");e.setAttribute("stroke-linejoin","round");if(st.k==="hl")e.setAttribute("opacity",".38");svg.appendChild(e)}}
const apply=()=>{world.style.transform="translate("+cam.x+"px,"+cam.y+"px) scale("+cam.k+")";stage.style.backgroundPosition=cam.x+"px "+cam.y+"px"};
function fit(){if(!box)return;const W=innerWidth,H=innerHeight-70,w=box.x2-box.x1,h=box.y2-box.y1;cam.k=Math.min(1.2,Math.min(W/(w+40),H/(h+40)));cam.x=(W-w*cam.k)/2-box.x1*cam.k;cam.y=(H-h*cam.k)/2-box.y1*cam.k;apply()}
// a wide board on a narrow screen is unreadable when fitted whole: start at its top left corner at a readable size
function start(){fit();if(box&&cam.k<.45&&innerWidth<700){cam.k=.6;cam.x=14-box.x1*cam.k;cam.y=14-box.y1*cam.k;apply()}}
const zoom=(f,cx,cy)=>{const k=Math.max(.04,Math.min(4,cam.k*f)),r=k/cam.k;cam.x=cx-(cx-cam.x)*r;cam.y=cy-(cy-cam.y)*r;cam.k=k;apply()};
world.addEventListener("click",(e)=>{const b=e.target.closest&&e.target.closest(".fh,.br");if(!b||!shown)return;const frame=b.classList.contains("fh"),n=shown.nodes.find((q)=>q.id===(frame?b.dataset.g:b.dataset.c));if(!n)return;if(frame)mine.set(n.id,!isShut(n));else mineBr.set(n.id,!isCut(n));touched=true;draw(shown);apply()});
const pts=new Map();let tap=0;
stage.addEventListener("pointerdown",(e)=>{if(e.target.closest&&e.target.closest(".fh,.br"))return;stage.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);touched=true;if(pts.size===1){const now=Date.now();if(now-tap<300)zoom(cam.k<.9?1.1/cam.k:.45,e.clientX,e.clientY);tap=now}});
stage.addEventListener("pointermove",(e)=>{const p=pts.get(e.pointerId);if(!p)return;const before=[...pts.values()].map((v)=>v.slice()),now=[e.clientX,e.clientY];pts.set(e.pointerId,now);
if(pts.size===1){cam.x+=now[0]-p[0];cam.y+=now[1]-p[1];apply()}else if(pts.size===2){const a=[...pts.values()],mid=(v)=>[(v[0][0]+v[1][0])/2,(v[0][1]+v[1][1])/2],len=(v)=>Math.hypot(v[0][0]-v[1][0],v[0][1]-v[1][1]),m0=mid(before),m1=mid(a);cam.x+=m1[0]-m0[0];cam.y+=m1[1]-m0[1];zoom(len(a)/(len(before)||1),m1[0],m1[1])}});
const up=(e)=>pts.delete(e.pointerId);stage.addEventListener("pointerup",up);stage.addEventListener("pointercancel",up);
stage.addEventListener("wheel",(e)=>{e.preventDefault();touched=true;zoom(Math.exp(-e.deltaY*.0015),e.clientX,e.clientY)},{passive:false});
document.getElementById("fit").onclick=fit;
addEventListener("resize",()=>{if(!touched)start()});
let timer=0,running=false,me="";
try{me=localStorage.getItem("bs-viewer")||""}catch(e){}
if(!/^[a-z0-9]{12,32}$/.test(me)){me=(Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2)+"000000000000").slice(0,16);try{localStorage.setItem("bs-viewer",me)}catch(e){}}
const fbtn=document.getElementById("files"),flist=document.getElementById("flist");fbtn.onclick=()=>{flist.hidden=!flist.hidden};stage.addEventListener("pointerdown",()=>{flist.hidden=true});
const size=(n)=>n<1024?n+" Б":n<1048576?Math.round(n/1024)+" КБ":n<1073741824?(n/1048576).toFixed(1)+" МБ":(n/1073741824).toFixed(2)+" ГБ";let known="";
function files(list){const sig=JSON.stringify(list);if(sig===known)return;const first=!known;known=sig;fbtn.hidden=!list.length;fbtn.textContent="Файлы · "+list.length;flist.textContent="";for(const f of list){const a=document.createElement("a");a.href="file/"+f.id;a.setAttribute("download",f.name);const n=document.createElement("span");n.textContent=f.name;const s=document.createElement("em");s.textContent=size(f.size);const d=document.createElement("b");d.textContent="↓";a.append(n,s,d);flist.appendChild(a)}if(!list.length)flist.hidden=true;else if(first)flist.hidden=false}
function show(t){if(t===last)return;const first=!last,d=JSON.parse(t);draw(d);files(d.files||[]);last=t;if(first)start();else apply()}
// every request has a time limit: one that hangs on a mobile network must not stop the updates for good
async function load(){if(running)return;running=true;clearTimeout(timer);const stop=new AbortController(),limit=setTimeout(()=>stop.abort(),12000);
try{const r=await fetch("data?v="+me+(document.hidden?"&away=1":"")+"&t="+Date.now(),{cache:"no-store",signal:stop.signal});if(!r.ok)throw 0;const t=await r.text();show(t);state.hidden=true}catch(e){state.hidden=false;state.textContent="нет связи"}
clearTimeout(limit);running=false;timer=setTimeout(load,document.hidden?15000:2000)}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)load()});addEventListener("pageshow",load);addEventListener("online",load);
if(FIRST)show(JSON.stringify(FIRST));timer=setTimeout(load,FIRST?2000:0)})();
</script></body></html>`;

  // ---------------------------------------------------------------- who is looking: counted here, kept only while the link lives
  const ONLINE = 25000; // a hidden tab asks every 15 s
  function seen(req, b) {
    const q = new URLSearchParams(String(req.url || "").split("?")[1] || ""), id = q.get("v") || ""; if (!/^[a-z0-9]{12,32}$/.test(id)) return;
    const st = b.stats, now = Date.now(); let v = st.viewers.get(id);
    if (!v) { if (st.viewers.size >= 500) return; v = { n: st.viewers.size + 1, first: now, last: now, watched: 0, phone: /Mobi|Android|iPhone|iPad/i.test(String(req.headers["user-agent"] || "")), away: false }; st.viewers.set(id, v); notice("«" + nameOf(b.path) + "»: новый зритель " + (v.phone ? "с телефона" : "с компьютера"), 5000); }
    const gap = now - v.last; v.away = q.get("away") === "1"; if (gap < ONLINE && !v.away) v.watched += gap; v.last = now;
    st.peak = Math.max(st.peak, online(st).length);
  }
  const online = (st) => Array.from(st.viewers.values()).filter((v) => Date.now() - v.last < ONLINE);
  function statsNow(path) {
    const b = path ? boards.get(path) : latest(); if (!b) return null; const st = b.stats, now = online(st);
    return { path: b.path, since: st.since, opens: st.opens, total: st.viewers.size, online: now.length, watching: now.filter((v) => !v.away).length, peak: st.peak, viewers: Array.from(st.viewers.values()).sort((a, c) => c.last - a.last).map((v) => ({ n: v.n, phone: v.phone, online: Date.now() - v.last < ONLINE, away: v.away, first: v.first, last: v.last, watched: v.watched })) };
  }
  const span = (ms) => { const m = Math.floor(ms / 60000); return ms < 60000 ? Math.max(1, Math.round(ms / 1000)) + " с" : m < 60 ? m + " мин" : Math.floor(m / 60) + " ч " + (m % 60) + " мин"; };

  // a block of numbers and the list of viewers, used by the link window and by "Совместная работа"
  function renderStats(box, path) {
    const d = statsNow(path); box.textContent = ""; if (!d) return;
    const grid = box.createDiv(); grid.style.cssText = "display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0";
    for (const [num, label] of [[d.online, "смотрят сейчас"], [d.total, "всего зрителей"], [d.peak, "максимум разом"], [d.opens, "открытий страницы"]]) { const c = grid.createDiv(); c.style.cssText = "border:1px solid var(--background-modifier-border);border-radius:6px;padding:8px 10px"; c.createDiv({ text: String(num) }).style.cssText = "font-size:22px;font-weight:700;line-height:1.2"; c.createDiv({ text: label }).style.cssText = "font-size:var(--font-ui-smaller);color:var(--text-muted)"; }
    box.createDiv({ text: "Ссылка включена " + span(Date.now() - d.since) }).style.cssText = "font-size:var(--font-ui-smaller);color:var(--text-muted);margin-bottom:6px";
    const list = box.createDiv(); list.style.cssText = "display:flex;flex-direction:column;gap:4px;max-height:160px;overflow:auto";
    if (!d.viewers.length) list.createDiv({ text: "Пока никто не открывал." }).style.color = "var(--text-muted)";
    for (const v of d.viewers) {
      const r = list.createDiv(); r.style.cssText = "display:flex;gap:8px;align-items:center";
      const dot = r.createSpan(); dot.style.cssText = "width:8px;height:8px;border-radius:50%;flex:none;background:" + (v.online ? (v.away ? "#f2c94c" : "#3ecf7a") : "var(--text-faint)");
      r.createSpan({ text: "Зритель " + v.n + " · " + (v.phone ? "телефон" : "компьютер") }).style.flex = "1";
      r.createSpan({ text: (v.online ? (v.away ? "вкладка свёрнута" : "смотрит") : "ушёл " + span(Date.now() - v.last) + " назад") + " · смотрел " + span(v.watched) }).style.cssText = "color:var(--text-muted);font-size:var(--font-ui-smaller)";
    }
  }

  // ---------------------------------------------------------------- the marks: on the board, in the file list and in the status bar
  const markStyle = document.createElement("style");
  markStyle.textContent = ".bs-web-files{margin:14px 0 4px}.bs-web-files-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;font-weight:600}.bs-web-files-drop{padding:16px;text-align:center;color:var(--text-muted);border:1.5px dashed var(--background-modifier-border-hover);border-radius:8px;cursor:var(--cursor-link,pointer)}.bs-web-files-list{display:flex;flex-direction:column;gap:4px;max-height:200px;overflow:auto}.bs-web-file{display:flex;align-items:center;gap:10px;padding:5px 6px 5px 10px;border-radius:6px;background:color-mix(in srgb,var(--text-normal) 6%,transparent)}.bs-web-file-n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bs-web-file-m{flex:none;font-size:var(--font-ui-smaller);color:var(--text-muted)}.modal.is-dropping{outline:2px dashed var(--interactive-accent);outline-offset:-8px}.bs-web-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;margin-right:6px;border-radius:12px;border:1px solid rgba(62,207,122,.55);background:rgba(62,207,122,.12);color:var(--text-normal);font-size:12px;white-space:nowrap;cursor:var(--cursor-link,pointer)}.bs-web-pill i{width:7px;height:7px;border-radius:50%;background:#3ecf7a;box-shadow:0 0 0 3px rgba(62,207,122,.22)}.bsf-r.bs-web-shared::after{content:'';flex:none;margin-left:auto;margin-right:4px;width:7px;height:7px;border-radius:50%;background:#3ecf7a;box-shadow:0 0 0 3px rgba(62,207,122,.22)}";
  const pillText = (d) => "по ссылке · " + (d.online ? "смотрят " + d.online : "никто не смотрит");
  function paintMarks() {
    document.querySelectorAll(".bsf-r.bs-web-shared").forEach((r) => { if (!boards.has(r.dataset.path)) r.classList.remove("bs-web-shared"); });
    if (boards.size) document.querySelectorAll(".bsf-r").forEach((r) => { if (boards.has(r.dataset.path)) { r.classList.add("bs-web-shared"); r.setAttribute("aria-label", "Доска раздаётся по ссылке"); } });
    for (const l of app.workspace.getLeavesOfType("basalt-board")) {
      const box = l.view && l.view.containerEl, actions = box && box.querySelector(".view-actions"); if (!actions) continue;
      let pill = actions.querySelector(".bs-web-pill"); const d = l.view.path && boards.has(l.view.path) ? statsNow(l.view.path) : null;
      if (!d) { if (pill) pill.remove(); continue; }
      if (!pill) { pill = document.createElement("div"); pill.className = "bs-web-pill"; pill.appendChild(document.createElement("i")); pill.appendChild(document.createElement("span")); pill.onclick = () => openDialog(l.view.path); actions.prepend(pill); }
      const t = pillText(d); if (pill.lastChild.textContent !== t) pill.lastChild.textContent = t;
    }
    if (status && boards.size) { let watching = 0; for (const b of boards.values()) watching += online(b.stats).length; const t = "● " + (boards.size === 1 ? pillText(statsNow()) : "досок по ссылке: " + boards.size + " · " + (watching ? "смотрят " + watching : "никто не смотрит")); if (status.textContent !== t) status.textContent = t; }
  }

  // ---------------------------------------------------------------- the server: this machine only, one secret path
  function serve() {
    const http = require("http");
    const server = http.createServer((req, res) => {
      const head = (type) => ({ "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
      const url = String(req.url || "").split("?")[0], parts = /^\/([A-Za-z0-9_-]{16,64})\/(.*)$/.exec(url), b = parts && req.method === "GET" ? byToken(parts[1]) : null, rest = parts ? parts[2] : "";
      // text goes out compressed: the way through the tunnel is the slow part
      const send = (type, text) => { const h = head(type); let body = Buffer.from(text, "utf8"); if (/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) { body = require("zlib").gzipSync(body); h["Content-Encoding"] = "gzip"; h.Vary = "Accept-Encoding"; } h["Content-Length"] = body.length; res.writeHead(200, h); res.end(body); };
      if (b && rest === "") { b.stats.opens++; send("text/html; charset=utf-8", PAGE.replace("/*FIRST*/null", () => snapshot(b).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029"))); return; }
      if (b && rest === "data") { seen(req, b); send("application/json; charset=utf-8", snapshot(b)); return; }
      const file = b && rest.startsWith("file/") && b.files.get(rest.slice(5));
      if (file) { sendFile(req, res, b, file); return; }
      const pic = b && rest.startsWith("img/") && b.assets.get(rest.slice(4));
      if (pic) { const h = head(pic.type); h["Cache-Control"] = "private, max-age=86400, immutable"; h["Content-Length"] = pic.body.length; res.writeHead(200, h); res.end(pic.body); return; }
      res.writeHead(404, head("text/plain")); res.end("not found");
    });
    return new Promise((resolve, reject) => { server.on("error", reject); server.listen(0, "127.0.0.1", () => resolve(server)); });
  }

  // ---------------------------------------------------------------- the tunnel: the system's own ssh to localhost.run
  function findSsh() {
    const fs = require("fs"), p = require("path"), win = process.platform === "win32", name = win ? "ssh.exe" : "ssh";
    const dirs = (win ? [p.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH")] : ["/usr/bin"]).concat(String(process.env.PATH || "").split(p.delimiter));
    for (const d of dirs) if (d && fs.existsSync(p.join(d, name))) return p.join(d, name);
    return null;
  }
  const knownHosts = () => { const p = require("path"), base = process.env.APPDATA || p.join(require("os").homedir(), ".config"); const dir = p.join(base, "Basalt"); require("fs").mkdirSync(dir, { recursive: true }); return p.join(dir, "tunnel_known_hosts"); };
  async function agreed() {
    try { if (localStorage.getItem("board-web-agreed") === "1") return true; } catch (e) { /* private */ }
    const ok = await window.__bsConfirm("Чтобы доска открывалась по ссылке из интернета, она передаётся через бесплатный сторонний сервис localhost.run (по SSH с вашего компьютера). Сервис технически видит то, что видит зритель. Ваши SSH-ключи ему не передаются. Создавать ссылку?", { title: "Ссылка на доску", ok: "Создать ссылку" });
    if (ok) try { localStorage.setItem("board-web-agreed", "1"); } catch (e) { /* private */ }
    return ok;
  }
  // resolves with the first address; if the service later gives a new one, onAddress hears about it
  function openTunnel(bin, port, onAddress) {
    return new Promise((resolve, reject) => {
      const args = ["-F", process.platform === "win32" ? "NUL" : "/dev/null", "-T", "-o", "PubkeyAuthentication=no", "-o", "PasswordAuthentication=no", "-o", "IdentityAgent=none", "-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=\"" + knownHosts() + "\"", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3", "-o", "ExitOnForwardFailure=yes", "-R", "80:127.0.0.1:" + port, "nokey@localhost.run", "--", "--output", "json"];
      const child = require("child_process").spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let done = false, rest = "", errors = "", host = "";
      const timer = setTimeout(() => { if (!done) { done = true; child.kill(); reject(new Error("сервис не выдал адрес за 40 секунд")); } }, 40000);
      child.stdout.on("data", (b) => {
        rest += b; const lines = rest.split("\n"); rest = lines.pop();
        for (const line of lines) {
          if (line[0] !== "{") continue; let j; try { j = JSON.parse(line); } catch (e) { continue; }
          const h = j.data && j.data.address; if (!h || !/tunnel/.test(j.type || "") || !/^[a-z0-9.-]+\.(lhr\.life|lhr\.rocks|localhost\.run)$/i.test(h) || h === host) continue;
          host = h; if (!done) { done = true; clearTimeout(timer); resolve({ child, host: "https://" + h }); } else if (onAddress) onAddress("https://" + h);
        }
      });
      child.stderr.on("data", (b) => { errors = (errors + b).slice(-600); });
      child.on("error", (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
      child.on("exit", () => { if (!done) { done = true; clearTimeout(timer); reject(new Error("ssh завершился: " + errors.trim().split("\n").pop())); } else if (host && host.child === child) { stop(); notice("Ссылки на доски закрылись: соединение прервалось. Нажмите «Поделиться ссылкой» ещё раз", 10000); } });
    });
  }

  // ---------------------------------------------------------------- start, stop, window
  function keepAwake(on) { try { const e = window.require("electron"), remote = e.remote || window.electron.remote; remote.getCurrentWebContents().setBackgroundThrottling(!on); } catch (er) { /* no remote: the window just answers slower when hidden */ } }
  // stop(path) closes the link of one board; stop() closes them all. The tunnel goes when the last link does.
  function stop(path) {
    for (const b of boards.values()) if (typeof path !== "string" || b.path === path) dropStreams(b);
    if (typeof path === "string") boards.delete(path); else boards.clear();
    setTimeout(paintMarks, 0);
    if (boards.size) return;
    const h = host; host = null; if (!h) return;
    keepAwake(false);
    try { if (h.child) h.child.kill(); } catch (e) { /* gone */ }
    try { h.server.close(); if (h.server.closeAllConnections) h.server.closeAllConnections(); } catch (e) { /* closed */ }
    if (status) { status.remove(); status = null; }
  }
  let status = null;
  function showStatus() {
    if (status) status.remove();
    status = document.createElement("div"); status.className = "status-bar-item mod-clickable"; status.textContent = "● доска по ссылке"; status.title = "Показать ссылку или остановить";
    status.onclick = () => openDialog();
    const bar = document.querySelector(".status-bar"); if (bar) bar.prepend(status);
  }
  function openDialog(path) {
    const chosen = (path && boards.get(path)) || latest(); if (!chosen) return;
    const M = new window.__bsApi.Modal(app); M.titleEl.setText(boards.size > 1 ? "Доски по ссылке" : "Доска доступна по ссылке"); const c = M.contentEl;
    let at = chosen.path;
    const body = c.createDiv(); let box = null, inp = null, filesBox = null, filesSig = "";
    const pick = () => { const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.onchange = () => { if (addFiles(at, Array.from(i.files, pathOf))) renderFiles(); }; i.click(); };
    function renderFiles() {
      const b = boards.get(at); if (!b || !filesBox) return; const list = Array.from(b.files.values()), sig = JSON.stringify(list.map((f) => [f.id, f.size, f.downloads]));
      if (sig === filesSig) return; filesSig = sig; filesBox.textContent = "";
      const head = filesBox.createDiv({ cls: "bs-web-files-head" }); head.createSpan({ text: "Файлы по этой ссылке" + (list.length ? " · " + list.length : "") }); head.createEl("button", { text: "Добавить файлы…" }).onclick = pick;
      if (!list.length) { filesBox.createDiv({ cls: "bs-web-files-drop", text: "Перетащите файлы сюда" }).onclick = pick; return; }
      const rows = filesBox.createDiv({ cls: "bs-web-files-list" });
      for (const f of list) {
        const r = rows.createDiv({ cls: "bs-web-file" }); r.createSpan({ cls: "bs-web-file-n", text: f.name, attr: { title: f.path } }); r.createSpan({ cls: "bs-web-file-m", text: sizeText(f.size) + (f.downloads ? " · скачали: " + f.downloads : "") });
        r.createEl("button", { text: "Убрать" }).onclick = () => { removeFile(at, f.id); renderFiles(); };
      }
    }
    for (const t of ["dragenter", "dragover"]) M.modalEl.addEventListener(t, (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); e.stopPropagation(); M.modalEl.classList.add("is-dropping"); } });
    M.modalEl.addEventListener("dragleave", (e) => { if (!M.modalEl.contains(e.relatedTarget)) M.modalEl.classList.remove("is-dropping"); });
    M.modalEl.addEventListener("drop", (e) => { M.modalEl.classList.remove("is-dropping"); const got = e.dataTransfer && Array.from(e.dataTransfer.files); if (!got || !got.length) return; e.preventDefault(); e.stopPropagation(); if (addFiles(at, got.map(pathOf))) renderFiles(); });
    const draw = () => {
      body.empty(); const b = boards.get(at) || latest(); if (!b) { M.close(); return; } at = b.path;
      if (boards.size > 1) { const row = body.createDiv(); row.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px"; for (const other of boards.values()) { const t = row.createEl("button", { text: nameOf(other.path), cls: other.path === at ? "mod-cta" : "" }); t.onclick = () => { at = other.path; draw(); }; } }
      inp = body.createEl("input", { attr: { readonly: "readonly", style: "width:100%" } }); inp.value = linkOf(b); inp.onfocus = () => inp.select();
      body.createEl("p", { text: "Открыть может любой, у кого есть ссылка. Работает, пока открыт Basalt.", attr: { style: "opacity:.7;font-size:var(--font-ui-smaller);margin:6px 0 0" } });
      filesBox = body.createDiv({ cls: "bs-web-files" }); filesSig = ""; renderFiles();
      box = body.createDiv(); renderStats(box, at);
      const row = body.createDiv({ cls: "modal-button-container" });
      if (boards.size > 1) row.createEl("button", { text: "Остановить все" }).onclick = () => { stop(); M.close(); notice("Ссылки больше не работают"); };
      row.createEl("button", { text: boards.size > 1 ? "Остановить эту" : "Остановить", cls: "mod-warning" }).onclick = () => { stop(at); notice("Ссылка на «" + nameOf(b.path) + "» больше не работает"); if (boards.size) draw(); else M.close(); };
      row.createEl("button", { text: "Скопировать", cls: "mod-cta" }).onclick = () => { copyText(linkOf(b)); notice("Ссылка скопирована"); };
    };
    draw();
    const tick = window.setInterval(() => { if (!c.isConnected || !boards.size) { window.clearInterval(tick); return; } if (!boards.has(at)) { draw(); return; } if (inp && inp.value !== linkOf(boards.get(at))) inp.value = linkOf(boards.get(at)); renderFiles(); renderStats(box, at); }, 2000);
    M.open();
  }
  // where a chosen or dropped file lies on this computer
  const pathOf = (file) => { try { const w = require("electron").webUtils; if (w && w.getPathForFile) return w.getPathForFile(file); } catch (e) { /* an older shell */ } return file.path || ""; };
  let busy = false;
  async function share(path, opts = {}) {
    if (busy) return null;
    if (boards.has(path) && linkOf(boards.get(path))) { if (!opts.quiet) openDialog(path); return linkOf(boards.get(path)); }
    busy = true;
    try {
      let v = viewOf(path);
      if (!v) { const f = app.vault.getAbstractFileByPath(path); if (!f) throw new Error("Доска не найдена"); await app.workspace.getLeaf("tab").openFile(f); for (let i = 0; i < 40 && !(v = viewOf(path)); i++) await new Promise((r) => setTimeout(r, 150)); }
      if (!v) throw new Error("Откройте доску и попробуйте снова");
      if (!host) {
        const bin = opts.local ? null : findSsh(); if (!opts.local && !bin) throw new Error("не найден ssh: включите «Клиент OpenSSH» в дополнительных компонентах Windows");
        if (!opts.local && !opts.agreed && !(await agreed())) return null;
        const server = await serve(), port = server.address().port, mine = host = { server, port, child: null, base: "", local: !!opts.local };
        keepAwake(true);
        if (opts.local) mine.base = "http://127.0.0.1:" + port;
        else {
          notice("Создаю ссылку…", 6000);
          try { const t = await openTunnel(bin, port, (address) => { if (host !== mine) return; mine.base = address; notice("Сервис сменил адрес: отправьте новые ссылки (нажмите «по ссылке» внизу)", 12000); }); if (host !== mine) { t.child.kill(); return null; } mine.child = t.child; mine.base = t.host; }
          catch (e) { stop(); throw e; }
        }
        showStatus();
      }
      const b = { path, token: require("crypto").randomBytes(18).toString("base64url"), snapshot: "", assets: new Map(), files: new Map(), streams: new Set(), stats: { since: Date.now(), opens: 0, peak: 0, viewers: new Map() } };
      boards.set(path, b); snapshot(b);
      copyText(linkOf(b)); notice("Ссылка скопирована"); setTimeout(paintMarks, 0); if (!opts.quiet) openDialog(path);
      return linkOf(b);
    } catch (e) { console.error("[board-web]", e); notice("Не удалось создать ссылку: " + ((e && e.message) || e), 8000); return null; }
    finally { busy = false; }
  }

  window.__bsBoardWeb = { addFiles, removeFile, files: (path) => { const b = boards.get(path); return b ? Array.from(b.files.values()) : []; }, share, stop, open: openDialog, list: () => Array.from(boards.values(), (b) => ({ path: b.path, name: nameOf(b.path), url: linkOf(b), stats: statsNow(b.path) })), urlOf: (path) => linkOf(boards.get(path)), get url() { return linkOf(latest()); }, get path() { const b = latest(); return b ? b.path : ""; }, get busy() { return busy; }, stats: statsNow, renderStats };
  window.__bsBoardWebStop = stop;
  window.addEventListener("beforeunload", () => stop());
  process.on("exit", () => stop());

  const boot = setInterval(() => {
    if (!window.app || !app.workspace || !app.commands || !window.__bsApi) return;
    clearInterval(boot);
    const active = () => { const l = app.workspace.activeLeaf; return l && l.view && l.view.getViewType && l.view.getViewType() === "basalt-board" ? l.view : null; };
    app.commands.addCommand({ id: "basalt:board-web", name: "Доска: поделиться ссылкой (открыть на телефоне)", checkCallback: (chk) => { const v = active(); if (!v) return false; if (!chk) share(v.path); return true; } });
    app.commands.addCommand({ id: "basalt:board-web-stop", name: "Доска: остановить все ссылки", checkCallback: (chk) => { if (!boards.size) return false; if (!chk) { stop(); notice("Все ссылки на доски остановлены"); } return true; } });
    app.workspace.on("file-menu", (menu, file) => { if (file && file.extension === "board") menu.addItem((i) => i.setSection("action").setTitle("Поделиться ссылкой").setIcon("lucide-share-2").onClick(() => share(file.path))); });
    app.workspace.on("file-menu", (menu, file) => {
      if (!boards.size || !file || !file.extension || file.extension === "board" || !app.vault.adapter.getFullPath) return;
      menu.addItem((i) => i.setSection("action").setTitle("Раздать по ссылке").setIcon("lucide-file-up").onClick(() => { const b = latest(); if (b && addFiles(b.path, [app.vault.adapter.getFullPath(file.path)])) openDialog(b.path); }));
    });
    // a button in the header of every open board
    const buttons = () => { for (const l of app.workspace.getLeavesOfType("basalt-board")) { const v = l.view; if (v && v.addAction && !v.__bsWebButton) { v.__bsWebButton = true; v.addAction("lucide-share-2", "Поделиться ссылкой (открыть на телефоне)", () => share(v.path)); } } };
    app.workspace.on("layout-change", buttons); buttons();
    document.head.appendChild(markStyle); window.setInterval(() => { try { paintMarks(); } catch (e) { console.error("[board-web] marks", e); } }, 1000);
  }, 600);
})();

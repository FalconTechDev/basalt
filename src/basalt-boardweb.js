// Share one board as a web page: a small read-only server on this computer plus an SSH tunnel through localhost.run,
// so a link opens on a phone from anywhere while Basalt is running. Only that one board is served, under a secret path.
(() => {
  "use strict";
  let current = null; // { path, server, port, token, child, url, snapshot, modal }

  const notice = (t, ms) => new window.__bsApi.Notice(t, ms || 4000);
  const copyText = (t) => { try { require("electron").clipboard.writeText(t); } catch (e) { navigator.clipboard.writeText(t); } };

  // ---------------------------------------------------------------- what the page gets
  const viewOf = (path) => { const l = app.workspace.getLeavesOfType("basalt-board").find((x) => x.view && x.view.path === path && x.view.yn); return l ? l.view : null; };
  function dataOf(view) {
    const nodes = [];
    view.yn.forEach((m, id) => {
      nodes.push({ id, x: m.get("x"), y: m.get("y"), w: m.get("w"), h: view.effH(m), color: m.get("color") || "", text: m.get("text") ? m.get("text").toString() : "", img: /^data:image\//.test(m.get("img") || "") ? m.get("img") : "", kind: m.get("kind") || "", group: !!m.get("group") });
    });
    const links = []; view.ye.forEach((m) => links.push({ a: m.get("a"), b: m.get("b"), label: m.get("label") || "", sa: m.get("sa") || "", sb: m.get("sb") || "", sh: m.get("sh") || "", ls: m.get("ls") || "", ad: m.get("ad") || "", ec: m.get("ec") || "" }));
    // the board's own link layout, so the page draws them the way the app does
    const laid = view.embedEdges({ nodes, edges: links });
    const edges = laid.map((e) => { const i = Number(e.id.slice(1)), src = links[i] || {}; return { d: e.d, pq: e.pq, st: e.st, et: e.et, label: e.label, dash: e.dash, end: e.toEnd !== "none", start: e.fromEnd === "arrow", color: /^#[0-9a-f]{3,8}$/i.test(src.ec || "") ? src.ec : "" }; });
    return { title: view.getDisplayText(), nodes, edges };
  }
  function snapshot() {
    if (!current) return "{}";
    const v = viewOf(current.path);
    if (v) { try { current.snapshot = JSON.stringify(dataOf(v)); } catch (e) { console.error("[board-web] snapshot", e); } }
    return current.snapshot || "{}";
  }

  // ---------------------------------------------------------------- the page (self-contained, no outside requests)
  const PAGE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#14111a"><title>Basalt</title><style>
*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;overflow:hidden;background:#15131a;color:#e9e6ee;font:14px/1.45 -apple-system,"Segoe UI",Roboto,sans-serif}
#stage{position:fixed;inset:0;touch-action:none;cursor:grab;background-image:radial-gradient(#2a2633 1px,transparent 1px);background-size:24px 24px}
#world{position:absolute;left:0;top:0;transform-origin:0 0}
.card,.frame{position:absolute;border-radius:10px;overflow:hidden}
.card{background:color-mix(in srgb,var(--c) 11%,#1b1820);border:1.5px solid color-mix(in srgb,var(--c) 55%,#1b1820);border-top:7px solid var(--c);padding:10px 14px;overflow-wrap:break-word}
.frame{border:1.5px dashed #5b5266;background:rgba(255,255,255,.022);padding:12px 16px;font-weight:600;font-size:16px}
h1,h2,h3,h4{line-height:1.25;margin:0 0 6px}h1{font-size:22px}h2{font-size:17px}h3,h4{font-size:15px}
p{margin:2px 0}ul{list-style:none}li{position:relative;padding-left:13px}li:before{content:"";position:absolute;left:1px;top:8px;width:5px;height:5px;border-radius:50%;background:var(--c)}
table{border-collapse:collapse;margin:6px 0;font-size:13px}td,th{border:1px solid #453e50;padding:3px 8px;text-align:left}
pre{background:#0f0d13;border-radius:6px;padding:8px;overflow:hidden;font-size:12px;white-space:pre-wrap}code{font-family:Consolas,monospace;background:#2a2533;border-radius:4px;padding:0 4px}
img{max-width:100%;max-height:100%;display:block;margin:0 auto;border-radius:6px}
svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
#bar{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));display:flex;gap:8px;justify-content:center;pointer-events:none}
#bar>*{pointer-events:auto;background:rgba(30,26,38,.94);border:1px solid #3a3445;border-radius:12px;color:#e9e6ee;font:inherit;padding:10px 16px}
#name{max-width:45vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#state{color:#9d95ab}
</style></head><body><div id="stage"><div id="world"></div></div><div id="bar"><div id="name">…</div><button id="out">−</button><button id="in">+</button><button id="fit">Всё</button><div id="state" hidden></div></div><script>
(()=>{const stage=document.getElementById("stage"),world=document.getElementById("world"),state=document.getElementById("state");let cam={x:0,y:0,k:1},box=null,last="",touched=false;
const esc=(s)=>String(s).replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const inline=(s)=>esc(s).replace(/\\*\\*(.+?)\\*\\*/g,"<b>$1</b>").replace(/\`([^\`]+)\`/g,"<code>$1</code>").replace(/~~(.+?)~~/g,"<s>$1</s>").replace(/\\[\\[([^\\]|]*\\|)?([^\\]]*)\\]\\]/g,"$2");
function md(t){const out=[],lines=String(t).split("\\n");let ul=false,code=null,rows=[];const flushUl=()=>{if(ul){out.push("</ul>");ul=false}},flushT=()=>{if(rows.length){out.push("<table>"+rows.map((r,i)=>"<tr>"+r.map((c)=>(i?"<td>":"<th>")+inline(c)+(i?"</td>":"</th>")).join("")+"</tr>").join("")+"</table>");rows=[]}};
for(const raw of lines){const s=raw.trim();if(code!==null){if(s.startsWith("\`\`\`")){out.push("<pre>"+esc(code.join("\\n"))+"</pre>");code=null}else code.push(raw);continue}
if(s.startsWith("\`\`\`")){flushUl();flushT();code=[];continue}
if(s.startsWith("|")){flushUl();if(!/^\\|[\\s:|-]+\\|?$/.test(s))rows.push(s.replace(/^\\||\\|$/g,"").split("|").map((c)=>c.trim()));continue}flushT();
let m;if(m=/^(#{1,4})\\s+(.*)$/.exec(s)){flushUl();out.push("<h"+m[1].length+">"+inline(m[2])+"</h"+m[1].length+">");continue}
if(m=/^(?:[-*+]|\\d+[.)])\\s+(?:\\[( |x|X)\\]\\s+)?(.*)$/.exec(s)){if(!ul){out.push("<ul>");ul=true}out.push("<li>"+(m[1]===undefined?"":m[1]===" "?"☐ ":"☑ ")+inline(m[2])+"</li>");continue}
flushUl();if(s)out.push("<p>"+inline(s)+"</p>")}flushUl();flushT();if(code!==null)out.push("<pre>"+esc(code.join("\\n"))+"</pre>");return out.join("")}
const NS="http://www.w3.org/2000/svg",color=(c,f)=>/^#[0-9a-f]{3,8}$/i.test(c)?c:f;
function draw(d){world.textContent="";document.title=d.title+" · Basalt";document.getElementById("name").textContent=d.title;let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9;
const add=(n)=>{const el=document.createElement("div");el.className=n.group?"frame":"card";el.style.cssText="left:"+n.x+"px;top:"+n.y+"px;width:"+n.w+"px;height:"+n.h+"px";el.style.setProperty("--c",color(n.color,"#6d6478"));
if(n.group)el.textContent=n.text.replace(/^#+\\s*/,"");else{el.innerHTML=md(n.text);if(n.img){const i=new Image();i.src=n.img;el.appendChild(i)}}world.appendChild(el);x1=Math.min(x1,n.x);y1=Math.min(y1,n.y);x2=Math.max(x2,n.x+n.w);y2=Math.max(y2,n.y+n.h);return el};
d.nodes.filter((n)=>n.group).forEach(add);
const svg=document.createElementNS(NS,"svg");svg.setAttribute("width",1);svg.setAttribute("height",1);world.appendChild(svg);
for(const e of d.edges){const c=color(e.color,"#8f8272"),p=document.createElementNS(NS,"path");p.setAttribute("d",e.d);p.setAttribute("fill","none");p.setAttribute("stroke",c);p.setAttribute("stroke-width","2");if(e.dash==="dash")p.setAttribute("stroke-dasharray","9 6");if(e.dash==="dot")p.setAttribute("stroke-dasharray","2 7");svg.appendChild(p);
const head=(tx,ty,fx,fy)=>{const a=Math.atan2(ty-fy,tx-fx),h=document.createElementNS(NS,"path");h.setAttribute("d","M"+tx+" "+ty+"L"+(tx-12*Math.cos(a-.45))+" "+(ty-12*Math.sin(a-.45))+"L"+(tx-12*Math.cos(a+.45))+" "+(ty-12*Math.sin(a+.45))+"Z");h.setAttribute("fill",c);svg.appendChild(h)};
if(e.end)head(e.pq[2],e.pq[3],e.et[0],e.et[1]);if(e.start)head(e.pq[0],e.pq[1],e.st[0],e.st[1]);
if(e.label){const t=document.createElementNS(NS,"text");t.setAttribute("x",(e.pq[0]+e.pq[2])/2);t.setAttribute("y",(e.pq[1]+e.pq[3])/2-6);t.setAttribute("text-anchor","middle");t.setAttribute("fill","#b9b0c4");t.setAttribute("font-size","12");t.textContent=e.label;svg.appendChild(t)}}
const cards=d.nodes.filter((n)=>!n.group).map((n)=>[n,add(n)]);
// the phone's fonts differ from the computer's: let a card grow rather than cut its text
for(const[n,el]of cards){const over=el.scrollHeight-el.clientHeight;if(over>2){el.style.height=(n.h+over+10)+"px";y2=Math.max(y2,n.y+n.h+over+10)}}
box=d.nodes.length?{x1,y1,x2,y2}:null}
const apply=()=>{world.style.transform="translate("+cam.x+"px,"+cam.y+"px) scale("+cam.k+")";stage.style.backgroundPosition=cam.x+"px "+cam.y+"px"};
function fit(){if(!box)return;const W=innerWidth,H=innerHeight-70,w=box.x2-box.x1,h=box.y2-box.y1;cam.k=Math.min(1.2,Math.min(W/(w+40),H/(h+40)));cam.x=(W-w*cam.k)/2-box.x1*cam.k;cam.y=(H-h*cam.k)/2-box.y1*cam.k;apply()}
// a wide board on a narrow screen is unreadable when fitted whole: start at its top left corner at a readable size
function start(){fit();if(box&&cam.k<.45&&innerWidth<700){cam.k=.6;cam.x=14-box.x1*cam.k;cam.y=14-box.y1*cam.k;apply()}}
const zoom=(f,cx,cy)=>{const k=Math.max(.04,Math.min(4,cam.k*f)),r=k/cam.k;cam.x=cx-(cx-cam.x)*r;cam.y=cy-(cy-cam.y)*r;cam.k=k;apply()};
const pts=new Map();let tap=0;
stage.addEventListener("pointerdown",(e)=>{stage.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);touched=true;if(pts.size===1){const now=Date.now();if(now-tap<300)zoom(cam.k<.9?1.1/cam.k:.45,e.clientX,e.clientY);tap=now}});
stage.addEventListener("pointermove",(e)=>{const p=pts.get(e.pointerId);if(!p)return;const before=[...pts.values()].map((v)=>v.slice()),now=[e.clientX,e.clientY];pts.set(e.pointerId,now);
if(pts.size===1){cam.x+=now[0]-p[0];cam.y+=now[1]-p[1];apply()}else if(pts.size===2){const a=[...pts.values()],mid=(v)=>[(v[0][0]+v[1][0])/2,(v[0][1]+v[1][1])/2],len=(v)=>Math.hypot(v[0][0]-v[1][0],v[0][1]-v[1][1]),m0=mid(before),m1=mid(a);cam.x+=m1[0]-m0[0];cam.y+=m1[1]-m0[1];zoom(len(a)/(len(before)||1),m1[0],m1[1])}});
const up=(e)=>pts.delete(e.pointerId);stage.addEventListener("pointerup",up);stage.addEventListener("pointercancel",up);
stage.addEventListener("wheel",(e)=>{e.preventDefault();touched=true;zoom(Math.exp(-e.deltaY*.0015),e.clientX,e.clientY)},{passive:false});
document.getElementById("fit").onclick=fit;document.getElementById("in").onclick=()=>zoom(1.3,innerWidth/2,innerHeight/2);document.getElementById("out").onclick=()=>zoom(1/1.3,innerWidth/2,innerHeight/2);
addEventListener("resize",()=>{if(!touched)start()});
async function load(){try{const r=await fetch("data",{cache:"no-store"});if(!r.ok)throw 0;const t=await r.text();state.hidden=true;if(t!==last){const first=!last;last=t;draw(JSON.parse(t));if(first)start();else apply()}}catch(e){state.hidden=false;state.textContent="нет связи"}setTimeout(load,document.hidden?15000:4000)}
load()})();
</script></body></html>`;

  // ---------------------------------------------------------------- the server: this machine only, one secret path
  function serve(token) {
    const http = require("http");
    const server = http.createServer((req, res) => {
      const head = (type) => ({ "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
      const url = String(req.url || "").split("?")[0];
      if (req.method === "GET" && url === "/" + token + "/") { res.writeHead(200, head("text/html; charset=utf-8")); res.end(PAGE); return; }
      if (req.method === "GET" && url === "/" + token + "/data") { res.writeHead(200, head("application/json; charset=utf-8")); res.end(snapshot()); return; }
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
      child.on("exit", () => { if (!done) { done = true; clearTimeout(timer); reject(new Error("ssh завершился: " + errors.trim().split("\n").pop())); } else if (current && current.child === child) { stop(); notice("Ссылка на доску закрылась: соединение прервалось. Нажмите «Поделиться ссылкой» ещё раз", 10000); } });
    });
  }

  // ---------------------------------------------------------------- start, stop, window
  function stop() {
    const c = current; current = null; if (!c) return;
    try { if (c.child) c.child.kill(); } catch (e) { /* gone */ }
    try { c.server.close(); if (c.server.closeAllConnections) c.server.closeAllConnections(); } catch (e) { /* closed */ }
    if (status) { status.remove(); status = null; }
  }
  let status = null;
  function showStatus() {
    if (status) status.remove();
    status = document.createElement("div"); status.className = "status-bar-item mod-clickable"; status.textContent = "● доска по ссылке"; status.title = "Показать ссылку или остановить";
    status.onclick = () => openDialog();
    const bar = document.querySelector(".status-bar"); if (bar) bar.prepend(status);
  }
  function openDialog() {
    if (!current) return;
    const M = new window.__bsApi.Modal(app); M.titleEl.setText("Доска доступна по ссылке"); const c = M.contentEl;
    c.createEl("p", { text: "Отправьте эту ссылку: она открывается на телефоне и на компьютере, смотреть можно без установки. Изменения появляются у зрителя через несколько секунд." });
    const inp = c.createEl("input", { attr: { readonly: "readonly", style: "width:100%" } }); inp.value = current.url; inp.onfocus = () => inp.select();
    c.createEl("p", { text: "Увидеть доску сможет любой, у кого есть ссылка; редактировать нельзя. Ссылка работает, пока открыт Базальт, и перестаёт работать после «Остановить».", attr: { style: "opacity:.7;font-size:var(--font-ui-smaller)" } });
    const row = c.createDiv({ cls: "modal-button-container" });
    row.createEl("button", { text: "Остановить", cls: "mod-warning" }).onclick = () => { stop(); M.close(); notice("Ссылка больше не работает"); };
    row.createEl("button", { text: "Скопировать", cls: "mod-cta" }).onclick = () => { copyText(current.url); notice("Ссылка скопирована"); };
    M.open();
  }
  let busy = false;
  async function share(path, opts = {}) {
    if (busy) return null;
    if (current && current.path === path && current.url) { openDialog(); return current.url; }
    busy = true;
    try {
      let v = viewOf(path);
      if (!v) { const f = app.vault.getAbstractFileByPath(path); if (!f) throw new Error("Доска не найдена"); await app.workspace.getLeaf("tab").openFile(f); for (let i = 0; i < 40 && !(v = viewOf(path)); i++) await new Promise((r) => setTimeout(r, 150)); }
      if (!v) throw new Error("Откройте доску и попробуйте снова");
      const bin = opts.local ? null : findSsh(); if (!opts.local && !bin) throw new Error("не найден ssh: включите «Клиент OpenSSH» в дополнительных компонентах Windows");
      if (!opts.local && !opts.agreed && !(await agreed())) return null;
      stop();
      const token = require("crypto").randomBytes(18).toString("base64url"), server = await serve(token), port = server.address().port;
      current = { path, server, port, token, child: null, url: "", snapshot: "" };
      snapshot();
      if (opts.local) { current.url = "http://127.0.0.1:" + port + "/" + token + "/"; }
      else { notice("Создаю ссылку…", 6000); const t = await openTunnel(bin, port, (host) => { if (!current || current.token !== token) return; current.url = host + "/" + token + "/"; notice("Сервис сменил адрес ссылки: отправьте новую (нажмите «доска по ссылке» внизу)", 12000); }); if (!current || current.token !== token) { t.child.kill(); return null; } current.child = t.child; current.url = t.host + "/" + token + "/"; }
      showStatus(); copyText(current.url); notice("Ссылка скопирована"); if (!opts.quiet) openDialog();
      return current.url;
    } catch (e) { stop(); console.error("[board-web]", e); notice("Не удалось создать ссылку: " + ((e && e.message) || e), 8000); return null; }
    finally { busy = false; }
  }

  window.__bsBoardWeb = { share, stop, get url() { return current ? current.url : ""; } };
  window.addEventListener("beforeunload", stop);
  process.on("exit", stop);

  const boot = setInterval(() => {
    if (!window.app || !app.workspace || !app.commands || !window.__bsApi) return;
    clearInterval(boot);
    const active = () => { const l = app.workspace.activeLeaf; return l && l.view && l.view.getViewType && l.view.getViewType() === "basalt-board" ? l.view : null; };
    app.commands.addCommand({ id: "basalt:board-web", name: "Доска: поделиться ссылкой (открыть на телефоне)", checkCallback: (chk) => { const v = active(); if (!v) return false; if (!chk) share(v.path); return true; } });
    app.commands.addCommand({ id: "basalt:board-web-stop", name: "Доска: остановить ссылку", checkCallback: (chk) => { if (!current) return false; if (!chk) { stop(); notice("Ссылка больше не работает"); } return true; } });
    app.workspace.on("file-menu", (menu, file) => { if (file && file.extension === "board") menu.addItem((i) => i.setSection("action").setTitle("Поделиться ссылкой").setIcon("lucide-share-2").onClick(() => share(file.path))); });
    // a button in the header of every open board
    const buttons = () => { for (const l of app.workspace.getLeavesOfType("basalt-board")) { const v = l.view; if (v && v.addAction && !v.__bsWebButton) { v.__bsWebButton = true; v.addAction("lucide-share-2", "Поделиться ссылкой (открыть на телефоне)", () => share(v.path)); } } };
    app.workspace.on("layout-change", buttons); buttons();
  }, 600);
})();

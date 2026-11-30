// Extensions: install from a ZIP file or straight from GitHub releases, no central store.
//  - "owner/repo" or a GitHub link installs the latest release (JS plugin: main.js + manifest.json [+ styles.css],
//    or a Wasm plugin: manifest.json with "wasm" + the .wasm file)
//  - a ZIP with the same files (at its top or inside one folder) installs without any network
//  - sources: any JSON file by link ([{"repo":"owner/repo","name":"...","description":"..."}]) lists plugins to pick from
(() => {
  "use strict";
  const https = window.require("https");
  const css = document.createElement("style");
  css.textContent = `
    .bsc { width: min(1100px, 94vw); max-width: none; height: min(720px, 88vh); display: flex; flex-direction: column; padding: 0; }
    .bsc-head { padding: 18px 64px 12px 24px; border-bottom: 1px solid var(--background-modifier-border); }
    .bsc-title { font-size: var(--font-ui-large); font-weight: 600; color: var(--text-normal); } .bsc-row b { color: var(--text-normal); } .bsc-sub { color: var(--text-muted); font-size: var(--font-ui-small); margin-top: 2px; }
    .bsc-add { display: flex; gap: 8px; padding: 12px 24px; border-bottom: 1px solid var(--background-modifier-border); } .bsc-add input { flex: 1; }
    .bsc-tabs { display: flex; gap: 0; padding: 10px 24px 0; border-bottom: 1px solid var(--background-modifier-border); }
    .bsc-tabs button { background: transparent; border: 0; border-bottom: 2px solid transparent; border-radius: 0; clip-path: none; box-shadow: none; color: var(--text-muted); padding: 6px 14px; height: auto; }
    .bsc-tabs button.mod-cta { background: transparent; color: var(--text-normal); border-bottom-color: var(--interactive-accent); }
    .bsc-row button.mod-cta { background: var(--background-primary); color: var(--text-normal); }
    .bsc-body { flex: 1; overflow: auto; padding: 10px 24px 20px; }
    .bsc-row { display: flex; gap: 12px; align-items: center; padding: 10px 12px; margin: 6px 0; background: var(--background-secondary); border: 1px solid var(--background-modifier-border); border-radius: var(--bs-r, 5px); }
    .bsc-row .bsc-i { flex: 1; min-width: 0; } .bsc-row b { font-weight: 600; } .bsc-row small { display: block; color: var(--text-muted); }
    .bsc-tag { display: inline-block; padding: 0 6px; margin-left: 6px; font-size: 10px; letter-spacing: .06em; text-transform: uppercase; background: color-mix(in srgb, var(--interactive-accent) 20%, transparent); color: var(--interactive-accent); }
    .bsc-msg { color: var(--text-muted); padding: 14px 4px; } .bsc-err { color: var(--text-error); padding: 6px 4px; white-space: pre-wrap; }
    .bsc-src { display: flex; gap: 8px; align-items: center; padding: 6px 10px; margin: 4px 0; background: var(--background-secondary); border-radius: var(--bs-r, 5px); } .bsc-src span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bsc-load { display: flex; align-items: center; gap: 10px; padding: 14px 4px; color: var(--text-normal); }
    .bsc-spin { width: 18px; height: 18px; flex: none; border-radius: 50%; border: 2px solid var(--background-modifier-border-hover); border-top-color: var(--interactive-accent); animation: bsc-spin .8s linear infinite; }
    .bsc-load small { color: var(--text-muted); }
    .bsc-ghost { height: 58px; margin: 6px 0; border-radius: var(--bs-r, 5px); background: linear-gradient(90deg, var(--background-secondary) 25%, var(--background-modifier-hover) 45%, var(--background-secondary) 65%); background-size: 300% 100%; animation: bsc-sweep 1.3s linear infinite; border: 1px solid var(--background-modifier-border); }
    @keyframes bsc-spin { to { transform: rotate(360deg); } }
    @keyframes bsc-sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
    @media (prefers-reduced-motion: reduce) { .bsc-ghost { animation: none; } .bsc-spin { animation-duration: 2.4s; } }
  `;
  document.head.appendChild(css);

  const catFile = () => app.vault.configDir + "/basalt-catalog.json";
  let cat = { sources: [], repos: {} };
  const loadCat = async () => { try { const a = app.vault.adapter; if (await a.exists(catFile())) cat = Object.assign(cat, JSON.parse(await a.read(catFile()))); } catch (e) { /* first run */ } };
  const saveCat = () => app.vault.adapter.write(catFile(), JSON.stringify(cat, null, 1));

  // ---- network (Node's https: no browser CORS rules, follows redirects)
  function get(url, depth = 0) {
    return new Promise((resolve, reject) => {
      if (depth > 5) return reject(new Error("слишком много перенаправлений"));
      const u = new URL(url);
      if (u.protocol !== "https:") return reject(new Error("только https"));
      https.get(u, { headers: { "User-Agent": "Basalt", Accept: "application/vnd.github+json, */*" } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) { res.resume(); return resolve(get(new URL(res.headers.location, u).toString(), depth + 1)); }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`${res.statusCode} для ${u.host}${u.pathname}`)); }
        const parts = []; let size = 0;
        res.on("data", (c) => { size += c.length; if (size > 60 * 1024 * 1024) { reject(new Error("файл слишком большой")); res.destroy(); } else parts.push(c); });
        res.on("end", () => resolve(Buffer.concat(parts)));
      }).on("error", reject);
    });
  }
  const getJson = async (url) => JSON.parse((await get(url)).toString("utf8"));
  const parseRepo = (s) => { const m = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/.exec(String(s).trim()); return m ? `${m[1]}/${m[2]}` : null; };

  async function install(repo) {
    const rel = await getJson(`https://api.github.com/repos/${repo}/releases/latest`);
    const asset = (name) => (rel.assets || []).find((a) => a.name === name);
    const mAsset = asset("manifest.json");
    const manifest = mAsset ? JSON.parse((await get(mAsset.browser_download_url)).toString("utf8")) : await getJson(`https://raw.githubusercontent.com/${repo}/HEAD/manifest.json`);
    return place(manifest, `из github.com/${repo}`, async (name) => { const f = asset(name); return f ? get(f.browser_download_url) : null; }, repo);
  }

  // ids and file names become paths inside the settings folder: nothing that could step out of it
  const okName = (s) => typeof s === "string" && /^[A-Za-z0-9_][\w.-]{0,99}$/.test(s) && !s.includes("..") && !s.endsWith(".");

  // `read(name)` gives a file of the extension as a Buffer, or null
  async function place(manifest, from, read, repo) {
    if (!manifest || !okName(manifest.id)) throw new Error("в manifest.json нет корректного id");
    const wasm = !!manifest.wasm, mainName = wasm ? manifest.wasm : "main.js";
    if (!okName(mainName)) throw new Error("в manifest.json неверное имя Wasm-файла");
    const main = await read(mainName);
    if (!main) throw new Error(`нет файла ${mainName}`);
    const style = wasm ? null : await read("styles.css");
    const had = !wasm && app.plugins.manifests[manifest.id];
    const verb = wasm ? "Wasm-расширение (изолировано, получает только разрешённое)" : "расширение на JavaScript (получает полный доступ к приложению и файлам)";
    if (!(await window.__bsConfirm(`${had ? "Обновить" : "Установить"} «${manifest.name || manifest.id}» ${manifest.version || ""}\n${from}\n\nЭто ${verb}.\nУстанавливайте только то, чему доверяете.`, { title: "Установка расширения", ok: had ? "Обновить" : "Установить" }))) return null;
    const a = app.vault.adapter, dir = (wasm ? app.vault.configDir + "/wasm-plugins/" : app.vault.configDir + "/plugins/") + manifest.id;
    if (had && app.plugins.plugins[manifest.id]) await app.plugins.disablePlugin(manifest.id);
    if (!(await a.exists(dir))) await a.mkdir(dir).catch(async () => { await a.mkdir(dir.slice(0, dir.lastIndexOf("/"))).catch(() => {}); await a.mkdir(dir); });
    const bytes = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    await a.write(dir + "/manifest.json", JSON.stringify(manifest, null, 2));
    await a.writeBinary(dir + "/" + mainName, bytes(main));
    if (style) await a.write(dir + "/styles.css", style.toString("utf8"));
    if (repo) cat.repos[manifest.id] = repo; else delete cat.repos[manifest.id];
    await saveCat();
    if (wasm) { const m = { ...manifest, dir }; if (await window.__bsWasm.enable(m)) return { manifest, wasm }; return { manifest, wasm, notEnabled: true }; }
    if (!app.plugins.isEnabled()) await app.plugins.setEnable(true);
    await app.plugins.loadManifests();
    await app.plugins.enablePluginAndSave(manifest.id);
    return { manifest, wasm, notEnabled: !app.plugins.plugins[manifest.id] };
  }

  // ---- ZIP: just enough of the format (stored and deflated entries); nothing is ever unpacked to a path from the archive
  const LIMIT = 40 * 1024 * 1024;
  function readZip(buf) {
    const zlib = window.require("zlib");
    let end = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error("это не ZIP-архив");
    const count = buf.readUInt16LE(end + 10), files = new Map();
    let at = buf.readUInt32LE(end + 16);
    for (let n = 0; n < count; n++) {
      if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Error("архив повреждён");
      const method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
      const nameLen = buf.readUInt16LE(at + 28), extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
      const name = buf.toString("utf8", at + 46, at + 46 + nameLen).replace(/\\/g, "/");
      files.set(name, () => {
        if (size > LIMIT) throw new Error("файл в архиве слишком большой");
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Error("архив повреждён");
        const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(from, from + packed);
        if (method === 0) return Buffer.from(data);
        if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: LIMIT });
        throw new Error("такой способ сжатия не поддерживается");
      });
      at += 46 + nameLen + extra + comment;
    }
    return files;
  }
  async function installZip(buf, label) {
    if (buf.length > LIMIT) throw new Error("архив слишком большой");
    const files = readZip(buf);
    const found = [...files.keys()].filter((n) => /(^|\/)manifest\.json$/.test(n) && n.split("/").length <= 2).sort((a, b) => a.length - b.length);
    if (!found.length) throw new Error("в архиве нет manifest.json");
    const base = found[0].slice(0, -"manifest.json".length);
    let manifest; try { manifest = JSON.parse(files.get(found[0])().toString("utf8").replace(/^\uFEFF/, "")); } catch (e) { throw new Error("manifest.json не читается"); }
    await loadCat();
    return place(manifest, `из файла ${label}`, async (name) => (files.has(base + name) ? files.get(base + name)() : null), null);
  }

  // the public community list: every plugin people published for this plugin format, with download counts
  const COMMUNITY = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json";
  const STATS = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugin-stats.json";
  let communityCache = null;
  async function community() {
    if (communityCache) return communityCache;
    const file = app.vault.configDir + "/community-cache.json", a = app.vault.adapter;
    try { if (await a.exists(file)) { const c = JSON.parse(await a.read(file)); if (Date.now() - c.at < 864e5) return (communityCache = c.list); } } catch (e) { /* refetch */ }
    const [list, stats] = await Promise.all([getJson(COMMUNITY), getJson(STATS).catch(() => ({}))]);
    communityCache = list.map((p) => ({ id: p.id, name: p.name, author: p.author, description: p.description, repo: p.repo, downloads: (stats[p.id] && stats[p.id].downloads) || 0 })).sort((x, y) => y.downloads - x.downloads);
    a.write(file, JSON.stringify({ at: Date.now(), list: communityCache })).catch(() => {});
    return communityCache;
  }

  async function installed() {
    const out = [];
    const man = app.plugins.manifests || {};
    for (const id of Object.keys(man)) out.push({ id, name: man[id].name, version: man[id].version, kind: "js", enabled: app.plugins.enabledPlugins && app.plugins.enabledPlugins.has(id), repo: cat.repos[id] });
    if (window.__bsWasm) for (const m of await window.__bsWasm.list()) out.push({ id: m.id, name: m.name, version: m.version, kind: "wasm", enabled: m.enabled, repo: cat.repos[m.id], m });
    return out;
  }

  async function open() {
    await loadCat();
    const wrap = document.createElement("div"); wrap.className = "modal-container mod-dim";
    wrap.innerHTML = '<div class="modal-bg"></div><div class="modal bsc"><div class="modal-close-button"></div><div class="bsc-head"><div class="bsc-title">Расширения</div><div class="bsc-sub">Устанавливаются из ZIP-файла или с GitHub, без модерации. JavaScript-расширения получают полный доступ.</div></div><div class="bsc-add"><input type="text" placeholder="owner/repo, ссылка на GitHub или поиск по сообществу"><button class="mod-cta">Установить</button><button class="bsc-zip">Из ZIP-файла…</button><input type="file" accept=".zip" hidden></div><div class="bsc-tabs"></div><div class="bsc-body"></div></div>';
    const q = (s) => wrap.querySelector(s), body = q(".bsc-body"), input = q("input");
    const prev = document.activeElement; const onEsc = (e) => { if (e.key === "Escape") close(); }; document.addEventListener("keydown", onEsc, true); const close = () => { document.removeEventListener("keydown", onEsc, true); wrap.remove(); try { prev && prev.focus && prev.focus(); } catch (e) { /* gone */ } };
    q(".modal-close-button").addEventListener("click", close); q(".modal-bg").addEventListener("click", close);
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    let tab = "installed", shown = 60, lastQuery = "";
    const tabs = q(".bsc-tabs");
    for (const [k, label] of [["installed", "Установлено"], ["community", "Сообщество"], ["catalog", "Из источников"], ["sources", "Источники"]]) { const b = document.createElement("button"); b.textContent = label; b.dataset.k = k; b.addEventListener("click", () => { tab = k; shown = 60; render(); }); tabs.appendChild(b); }
    const row = (title, sub, tag, btns) => { const r = document.createElement("div"); r.className = "bsc-row"; r.innerHTML = '<div class="bsc-i"><b></b><small></small></div>'; r.querySelector("b").textContent = title; if (tag) { const t = document.createElement("span"); t.className = "bsc-tag"; t.textContent = tag; r.querySelector("b").appendChild(t); } r.querySelector("small").textContent = sub || ""; for (const [l, fn, cls] of btns) { const b = document.createElement("button"); b.textContent = l; if (cls) b.className = cls; b.addEventListener("click", async () => { b.disabled = true; try { await fn(); } catch (e) { notice(e.message); } render(); }); r.appendChild(b); } return r; };
    const notice = (m) => { try { new window.__bsApi.Notice(m, 6000); } catch (e) { alert(m); } };
    const doInstall = async (repo) => { try { notice(`Скачиваю ${repo}…`); const r = await install(repo); if (r) notice(`«${r.manifest.name || r.manifest.id}» установлен${r.notEnabled ? ", но не включён" : " и включён"}`); } catch (e) { console.error("[catalog] install", e); notice("Не удалось установить плагин: " + ((e && /[А-Яа-я]/.test(e.message || "")) ? e.message : "нет связи с GitHub или он не ответил. Проверьте интернет и повторите") + "."); } render(); };
    const doZip = async (file) => { try { if (!/\.zip$/i.test(file.name)) throw new Error("нужен файл .zip"); const r = await installZip(Buffer.from(await file.arrayBuffer()), file.name); if (r) { notice(`«${r.manifest.name || r.manifest.id}» установлен${r.notEnabled ? ", но не включён" : " и включён"}`); tab = "installed"; } } catch (e) { console.warn("[catalog] zip", e); notice("Не удалось установить расширение: " + ((e && /[А-Яа-я]/.test(e.message || "")) ? e.message : "файл не читается") + "."); } render(); };
    const picker = q("input[type=file]");
    q(".bsc-zip").addEventListener("click", () => picker.click());
    picker.addEventListener("change", () => { const f = picker.files[0]; picker.value = ""; if (f) doZip(f); });
    wrap.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); });
    wrap.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) doZip(f); });
    // a spinner, what is being waited for and the outlines of the rows to come: nobody should take a wait for an empty page
    const loading = (text) => {
      body.textContent = "";
      const line = body.appendChild(Object.assign(document.createElement("div"), { className: "bsc-load" }));
      line.setAttribute("role", "status");
      line.appendChild(Object.assign(document.createElement("div"), { className: "bsc-spin" }));
      const words = line.appendChild(document.createElement("div")), note = document.createElement("small");
      words.appendChild(Object.assign(document.createElement("div"), { textContent: text })); words.appendChild(note);
      for (let i = 0; i < 6; i++) body.appendChild(Object.assign(document.createElement("div"), { className: "bsc-ghost" }));
      setTimeout(() => { if (note.isConnected) note.textContent = "Ещё грузится: ответ от GitHub бывает долгим."; }, 4000);
    };
    // only the newest request may draw: a slow tab must not paint over the one chosen after it
    let wanted = 0;
    async function render() {
      const mine = ++wanted;
      tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("mod-cta", b.dataset.k === tab));
      if (tab === "community" && !communityCache) loading("Загружаю список расширений сообщества…");
      else if (tab === "catalog" && cat.sources.length) loading("Открываю ваши источники…");
      const frag = document.createDocumentFragment();
      if (tab === "installed") {
        const list = await installed();
        if (!list.length) frag.appendChild(Object.assign(document.createElement("div"), { className: "bsc-msg", textContent: "Пока ничего не установлено. Выберите ZIP-файл, перетащите его сюда или вставьте owner/repo." }));
        for (const p of list) {
          const btns = [];
          const setup = p.kind !== "wasm" && settingsOf(p.id);
          if (setup) btns.push(["Настройки", async () => { close(); await setup(); }]);
          btns.push([p.enabled ? "Выключить" : "Включить", async () => { if (p.kind === "wasm") { p.enabled ? await window.__bsWasm.disable(p.id) : await window.__bsWasm.enable(p.m); } else { p.enabled ? await app.plugins.disablePluginAndSave(p.id) : await app.plugins.enablePluginAndSave(p.id); } }]);
          if (p.repo) btns.push(["Обновить", async () => { await doInstall(p.repo); }]);
          btns.push(["Удалить", async () => { if (!(await window.__bsConfirm(`Удалить расширение «${p.name || p.id}»?`, { title: "Удаление расширения", ok: "Удалить", danger: true }))) return; if (p.kind === "wasm") await window.__bsWasm.remove(p.id); else await app.plugins.uninstallPlugin(p.id); delete cat.repos[p.id]; await saveCat(); }, "mod-warning"]);
          frag.appendChild(row(p.name || p.id, `${p.version || ""}${p.repo ? " · github.com/" + p.repo : ""}${p.enabled ? " · включён" : " · выключен"}`, p.kind === "wasm" ? "wasm" : "js", btns));
        }
      } else if (tab === "community") {
        let list = [];
        try { list = await community(); } catch (e) { frag.appendChild(Object.assign(document.createElement("div"), { className: "bsc-err", textContent: "Не удалось загрузить список плагинов: " + ((e && /[А-Яа-я]/.test(e.message || "")) ? e.message : "нет связи с GitHub или он не ответил. Проверьте интернет и повторите") + "." })); }
        const have = new Set((await installed()).map((p) => p.id));
        const f = input.value.trim().toLowerCase();
        const hit = (f && !parseRepo(input.value) ? list.filter((p) => (p.name + " " + p.description + " " + p.author + " " + p.id).toLowerCase().includes(f)) : list);
        const bar = document.createElement("div"); bar.className = "bsc-msg"; bar.textContent = `${list.length} плагинов в списке сообщества${f && !parseRepo(input.value) ? `, найдено ${hit.length}` : ""}. Строка сверху ищет по названию и описанию; owner/repo ставит напрямую.`; frag.appendChild(bar);
        if (f !== lastQuery) { shown = 60; lastQuery = f; }
        for (const p of hit.slice(0, shown)) {
          const r = row(p.name, `${p.description || ""} — ${p.author || ""}${p.downloads ? " · " + p.downloads.toLocaleString() + " загрузок" : ""}`, "", have.has(p.id) ? [["Установлен", async () => {}]] : [["Установить", () => doInstall(p.repo), "mod-cta"]]);
          frag.appendChild(r);
        }
        if (hit.length > shown) { const more = document.createElement("button"); more.className = "mod-cta"; more.style.cssText = "display:block;margin:12px auto"; more.textContent = `Показать ещё (${Math.min(60, hit.length - shown)} из ${hit.length - shown} оставшихся)`; more.addEventListener("click", () => { shown += 60; const top = body.scrollTop; render().then(() => { body.scrollTop = top; }); }); frag.appendChild(more); }
      } else if (tab === "catalog") {
        if (!cat.sources.length) frag.appendChild(Object.assign(document.createElement("div"), { className: "bsc-msg", textContent: "Источников нет. Добавьте ссылку на JSON-список на вкладке «Источники». Формат списка: [{\"repo\": \"owner/repo\", \"name\": \"Название\", \"description\": \"Что делает\"}]. Либо просто вставьте owner/repo в поле сверху." }));
        for (const url of cat.sources) {
          try {
            const j = await getJson(url), items = Array.isArray(j) ? j : j.plugins || [];
            for (const it of items) { const repo = parseRepo(it.repo || ""); if (repo) frag.appendChild(row(it.name || repo, it.description || repo, "", [["Установить", () => doInstall(repo), "mod-cta"]])); }
          } catch (e) { frag.appendChild(Object.assign(document.createElement("div"), { className: "bsc-err", textContent: `Каталог по адресу ${url} не открылся: ${((e && /[А-Яа-я]/.test(e.message || "")) ? e.message : "нет связи с GitHub или он не ответил. Проверьте интернет и повторите")}. Проверьте адрес.` })); }
        }
      } else {
        for (const url of cat.sources) { const d = document.createElement("div"); d.className = "bsc-src"; d.innerHTML = "<span></span>"; d.firstChild.textContent = url; const b = document.createElement("button"); b.textContent = "Убрать"; b.addEventListener("click", async () => { cat.sources = cat.sources.filter((x) => x !== url); await saveCat(); render(); }); d.appendChild(b); frag.appendChild(d); }
        const add = document.createElement("div"); add.className = "bsc-add"; add.style.padding = "8px 0";
        add.innerHTML = '<input type="text" placeholder="https://…/plugins.json или owner/repo с файлом plugins.json"><button>Добавить источник</button>';
        add.querySelector("button").addEventListener("click", async () => {
          let u = add.querySelector("input").value.trim(); if (!u) return;
          const r = parseRepo(u); if (!/^https:/.test(u) && r) u = `https://raw.githubusercontent.com/${r}/HEAD/plugins.json`;
          if (!/^https:\/\//.test(u)) return notice("Нужна ссылка https или owner/repo");
          if (!cat.sources.includes(u)) { cat.sources.push(u); await saveCat(); } render();
        });
        frag.appendChild(add);
      }
      if (mine !== wanted) return;
      body.textContent = ""; body.appendChild(frag);
    }
    q(".bsc-add button.mod-cta").addEventListener("click", () => { const r = parseRepo(input.value); if (!r) return notice("Нужно owner/repo или ссылка на GitHub"); input.value = ""; doInstall(r); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !(tab === "community" && !parseRepo(input.value))) q(".bsc-add button.mod-cta").click(); });
    let typing = 0; input.addEventListener("input", () => { clearTimeout(typing); if (tab === "community") typing = setTimeout(render, 250); });
    document.body.appendChild(wrap); render(); input.focus();
  }
  // how an enabled extension's settings are opened: its own openSettings(), or the settings page it added; null if neither
  function settingsOf(id) {
    const p = app.plugins && app.plugins.plugins[id];
    if (!p) return null;
    if (typeof p.openSettings === "function") return () => p.openSettings();
    const tab = ((app.setting && app.setting.pluginTabs) || []).find((t) => t.id === id);
    return tab ? () => { app.setting.open(); app.setting.openTabById(id); } : null;
  }
  window.__bsCatalog = { open, install, installZip, parseRepo, settingsOf };
  const t = setInterval(() => {
    if (!(window.app && app.commands && app.workspace && app.workspace.layoutReady && window.__bsApi)) return;
    clearInterval(t);
    app.commands.addCommand({ id: "basalt:plugin-catalog", name: "Расширения: установка и управление", callback: open });
    const ribbon = app.workspace.leftRibbon;
    if (ribbon && ribbon.addRibbonItemButton) ribbon.addRibbonItemButton("basalt:extensions", "lucide-blocks", "Расширения", open);
  }, 700);
})();

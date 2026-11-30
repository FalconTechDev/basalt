// The rest of the local API: tabs, the whole board, sharing by link, extensions, and the routes extensions add themselves.
// Loaded before basalt-api.js, which merges these into its own routes and keeps the token and Host checks for all of them.
(() => {
  "use strict";

  // ---------- routes added by extensions ----------
  // An extension calls window.__bsExtApi.register(its id, name, { description, run(body, query) }) and gets back a function
  // that takes the route away again. It is served as GET or POST /v1/x/<id>/<name>.
  const added = new Map();
  const okName = (s) => typeof s === "string" && /^[A-Za-z0-9_][\w.-]{0,60}$/.test(s) && !s.includes("..");
  window.__bsExtApi = {
    register(owner, name, def) {
      if (!okName(owner) || !okName(name) || !def || typeof def.run !== "function") throw new Error("bad API route");
      const key = owner + "/" + name, mine = { owner, name, description: String(def.description || ""), run: def.run };
      added.set(key, mine);
      return () => { if (added.get(key) === mine) added.delete(key); };
    },
    get: (key) => added.get(key),
    list: () => Array.from(added.values(), (r) => ({ route: "/v1/x/" + r.owner + "/" + r.name, extension: r.owner, description: r.description })),
  };

  window.__bsApiMore = ({ fail, needPath, needFile, readJson, readBody, viewFor, cardId, rw, settings }) => {
    const share = () => window.__bsBoardWeb || fail(501, "sharing by link is not loaded");
    // opening a link makes a board readable from the internet: the token alone must not be enough for that
    const mayShare = () => { if (!settings().share) fail(403, "sharing through the API is disabled", { hint: "run `basalt app settings share on` on this computer" }); };
    const shared = () => share().list().map((s) => ({ ...s, files: share().files(s.path).map((f) => ({ id: f.id, name: f.name, size: f.size, downloads: f.downloads })) }));
    const openLink = (p) => { needPath(p); if (!share().list().some((s) => s.path === p)) fail(409, "this board has no link", { hint: "POST /v1/share first" }); };
    const manifests = () => Object.values(app.plugins.manifests || {});
    const extInfo = (m) => ({ id: m.id, name: m.name, version: m.version, description: m.description || "", enabled: app.plugins.enabledPlugins.has(m.id), loaded: !!app.plugins.plugins[m.id] });
    const needExt = (id) => (id && app.plugins.manifests[id]) || fail(404, "no such extension");
    const idle = () => new Promise((r) => setTimeout(r, 80));

    return {
      // ---------- tabs ----------
      "GET /v1/tabs": () => { const out = []; app.workspace.iterateAllLeaves((l) => { const st = l.getViewState(); out.push({ id: l.id, type: st.type, path: (st.state && (st.state.file || st.state.path)) || null, active: l === app.workspace.activeLeaf }); }); return out; },
      "POST /v1/tabs/activate": ({ q }) => { const l = app.workspace.getLeafById(q.get("id")); if (!l) fail(404, "no such tab"); app.workspace.setActiveLeaf(l, { focus: true }); app.workspace.revealLeaf(l); return { ok: true }; },
      "DELETE /v1/tabs": ({ q }) => { const l = app.workspace.getLeafById(q.get("id")); if (!l) fail(404, "no such tab"); l.detach(); return { ok: true }; },

      // ---------- boards ----------
      "POST /v1/board/new": async ({ p, q }) => {
        needPath(p); if (!/\.board$/i.test(p)) fail(400, "path must end with .board");
        if (await app.vault.adapter.exists(p)) fail(409, "the file exists");
        const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ""; let at = "";
        for (const part of dir.split("/").filter(Boolean)) { at = at ? at + "/" + part : part; if (!(await app.vault.adapter.exists(at))) await app.vault.createFolder(at); }
        await app.vault.create(p, "{}");
        if (q.get("open") === "1") await viewFor(p, true);
        return { ok: true, path: p };
      },
      // a block of cards in free room, linked in columns under the first one; one undo takes it back
      "POST /v1/board/append": async ({ p, q, req }) => {
        needFile(p); const body = await readJson(req), cards = Array.isArray(body) ? body : body.cards;
        if (!Array.isArray(cards) || !cards.length || cards.length > 200 || cards.some((c) => !c || typeof c.text !== "string")) fail(400, "cards is a list of 1-200 objects with text");
        if (!window.__bsBoard || !window.__bsBoard.append) fail(501, "the board module is not loaded");
        const n = await window.__bsBoard.append(p, cards, { reveal: q.get("quiet") !== "1" });
        return { ok: true, path: p, added: n };
      },
      "POST /v1/board/undo": async ({ p, q }) => { const v = await viewFor(p, q.get("open") === "1"); rw(v); v.undo(); await idle(); return { ok: true, cards: v.yn.size, links: v.ye.size }; },
      "POST /v1/board/redo": async ({ p, q }) => { const v = await viewFor(p, q.get("open") === "1"); rw(v); v.redo(); await idle(); return { ok: true, cards: v.yn.size, links: v.ye.size }; },
      "GET /v1/board/find": async ({ p, q }) => {
        const v = await viewFor(p, q.get("open") === "1"), s = (q.get("q") || "").toLowerCase(), out = []; if (!s) fail(400, "q is required");
        v.yn.forEach((m, id) => { const t = m.get("text") ? m.get("text").toString() : ""; if (t.toLowerCase().includes(s)) out.push({ id, x: m.get("x"), y: m.get("y"), text: t.slice(0, 300) }); });
        return out;
      },
      "POST /v1/board/focus": async ({ p, q }) => { const v = await viewFor(p, q.get("open") === "1"), id = cardId(v, q.get("id")); v.select(new Set([id])); v.revealCard(id); return { ok: true, id }; },
      "PATCH /v1/board/link": async ({ p, q, req }) => {
        const v = await viewFor(p, q.get("open") === "1"); rw(v); const id = q.get("id"), m = v.ye.get(id); if (!m) fail(404, "no such link");
        const b = await readJson(req); v.doc.transact(() => { for (const k of ["label", "sa", "sb"]) if (typeof b[k] === "string") m.set(k, b[k]); }); return { ok: true, id };
      },
      "GET /v1/board/activity": async ({ p, q }) => { const v = await viewFor(p, q.get("open") === "1"), f = v.feedArr(); return f ? f.toArray().slice(-(Math.min(500, +q.get("limit") || 50))).map((e) => ({ time: e.t, who: e.who, kind: e.kind, card: e.id, note: e.note })) : []; },
      "POST /v1/board/version": async ({ p, q }) => { const v = await viewFor(p, q.get("open") === "1"); rw(v); return { ok: true, saved: await v.snapshot(true) }; },
      "POST /v1/board/save": async ({ p, q }) => { const v = await viewFor(p, q.get("open") === "1"); await v.save(); return { ok: true, path: p }; },

      // ---------- sharing a board and files by link ----------
      "GET /v1/share": () => shared(),
      "POST /v1/share": async ({ p }) => {
        mayShare(); needFile(p);
        const url = await share().share(p, { quiet: true, agreed: true });
        if (!url) fail(502, "the link was not created (see the message in the app)");
        return { ok: true, path: p, url };
      },
      "DELETE /v1/share": ({ p, q }) => { if (!p && q.get("all") !== "1") fail(400, "pass path, or all=1"); share().stop(p || undefined); return { ok: true, left: shared().length }; },
      // files from this computer, by full path, added to an open link one by one
      "POST /v1/share/files": async ({ p, req }) => {
        mayShare(); openLink(p); const b = await readJson(req);
        if (!Array.isArray(b.files) || !b.files.length || b.files.some((f) => typeof f !== "string")) fail(400, "files is a list of full paths");
        return { ok: true, added: share().addFiles(p, b.files), files: shared().find((s) => s.path === p).files };
      },
      "DELETE /v1/share/files": ({ p, q }) => { openLink(p); share().removeFile(p, q.get("id")); return { ok: true }; },

      // ---------- extensions ----------
      "GET /v1/extensions": () => manifests().map(extInfo),
      // the app asks on screen before anything is written or run; the request waits for that answer
      "POST /v1/extensions/install": async ({ q, req }) => {
        if (!window.__bsCatalog) fail(501, "the extensions module is not loaded");
        const repo = q.get("repo");
        let out;
        try {
          if (repo) { const r = window.__bsCatalog.parseRepo(repo); if (!r) fail(400, "repo is owner/name"); out = await window.__bsCatalog.install(r); }
          else { const raw = (await readBody(req)).toString("utf8"); if (!raw) fail(400, "send the ZIP as base64, or pass repo=owner/name"); out = await window.__bsCatalog.installZip(Buffer.from(raw, "base64"), "API"); }
        } catch (e) { if (e && e.status) throw e; fail(400, String((e && e.message) || e)); }
        if (!out) fail(403, "the user said no in the app");
        return { ok: true, id: out.manifest.id, version: out.manifest.version, enabled: !out.notEnabled };
      },
      "POST /v1/extensions/enable": async ({ q }) => { const m = needExt(q.get("id")); if (!app.plugins.isEnabled()) fail(403, "extensions are switched off in the app settings"); await app.plugins.enablePluginAndSave(m.id); return { ok: true, ...extInfo(m) }; },
      "POST /v1/extensions/disable": async ({ q }) => { const m = needExt(q.get("id")); await app.plugins.disablePluginAndSave(m.id); return { ok: true, ...extInfo(m) }; },
      "DELETE /v1/extensions": async ({ q }) => { const m = needExt(q.get("id")); await app.plugins.uninstallPlugin(m.id); return { ok: true, id: m.id }; },
      "GET /v1/extensions/routes": () => window.__bsExtApi.list(),
    };
  };

  // one line about every route, for GET /v1
  window.__bsApiDocs = {
    "GET /v1": "this list", "GET /v1/status": "app, vault, counts, open boards",
    "GET /v1/files": "files (folder, ext, limit)", "GET /v1/search": "search notes (q, limit)", "POST /v1/search/run": "show a query in the search pane (q)",
    "GET /v1/note": "read a note (path)", "PUT /v1/note": "write a note (path, body)", "POST /v1/note/append": "append to a note (path, body)", "DELETE /v1/note": "move a note to the trash (path)",
    "GET /v1/note/meta": "properties, tags, headings, links (path)", "GET /v1/file": "read any file (path, encoding=base64)", "PUT /v1/file": "write any file (path, encoding)", "DELETE /v1/file": "trash a file (path, force=1 deletes)", "POST /v1/move": "move or rename, links follow (path, to)",
    "GET /v1/backlinks": "who links here (path)", "GET /v1/graph": "nodes and edges (unresolved=1)", "GET /v1/tags": "tags and counts",
    "GET /v1/workspace": "open files by kind", "POST /v1/open": "open a file (path, line, new=0)", "GET /v1/tabs": "every tab with its id", "POST /v1/tabs/activate": "show a tab (id)", "DELETE /v1/tabs": "close a tab (id)",
    "GET /v1/commands": "app commands (q)", "POST /v1/command": "run a command (id)",
    "GET /v1/boards/open": "boards open now", "GET /v1/board": "cards and links (path, open=1)", "POST /v1/board/new": "create a board (path, open=1)", "POST /v1/board/append": "add a block of linked cards (path, quiet=1; body {cards:[{text,color,w}]})",
    "POST /v1/board/card": "add a card", "PATCH /v1/board/card": "change a card (id)", "DELETE /v1/board/card": "delete a card (id)", "POST /v1/board/link": "link two cards (body {a,b,label})", "PATCH /v1/board/link": "change a link (id)", "DELETE /v1/board/link": "delete a link (id)",
    "POST /v1/board/layout": "arrange cards (mode)", "POST /v1/board/undo": "undo", "POST /v1/board/redo": "redo", "GET /v1/board/find": "cards with a text (q)", "POST /v1/board/focus": "select and show a card (id)", "GET /v1/board/activity": "recent activity (limit)", "POST /v1/board/version": "save a version now", "POST /v1/board/save": "write the board to disk now",
    "GET /v1/share": "links that are open", "POST /v1/share": "open a link to a board (path; needs `settings share on`)", "DELETE /v1/share": "stop a link (path, or all=1)", "POST /v1/share/files": "hand out files by an open link (path; body {files:[full paths]})", "DELETE /v1/share/files": "stop handing out a file (path, id)",
    "GET /v1/extensions": "installed extensions", "POST /v1/extensions/install": "install (repo=owner/name, or body: ZIP in base64); the app asks the user", "POST /v1/extensions/enable": "enable (id)", "POST /v1/extensions/disable": "disable (id)", "DELETE /v1/extensions": "remove (id)", "GET /v1/extensions/routes": "routes added by extensions",
    "GET /v1/events": "stream of events", "GET /v1/settings": "API settings", "POST /v1/eval": "run JavaScript (off by default)", "POST /v1/quit": "close the app",
  };
})();

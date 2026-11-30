// The rest of the running app: every route of the API, tabs, the whole board, links, extensions and their own routes.
import fs from "node:fs";
import path from "node:path";
import { register } from "../lib/cli.mjs";
import { CliError, EXIT, usage, table } from "../lib/util.mjs";
import { App } from "../lib/app.mjs";

const mk = (ctx) => new App({ infoFile: ctx.flags["api-info"] }, ctx.env);
const A = { "api-info": "str" };
const B = { ...A, open: "bool" };
const bq = (ctx, extra = {}) => ({ path: ctx.args[0], open: ctx.flags.open, ...extra });
const json = (x) => JSON.stringify(x, null, 2);
const counts = (r) => `${r.cards} cards, ${r.links} links`;

// a JSON value from --body, from a file with @name, or from standard input with "-"
async function bodyOf(ctx, text) {
  if (text === undefined) return undefined;
  const raw = text === "-" ? await ctx.stdin() : text.startsWith("@") ? fs.readFileSync(text.slice(1), "utf8") : text;
  try { return JSON.parse(raw); } catch { throw usage("this must be JSON (a string, @file or - for standard input)"); }
}

// one command: a route, how the arguments become the request, and how the answer is printed
const cmd = (name, usageText, ru, en, spec, need, run) => ({ name, usage: usageText, ru, en, spec, async run(ctx) { if (need) ctx.need(need[0], need[1]); await run(ctx, mk(ctx)); } });
const boardPost = (name, route, ru, en, text) => cmd("app board " + name, `app board ${name} <board> [--open]`, ru, en, B, [1, "board"], async (ctx, a) => { const r = await a.post("/v1/board/" + route, bq(ctx)); ctx.result(r, text(r)); });

register([
  cmd("app routes", "app routes [filter]", "Все маршруты API с пояснениями, включая добавленные расширениями.", "Every API route with a description, those of extensions too.", A, null, async (ctx, a) => {
    const r = await a.get("/v1"), f = (ctx.args[0] || "").toLowerCase();
    const list = r.routes.map((x) => [x.route, x.description]).concat(r.extensions.map((x) => ["POST " + x.route, x.description])).filter(([n, d]) => !f || (n + " " + d).toLowerCase().includes(f));
    ctx.result(r, table(list, ["route", "description"]), true);
  }),

  cmd("app tabs", "app tabs", "Все вкладки и их id.", "Every tab and its id.", A, null, async (ctx, a) => { const l = await a.get("/v1/tabs"); ctx.result(l, table(l.map((t) => [t.id, t.type, t.path || "", t.active ? "*" : ""]), ["id", "type", "path", "active"]), true); }),
  cmd("app tab show", "app tab show <id>", "Показать вкладку.", "Show a tab.", A, [1, "tab id"], async (ctx, a) => ctx.result(await a.post("/v1/tabs/activate", { id: ctx.args[0] }), "shown")),
  cmd("app tab close", "app tab close <id>", "Закрыть вкладку.", "Close a tab.", A, [1, "tab id"], async (ctx, a) => ctx.result(await a.request("DELETE", "/v1/tabs", { query: { id: ctx.args[0] } }), "closed")),

  cmd("app board new", "app board new <board> [--open]", "Создать доску средствами приложения.", "Create a board through the app.", B, [1, "board"], async (ctx, a) => { const r = await a.post("/v1/board/new", bq(ctx)); ctx.result(r, "created " + r.path); }),
  cmd("app board append", "app board append <board> <cards.json | @file | -> [--quiet-tab]", "Добавить блок связанных карточек: список [{\"text\":…, \"color\":…, \"w\":…}], первая становится темой. Отменяется одной отменой.\n  --quiet-tab  не переключаться на доску", "Add a block of linked cards: a list of {text, color, w}; the first one is the subject. One undo takes it back.\n  --quiet-tab  stay on the current tab", { ...A, "quiet-tab": "bool" }, [2, "board and cards"], async (ctx, a) => {
    const text = ctx.args[1], cards = await bodyOf(ctx, text === "-" || text.startsWith("@") || /^\s*[[{]/.test(text) ? text : "@" + text);
    const r = await a.request("POST", "/v1/board/append", { query: { path: ctx.args[0], quiet: ctx.flags["quiet-tab"] }, body: Array.isArray(cards) ? { cards } : cards, timeout: 90000 }); ctx.result(r, `added ${r.added} card(s)`);
  }),
  boardPost("undo", "undo", "Отменить на открытой доске.", "Undo on an open board.", counts),
  boardPost("redo", "redo", "Повторить отменённое.", "Redo.", counts),
  boardPost("save", "save", "Записать доску на диск сейчас.", "Write the board to disk now.", (r) => "saved " + r.path),
  boardPost("version", "version", "Сохранить версию доски сейчас.", "Save a version of the board now.", (r) => (r.saved ? "version saved" : "nothing new to save")),
  cmd("app board find", "app board find <board> <text> [--open]", "Найти карточки по тексту.", "Find cards by text.", B, [2, "board and text"], async (ctx, a) => { const r = await a.get("/v1/board/find", bq(ctx, { q: ctx.args.slice(1).join(" ") })); ctx.result(r, r.map((c) => `${c.id}  ${c.text.split("\n")[0]}`).join("\n"), true); }),
  cmd("app board focus", "app board focus <board> <id> [--open]", "Выделить и показать карточку.", "Select and show a card.", B, [2, "board and id"], async (ctx, a) => ctx.result(await a.post("/v1/board/focus", bq(ctx, { id: ctx.args[1] })), "shown")),
  cmd("app board link edit", "app board link edit <board> <link-id> --label L [--open]", "Изменить подпись связи.", "Change the label of a link.", { ...B, label: "str" }, [2, "board and link id"], async (ctx, a) => ctx.result(await a.request("PATCH", "/v1/board/link", { query: bq(ctx, { id: ctx.args[1] }), body: { label: ctx.flags.label || "" } }), "changed")),
  cmd("app board activity", "app board activity <board> [--limit N] [--open]", "Последние действия на доске.", "Recent activity on the board.", { ...B, limit: "num" }, [1, "board"], async (ctx, a) => { const r = await a.get("/v1/board/activity", bq(ctx, { limit: ctx.flags.limit })); ctx.result(r, r.map((e) => `${new Date(e.time).toLocaleString()}  ${e.who}  ${e.kind}  ${e.note || ""}`).join("\n"), true); }),

  cmd("app share list", "app share list", "Открытые ссылки на доски и файлы по ним.", "Open links to boards and the files they hand out.", A, null, async (ctx, a) => { const r = await a.get("/v1/share"); ctx.result(r, r.length ? r.map((s) => `${s.path}\n  ${s.url}\n` + s.files.map((f) => `  file ${f.id}  ${f.name} (${f.downloads} downloads)`).join("\n")).join("\n") : "no links", true); }),
  cmd("app share start", "app share start <board>", "Открыть ссылку на доску. Сначала на этом компьютере: basalt app settings share on", "Open a link to a board. First, on this computer: basalt app settings share on", A, [1, "board"], async (ctx, a) => { const r = await a.request("POST", "/v1/share", { query: { path: ctx.args[0] }, timeout: 90000 }); ctx.result(r, r.url, true); }),
  cmd("app share stop", "app share stop <board> | --all", "Остановить ссылку (или все).", "Stop a link (or all of them).", { ...A, all: "bool" }, null, async (ctx, a) => { if (!ctx.args[0] && !ctx.flags.all) throw usage("name a board or pass --all"); const r = await a.request("DELETE", "/v1/share", { query: { path: ctx.args[0], all: ctx.flags.all } }); ctx.result(r, `stopped, ${r.left} link(s) left`); }),
  cmd("app share add", "app share add <board> <file...>", "Раздать файлы с этого компьютера по открытой ссылке.", "Hand out files from this computer by an open link.", A, [2, "board and files"], async (ctx, a) => { const r = await a.post("/v1/share/files", { path: ctx.args[0] }, { files: ctx.args.slice(1).map((f) => path.resolve(f)) }); ctx.result(r, `added ${r.added}`); }),
  cmd("app share remove", "app share remove <board> <file-id>", "Перестать раздавать файл.", "Stop handing out a file.", A, [2, "board and file id"], async (ctx, a) => ctx.result(await a.request("DELETE", "/v1/share/files", { query: { path: ctx.args[0], id: ctx.args[1] } }), "removed")),

  cmd("app ext list", "app ext list", "Установленные расширения.", "Installed extensions.", A, null, async (ctx, a) => { const l = await a.get("/v1/extensions"); ctx.result(l, l.length ? table(l.map((e) => [e.id, e.version, e.enabled ? "on" : "off", e.name]), ["id", "version", "state", "name"]) : "no extensions", true); }),
  cmd("app ext install", "app ext install <file.zip | owner/repo>", "Установить расширение из ZIP или с GitHub. Basalt спросит подтверждение в своём окне: ответьте там.", "Install an extension from a ZIP or from GitHub. Basalt asks for confirmation in its window: answer there.", A, [1, "zip file or owner/repo"], async (ctx, a) => {
    const what = ctx.args[0], zip = /\.zip$/i.test(what);
    if (zip && !fs.existsSync(what)) throw new CliError("no such file: " + what, EXIT.NOT_FOUND);
    ctx.info("подтвердите установку в окне Basalt / confirm in the Basalt window");
    const r = await a.request("POST", "/v1/extensions/install", { query: zip ? {} : { repo: what }, body: zip ? fs.readFileSync(what).toString("base64") : undefined, timeout: 300000 });
    ctx.result(r, `installed ${r.id} ${r.version || ""}${r.enabled ? ", enabled" : ", not enabled"}`);
  }),
  cmd("app ext enable", "app ext enable <id>", "Включить расширение.", "Enable an extension.", A, [1, "id"], async (ctx, a) => ctx.result(await a.post("/v1/extensions/enable", { id: ctx.args[0] }), "enabled")),
  cmd("app ext disable", "app ext disable <id>", "Выключить расширение.", "Disable an extension.", A, [1, "id"], async (ctx, a) => ctx.result(await a.post("/v1/extensions/disable", { id: ctx.args[0] }), "disabled")),
  cmd("app ext remove", "app ext remove <id> --yes", "Удалить расширение (нужен --yes).", "Remove an extension (needs --yes).", { ...A, yes: "bool" }, [1, "id"], async (ctx, a) => { if (!ctx.flags.yes) throw new CliError("this deletes the extension's folder; add --yes to confirm", EXIT.REFUSED); ctx.result(await a.request("DELETE", "/v1/extensions", { query: { id: ctx.args[0] } }), "removed"); }),
  cmd("app ext call", "app ext call <extension> <route> [json | @file | -]", "Вызвать маршрут расширения (список: app routes).", "Call a route of an extension (see: app routes).", A, [2, "extension and route"], async (ctx, a) => {
    const r = await a.request("POST", `/v1/x/${encodeURIComponent(ctx.args[0])}/${encodeURIComponent(ctx.args[1])}`, { body: (await bodyOf(ctx, ctx.args[2])) || {}, timeout: 300000 }); ctx.result(r, json(r), true);
  }),

  cmd("osint", "osint <сайт|IP|email|@ник|+телефон|кошелёк> [--visit] [--audit --permission <домен>] [--save-note <папка> | --save-board <доска> | --new-board <папка>]",
    "Проверка через расширение OSINT в запущенном приложении.\n  --visit  зайти на сам сайт (заголовки, сертификат, robots.txt)\n  --audit --permission example.com  аудит; только свой сайт или с разрешения владельца, домен повторяется явно\n  --only dns,tls  только эти разделы (список: osint --checks)\n  --save-note OSINT/сайты · --save-board Доски/цели.board · --new-board OSINT",
    "Look something up with the OSINT extension of the running app.\n  --visit  open the site itself (headers, certificate, robots.txt)\n  --audit --permission example.com  audit; your own site or with the owner's permission, the domain repeated on purpose\n  --only dns,tls  these sections only (list: osint --checks)\n  --save-note folder · --save-board file.board · --new-board folder",
    { ...A, visit: "bool", audit: "bool", permission: "str", only: "str", checks: "bool", "save-note": "str", "save-board": "str", "new-board": "str" }, null, async (ctx, a) => {
      const call = async (route, body) => {
        try { return await a.request("POST", "/v1/x/basalt-osint/" + route, { body, timeout: 300000 }); } catch (e) { if (e.code === EXIT.NOT_FOUND) throw new CliError("расширение OSINT не установлено или выключено / the OSINT extension is not installed or not enabled", EXIT.NOT_FOUND); throw e; }
      };
      if (ctx.flags.checks) { const r = await call("checks", {}); return ctx.result(r, table(r.map((c) => [c.kind, c.id, c.group, c.title]), ["kind", "id", "group", "title"]), true); }
      ctx.need(1, "what to look up");
      const f = ctx.flags, body = { query: ctx.args.join(" "), visit: !!f.visit, audit: !!f.audit, permission: f.permission, only: f.only ? f.only.split(",") : undefined };
      if (f["save-note"] !== undefined) body.save = { to: "note", folder: f["save-note"] };
      else if (f["save-board"]) body.save = { to: "board", target: f["save-board"] };
      else if (f["new-board"] !== undefined) body.save = { to: "board", folder: f["new-board"] };
      const r = await call("search", body);
      const text = r.sections.map((s) => `\n## ${s.title}  (${s.source})\n` + (s.error ? "  не получено: " + s.error : s.rows.length ? s.rows.map((x) => `  ${x.level ? "[" + x.level + "] " : ""}${x.name}: ${x.value}`).join("\n") : "  ничего не найдено")).join("\n");
      // answers of other services are printed as they came: take out what a terminal would obey
      ctx.result(r, (`${r.query}  (${r.kind})` + text + (r.saved ? "\n\nсохранено: " + r.saved : "")).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " "), true);
    }),
]);

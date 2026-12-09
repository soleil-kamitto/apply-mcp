import test from "node:test";
import assert from "node:assert/strict";
import worker, { rpc, callTool } from "../src/worker.js";
import { saveOpportunity } from "../src/opportunity.js";
import { reminderDate, taskDue } from "../src/dates.js";

const SECRET = "x".repeat(32);
const env = {
  URL_SECRET: SECRET,
  GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s",
  REFRESH_TOKEN_ALICE: "r1", REFRESH_TOKEN_BOB: "r2",
  CONFIG: JSON.stringify({ applyCalendarId: "cal", taskListId: "@default", accounts: ["Alice", "Bob"], reminderDaysBefore: 1 }),
};
const cfg = JSON.parse(env.CONFIG);
const NOW = new Date("2026-12-05T20:00:00Z"); // sábado 5 dic, 15:00 en Lima

function fakeApi(over = {}) {
  const calls = [];
  return {
    calls,
    hasToken: (_e, a) => !(over.noToken ?? []).includes(a),
    findOpportunityEvent: async () => over.event ?? null,
    eventLoadByDate: async () => over.load ?? {},
    patchEvent: async (_e, x) => { calls.push(["patchEvent", x]); return {}; },
    updateTask: async (_e, x) => { calls.push(["updateTask", x]); return {}; },
    createAllDayEvent: async (_e, x) => { calls.push(["event", x]); return { id: "e1", title: x.title, date: x.date }; },
    findTaskByTitle: async (_e, a) => (over.found ?? []).includes(a) ? { id: "old", status: "needsAction", notes: "Fecha límite real: 2026-12-15", due: "2026-12-14" } : null,
    createTask: async (_e, x) => { if ((over.fail ?? []).includes(x.account)) throw new Error("boom"); calls.push(["task", x]); return { id: "t-" + x.account, title: x.title, due: x.date }; },
    listTasks: async () => [], completeTask: async () => ({}), deleteTask: async () => ({}),
  };
}

test("fechas: un día antes y due a medianoche UTC", () => {
  assert.equal(reminderDate("2026-12-15", 1), "2026-12-14");
  assert.equal(reminderDate("2026-03-01", 1), "2026-02-28");
  assert.equal(taskDue("2026-12-14"), "2026-12-14T00:00:00.000Z");
});

test("save: crea evento y una tarea por cuenta, el domingo si el cierre está lejos", async () => {
  const api = fakeApi();
  const r = await saveOpportunity(env, cfg, { name: "X", deadline: "2026-12-15" }, api, NOW);
  assert.equal(r.event.date, "2026-12-06");
  assert.deepEqual(r.tasks.map((t) => [t.account, t.status, t.due]), [["Alice", "creada", "2026-12-06"], ["Bob", "creada", "2026-12-06"]]);
  assert.equal(r.tasks[0].title, "Alice: ya postuló a X");
});

test("save: no duplica", async () => {
  const api = fakeApi({ event: { id: "e0", title: "Deadline: X", date: "2026-12-14", description: "Fecha límite real: 2026-12-15" }, found: ["Alice", "Bob"] });
  const r = await saveOpportunity(env, cfg, { name: "X", deadline: "2026-12-15" }, api, NOW);
  assert.equal(r.event.status, "ya existía");
  assert.ok(r.tasks.every((t) => t.status === "ya existía"));
  assert.equal(api.calls.length, 0);
});

test("save: falta autorizar a Bob y sigue con Alice; un error no frena a la otra", async () => {
  const a = await saveOpportunity(env, cfg, { name: "X", deadline: "2026-12-15" }, fakeApi({ noToken: ["Bob"] }), NOW);
  assert.equal(a.tasks[0].status, "creada"); assert.equal(a.tasks[1].status, "pendiente");
  const b = await saveOpportunity(env, cfg, { name: "X", deadline: "2026-12-15" }, fakeApi({ fail: ["Alice"] }), NOW);
  assert.equal(b.tasks[0].status, "error"); assert.equal(b.tasks[1].status, "creada");
});

test("rpc: initialize, tools/list y tools/call", async () => {
  const i = await rpc(env, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(i.result.protocolVersion, "2025-06-18");
  const l = await rpc(env, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.ok(l.result.tools.some((t) => t.name === "save_opportunity"));
  const c = await rpc(env, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "save_opportunity", arguments: { deadline: "mal" } } }, fakeApi());
  assert.equal(c.result.isError, true);
  assert.equal(await rpc(env, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("cuenta desconocida se rechaza", async () => {
  await assert.rejects(callTool(env, "list_tasks", { account: "Otro" }, fakeApi()), /Cuenta desconocida/);
});

test("http: ruta secreta, método y cuerpo", async () => {
  const post = (path, body) => worker.fetch(new Request("https://w.dev" + path, { method: "POST", body: JSON.stringify(body) }), env);
  assert.equal((await post("/mcp/wrong", {})).status, 404);
  assert.equal((await post("/otra/" + SECRET, {})).status, 404);
  assert.equal((await worker.fetch(new Request("https://w.dev/mcp/" + SECRET), env)).status, 405);
  const ok = await post("/mcp/" + SECRET, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(ok.status, 200);
  assert.ok((await ok.json()).result.tools.length >= 6);
  assert.equal((await post("/mcp/" + SECRET, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await worker.fetch(new Request("https://w.dev/mcp/" + SECRET, { method: "POST", body: "{" }), env)).status, 400);
  assert.equal((await worker.fetch(new Request("https://w.dev/mcp/corto", { method: "POST", body: "{}" }), { ...env, URL_SECRET: "corto" })).status, 404);
});

test("save: si el domingo ya tiene 4, va al sábado", async () => {
  const api = fakeApi({ load: { "2026-12-06": 4 } });
  const r = await saveOpportunity(env, cfg, { name: "X", deadline: "2027-01-20" }, api, NOW); // sábado 5 dic
  assert.equal(r.scheduledDate, "2026-12-05"); // la semana empieza hoy: el único día disponible antes del domingo es hoy
  assert.equal(r.event.date, "2026-12-05");
});

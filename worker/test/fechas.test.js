import test from "node:test";
import assert from "node:assert/strict";
import { scheduleDate, todayLima, todayIn } from "../src/dates.js";
import { parseDeadline } from "../src/notes.js";
import { saveOpportunity } from "../src/opportunity.js";
import { rolloverPending } from "../src/rollover.js";

const cfg = { applyCalendarId: "cal", taskListId: "@default", accounts: ["Alice", "Bob"] };
const env = { REFRESH_TOKEN_ALICE: "a", REFRESH_TOKEN_BOB: "b" };
const at = (iso) => new Date(`${iso}T17:00:00Z`); // mediodía en Lima

// 2026-12-05 sábado, 2026-12-06 domingo, 2026-12-07 lunes
test("hoy en Lima: a las 11 p. m. del domingo sigue siendo domingo", () => {
  assert.equal(todayLima(new Date("2026-12-07T04:00:00Z")), "2026-12-06");
  assert.equal(todayLima(new Date("2026-12-07T05:00:00Z")), "2026-12-07");
});

test("hoy es sábado y el cierre es en un mes: va el domingo", () => {
  assert.equal(scheduleDate("2027-01-05", "2026-12-05"), "2026-12-06");
  assert.equal(scheduleDate("2027-01-20", "2026-12-05"), "2026-12-06");
});
test("el cierre es hoy: va hoy", () => assert.equal(scheduleDate("2026-12-05", "2026-12-05"), "2026-12-05"));
test("el cierre es mañana: va hoy", () => assert.equal(scheduleDate("2026-12-06", "2026-12-05"), "2026-12-05"));
test("el cierre cae antes del próximo domingo: un día antes del cierre", () => {
  assert.equal(scheduleDate("2026-12-10", "2026-12-07"), "2026-12-09"); // lunes, cierre jueves
});
test("hoy es domingo: S es hoy, y con el cierre ya pasado usa hoy", () => {
  assert.equal(scheduleDate("2027-02-01", "2026-12-06"), "2026-12-06");
  assert.equal(scheduleDate("2026-12-01", "2026-12-06"), "2026-12-06");
  assert.equal(scheduleDate("2026-12-01", "2026-12-06", { strictNext: true }), "2026-12-06");
});
test("nunca devuelve una fecha pasada", () => {
  for (const d of ["2020-01-01", "2026-12-04", "2026-12-05", "2026-12-06"]) assert.ok(scheduleDate(d, "2026-12-05") >= "2026-12-05");
});

function memoryApi(seed = {}) {
  const st = { tasks: seed.tasks ?? { Alice: [], Bob: [] }, events: seed.events ?? [], n: 0, log: [] };
  return {
    st,
    hasToken: () => true,
    listTasks: async (_e, a) => st.tasks[a].map((t) => ({ ...t })),
    findTaskByTitle: async (_e, a, title) => st.tasks[a].find((t) => t.title === title) ?? null,
    createTask: async (_e, x) => { const t = { id: `t${++st.n}`, title: x.title, due: x.date, notes: x.notes, status: "needsAction" }; st.tasks[x.account].push(t); st.log.push("createTask"); return t; },
    updateTask: async (_e, x) => { const t = st.tasks[x.account].find((k) => k.id === x.id); if (x.date) t.due = x.date; if (x.notes !== undefined) t.notes = x.notes; st.log.push("updateTask"); return t; },
    findOpportunityEvent: async (_e, _a, _c, title) => st.events.find((e) => e.title === title) ?? null,
    createAllDayEvent: async (_e, x) => { const e = { id: `e${++st.n}`, title: x.title, date: x.date, description: x.description }; st.events.push(e); st.log.push("createEvent"); return e; },
    patchEvent: async (_e, x) => { const e = st.events.find((k) => k.id === x.id); if (x.date) e.date = x.date; if (x.description !== undefined) e.description = x.description; st.log.push("patchEvent"); return e; },
  };
}

test("save: guarda la línea Fecha límite real y el enlace en tareas y evento, con descripción corta", async () => {
  const api = memoryApi();
  const r = await saveOpportunity(env, cfg, { name: "Beca X", deadline: "2027-01-20", url: "https://x.org", details: "Notas largas", requirements: "Ser mayor de 18", deliverables: "CV y carta" }, api, at("2026-12-05"));
  assert.equal(r.event.date, "2026-12-06");
  const ev = api.st.events[0];
  assert.equal(parseDeadline(ev.description), "2027-01-20");
  assert.match(ev.description, /Enlace: https:\/\/x\.org/);
  assert.match(ev.description, /REQUISITOS\nSer mayor de 18/);
  assert.match(ev.description, /QUÉ PRESENTAR\nCV y carta/);
  assert.doesNotMatch(ev.description, /Notas largas/);
  for (const a of ["Alice", "Bob"]) {
    const t = api.st.tasks[a][0];
    assert.equal(t.due, "2026-12-06");
    assert.equal(parseDeadline(t.notes), "2027-01-20");
    assert.match(t.notes, /https:\/\/x\.org/);
    assert.match(t.notes, /Notas largas/);
  }
});

test("save: llamarlo otro día no duplica nada", async () => {
  const api = memoryApi();
  const input = { name: "Beca X", deadline: "2027-01-20" };
  await saveOpportunity(env, cfg, input, api, at("2026-12-05"));
  const r = await saveOpportunity(env, cfg, input, api, at("2026-12-09"));
  assert.equal(r.event.status, "ya existía");
  assert.ok(r.tasks.every((t) => t.status === "ya existía"));
  assert.equal(api.st.events.length, 1);
  assert.equal(api.st.tasks.Alice.length, 1);
});

test("save: si el cierre ya pasó avisa y usa hoy", async () => {
  const api = memoryApi();
  const r = await saveOpportunity(env, cfg, { name: "Vieja", deadline: "2026-12-01" }, api, at("2026-12-06"));
  assert.equal(r.scheduledDate, "2026-12-06");
  assert.match(r.warning, /ya pasó/);
});

async function seeded(deadline, today, { aliceDone = false, bobDone = false } = {}) {
  const api = memoryApi();
  await saveOpportunity(env, cfg, { name: "Beca X", deadline, url: "https://x.org" }, api, at(today));
  if (aliceDone) api.st.tasks.Alice[0].status = "completed";
  if (bobDone) api.st.tasks.Bob[0].status = "completed";
  api.st.log.length = 0;
  return api;
}

test("rollover: domingo 11 p. m. mueve tareas y evento al domingo siguiente", async () => {
  const api = await seeded("2027-01-20", "2026-12-05"); // quedan en 2026-12-06
  const r = await rolloverPending(env, cfg, api, new Date("2026-12-07T04:30:00Z")); // domingo 11:30 p. m. Lima
  assert.deepEqual(r.moved.map((m) => [m.account, m.from, m.to]), [["Alice", "2026-12-06", "2026-12-13"], ["Bob", "2026-12-06", "2026-12-13"]]);
  assert.equal(api.st.events[0].date, "2026-12-13");
  assert.equal(api.st.tasks.Alice.length, 1);
  assert.equal(api.st.events.length, 1);
});

test("rollover: si el cierre cae antes del próximo domingo, va un día antes", async () => {
  const api = await seeded("2026-12-10", "2026-12-05"); // quedan en 2026-12-06
  const r = await rolloverPending(env, cfg, api, new Date("2026-12-07T04:30:00Z"));
  assert.equal(r.moved[0].to, "2026-12-09");
  assert.equal(api.st.events[0].date, "2026-12-09");
});

test("rollover: se mueve una sola vez, correrlo de nuevo no cambia nada", async () => {
  const api = await seeded("2027-01-20", "2026-12-05");
  const now = new Date("2026-12-07T04:30:00Z");
  await rolloverPending(env, cfg, api, now);
  api.st.log.length = 0;
  const r2 = await rolloverPending(env, cfg, api, now);
  assert.equal(r2.moved.length, 0);
  assert.deepEqual(api.st.log, []);
});

test("rollover: con una sola tarea pendiente mueve esa y el evento", async () => {
  const api = await seeded("2027-01-20", "2026-12-05", { aliceDone: true });
  const r = await rolloverPending(env, cfg, api, new Date("2026-12-07T04:30:00Z"));
  assert.deepEqual(r.moved.map((m) => m.account), ["Bob"]);
  assert.equal(api.st.tasks.Alice[0].due, "2026-12-06");
  assert.equal(api.st.events[0].date, "2026-12-13");
});

test("rollover: si ambas están completas no toca nada y lo reporta", async () => {
  const api = await seeded("2027-01-20", "2026-12-05", { aliceDone: true, bobDone: true });
  const r = await rolloverPending(env, cfg, api, new Date("2026-12-07T04:30:00Z"));
  assert.deepEqual(r.completadas.map((c) => c.name), ["Beca X"]);
  assert.equal(r.moved.length, 0);
  assert.deepEqual(api.st.log, []);
  assert.equal(api.st.events[0].date, "2026-12-06");
});

test("rollover: hoy es domingo y el cierre ya pasó, la reporta como vencida sin moverla", async () => {
  const api = await seeded("2026-12-08", "2026-12-05"); // quedan en 2026-12-06
  const r = await rolloverPending(env, cfg, api, at("2026-12-13"));
  assert.equal(r.vencidas.length, 1);
  assert.equal(r.vencidas[0].deadline, "2026-12-08");
  assert.equal(r.moved.length, 0);
  assert.deepEqual(api.st.log, []);
});

test("rollover: ignora tareas sin la línea Fecha límite real y las que aún no llegan a su fecha", async () => {
  const api = memoryApi({ tasks: { Alice: [{ id: "z", title: "Alice: ya postuló a Vieja", due: "2026-12-01", notes: "https://a.org", status: "needsAction" }], Bob: [] } });
  const r = await rolloverPending(env, cfg, api, at("2026-12-06"));
  assert.equal(r.moved.length + r.vencidas.length, 0);
  const api2 = await seeded("2027-01-20", "2026-12-05");
  const r2 = await rolloverPending(env, cfg, api2, at("2026-12-05")); // las tareas están en el 6, aún no
  assert.equal(r2.moved.length, 0);
});

test("rollover: dry_run no cambia nada", async () => {
  const api = await seeded("2027-01-20", "2026-12-05");
  const r = await rolloverPending(env, cfg, api, new Date("2026-12-07T04:30:00Z"), { dryRun: true });
  assert.equal(r.moved.length, 2);
  assert.deepEqual(api.st.log, []);
  assert.equal(api.st.tasks.Alice[0].due, "2026-12-06");
});

test("zona horaria configurable: el mismo instante cae en otro día según la zona", () => {
  const instante = new Date("2026-12-07T03:00:00Z");
  assert.equal(todayIn("America/Lima", instante), "2026-12-06");
  assert.equal(todayIn("Europe/Madrid", instante), "2026-12-07");
  assert.equal(todayIn(undefined, instante), "2026-12-06");
});

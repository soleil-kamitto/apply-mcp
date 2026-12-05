import test from "node:test";
import assert from "node:assert/strict";
import { createTask, findAllDayEvent, createAllDayEvent, secretName } from "../src/google.js";

const env = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "sec", REFRESH_TOKEN_ALICE: "rt" };

test("renueva el token y crea la tarea de todo el día", async () => {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push([String(url), init]);
    if (String(url).includes("oauth2")) return Response.json({ access_token: "at", expires_in: 3600 });
    return Response.json({ id: "t1", title: "T", due: "2026-12-14T00:00:00.000Z" });
  };
  const t = await createTask(env, { account: "Alice", title: "T", date: "2026-12-14" });
  assert.deepEqual(t, { id: "t1", title: "T", due: "2026-12-14" });
  const call = seen.find(([u]) => u.includes("/tasks"));
  assert.equal(call[1].headers.Authorization, "Bearer at");
  assert.equal(JSON.parse(call[1].body).due, "2026-12-14T00:00:00.000Z");
  assert.match(String(seen[0][1].body), /grant_type=refresh_token/);
});

test("evento de todo el día: fin al día siguiente y búsqueda exacta", async () => {
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("oauth2")) return Response.json({ access_token: "at2", expires_in: 3600 });
    if (init.method === "POST") { bodies.push(JSON.parse(init.body)); return Response.json({ id: "e", summary: "S", start: { date: "2026-12-14" } }); }
    return Response.json({ items: [{ id: "x", summary: "otro", start: { date: "2026-12-14" } }, { id: "y", summary: "S", start: { date: "2026-12-14" } }] });
  };
  assert.equal((await findAllDayEvent(env, "Alice", "cal", "S", "2026-12-14")).id, "y");
  await createAllDayEvent(env, { account: "Alice", calendarId: "cal", title: "S", date: "2026-12-31" });
  assert.deepEqual(bodies[0].end, { date: "2027-01-01" });
});

test("permiso vencido da un mensaje claro", async () => {
  globalThis.fetch = async () => Response.json({ error: "invalid_grant" }, { status: 400 });
  await assert.rejects(createTask({ ...env, REFRESH_TOKEN_BOB: "x" }, { account: "Bob", title: "T", date: "2026-12-14" }), /autorizar de nuevo/);
});

test("nombre del secreto por cuenta", () => assert.equal(secretName("Bob"), "REFRESH_TOKEN_BOB"));

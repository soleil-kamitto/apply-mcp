import { addDays, assertDate, taskDue } from "./dates.js";
import { parseDeadline } from "./notes.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const TASKS = "https://tasks.googleapis.com/tasks/v1";
const CAL = "https://www.googleapis.com/calendar/v3";

const cache = new Map(); // cuenta -> { token, exp }

export function secretName(account) {
  return `REFRESH_TOKEN_${account.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export function hasToken(env, account) {
  return Boolean(env[secretName(account)]);
}

async function accessToken(env, account) {
  const hit = cache.get(account);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const refresh = env[secretName(account)];
  if (!refresh) throw new Error(`La cuenta "${account}" no está autorizada.`);
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const why = data.error === "invalid_grant" ? "El permiso venció o fue retirado. Hay que autorizar de nuevo." : data.error_description ?? data.error ?? res.status;
    throw new Error(`No se pudo renovar el acceso de "${account}". ${why}`);
  }
  cache.set(account, { token: data.access_token, exp: Date.now() + (data.expires_in ?? 3600) * 1000 });
  return data.access_token;
}

async function api(env, account, method, url, body, tries = 4) {
  let delay = 400;
  for (let i = 0; ; i++) {
    const token = await accessToken(env, account);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return res.status === 204 ? null : res.json();
    if ((res.status === 429 || res.status >= 500) && i < tries - 1) {
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
      continue;
    }
    if (res.status === 401) cache.delete(account);
    const text = await res.text();
    throw new Error(`Google respondió ${res.status}: ${text.slice(0, 300)}`);
  }
}

const q = (o) => new URLSearchParams(o).toString();

export async function listTasks(env, account, list = "@default", showCompleted = false) {
  const out = [];
  let pageToken;
  do {
    const data = await api(env, account, "GET", `${TASKS}/lists/${encodeURIComponent(list)}/tasks?${q({ showCompleted, showHidden: showCompleted, maxResults: 100, ...(pageToken ? { pageToken } : {}) })}`);
    for (const t of data.items ?? []) out.push({ id: t.id, title: t.title, due: t.due?.slice(0, 10) ?? null, status: t.status, notes: t.notes ?? null });
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

export async function findTask(env, account, title, date, list = "@default") {
  return (await listTasks(env, account, list, true)).find((t) => t.title === title && t.due === date) ?? null;
}

export async function createTask(env, { account, title, date, notes, list = "@default" }) {
  const t = await api(env, account, "POST", `${TASKS}/lists/${encodeURIComponent(list)}/tasks`, { title, notes, due: taskDue(date) });
  return { id: t.id, title: t.title, due: t.due?.slice(0, 10) ?? null };
}

export async function completeTask(env, account, id, list = "@default") {
  const t = await api(env, account, "PATCH", `${TASKS}/lists/${encodeURIComponent(list)}/tasks/${encodeURIComponent(id)}`, { status: "completed" });
  return { id: t.id, status: t.status };
}

export async function deleteTask(env, account, id, list = "@default") {
  await api(env, account, "DELETE", `${TASKS}/lists/${encodeURIComponent(list)}/tasks/${encodeURIComponent(id)}`);
  return { id, deleted: true };
}

export async function findAllDayEvent(env, account, calendarId, title, date) {
  const data = await api(env, account, "GET", `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${q({ timeMin: `${date}T00:00:00Z`, timeMax: `${addDays(date, 1)}T00:00:00Z`, singleEvents: true, maxResults: 100 })}`);
  const hit = (data.items ?? []).find((e) => e.summary === title && e.start?.date === date);
  return hit ? { id: hit.id, title: hit.summary, date: hit.start.date } : null;
}

export async function createAllDayEvent(env, { account, calendarId, title, date, description }) {
  assertDate(date);
  const e = await api(env, account, "POST", `${CAL}/calendars/${encodeURIComponent(calendarId)}/events`, {
    summary: title, description, start: { date }, end: { date: addDays(date, 1) },
  });
  return { id: e.id, title: e.summary, date: e.start?.date };
}

/** Busca la tarea por título. Si trae la línea "Fecha límite real", esa fecha debe coincidir. */
export async function findTaskByTitle(env, account, title, deadline, list = "@default") {
  const all = await listTasks(env, account, list, true);
  return all.find((t) => {
    if (t.title !== title) return false;
    const d = parseDeadline(t.notes);
    return !d || d === deadline;
  }) ?? null;
}

export async function updateTask(env, { account, id, date, notes, list = "@default" }) {
  const body = {};
  if (date) body.due = taskDue(date);
  if (notes !== undefined) body.notes = notes;
  const t = await api(env, account, "PATCH", `${TASKS}/lists/${encodeURIComponent(list)}/tasks/${encodeURIComponent(id)}`, body);
  return { id: t.id, due: t.due?.slice(0, 10) ?? null };
}

/** Busca el evento de la oportunidad por título, sin importar en qué día esté ahora. */
export async function findOpportunityEvent(env, account, calendarId, title, deadline, fromDate) {
  const data = await api(env, account, "GET", `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${q({ q: title, timeMin: `${fromDate}T00:00:00Z`, timeMax: `${addDays(deadline, 2)}T00:00:00Z`, singleEvents: true, maxResults: 100 })}`);
  const hit = (data.items ?? []).find((e) => {
    if (e.summary !== title || !e.start?.date) return false;
    const d = parseDeadline(e.description);
    return !d || d === deadline;
  });
  return hit ? { id: hit.id, title: hit.summary, date: hit.start.date, description: hit.description ?? "" } : null;
}

export async function patchEvent(env, { account, calendarId, id, date, description }) {
  const body = {};
  if (date) { assertDate(date); body.start = { date }; body.end = { date: addDays(date, 1) }; }
  if (description !== undefined) body.description = description;
  const e = await api(env, account, "PATCH", `${CAL}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`, body);
  return { id: e.id, date: e.start?.date };
}

/**
 * Cuenta cuántos eventos hay por día en un calendario entre dos fechas (ambas incluidas).
 * Sirve para no saturar un mismo día. Devuelve { "AAAA-MM-DD": cantidad }.
 */
export async function eventLoadByDate(env, account, calendarId, fromDate, toDate) {
  const load = {};
  let pageToken;
  do {
    const data = await api(env, account, "GET", `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${q({ timeMin: `${fromDate}T00:00:00Z`, timeMax: `${addDays(toDate, 1)}T00:00:00Z`, singleEvents: true, maxResults: 250, ...(pageToken ? { pageToken } : {}) })}`);
    for (const e of data.items ?? []) {
      if (e.status === "cancelled") continue;
      const day = e.start?.date ?? e.start?.dateTime?.slice(0, 10);
      if (day) load[day] = (load[day] ?? 0) + 1;
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return load;
}

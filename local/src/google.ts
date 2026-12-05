import { google, tasks_v1, calendar_v3 } from "googleapis";
import { getAuthClient } from "./auth.js";
import { addDays, assertDate, taskDue } from "./dates.js";

export function tasksApi(account: string): tasks_v1.Tasks {
  return google.tasks({ version: "v1", auth: getAuthClient(account) });
}

export function calendarApi(account: string): calendar_v3.Calendar {
  return google.calendar({ version: "v3", auth: getAuthClient(account) });
}

/** Reintenta con espera creciente ante 429 y 5xx. */
export async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let delay = 500;
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e: any) {
      const status = e?.code ?? e?.response?.status;
      const retriable = status === 429 || (typeof status === "number" && status >= 500);
      if (!retriable || i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

export interface TaskInput {
  account: string;
  title: string;
  date: string;
  notes?: string;
  taskListId?: string;
}

export async function listTaskLists(account: string) {
  const res = await withRetry(() => tasksApi(account).tasklists.list({ maxResults: 100 }));
  return (res.data.items ?? []).map((l) => ({ id: l.id, title: l.title }));
}

export async function listTasks(
  account: string,
  taskListId = "@default",
  showCompleted = false,
) {
  const res = await withRetry(() =>
    tasksApi(account).tasks.list({
      tasklist: taskListId,
      showCompleted,
      showHidden: showCompleted,
      maxResults: 100,
    }),
  );
  return (res.data.items ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    due: t.due?.slice(0, 10) ?? null,
    status: t.status,
    notes: t.notes ?? null,
  }));
}

export async function findTask(
  account: string,
  title: string,
  date: string,
  taskListId = "@default",
) {
  const all = await listTasks(account, taskListId, true);
  return all.find((t) => t.title === title && t.due === date) ?? null;
}

export async function createTask(input: TaskInput) {
  assertDate(input.date);
  const res = await withRetry(() =>
    tasksApi(input.account).tasks.insert({
      tasklist: input.taskListId ?? "@default",
      requestBody: {
        title: input.title,
        notes: input.notes,
        due: taskDue(input.date),
      },
    }),
  );
  return { id: res.data.id, title: res.data.title, due: res.data.due?.slice(0, 10) ?? null };
}

export async function completeTask(account: string, taskId: string, taskListId = "@default") {
  const res = await withRetry(() =>
    tasksApi(account).tasks.patch({
      tasklist: taskListId,
      task: taskId,
      requestBody: { status: "completed" },
    }),
  );
  return { id: res.data.id, status: res.data.status };
}

export async function deleteTask(account: string, taskId: string, taskListId = "@default") {
  await withRetry(() => tasksApi(account).tasks.delete({ tasklist: taskListId, task: taskId }));
  return { id: taskId, deleted: true };
}

export interface EventInput {
  account: string;
  calendarId: string;
  title: string;
  date: string;
  description?: string;
}

export async function findAllDayEvent(
  account: string,
  calendarId: string,
  title: string,
  date: string,
) {
  const res = await withRetry(() =>
    calendarApi(account).events.list({
      calendarId,
      timeMin: `${date}T00:00:00Z`,
      timeMax: `${addDays(date, 1)}T00:00:00Z`,
      singleEvents: true,
      maxResults: 100,
    }),
  );
  const hit = (res.data.items ?? []).find((e) => e.summary === title && e.start?.date === date);
  return hit ? { id: hit.id, title: hit.summary, date: hit.start?.date } : null;
}

export async function createAllDayEvent(input: EventInput) {
  assertDate(input.date);
  const res = await withRetry(() =>
    calendarApi(input.account).events.insert({
      calendarId: input.calendarId,
      requestBody: {
        summary: input.title,
        description: input.description,
        start: { date: input.date },
        end: { date: addDays(input.date, 1) },
      },
    }),
  );
  return { id: res.data.id, title: res.data.summary, date: res.data.start?.date };
}

import { assertDate, reminderDate } from "./dates.js";
import * as g from "./google.js";

/** Evento en APPLY un día antes del plazo + una tarea por cuenta. No duplica. */
export async function saveOpportunity(env, cfg, input, api = g) {
  assertDate(input.deadline);
  const day = reminderDate(input.deadline, cfg.reminderDaysBefore ?? 1);
  const accounts = cfg.accounts;
  const main = accounts[0];
  const out = { reminderDate: day, realDeadline: input.deadline };

  const eventTitle = `Deadline: ${input.name}`;
  const existing = await api.findAllDayEvent(env, main, cfg.applyCalendarId, eventTitle, day);
  if (existing) {
    out.event = { ...existing, status: "ya existía" };
  } else {
    const description = [`Recordatorio ${cfg.reminderDaysBefore ?? 1} día antes de la fecha límite real, que es el ${input.deadline}.`, input.details, input.url].filter(Boolean).join("\n");
    const created = await api.createAllDayEvent(env, { account: main, calendarId: cfg.applyCalendarId, title: eventTitle, date: day, description });
    out.event = { ...created, status: "creado" };
  }

  out.tasks = [];
  for (const acc of accounts) {
    const title = `${acc}: ya postuló a ${input.name}`;
    if (!api.hasToken(env, acc)) {
      out.tasks.push({ account: acc, status: "pendiente", message: "Falta autorizar la cuenta." });
      continue;
    }
    try {
      const found = await api.findTask(env, acc, title, day, cfg.taskListId ?? "@default");
      if (found) { out.tasks.push({ account: acc, id: found.id, title, status: "ya existía" }); continue; }
      const created = await api.createTask(env, { account: acc, title, date: day, notes: input.url, list: cfg.taskListId ?? "@default" });
      out.tasks.push({ account: acc, ...created, status: "creada" });
    } catch (e) {
      out.tasks.push({ account: acc, status: "error", message: String(e?.message ?? e) });
    }
  }
  return out;
}

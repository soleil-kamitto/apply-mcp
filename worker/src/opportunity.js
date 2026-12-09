import { addDays, assertDate, scheduleDateBalanced, targetSunday, todayIn } from "./dates.js";
import { eventDescription, parseDeadline, taskNotes } from "./notes.js";
import * as g from "./google.js";

const RECENT_DAYS = 60;

/**
 * Evento en APPLY y una tarea por cuenta. La fecha es el menor entre el domingo más próximo y un día antes
 * del cierre, nunca antes de hoy. Si el domingo ya tiene 4 oportunidades, se reparte hacia atrás (sábado, viernes,
 * jueves...) por los días de esa semana. No duplica, aunque se llame otro día.
 */
export async function saveOpportunity(env, cfg, input, api = g, now = new Date()) {
  assertDate(input.deadline);
  const today = todayIn(cfg.timezone, now);
  const list = cfg.taskListId ?? "@default";
  const accounts = cfg.accounts;
  const main = accounts[0];
  const load = await api.eventLoadByDate(env, main, cfg.applyCalendarId, today, targetSunday(today));
  const day = scheduleDateBalanced(input.deadline, today, load);
  const out = { today, scheduledDate: day, realDeadline: input.deadline };
  if (input.deadline < today) out.warning = "La fecha límite real ya pasó. Se usó la fecha de hoy.";

  const eventTitle = `Deadline: ${input.name}`;
  const description = eventDescription(input);
  const existing = await api.findOpportunityEvent(env, main, cfg.applyCalendarId, eventTitle, input.deadline, addDays(today, -RECENT_DAYS));
  if (existing) {
    if (!parseDeadline(existing.description)) await api.patchEvent(env, { account: main, calendarId: cfg.applyCalendarId, id: existing.id, description });
    out.event = { id: existing.id, title: existing.title, date: existing.date, status: "ya existía" };
  } else {
    const created = await api.createAllDayEvent(env, { account: main, calendarId: cfg.applyCalendarId, title: eventTitle, date: day, description });
    out.event = { ...created, status: "creado" };
  }

  const notes = taskNotes(input);
  out.tasks = [];
  for (const acc of accounts) {
    const title = `${acc}: ya postuló a ${input.name}`;
    if (!api.hasToken(env, acc)) {
      out.tasks.push({ account: acc, status: "pendiente", message: "Falta autorizar la cuenta." });
      continue;
    }
    try {
      const found = await api.findTaskByTitle(env, acc, title, input.deadline, list);
      if (found) {
        if (found.status !== "completed" && !parseDeadline(found.notes)) await api.updateTask(env, { account: acc, id: found.id, notes, list });
        out.tasks.push({ account: acc, id: found.id, title, due: found.due, status: "ya existía" });
        continue;
      }
      const created = await api.createTask(env, { account: acc, title, date: day, notes, list });
      out.tasks.push({ account: acc, ...created, status: "creada" });
    } catch (e) {
      out.tasks.push({ account: acc, status: "error", message: String(e?.message ?? e) });
    }
  }
  return out;
}

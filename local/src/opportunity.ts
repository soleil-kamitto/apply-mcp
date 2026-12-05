import { hasToken } from "./auth.js";
import type { Config } from "./config.js";
import { assertDate, reminderDate } from "./dates.js";
import {
  createAllDayEvent,
  createTask,
  findAllDayEvent,
  findTask,
} from "./google.js";

export interface OpportunityInput {
  name: string;
  deadline: string;
  url?: string;
  details?: string;
}

export interface Deps {
  hasToken: (account: string) => boolean;
  findEvent: typeof findAllDayEvent;
  createEvent: typeof createAllDayEvent;
  findTask: typeof findTask;
  createTask: typeof createTask;
}

export const realDeps: Deps = {
  hasToken,
  findEvent: findAllDayEvent,
  createEvent: createAllDayEvent,
  findTask,
  createTask,
};

/**
 * Guarda una oportunidad: un evento en el calendario APPLY un día antes del plazo
 * y una tarea de todo el día en la cuenta de cada persona. No duplica nada.
 */
export async function saveOpportunity(
  cfg: Config,
  input: OpportunityInput,
  deps: Deps = realDeps,
) {
  assertDate(input.deadline);
  const day = reminderDate(input.deadline, cfg.reminderDaysBefore);
  const main = cfg.accounts[0];
  if (!main) throw new Error("No hay cuentas configuradas.");

  const out: Record<string, unknown> = { reminderDate: day, realDeadline: input.deadline };

  // 1. Evento de todo el día en el calendario APPLY.
  const eventTitle = `Deadline: ${input.name}`;
  const existing = await deps.findEvent(main.name, cfg.applyCalendarId, eventTitle, day);
  if (existing) {
    out.event = { ...existing, status: "ya existía" };
  } else {
    const description = [
      `Recordatorio ${cfg.reminderDaysBefore} día antes de la fecha límite real, que es el ${input.deadline}.`,
      input.details,
      input.url,
    ]
      .filter(Boolean)
      .join("\n");
    const created = await deps.createEvent({
      account: main.name,
      calendarId: cfg.applyCalendarId,
      title: eventTitle,
      date: day,
      description,
    });
    out.event = { ...created, status: "creado" };
  }

  // 2. Una tarea por cuenta, en la lista de esa misma cuenta.
  const tasks: unknown[] = [];
  for (const acc of cfg.accounts) {
    const title = `${acc.name}: ya postuló a ${input.name}`;
    if (!deps.hasToken(acc.name)) {
      tasks.push({
        account: acc.name,
        status: "pendiente",
        message: `Falta autorizar la cuenta. Ejecuta: npx apply-mcp auth --account ${acc.name}`,
      });
      continue;
    }
    try {
      const found = await deps.findTask(acc.name, title, day, cfg.taskListId);
      if (found) {
        tasks.push({ account: acc.name, id: found.id, title, status: "ya existía" });
        continue;
      }
      const created = await deps.createTask({
        account: acc.name,
        title,
        date: day,
        notes: input.url,
        taskListId: cfg.taskListId,
      });
      tasks.push({ account: acc.name, ...created, status: "creada" });
    } catch (e: any) {
      tasks.push({ account: acc.name, status: "error", message: String(e?.message ?? e) });
    }
  }
  out.tasks = tasks;
  return out;
}

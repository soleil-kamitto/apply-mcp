import { addDays, scheduleDateBalanced, targetSunday, todayIn } from "./dates.js";
import { parseDeadline } from "./notes.js";
import * as g from "./google.js";

const RECENT_DAYS = 60;

/**
 * Mueve al próximo domingo (o un día antes del cierre, si cae antes) las tareas pendientes que ya llegaron
 * a su fecha. Si ese domingo ya tiene 4 oportunidades, reparte hacia atrás (sábado, viernes, jueves...) por los
 * días de esa semana. No toca las vencidas ni las completadas, y no duplica nada porque actualiza las mismas tareas.
 */
export async function rolloverPending(env, cfg, api = g, now = new Date(), { dryRun = false } = {}) {
  const today = todayIn(cfg.timezone, now);
  const list = cfg.taskListId ?? "@default";
  const main = cfg.accounts[0];
  const out = { today, dryRun, moved: [], events: [], vencidas: [], completadas: [], sinCambios: [], errores: [] };
  const groups = new Map();
  const load = await api.eventLoadByDate(env, main, cfg.applyCalendarId, today, targetSunday(today, { strictNext: true }));
  const bump = (d, n) => { load[d] = Math.max(0, (load[d] ?? 0) + n); };

  for (const acc of cfg.accounts) {
    if (!api.hasToken(env, acc)) { out.errores.push({ account: acc, message: "Falta autorizar la cuenta." }); continue; }
    let tasks;
    try { tasks = await api.listTasks(env, acc, list, true); }
    catch (e) { out.errores.push({ account: acc, message: String(e?.message ?? e) }); continue; }
    const prefix = `${acc}: ya postuló a `;
    for (const t of tasks) {
      const deadline = parseDeadline(t.notes);
      if (!deadline || !t.title?.startsWith(prefix)) continue;
      const name = t.title.slice(prefix.length);
      const key = `${name}\u0000${deadline}`;
      if (!groups.has(key)) groups.set(key, { name, deadline, tasks: [] });
      groups.get(key).tasks.push({ ...t, account: acc });
    }
  }

  for (const grp of groups.values()) {
    const { name, deadline } = grp;
    try {
      const pending = grp.tasks.filter((t) => t.status !== "completed");
      if (!pending.length) {
        if (deadline >= today) out.completadas.push({ name, deadline });
        continue;
      }
      const due = pending.filter((t) => t.due && t.due <= today);
      if (!due.length) continue;
      if (deadline < today) {
        out.vencidas.push({ name, deadline, tareas: due.map((t) => ({ account: t.account, id: t.id, due: t.due })) });
        continue;
      }
      const title = `Deadline: ${name}`;
      const ev = await api.findOpportunityEvent(env, main, cfg.applyCalendarId, title, deadline, addDays(today, -RECENT_DAYS));
      // El evento actual no cuenta contra su propio nuevo día, y el nuevo día cuenta para las siguientes.
      if (ev) bump(ev.date, -1);
      const to = scheduleDateBalanced(deadline, today, load, { strictNext: true });
      bump(to, 1);
      for (const t of due) {
        if (t.due === to) { out.sinCambios.push({ name, account: t.account, date: to }); continue; }
        if (!dryRun) await api.updateTask(env, { account: t.account, id: t.id, date: to, list });
        out.moved.push({ name, account: t.account, from: t.due, to });
      }
      if (!ev) out.events.push({ name, status: "no encontrado" });
      else if (ev.date === to) out.events.push({ name, date: to, status: "sin cambios" });
      else {
        if (!dryRun) await api.patchEvent(env, { account: main, calendarId: cfg.applyCalendarId, id: ev.id, date: to });
        out.events.push({ name, from: ev.date, to, status: "movido" });
      }
    } catch (e) {
      out.errores.push({ name, message: String(e?.message ?? e) });
    }
  }
  return out;
}

import { assertDate } from "./dates.js";
import * as g from "./google.js";
import { saveOpportunity } from "./opportunity.js";
import { rolloverPending } from "./rollover.js";

const PROTOCOL = "2025-03-26";
const str = (description) => ({ type: "string", description });
const acct = str("Cuenta: Alice o Bob (por defecto la primera).");

const TOOLS = [
  {
    name: "save_opportunity",
    description: "Guarda una oportunidad: crea el evento en APPLY y una tarea de todo el día para cada persona (Alice y Bob). La fecha es el menor entre el domingo más próximo y un día antes del cierre, nunca antes de hoy (hora de Lima). Si ese domingo ya tiene 4 oportunidades, se reparte hacia atrás por la semana (sábado, viernes, jueves...), sin pasar del cierre. Guarda la línea Fecha límite real. No duplica.",
    inputSchema: { type: "object", required: ["name", "deadline"], properties: { name: str("Nombre corto de la oportunidad"), deadline: str("Fecha límite real, YYYY-MM-DD"), url: str("Enlace"), details: str("Notas completas, van en las tareas"), requirements: str("Requisitos en pocas líneas, para el evento"), deliverables: str("Qué presentar en pocas líneas, para el evento") } },
  },
  {
    name: "rollover_pending",
    description: "Mueve al próximo domingo (o un día antes del cierre si cae antes) las tareas pendientes que ya llegaron a su fecha, y mueve el evento en APPLY. Si ese domingo ya tiene 4, reparte hacia atrás por la semana. No toca las vencidas ni las completadas. Pensada para correr cada domingo a las 11 p. m. hora de Lima.",
    inputSchema: { type: "object", properties: { dry_run: { type: "boolean", description: "Solo muestra lo que movería, sin cambiar nada" } } },
  },
  { name: "list_tasks", description: "Lista las tareas de una cuenta.", inputSchema: { type: "object", properties: { account: acct, show_completed: { type: "boolean" } } } },
  { name: "create_task", description: "Crea una tarea de todo el día en la lista de una cuenta.", inputSchema: { type: "object", required: ["title", "date"], properties: { account: acct, title: str("Título"), date: str("YYYY-MM-DD"), notes: str("Notas") } } },
  { name: "complete_task", description: "Marca una tarea como completada.", inputSchema: { type: "object", required: ["task_id"], properties: { account: acct, task_id: str("Id de la tarea") } } },
  { name: "delete_task", description: "Borra una tarea.", inputSchema: { type: "object", required: ["task_id"], properties: { account: acct, task_id: str("Id de la tarea") } } },
  { name: "create_calendar_event", description: "Crea un evento de todo el día en el calendario APPLY (o en otro).", inputSchema: { type: "object", required: ["title", "date"], properties: { title: str("Título"), date: str("YYYY-MM-DD"), description: str("Descripción"), calendar_id: str("Por defecto APPLY") } } },
];

export function getConfig(env) {
  const cfg = JSON.parse(env.CONFIG);
  if (!Array.isArray(cfg.accounts) || !cfg.accounts.length) throw new Error("CONFIG sin cuentas.");
  return cfg;
}

export async function callTool(env, name, a = {}, api = g, now = new Date()) {
  const cfg = getConfig(env);
  const account = a.account ?? cfg.accounts[0];
  if (!cfg.accounts.includes(account)) throw new Error(`Cuenta desconocida "${account}". Usa: ${cfg.accounts.join(", ")}.`);
  const list = cfg.taskListId ?? "@default";
  switch (name) {
    case "save_opportunity": return saveOpportunity(env, cfg, a, api, now);
    case "rollover_pending": return rolloverPending(env, cfg, api, now, { dryRun: Boolean(a.dry_run) });
    case "list_tasks": return api.listTasks(env, account, list, Boolean(a.show_completed));
    case "create_task": return api.createTask(env, { account, title: a.title, date: assertDate(a.date), notes: a.notes, list });
    case "complete_task": return api.completeTask(env, account, a.task_id, list);
    case "delete_task": return api.deleteTask(env, account, a.task_id, list);
    case "create_calendar_event":
      return api.createAllDayEvent(env, { account: cfg.accounts[0], calendarId: a.calendar_id ?? cfg.applyCalendarId, title: a.title, date: assertDate(a.date), description: a.description });
    default: throw new Error(`Herramienta desconocida: ${name}`);
  }
}

export async function rpc(env, msg, api = g) {
  const { id, method, params } = msg;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return ok({ protocolVersion: params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "apply-mcp", version: "0.2.0" } });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS });
    case "tools/call":
      try {
        const out = await callTool(env, params?.name, params?.arguments ?? {}, api);
        return ok({ content: [{ type: "text", text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        return ok({ isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] });
      }
    default:
      return id === undefined ? null : fail(-32601, `Método no soportado: ${method}`);
  }
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const secret = env.URL_SECRET;
    if (!secret || secret.length < 24 || parts[0] !== "mcp" || !safeEqual(parts[1] ?? "", secret)) {
      return new Response("Not found", { status: 404 });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    let body;
    try { body = await request.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, { status: 400 }); }
    const batch = Array.isArray(body);
    const replies = [];
    for (const m of batch ? body : [body]) {
      const r = await rpc(env, m);
      if (r) replies.push(r);
    }
    if (!replies.length) return new Response(null, { status: 202 });
    return Response.json(batch ? replies : replies[0]);
  },
};

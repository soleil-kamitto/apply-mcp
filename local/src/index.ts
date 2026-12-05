#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { authorize, authorizeManual } from "./auth.js";
import { ensureDirs, loadConfig } from "./config.js";
import { assertDate } from "./dates.js";
import {
  completeTask,
  createAllDayEvent,
  createTask,
  deleteTask,
  listTaskLists,
  listTasks,
} from "./google.js";
import { saveOpportunity } from "./opportunity.js";

const date = z.string().describe("Fecha en formato YYYY-MM-DD");
const account = z
  .string()
  .optional()
  .describe("Nombre de la cuenta configurada (por defecto la primera, por ejemplo Alice)");

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (e) {
    return fail(e);
  }
}

async function main() {
  ensureDirs();
  const args = process.argv.slice(2);

  // Subcomando: npx apply-mcp auth --account Alice
  if (args[0] === "auth") {
    const i = args.indexOf("--account");
    const name = i >= 0 ? args[i + 1] : undefined;
    if (!name) {
      console.error("Uso: apply-mcp auth --account NOMBRE");
      process.exit(1);
    }
    const email = loadConfig().accounts.find((a) => a.name === name)?.email;
    if (args.includes("--manual")) await authorizeManual(name, email);
    else await authorize(name, email);
    return;
  }

  // Subcomando: apply-mcp save --name "X" --deadline 2026-12-15 [--url U]
  if (args[0] === "save") {
    const get = (k: string) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : undefined; };
    const name = get("name");
    const deadline = get("deadline");
    if (!name || !deadline) {
      console.error('Uso: apply-mcp save --name "NOMBRE" --deadline YYYY-MM-DD [--url URL]');
      process.exit(1);
    }
    const res = await saveOpportunity(loadConfig(), { name, deadline, url: get("url") });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  const cfg = loadConfig();
  const defaultAccount = cfg.accounts[0]?.name ?? "Alice";
  const acc = (a?: string) => a ?? defaultAccount;

  const server = new McpServer({ name: "apply-mcp", version: "0.1.0" });

  server.registerTool(
    "list_task_lists",
    { description: "Lista las listas de Google Tasks de una cuenta.", inputSchema: { account } },
    ({ account: a }) => run(() => listTaskLists(acc(a))),
  );

  server.registerTool(
    "list_tasks",
    {
      description: "Lista las tareas de una lista de Google Tasks.",
      inputSchema: {
        account,
        taskListId: z.string().optional().describe("Por defecto la lista principal"),
        showCompleted: z.boolean().optional(),
      },
    },
    ({ account: a, taskListId, showCompleted }) =>
      run(() => listTasks(acc(a), taskListId ?? cfg.taskListId, showCompleted ?? false)),
  );

  server.registerTool(
    "create_task",
    {
      description:
        "Crea una tarea de Google Tasks de todo el día, sin hora, con círculo para marcar en Google Calendar.",
      inputSchema: {
        account,
        title: z.string().min(1),
        date,
        notes: z.string().optional(),
        taskListId: z.string().optional(),
      },
    },
    ({ account: a, title, date: d, notes, taskListId }) =>
      run(() =>
        createTask({
          account: acc(a),
          title,
          date: assertDate(d),
          notes,
          taskListId: taskListId ?? cfg.taskListId,
        }),
      ),
  );

  server.registerTool(
    "create_tasks_batch",
    {
      description: "Crea varias tareas de todo el día en una sola llamada.",
      inputSchema: {
        tasks: z
          .array(
            z.object({
              account: z.string().optional(),
              title: z.string().min(1),
              date,
              notes: z.string().optional(),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    ({ tasks }) =>
      run(async () => {
        const results = [];
        for (const t of tasks) {
          try {
            results.push(
              await createTask({
                account: acc(t.account),
                title: t.title,
                date: assertDate(t.date),
                notes: t.notes,
                taskListId: cfg.taskListId,
              }),
            );
          } catch (e) {
            results.push({ title: t.title, error: e instanceof Error ? e.message : String(e) });
          }
        }
        return results;
      }),
  );

  server.registerTool(
    "complete_task",
    {
      description: "Marca una tarea como completada usando su id.",
      inputSchema: { account, taskId: z.string().min(1), taskListId: z.string().optional() },
    },
    ({ account: a, taskId, taskListId }) =>
      run(() => completeTask(acc(a), taskId, taskListId ?? cfg.taskListId)),
  );

  server.registerTool(
    "delete_task",
    {
      description: "Borra una tarea. Requiere el id exacto, nunca borra por coincidencia de texto.",
      inputSchema: { account, taskId: z.string().min(1), taskListId: z.string().optional() },
    },
    ({ account: a, taskId, taskListId }) =>
      run(() => deleteTask(acc(a), taskId, taskListId ?? cfg.taskListId)),
  );

  server.registerTool(
    "create_calendar_event",
    {
      description: "Crea un evento de todo el día en un calendario (por defecto el calendario APPLY).",
      inputSchema: {
        account,
        title: z.string().min(1),
        date,
        description: z.string().optional(),
        calendarId: z.string().optional(),
      },
    },
    ({ account: a, title, date: d, description, calendarId }) =>
      run(() =>
        createAllDayEvent({
          account: acc(a),
          calendarId: calendarId ?? cfg.applyCalendarId,
          title,
          date: assertDate(d),
          description,
        }),
      ),
  );

  server.registerTool(
    "save_opportunity",
    {
      description:
        "Guarda una oportunidad: crea el evento en APPLY un día antes de la fecha límite real y una tarea de todo el día en la cuenta de cada persona. No duplica.",
      inputSchema: {
        name: z.string().min(1).describe("Nombre corto de la oportunidad"),
        deadline: date.describe("Fecha límite real, YYYY-MM-DD"),
        url: z.string().optional(),
        details: z.string().optional(),
      },
    },
    (input) => run(() => saveOpportunity(cfg, input)),
  );

  await server.connect(new StdioServerTransport());
  console.error("apply-mcp listo (stdio)");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

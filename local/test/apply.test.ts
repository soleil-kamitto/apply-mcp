import { describe, expect, it, vi } from "vitest";
import { addDays, assertDate, reminderDate, taskDue } from "../src/dates.js";
import { saveOpportunity, type Deps } from "../src/opportunity.js";
import type { Config } from "../src/config.js";

const cfg: Config = {
  applyCalendarId: "apply@group.calendar.google.com",
  taskListId: "@default",
  accounts: [{ name: "Alice" }, { name: "Bob" }],
  reminderDaysBefore: 1,
  timeZone: "America/Lima",
};

function makeDeps(over: Partial<Deps> = {}): Deps {
  return {
    hasToken: () => true,
    findEvent: vi.fn(async () => null),
    createEvent: vi.fn(async (i) => ({ id: "ev1", title: i.title, date: i.date })),
    findTask: vi.fn(async () => null),
    createTask: vi.fn(async (i) => ({ id: `t-${i.account}`, title: i.title, due: i.date })),
    ...over,
  } as Deps;
}

describe("fechas", () => {
  it("valida el formato", () => {
    expect(() => assertDate("2026-12-15")).not.toThrow();
    expect(() => assertDate("15/12/2026")).toThrow();
    expect(() => assertDate("2026-02-30")).toThrow();
  });
  it("calcula el recordatorio un día antes", () => {
    expect(reminderDate("2026-12-15", 1)).toBe("2026-12-14");
    expect(reminderDate("2027-01-01", 1)).toBe("2026-12-31");
  });
  it("suma días cruzando de mes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("manda due a medianoche UTC del mismo día", () => {
    expect(taskDue("2026-12-14")).toBe("2026-12-14T00:00:00.000Z");
  });
});

describe("saveOpportunity", () => {
  it("crea un evento y una tarea por cuenta, un día antes", async () => {
    const deps = makeDeps();
    const r: any = await saveOpportunity(
      cfg,
      { name: "AstraZeneca YHP", deadline: "2026-12-15", url: "https://x.org" },
      deps,
    );
    expect(r.reminderDate).toBe("2026-12-14");
    expect(deps.createEvent).toHaveBeenCalledTimes(1);
    expect((deps.createEvent as any).mock.calls[0][0].date).toBe("2026-12-14");
    expect(deps.createTask).toHaveBeenCalledTimes(2);
    expect(r.tasks.map((t: any) => t.status)).toEqual(["creada", "creada"]);
  });

  it("no duplica si ya existe", async () => {
    const deps = makeDeps({
      findEvent: vi.fn(async () => ({ id: "e", title: "x", date: "2026-12-14" })) as any,
      findTask: vi.fn(async () => ({ id: "t" })) as any,
    });
    const r: any = await saveOpportunity(cfg, { name: "A", deadline: "2026-12-15" }, deps);
    expect(deps.createEvent).not.toHaveBeenCalled();
    expect(deps.createTask).not.toHaveBeenCalled();
    expect(r.tasks.every((t: any) => t.status === "ya existía")).toBe(true);
  });

  it("avisa cuando falta autorizar a Bob y sigue con Alice", async () => {
    const deps = makeDeps({ hasToken: (a: string) => a === "Alice" });
    const r: any = await saveOpportunity(cfg, { name: "A", deadline: "2026-12-15" }, deps);
    expect(r.tasks[0].status).toBe("creada");
    expect(r.tasks[1].status).toBe("pendiente");
    expect(deps.createTask).toHaveBeenCalledTimes(1);
  });

  it("un error en una cuenta no frena a la otra", async () => {
    const deps = makeDeps({
      createTask: vi.fn(async (i: any) => {
        if (i.account === "Alice") throw new Error("boom");
        return { id: "j", title: i.title, due: i.date };
      }) as any,
    });
    const r: any = await saveOpportunity(cfg, { name: "A", deadline: "2026-12-15" }, deps);
    expect(r.tasks[0].status).toBe("error");
    expect(r.tasks[1].status).toBe("creada");
  });
});

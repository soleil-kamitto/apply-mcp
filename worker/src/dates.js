const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertDate(v) {
  if (typeof v !== "string" || !DATE_RE.test(v)) throw new Error(`Fecha inválida "${v}". Usa YYYY-MM-DD.`);
  const d = new Date(`${v}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new Error(`Fecha inexistente "${v}".`);
  return v;
}

export function addDays(v, n) {
  assertDate(v);
  const d = new Date(`${v}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const reminderDate = (deadline, daysBefore) => addDays(deadline, -Math.abs(daysBefore));
export const taskDue = (v) => `${assertDate(v)}T00:00:00.000Z`;

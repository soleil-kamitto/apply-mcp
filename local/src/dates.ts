// Utilidades de fechas puras (sin zona horaria), para trabajar con "YYYY-MM-DD".

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertDate(value: string): string {
  if (!DATE_RE.test(value)) {
    throw new Error(`Fecha inválida "${value}". Usa el formato YYYY-MM-DD.`);
  }
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new Error(`Fecha inexistente "${value}".`);
  }
  return value;
}

export function addDays(value: string, days: number): string {
  assertDate(value);
  const d = new Date(`${value}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Fecha del recordatorio: la fecha límite real menos N días. */
export function reminderDate(deadline: string, daysBefore: number): string {
  return addDays(deadline, -Math.abs(daysBefore));
}

/**
 * Google Tasks guarda "due" solo como fecha y descarta la hora.
 * Se envía a medianoche UTC del día pedido para que la tarea quede de todo el día.
 */
export function taskDue(value: string): string {
  assertDate(value);
  return `${value}T00:00:00.000Z`;
}

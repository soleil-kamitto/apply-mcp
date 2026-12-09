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

export const DEFAULT_TIMEZONE = "America/Lima";

/** Fecha de hoy (AAAA-MM-DD) en la zona horaria indicada, por defecto la de Lima. */
export function todayIn(timeZone = DEFAULT_TIMEZONE, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export const todayLima = (now = new Date()) => todayIn(DEFAULT_TIMEZONE, now);

/** 0 es domingo, 6 es sábado. */
export function dayOfWeek(v) {
  return new Date(`${assertDate(v)}T00:00:00.000Z`).getUTCDay();
}

/** El domingo más próximo, y si hoy es domingo, hoy. */
export const sundayOnOrAfter = (today) => addDays(today, (7 - dayOfWeek(today)) % 7);

/** El domingo siguiente, siempre después de hoy. */
export const nextSundayAfter = (today) => addDays(today, 7 - dayOfWeek(today));

/**
 * Fecha del evento y de las tareas: el menor entre el domingo S y un día antes del cierre.
 * Nunca devuelve una fecha anterior a hoy. Con strictNext, S es el domingo siguiente aunque hoy sea domingo.
 */
export function scheduleDate(deadline, today, { strictNext = false } = {}) {
  assertDate(deadline);
  assertDate(today);
  const sunday = strictNext ? nextSundayAfter(today) : sundayOnOrAfter(today);
  const before = addDays(deadline, -1);
  const pick = sunday < before ? sunday : before;
  return pick < today ? today : pick;
}

/** Máximo de oportunidades que se suman al mismo domingo antes de repartir hacia atrás. */
export const MAX_PER_SUNDAY = 4;

/** El domingo S que usa la regla: el más próximo, o el siguiente si strictNext. */
export const targetSunday = (today, { strictNext = false } = {}) => (strictNext ? nextSundayAfter(today) : sundayOnOrAfter(today));

/**
 * Igual que scheduleDate, pero sin saturar el domingo. `load` es un objeto { "AAAA-MM-DD": cantidad } con lo que
 * ya hay en el calendario de oportunidades.
 *
 * - Si el cierre cae antes del domingo S, no cambia nada: va un día antes del cierre (nunca antes de hoy).
 * - Si el domingo tiene menos de MAX_PER_SUNDAY, va el domingo.
 * - Si el domingo ya está lleno, se reparte hacia atrás por los días de esa misma semana: sábado, viernes, jueves,
 *   miércoles, martes y lunes. Se elige el día con menos carga, y si empatan, el más cercano al domingo.
 *   Así, en una semana vacía las oportunidades extra entran un día cada una, del sábado hacia el lunes, y luego
 *   se vuelve a empezar por el sábado.
 * - Nunca se usa un día anterior a hoy ni uno posterior a un día antes del cierre.
 */
export function scheduleDateBalanced(deadline, today, load = {}, { strictNext = false, maxPerSunday = MAX_PER_SUNDAY } = {}) {
  assertDate(deadline);
  assertDate(today);
  const sunday = targetSunday(today, { strictNext });
  const before = addDays(deadline, -1);
  if (before < sunday) return before < today ? today : before;
  const count = (d) => load[d] ?? 0;
  if (count(sunday) < maxPerSunday) return sunday;
  let best = null;
  for (let i = 1; i <= 6; i++) {
    const d = addDays(sunday, -i);
    if (d < today || d > before) continue;
    if (best === null || count(d) < count(best)) best = d;
  }
  return best ?? sunday;
}

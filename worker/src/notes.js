const LINE_RE = /^Fecha límite real: (\d{4}-\d{2}-\d{2})\s*$/m;

export const deadlineLine = (deadline) => `Fecha límite real: ${deadline}`;

/** Devuelve YYYY-MM-DD si el texto trae la línea "Fecha límite real", y si no, null. */
export function parseDeadline(text) {
  const m = LINE_RE.exec(text ?? "");
  return m ? m[1] : null;
}

function short(text, maxLines = 5, maxChars = 500) {
  const lines = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, maxLines);
  const joined = lines.join("\n");
  return joined.length > maxChars ? `${joined.slice(0, maxChars - 1)}…` : joined;
}

/** Notas de cada tarea. Guardan la fecha real, el enlace y el detalle completo (con tope). */
export function taskNotes({ deadline, url, details }) {
  return [deadlineLine(deadline), url ? `Enlace: ${url}` : null, details ? short(details, 20, 1000) : null].filter(Boolean).join("\n");
}

/** Descripción corta del evento. */
export function eventDescription({ deadline, url, requirements, deliverables, details }) {
  const req = requirements ?? (deliverables ? null : details);
  return [
    deadlineLine(deadline),
    url ? `Enlace: ${url}` : null,
    "",
    "REQUISITOS",
    req ? short(req) : "Por confirmar.",
    "",
    "QUÉ PRESENTAR",
    deliverables ? short(deliverables) : "Por confirmar.",
  ].filter((l) => l !== null).join("\n");
}

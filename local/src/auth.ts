import readline from "node:readline";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { OAuth2Client } from "google-auth-library";
import { CREDENTIALS_PATH, TOKENS_DIR, ensureDirs } from "./config.js";

export const SCOPES = [
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
];

interface ClientSecrets {
  client_id: string;
  client_secret: string;
}

function readSecrets(): ClientSecrets {
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      `No encontré ${CREDENTIALS_PATH}. Descarga el credentials.json de tu cliente OAuth de escritorio y guárdalo ahí.`,
    );
  }
  const raw = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
  const c = raw.installed ?? raw.web;
  if (!c?.client_id || !c?.client_secret) {
    throw new Error("credentials.json no tiene client_id y client_secret.");
  }
  return { client_id: c.client_id, client_secret: c.client_secret };
}

function safeName(account: string): string {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(account)) {
    throw new Error("El nombre de cuenta solo puede tener letras, números, guion y guion bajo.");
  }
  return account;
}

export function tokenPath(account: string): string {
  return path.join(TOKENS_DIR, `${safeName(account)}.json`);
}

export function hasToken(account: string): boolean {
  return fs.existsSync(tokenPath(account));
}

function saveToken(account: string, tokens: unknown): void {
  ensureDirs();
  const file = tokenPath(account);
  fs.writeFileSync(file, JSON.stringify(tokens), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

const clients = new Map<string, OAuth2Client>();

/** Cliente autenticado para una cuenta. Lanza un error claro si falta autorizar. */
export function getAuthClient(account: string): OAuth2Client {
  const cached = clients.get(account);
  if (cached) return cached;
  if (!hasToken(account)) {
    throw new Error(
      `La cuenta "${account}" todavía no está autorizada. Ejecuta: npx apply-mcp auth --account ${account}`,
    );
  }
  const { client_id, client_secret } = readSecrets();
  const client = new OAuth2Client(client_id, client_secret);
  const stored = JSON.parse(fs.readFileSync(tokenPath(account), "utf8"));
  client.setCredentials(stored);
  // Cuando Google renueva el token, se conserva el refresh_token guardado.
  client.on("tokens", (t) => {
    const current = JSON.parse(fs.readFileSync(tokenPath(account), "utf8"));
    saveToken(account, { ...current, ...t, refresh_token: t.refresh_token ?? current.refresh_token });
  });
  clients.set(account, client);
  return client;
}

function openBrowser(url: string): void {
  // En Windows no se usa "cmd /c start": cmd corta la URL en cada "&".
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "rundll32" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    /* si no abre, la persona usa el enlace impreso */
  }
}

/** Flujo OAuth de escritorio. La persona inicia sesión ella misma en el navegador. */
export async function authorize(account: string, email?: string): Promise<void> {
  safeName(account);
  const { client_id, client_secret } = readSecrets();
  const state = crypto.randomBytes(16).toString("hex");

  const { server, port, codePromise } = await new Promise<{
    server: http.Server;
    port: number;
    codePromise: Promise<string>;
  }>((resolve, reject) => {
    let resolveCode!: (c: string) => void;
    let rejectCode!: (e: Error) => void;
    const codePromise = new Promise<string>((res, rej) => {
      resolveCode = res;
      rejectCode = rej;
    });
    const s = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      if (url.searchParams.get("state") !== state) {
        res.writeHead(400).end("Estado inválido.");
        rejectCode(new Error("El parámetro state no coincide."));
        return;
      }
      const code = url.searchParams.get("code");
      if (!code) {
        res.writeHead(400).end("Falta el código.");
        rejectCode(new Error(url.searchParams.get("error") ?? "Sin código de autorización."));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h3>Listo. Ya puedes cerrar esta pestaña y volver a la terminal.</h3>");
      resolveCode(code);
    });
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      if (typeof addr === "object" && addr) resolve({ server: s, port: addr.port, codePromise });
    });
  });

  try {
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const client = new OAuth2Client(client_id, client_secret, redirectUri);
    const url = client.generateAuthUrl({
      response_type: "code",
      access_type: "offline",
      prompt: "consent select_account",
      ...(email ? { login_hint: email } : {}),
      scope: SCOPES,
      state,
    });
    console.error(`\nAutorizando la cuenta "${account}". Inicia sesión con SU cuenta de Google.`);
    console.error(`Si no se abre sola, copia este enlace en el navegador:\n\n${url}\n`);
    openBrowser(url);

    const timeout = new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error("Pasaron 5 minutos sin autorizar.")), 5 * 60_000),
    );
    const code = await Promise.race([codePromise, timeout]);
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) {
      throw new Error(
        "Google no entregó refresh_token. Quita el acceso de la app en tu cuenta de Google y vuelve a intentar.",
      );
    }
    saveToken(account, tokens);
    console.error(`Cuenta "${account}" autorizada. Token guardado con permisos 600.`);
  } finally {
    server.close();
  }
}

/** Modo manual: para autorizar a alguien que está en otro lugar. La persona abre el enlace
 *  en su propio dispositivo y te devuelve la dirección a la que Google la manda al final. */
export async function authorizeManual(account: string, email?: string): Promise<void> {
  safeName(account);
  const { client_id, client_secret } = readSecrets();
  const state = crypto.randomBytes(16).toString("hex");
  const redirectUri = "http://127.0.0.1:8765/callback";
  const client = new OAuth2Client(client_id, client_secret, redirectUri);
  const url = client.generateAuthUrl({
    response_type: "code",
    access_type: "offline",
    prompt: "consent select_account",
    ...(email ? { login_hint: email } : {}),
    scope: SCOPES,
    state,
  });
  console.error(`\nAutorizando la cuenta "${account}" en modo manual.`);
  console.error(`1) Mándale este enlace a la persona para que lo abra y acepte con SU cuenta:\n\n${url}\n`);
  console.error("2) Al final Google le mostrará una página que no carga (127.0.0.1). Es normal.");
  console.error("   Que te mande la dirección completa de esa página, la que empieza con http://127.0.0.1:8765/callback");
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise<string>((res) => rl.question("\nPega esa dirección aquí y presiona Enter: ", res));
  rl.close();
  const back = new URL(answer.trim());
  if (back.searchParams.get("state") !== state) throw new Error("El parámetro state no coincide. Usa el enlace más reciente.");
  const code = back.searchParams.get("code");
  if (!code) throw new Error(back.searchParams.get("error") ?? "La dirección no trae código.");
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) throw new Error("Google no entregó refresh_token. Quita el acceso de la app en la cuenta y vuelve a intentar.");
  saveToken(account, tokens);
  console.error(`Cuenta "${account}" autorizada. Token guardado con permisos 600.`);
}

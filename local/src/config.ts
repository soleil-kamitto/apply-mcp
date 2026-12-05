import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface AccountConfig {
  name: string;
  email?: string;
}

export interface Config {
  applyCalendarId: string;
  taskListId: string;
  accounts: AccountConfig[];
  reminderDaysBefore: number;
  timeZone: string;
}

export const CONFIG_DIR =
  process.env.APPLY_MCP_DIR ?? path.join(os.homedir(), ".config", "apply-mcp");
export const CREDENTIALS_PATH = path.join(CONFIG_DIR, "credentials.json");
export const TOKENS_DIR = path.join(CONFIG_DIR, "tokens");
const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");

export const DEFAULT_CONFIG: Config = {
  applyCalendarId: "primary",
  taskListId: "@default",
  accounts: [{ name: "Alice" }, { name: "Bob" }],
  reminderDaysBefore: 1,
  timeZone: "America/Lima",
};

export function loadConfig(): Config {
  let user: Partial<Config> = {};
  if (fs.existsSync(CONFIG_PATH)) {
    user = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  }
  return { ...DEFAULT_CONFIG, ...user };
}

export function ensureDirs(): void {
  fs.mkdirSync(TOKENS_DIR, { recursive: true, mode: 0o700 });
}

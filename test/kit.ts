import { handle, type Deps, type Env } from "../src/index";
import { MemoryDb } from "../src/db";
import { signKeystone } from "../src/auth";
import type { TelegramApi } from "../src/telegram";

export const env: Env = {
  ENVIRONMENT: "test",
  SUPABASE_URL: "https://db.example",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_KEY: "service",
  ADMIN_TOKEN: "admin-secret-for-tests-0123456789abcdef",
  KEYSTONE_URL: "https://keystone.example",
  KEYSTONE_SHARED_SECRET: "ks-secret",
  TELEGRAM_BOT_USERNAME: "TCA_client_bot",
  TELEGRAM_WEBHOOK_SECRET: "tg-secret",
  APP_URL: "https://app.example/app",
};

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
export const USER_ID = "aaaaaaaa-0000-4000-8000-000000000001";
export const jwt = (sub = USER_ID) => b64({ alg: "HS256" }) + "." + b64({ role: "authenticated", sub, exp: Math.floor(Date.now() / 1000) + 3600 }) + ".sig";

export interface World {
  db: MemoryDb;
  deps: Deps;
  sent: { path: string; payload: any; key: string }[];
  failSends: { on: boolean };
  retries: { id: string; delay: number }[];
  timers: { ws: string; membership: string; stage: string; due: Date }[];
  telegram: { chat: string; text: string; buttons?: any }[];
  answers: string[];
  limits: { blocked: Set<string> };
  /** The private recording folder: path → size. */
  files: Map<string, number>;
}

export function world(): World {
  const db = new MemoryDb();
  const w: World = { db, deps: undefined as any, sent: [], failSends: { on: false }, retries: [], timers: [], telegram: [], answers: [], limits: { blocked: new Set() }, files: new Map() };
  const tg: TelegramApi = {
    async send(chat, text, buttons) {
      w.telegram.push({ chat, text, buttons });
      return w.telegram.length;
    },
    async answer(_id, text) {
      w.answers.push(text);
    },
    async edit(chat, _m, text) {
      w.telegram.push({ chat, text: `(edit) ${text}` });
    },
  };
  w.deps = {
    userDb: () => db,
    serviceDb: () => db,
    sender: () => ({
      async send(path, payload, key) {
        if (w.failSends.on) throw new Error("Keystone answered 503");
        w.sent.push({ path, payload, key });
      },
    }),
    retries: () => ({ later: async (id, delay) => void w.retries.push({ id, delay }) }),
    timers: () => ({ schedule: async (ws, membership, stage, due) => void w.timers.push({ ws, membership, stage, due }) }),
    telegram: () => tg,
    authUser: async (_env, token) => {
      try {
        return { id: JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub };
      } catch {
        return null;
      }
    },
    inviteUser: async () => "bbbbbbbb-0000-4000-8000-000000000009",
    findUser: async () => null,
    lookupUser: async (_env, id) => ({ email: `${id.slice(0, 4)}@example.com` }),
    vault: () => ({
      signUpload: async (path) => `https://db.example/upload/${path}`,
      signDownload: async (path) => `https://db.example/signed/${path}`,
      list: async (folder) => [...w.files].filter(([p]) => p.startsWith(`${folder}/`)).map(([path, size]) => ({ path, size })),
      remove: async (paths) => void paths.forEach((p) => w.files.delete(p)),
    }),
    allow: async (_env, key) => !w.limits.blocked.has(key),
  };
  return w;
}

export async function call(w: World, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await handle(
    new Request(`https://tca.example${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
    w.deps,
  );
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

export const asUser = (w: World, m: string, p: string, b?: unknown, sub?: string): ReturnType<typeof call> => call(w, m, p, b, { Authorization: `Bearer ${jwt(sub)}` });
export const ADMIN = "admin-secret-for-tests-0123456789abcdef";
export const asAdmin = (w: World, m: string, p: string, b?: unknown) => call(w, m, p, b, { Authorization: `Bearer ${ADMIN}` });
export async function asKeystone(w: World, m: string, p: string, b: unknown, secret = "ks-secret", ts = String(Math.floor(Date.now() / 1000))) {
  const text = JSON.stringify(b);
  return call(w, m, p, text, { "X-Keystone-Timestamp": ts, "X-Keystone-Signature": await signKeystone(secret, ts, text) });
}

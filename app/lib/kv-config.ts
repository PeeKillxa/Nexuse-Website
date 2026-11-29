import fs from "fs";
import path from "path";

export const DEFAULT_UPSTASH_URL = "https://tender-kid-124407.upstash.io";
export const DEFAULT_UPSTASH_TOKEN =
  "gQAAAAAAAeX3AAIgcDIzMGVkZmVkZmE5YmM0MDZhOWEwNmUzMGE0OTA2MTAwNA";

interface LocalKvData {
  strings: Record<string, string>;
  hashes: Record<string, Record<string, string>>;
}

declare global {
  // eslint-disable-next-line no-var
  var __NEXUS_LOCAL_KV__: LocalKvData | undefined;
}

export function isLocalKvMode(): boolean {
  return Boolean(process.env.DATA_DIR && process.env.USE_UPSTASH !== "true");
}

function getLocalKvPath(): string {
  const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  return path.join(dir, "local-kv.json");
}

function loadLocalKv(): LocalKvData {
  if (globalThis.__NEXUS_LOCAL_KV__) {
    return globalThis.__NEXUS_LOCAL_KV__;
  }
  let data: LocalKvData = { strings: {}, hashes: {} };
  try {
    const filePath = getLocalKvPath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<LocalKvData>;
      data = {
        strings:
          parsed.strings && typeof parsed.strings === "object"
            ? parsed.strings
            : {},
        hashes:
          parsed.hashes && typeof parsed.hashes === "object"
            ? parsed.hashes
            : {},
      };
    }
  } catch (err) {
    console.error("[LocalKV] Failed to read local-kv.json:", err);
  }
  globalThis.__NEXUS_LOCAL_KV__ = data;
  return data;
}

function persistLocalKv(data: LocalKvData): void {
  const filePath = getLocalKvPath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function runLocalKvCommand<T = unknown>(
  command: (string | number | boolean | null | undefined)[]
): T | null {
  const store = loadLocalKv();
  const op = String(command[0] || "").toUpperCase();

  switch (op) {
    case "GET": {
      const key = String(command[1] ?? "");
      return (key in store.strings ? store.strings[key] : null) as T | null;
    }

    case "SET": {
      const key = String(command[1] ?? "");
      const value = String(command[2] ?? "");
      const flag = String(command[3] ?? "").toUpperCase();
      if (flag === "NX" && key in store.strings) {
        return null;
      }
      store.strings[key] = value;
      persistLocalKv(store);
      return "OK" as unknown as T;
    }

    case "DEL": {
      let deleted = 0;
      for (let i = 1; i < command.length; i++) {
        const key = String(command[i] ?? "");
        if (!key) continue;
        if (key in store.strings) {
          delete store.strings[key];
          deleted++;
        }
        if (key in store.hashes) {
          delete store.hashes[key];
          deleted++;
        }
      }
      if (deleted > 0) {
        persistLocalKv(store);
      }
      return deleted as unknown as T;
    }

    case "HGET": {
      const key = String(command[1] ?? "");
      const field = String(command[2] ?? "");
      const hash = store.hashes[key];
      return (hash && field in hash ? hash[field] : null) as T | null;
    }

    case "HSET": {
      const key = String(command[1] ?? "");
      if (!store.hashes[key]) {
        store.hashes[key] = {};
      }
      const hash = store.hashes[key];
      let added = 0;
      for (let i = 2; i + 1 < command.length; i += 2) {
        const field = String(command[i] ?? "");
        const value = String(command[i + 1] ?? "");
        if (!(field in hash)) added++;
        hash[field] = value;
      }
      persistLocalKv(store);
      return added as unknown as T;
    }

    case "HDEL": {
      const key = String(command[1] ?? "");
      const hash = store.hashes[key];
      if (!hash) return 0 as unknown as T;
      let deleted = 0;
      for (let i = 2; i < command.length; i++) {
        const field = String(command[i] ?? "");
        if (field in hash) {
          delete hash[field];
          deleted++;
        }
      }
      if (deleted > 0) {
        persistLocalKv(store);
      }
      return deleted as unknown as T;
    }

    case "HGETALL": {
      const key = String(command[1] ?? "");
      const hash = store.hashes[key];
      if (!hash) return [] as unknown as T;
      const flat: string[] = [];
      for (const [f, v] of Object.entries(hash)) {
        flat.push(f, v);
      }
      return flat as unknown as T;
    }

    default:
      throw new Error(`Unsupported local KV command: ${op}`);
  }
}

export function getKvConfig(): { url: string; token: string } {
  if (isLocalKvMode()) {
    return { url: "local-file-kv", token: "local" };
  }
  // Use user's Upstash Redis (ignores any dead Vercel KV environment variables)
  const url =
    process.env.UPSTASH_REDIS_REST_URL ||
    DEFAULT_UPSTASH_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    DEFAULT_UPSTASH_TOKEN;

  return {
    url: url.replace(/\/$/, ""),
    token,
  };
}

export function hasVercelKV(): boolean {
  return true;
}

export async function kvCommand<T = unknown>(
  command: (string | number | boolean | null | undefined)[]
): Promise<T | null> {
  if (isLocalKvMode()) {
    return runLocalKvCommand<T>(command);
  }

  const kv = getKvConfig();
  if (!kv.url || !kv.token) {
    throw new Error("Shared storage is not configured");
  }

  const res = await fetch(kv.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${kv.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });

  if (!res.ok) {
    let errBody = "";
    try {
      errBody = await res.text();
    } catch {
      // ignore
    }
    console.error(
      `[KV Error] ${command[0]} -> HTTP ${res.status}: ${errBody.slice(0, 200)}`
    );
    throw new Error(`Shared storage returned HTTP ${res.status}: ${errBody.slice(0, 100)}`);
  }

  const data = (await res.json()) as { result?: T; error?: string };
  if (data.error) {
    console.error(`[KV Error] ${command[0]} -> Redis Error: ${data.error}`);
    throw new Error(`Shared storage: ${data.error}`);
  }

  return data.result ?? null;
}

export async function kvCommandSafe<T = unknown>(
  command: (string | number | boolean | null | undefined)[]
): Promise<T | null> {
  try {
    return await kvCommand<T>(command);
  } catch {
    return null;
  }
}

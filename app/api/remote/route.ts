import { NextRequest, NextResponse } from "next/server";
import { hasVercelKV, isLocalKvMode, kvCommand } from "@/app/lib/kv-config";

const KV_REMOTE_CLIENTS_KEY = "roblox:remote:clients:v1";
const KV_REMOTE_COMMANDS_KEY = "roblox:remote:commands:v1";
const ONLINE_TIMEOUT_SECONDS = 25;
const MAX_COMMANDS_PER_USER = 30;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export interface RemoteClientRecord {
  user_id: number;
  username: string;
  display_name: string;
  avatar_url: string;
  place_id: number;
  job_id: string;
  in_lobby: boolean;
  map_name: string;
  hub_version: string;
  last_seen: number;
  running: Record<string, boolean>;
  config: Record<string, unknown>;
}

export interface RemoteClientView extends RemoteClientRecord {
  online: boolean;
  seconds_since_seen: number;
  pending_count: number;
}

export type RemoteCommandType =
  | "patch_config"
  | "import_config"
  | "quick_action";

export interface RemoteCommand {
  id: string;
  created_at: number;
  type: RemoteCommandType;
  payload: Record<string, unknown>;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function parseHgetallPairs<T>(raw: string[] | null): Map<string, T> {
  const out = new Map<string, T>();
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const key = String(raw[i] ?? "").trim();
    const valStr = String(raw[i + 1] ?? "");
    if (!key || !valStr) continue;
    try {
      out.set(key, JSON.parse(valStr) as T);
    } catch {
      // ignore corrupted entry
    }
  }
  return out;
}

async function getClientCommands(uidKey: string): Promise<RemoteCommand[]> {
  if (!hasVercelKV()) return [];
  const raw = await kvCommand<string>(["HGET", KV_REMOTE_COMMANDS_KEY, uidKey]);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RemoteCommand[]) : [];
  } catch {
    return [];
  }
}

async function saveClientCommands(
  uidKey: string,
  commands: RemoteCommand[]
): Promise<void> {
  if (!hasVercelKV()) return;
  if (commands.length === 0) {
    await kvCommand(["HDEL", KV_REMOTE_COMMANDS_KEY, uidKey]);
    return;
  }
  const capped = commands.slice(-MAX_COMMANDS_PER_USER);
  await kvCommand([
    "HSET",
    KV_REMOTE_COMMANDS_KEY,
    uidKey,
    JSON.stringify(capped),
  ]);
}

function parseTargetUserIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isFinite(n) && n > 0) {
      seen.add(Math.floor(n));
    }
  }
  return Array.from(seen);
}

function makeCommandId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `cmd_${Date.now()}_${rand}`;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  try {
    const nowSec = nowSeconds();
    const rawClients = await kvCommand<string[]>([
      "HGETALL",
      KV_REMOTE_CLIENTS_KEY,
    ]);
    const rawCmds = await kvCommand<string[]>([
      "HGETALL",
      KV_REMOTE_COMMANDS_KEY,
    ]);

    const clientsMap = parseHgetallPairs<RemoteClientRecord>(rawClients);
    const cmdsMap = parseHgetallPairs<RemoteCommand[]>(rawCmds);

    const clients: RemoteClientView[] = Array.from(clientsMap.entries()).map(
      ([uidKey, rec]) => {
        const lastSeen = Number(rec.last_seen || 0);
        const age = Math.max(0, nowSec - lastSeen);
        const q = cmdsMap.get(uidKey);
        return {
          ...rec,
          user_id: Number(rec.user_id || uidKey),
          online: lastSeen > 0 && age <= ONLINE_TIMEOUT_SECONDS,
          seconds_since_seen: age,
          pending_count: Array.isArray(q) ? q.length : 0,
        };
      }
    );

    clients.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return (b.last_seen || 0) - (a.last_seen || 0);
    });

    return NextResponse.json(
      {
        ok: true,
        server_time: nowSec,
        clients,
        storage_mode: isLocalKvMode() ? "local-kv" : "vercel-kv",
      },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load clients",
      },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body?.action || "").trim();
    const nowSec = nowSeconds();

    // 1. Heartbeat from Roblox client (upsert state + acknowledge & fetch commands)
    if (action === "heartbeat") {
      const userId = Math.floor(Number(body.user_id || 0));
      if (!Number.isFinite(userId) || userId <= 0) {
        return NextResponse.json(
          { ok: false, error: "Valid user_id is required" },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const uidKey = String(userId);
      const ackSet = new Set<string>(
        Array.isArray(body.ack_ids)
          ? body.ack_ids.map((v) => String(v || "").trim()).filter(Boolean)
          : []
      );

      let commands = await getClientCommands(uidKey);
      if (ackSet.size > 0 && commands.length > 0) {
        commands = commands.filter((c) => !ackSet.has(c.id));
        await saveClientCommands(uidKey, commands);
      }

      const existingRaw = await kvCommand<string>([
        "HGET",
        KV_REMOTE_CLIENTS_KEY,
        uidKey,
      ]);
      let existing: RemoteClientRecord | null = null;
      if (existingRaw) {
        try {
          existing = JSON.parse(existingRaw) as RemoteClientRecord;
        } catch {
          existing = null;
        }
      }

      const username = String(
        body.username || existing?.username || `User_${userId}`
      );
      const record: RemoteClientRecord = {
        user_id: userId,
        username,
        display_name: String(
          body.display_name || existing?.display_name || username
        ),
        avatar_url: String(
          body.avatar_url ||
            existing?.avatar_url ||
            `https://www.roblox.com/headshot-thumbnail/image?userId=${userId}&width=150&height=150&format=png`
        ),
        place_id: Number(body.place_id ?? existing?.place_id ?? 0),
        job_id: String(body.job_id ?? existing?.job_id ?? ""),
        in_lobby: Boolean(body.in_lobby ?? existing?.in_lobby ?? false),
        map_name: String(body.map_name || existing?.map_name || ""),
        hub_version: String(
          body.hub_version || existing?.hub_version || "BBP-WebRemote-1.0"
        ),
        last_seen: nowSec,
        running:
          body.running && typeof body.running === "object"
            ? (body.running as Record<string, boolean>)
            : existing?.running || {},
        config:
          body.config && typeof body.config === "object"
            ? (body.config as Record<string, unknown>)
            : existing?.config || {},
      };

      await kvCommand([
        "HSET",
        KV_REMOTE_CLIENTS_KEY,
        uidKey,
        JSON.stringify(record),
      ]);

      return NextResponse.json(
        {
          ok: true,
          server_time: nowSec,
          commands,
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 2. Send targeted command(s) ONLY to explicitly listed target_user_ids
    if (action === "send_command") {
      const targetIds = parseTargetUserIds(body.target_user_ids);
      if (targetIds.length === 0) {
        return NextResponse.json(
          { ok: false, error: "target_user_ids must be a non-empty array" },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const cmdType = String(body.type || "").trim() as RemoteCommandType;
      if (
        cmdType !== "patch_config" &&
        cmdType !== "import_config" &&
        cmdType !== "quick_action"
      ) {
        return NextResponse.json(
          { ok: false, error: "Invalid command type" },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const payload =
        body.payload && typeof body.payload === "object"
          ? (body.payload as Record<string, unknown>)
          : {};

      for (const uid of targetIds) {
        const uidKey = String(uid);
        const queue = await getClientCommands(uidKey);
        const cmd: RemoteCommand = {
          id: makeCommandId(),
          created_at: nowSec,
          type: cmdType,
          payload,
        };
        queue.push(cmd);
        await saveClientCommands(uidKey, queue);
      }

      return NextResponse.json(
        {
          ok: true,
          queued_for: targetIds,
          count: targetIds.length,
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 3. Copy source client's live config to specific target_user_ids
    if (action === "copy_config") {
      const sourceId = Math.floor(Number(body.source_user_id || 0));
      const targetIds = parseTargetUserIds(body.target_user_ids).filter(
        (id) => id !== sourceId
      );
      if (!sourceId || targetIds.length === 0) {
        return NextResponse.json(
          {
            ok: false,
            error: "source_user_id and non-empty target_user_ids required",
          },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const srcRaw = await kvCommand<string>([
        "HGET",
        KV_REMOTE_CLIENTS_KEY,
        String(sourceId),
      ]);
      if (!srcRaw) {
        return NextResponse.json(
          { ok: false, error: "Source client not found" },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      const srcClient = JSON.parse(srcRaw) as RemoteClientRecord;
      for (const uid of targetIds) {
        const uidKey = String(uid);
        const queue = await getClientCommands(uidKey);
        queue.push({
          id: makeCommandId(),
          created_at: nowSec,
          type: "import_config",
          payload: { config: srcClient.config || {} },
        });
        await saveClientCommands(uidKey, queue);
      }

      return NextResponse.json(
        {
          ok: true,
          source_user_id: sourceId,
          queued_for: targetIds,
          count: targetIds.length,
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 4. Clear pending command queue for specific users
    if (action === "clear_commands") {
      const targetIds = parseTargetUserIds(body.target_user_ids);
      if (targetIds.length === 0) {
        return NextResponse.json(
          { ok: false, error: "target_user_ids required" },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      for (const uid of targetIds) {
        await kvCommand(["HDEL", KV_REMOTE_COMMANDS_KEY, String(uid)]);
      }
      return NextResponse.json(
        { ok: true, cleared: targetIds },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 5. Remove a client record + its pending queue
    if (action === "remove_client") {
      const userId = Math.floor(Number(body.user_id || 0));
      if (!userId) {
        return NextResponse.json(
          { ok: false, error: "user_id required" },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const uidKey = String(userId);
      await kvCommand(["HDEL", KV_REMOTE_CLIENTS_KEY, uidKey]);
      await kvCommand(["HDEL", KV_REMOTE_COMMANDS_KEY, uidKey]);
      return NextResponse.json(
        { ok: true, removed: userId },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    return NextResponse.json(
      { ok: false, error: "Unknown action" },
      { status: 400, headers: CORS_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Bad request",
      },
      { status: 400, headers: CORS_HEADERS }
    );
  }
}

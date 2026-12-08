import { NextRequest, NextResponse } from "next/server";
import { hasVercelKV, isLocalKvMode, kvCommand } from "@/app/lib/kv-config";

const KV_REMOTE_CLIENTS_KEY = "roblox:remote:clients:v1";
const KV_REMOTE_COMMANDS_KEY = "roblox:remote:commands:v1";
const KV_REMOTE_PRESETS_KEY = "roblox:remote:presets:v1";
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

export type QuickActionColor =
  | "amber"
  | "cyan"
  | "rose"
  | "indigo"
  | "emerald"
  | "purple"
  | "slate";

export interface QuickActionPreset {
  id: string;
  name: string;
  icon: string;
  color: QuickActionColor;
  quick_action?: string;
  config?: Record<string, unknown>;
  updated_at: number;
}

const DEFAULT_QUICK_PRESETS: QuickActionPreset[] = [
  {
    id: "preset_start_summer",
    name: "เริ่มฟาร์ม Summer Hunt",
    icon: "☀️",
    color: "amber",
    quick_action: "start_summer_farm",
    updated_at: 0,
  },
  {
    id: "preset_start_story",
    name: "เริ่มฟาร์ม Story",
    icon: "📖",
    color: "cyan",
    quick_action: "start_story_farm",
    updated_at: 0,
  },
  {
    id: "preset_stop_all",
    name: "หยุดบอททั้งหมด",
    icon: "🛑",
    color: "rose",
    quick_action: "stop_all",
    updated_at: 0,
  },
  {
    id: "preset_rejoin_lobby",
    name: "วาร์ปกลับ Lobby",
    icon: "🏠",
    color: "indigo",
    quick_action: "rejoin_lobby",
    updated_at: 0,
  },
  {
    id: "preset_toggle_ui",
    name: "ซ่อน/เปิด UI",
    icon: "👁️",
    color: "slate",
    quick_action: "toggle_ui",
    updated_at: 0,
  },
  {
    id: "preset_save_config",
    name: "เซฟ Config",
    icon: "💾",
    color: "emerald",
    quick_action: "save_config",
    updated_at: 0,
  },
  {
    id: "preset_reload_hub",
    name: "รีโหลด Hub",
    icon: "🔄",
    color: "purple",
    quick_action: "reload_hub",
    updated_at: 0,
  },
];

async function loadQuickPresets(): Promise<QuickActionPreset[]> {
  if (!hasVercelKV()) return DEFAULT_QUICK_PRESETS;
  const raw = await kvCommand<string>(["GET", KV_REMOTE_PRESETS_KEY]);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as QuickActionPreset[];
    } catch {
      // ignore corrupted presets
    }
  }
  await kvCommand([
    "SET",
    KV_REMOTE_PRESETS_KEY,
    JSON.stringify(DEFAULT_QUICK_PRESETS),
    "NX",
  ]);
  return DEFAULT_QUICK_PRESETS;
}

async function saveQuickPresets(presets: QuickActionPreset[]): Promise<void> {
  if (!hasVercelKV()) return;
  await kvCommand(["SET", KV_REMOTE_PRESETS_KEY, JSON.stringify(presets)]);
}

function parsePresetConfigInput(
  raw: unknown
): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return Object.keys(obj).length > 0 ? obj : undefined;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const cleaned = trimmed.startsWith("BBP1;") ? trimmed.slice(5) : trimmed;
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Config must be a JSON object or BBP1; code");
    }
    return parsed as Record<string, unknown>;
  }
  return undefined;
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

const avatarCache = new Map<number, string>();

async function resolveRobloxAvatar(
  userId: number,
  providedUrl?: string
): Promise<string> {
  if (avatarCache.has(userId)) {
    return avatarCache.get(userId)!;
  }
  if (
    providedUrl &&
    (providedUrl.includes("rbxcdn.com") || providedUrl.startsWith("data:"))
  ) {
    avatarCache.set(userId, providedUrl);
    return providedUrl;
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(
      `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=150x150&format=Png&isCircular=false`,
      { signal: controller.signal, cache: "force-cache" }
    );
    clearTimeout(timeout);
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{ imageUrl?: string }>;
      };
      const imageUrl = json?.data?.[0]?.imageUrl;
      if (imageUrl) {
        avatarCache.set(userId, imageUrl);
        return imageUrl;
      }
    }
  } catch {
    // fallback below
  }
  return `https://www.roblox.com/headshot-thumbnail/image?userId=${userId}&width=150&height=150&format=png`;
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

    const clients: RemoteClientView[] = await Promise.all(
      Array.from(clientsMap.entries()).map(async ([uidKey, rec]) => {
        const uid = Number(rec.user_id || uidKey);
        const lastSeen = Number(rec.last_seen || 0);
        const age = Math.max(0, nowSec - lastSeen);
        const q = cmdsMap.get(uidKey);
        const avatarUrl = await resolveRobloxAvatar(uid, rec.avatar_url);
        return {
          ...rec,
          user_id: uid,
          avatar_url: avatarUrl,
          online: lastSeen > 0 && age <= ONLINE_TIMEOUT_SECONDS,
          seconds_since_seen: age,
          pending_count: Array.isArray(q) ? q.length : 0,
        };
      })
    );

    clients.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return (b.last_seen || 0) - (a.last_seen || 0);
    });

    const presets = await loadQuickPresets();

    return NextResponse.json(
      {
        ok: true,
        server_time: nowSec,
        clients,
        presets,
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
      const providedAvatar =
        typeof body.avatar_url === "string" && body.avatar_url.includes("rbxcdn.com")
          ? body.avatar_url
          : existing?.avatar_url;
      const avatarUrl = await resolveRobloxAvatar(userId, providedAvatar);

      const record: RemoteClientRecord = {
        user_id: userId,
        username,
        display_name: String(
          body.display_name || existing?.display_name || username
        ),
        avatar_url: avatarUrl,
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

    // 6. Save (create or update) a custom Quick Action Preset
    if (action === "save_preset") {
      const name = String(body.name || "").trim();
      if (!name) {
        return NextResponse.json(
          { ok: false, error: "ต้องระบุชื่อคำสั่งด่วน" },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      let parsedConfig: Record<string, unknown> | undefined;
      try {
        parsedConfig = parsePresetConfigInput(body.config_raw ?? body.config);
      } catch (cfgErr) {
        return NextResponse.json(
          {
            ok: false,
            error:
              cfgErr instanceof Error
                ? cfgErr.message
                : "รูปแบบ Config ไม่ถูกต้อง",
          },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const quickAction = String(body.quick_action || "").trim() || undefined;
      if (!parsedConfig && !quickAction) {
        return NextResponse.json(
          {
            ok: false,
            error: "ต้องใส่ Config หรือเลือกคำสั่งเสริมอย่างน้อย 1 อย่าง",
          },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const allowedColors: QuickActionColor[] = [
        "amber",
        "cyan",
        "rose",
        "indigo",
        "emerald",
        "purple",
        "slate",
      ];
      const reqColor = String(body.color || "cyan") as QuickActionColor;
      const color = allowedColors.includes(reqColor) ? reqColor : "cyan";
      const icon = String(body.icon || "⚡").trim() || "⚡";

      const presets = await loadQuickPresets();
      const presetId = String(body.id || "").trim();
      const existingIdx = presetId
        ? presets.findIndex((p) => p.id === presetId)
        : -1;

      const nextPreset: QuickActionPreset = {
        id:
          existingIdx >= 0
            ? presetId
            : `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        icon,
        color,
        quick_action: quickAction,
        config: parsedConfig,
        updated_at: nowSec,
      };

      const nextList = [...presets];
      if (existingIdx >= 0) {
        nextList[existingIdx] = nextPreset;
      } else {
        nextList.push(nextPreset);
      }

      await saveQuickPresets(nextList);
      return NextResponse.json(
        { ok: true, preset: nextPreset, presets: nextList },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 7. Delete a Quick Action Preset
    if (action === "delete_preset") {
      const presetId = String(body.id || "").trim();
      if (!presetId) {
        return NextResponse.json(
          { ok: false, error: "preset id required" },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const presets = await loadQuickPresets();
      const nextList = presets.filter((p) => p.id !== presetId);
      await saveQuickPresets(nextList);
      return NextResponse.json(
        { ok: true, deleted: presetId, presets: nextList },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 8. Reset Quick Action Presets back to defaults
    if (action === "reset_presets") {
      await saveQuickPresets(DEFAULT_QUICK_PRESETS);
      return NextResponse.json(
        { ok: true, presets: DEFAULT_QUICK_PRESETS },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // 9. Run a Quick Action Preset against specific target_user_ids
    if (action === "run_preset") {
      const presetId = String(body.preset_id || "").trim();
      const targetIds = parseTargetUserIds(body.target_user_ids);
      if (!presetId || targetIds.length === 0) {
        return NextResponse.json(
          { ok: false, error: "preset_id and target_user_ids are required" },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const presets = await loadQuickPresets();
      const preset = presets.find((p) => p.id === presetId);
      if (!preset) {
        return NextResponse.json(
          { ok: false, error: "Preset not found" },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      for (const uid of targetIds) {
        const uidKey = String(uid);
        const queue = await getClientCommands(uidKey);
        if (preset.config && Object.keys(preset.config).length > 0) {
          queue.push({
            id: makeCommandId(),
            created_at: nowSec,
            type: "import_config",
            payload: { config: preset.config },
          });
        }
        if (preset.quick_action) {
          queue.push({
            id: makeCommandId(),
            created_at: nowSec,
            type: "quick_action",
            payload: { name: preset.quick_action },
          });
        }
        await saveClientCommands(uidKey, queue);
      }

      return NextResponse.json(
        { ok: true, preset, queued_for: targetIds, count: targetIds.length },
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

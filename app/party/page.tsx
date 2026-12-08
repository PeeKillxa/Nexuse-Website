"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";

interface RemoteClient {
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
  online: boolean;
  seconds_since_seen: number;
  pending_count: number;
  running: Record<string, boolean>;
  config: Record<string, Record<string, unknown>>;
}

type QuickActionColor =
  | "amber"
  | "cyan"
  | "rose"
  | "indigo"
  | "emerald"
  | "purple"
  | "slate";

interface QuickActionPreset {
  id: string;
  name: string;
  icon: string;
  color: QuickActionColor;
  quick_action?: string;
  config?: Record<string, unknown>;
  updated_at: number;
}

const PRESET_ICON_OPTIONS = [
  "☀️",
  "📖",
  "🔥",
  "💎",
  "🌀",
  "⚡",
  "🛑",
  "🏠",
  "👁️",
  "💾",
  "🔄",
  "🏆",
];

const PRESET_COLOR_STYLES: Record<
  QuickActionColor,
  { label: string; btn: string }
> = {
  amber: {
    label: "ส้ม/ทอง",
    btn: "border-amber-400/40 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30",
  },
  cyan: {
    label: "ฟ้า",
    btn: "border-cyan-400/40 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30",
  },
  emerald: {
    label: "เขียว",
    btn: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25",
  },
  rose: {
    label: "แดง",
    btn: "border-rose-400/40 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30",
  },
  indigo: {
    label: "น้ำเงิน",
    btn: "border-indigo-400/40 bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30",
  },
  purple: {
    label: "ม่วง",
    btn: "border-purple-400/40 bg-purple-500/15 text-purple-200 hover:bg-purple-500/25",
  },
  slate: {
    label: "เทา",
    btn: "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10",
  },
};

const QUICK_ACTION_BUILTINS: { value: string; label: string }[] = [
  { value: "", label: "ไม่มี (ใช้เฉพาะ Config ที่แนบ)" },
  { value: "start_summer_farm", label: "☀️ เปิดโหมด Summer Hunt" },
  { value: "start_story_farm", label: "📖 เปิดโหมด Story Farm" },
  { value: "stop_all", label: "🛑 หยุดบอททั้งหมด" },
  { value: "rejoin_lobby", label: "🏠 วาร์ปกลับ Lobby" },
  { value: "toggle_ui", label: "👁️ ซ่อน/เปิดหน้าต่าง UI" },
  { value: "save_config", label: "💾 เซฟ Config ลงไฟล์" },
  { value: "reload_hub", label: "🔄 รีโหลด Hub" },
];

function summarizeConfigText(raw: string): { valid: boolean; summary: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, summary: "" };
  try {
    const cleaned = trimmed.startsWith("BBP1;") ? trimmed.slice(5) : trimmed;
    const obj = JSON.parse(cleaned) as Record<string, Record<string, unknown>>;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { valid: false, summary: "ต้องเป็น JSON Object หรือโค้ด BBP1;..." };
    }
    const parts: string[] = [];
    if (obj.summer?.AutoJoinSummerHunt) parts.push("☀️ Summer Hunt: ON");
    if (obj.main?.AutoJoin) {
      parts.push(`🏰 AutoJoin: ${String(obj.main.ModeKind || "Story")} (${String(obj.main.WorldId || "-")})`);
    }
    if (obj.place?.AutoPlace) parts.push("⚔️ AutoPlace: ON");
    if (obj.main?.AutoLeave) parts.push("🚪 AutoLeave: ON");
    if (obj.main?.AutoReplay) parts.push("🔁 AutoReplay: ON");
    if (obj.webhook?.Enabled) parts.push("🔔 Webhook: ON");
    return {
      valid: true,
      summary: parts.length > 0 ? parts.join(" | ") : `JSON ถูกต้อง (${Object.keys(obj).join(", ")})`,
    };
  } catch {
    return { valid: false, summary: "❌ โค้ด BBP1; / JSON ไม่ถูกต้อง" };
  }
}

type ControlTab =
  | "place"
  | "main"
  | "summer"
  | "events"
  | "misc"
  | "import";

const LOADER_SCRIPT =
  'loadstring(game:HttpGet("https://raw.githubusercontent.com/PeeKillxa/AA_BBPCENTER/main/AutoHub_AllInOne.luau"))()';

const ENGINE_BADGES: { key: string; label: string }[] = [
  { key: "main", label: "MAIN" },
  { key: "place", label: "PLACE" },
  { key: "summer", label: "SUMMER" },
  { key: "events", label: "EVENTS" },
  { key: "extras", label: "EXTRAS" },
  { key: "misc", label: "MISC" },
  { key: "webhook", label: "HOOK" },
];

const MODE_KINDS = [
  "Story",
  "Legend",
  "Raid",
  "Mansion",
  "Challenge",
  "Portal",
  "Artifact",
];

function boolVal(
  sec: Record<string, unknown> | undefined,
  key: string,
  fallback = false
): boolean {
  if (!sec || sec[key] === undefined) return fallback;
  return Boolean(sec[key]);
}

function strVal(
  sec: Record<string, unknown> | undefined,
  key: string,
  fallback = ""
): string {
  if (!sec || sec[key] === undefined || sec[key] === null) return fallback;
  return String(sec[key]);
}

function numVal(
  sec: Record<string, unknown> | undefined,
  key: string,
  fallback = 0
): number {
  if (!sec || sec[key] === undefined || sec[key] === null) return fallback;
  const n = Number(sec[key]);
  return Number.isFinite(n) ? n : fallback;
}

function ToggleRow({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition disabled:opacity-50 ${
        checked
          ? "border-cyan-400/40 bg-cyan-500/15 text-cyan-100"
          : "border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/5"
      }`}
    >
      <div className="min-w-0">
        <div className="text-xs sm:text-sm font-bold truncate">{label}</div>
        {hint && (
          <div className="text-[10px] text-slate-400 truncate mt-0.5">{hint}</div>
        )}
      </div>
      <span
        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-black ${
          checked
            ? "bg-emerald-400 text-slate-950"
            : "bg-slate-800 text-slate-400"
        }`}
      >
        {checked ? "ON" : "OFF"}
      </span>
    </button>
  );
}

function NumberInputRow({
  label,
  value,
  onCommit,
  disabled,
  step = 1,
  min = 0,
}: {
  label: string;
  value: number;
  onCommit: (next: number) => void;
  disabled?: boolean;
  step?: number;
  min?: number;
}) {
  const [draft, setDraft] = useState<string>(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2">
      <span className="text-xs font-bold text-slate-300 truncate">{label}</span>
      <div className="flex items-center gap-1.5 shrink-0">
        <input
          type="number"
          min={min}
          step={step}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          className="w-20 rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-xs font-mono text-cyan-200 focus:border-cyan-400 focus:outline-none"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => onCommit(Number(draft || 0))}
          className="rounded-lg border border-cyan-400/35 bg-cyan-500/20 px-2.5 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50"
        >
          ตั้ง
        </button>
      </div>
    </div>
  );
}

function TextInputRow({
  label,
  value,
  placeholder,
  onCommit,
  disabled,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string>(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);

  return (
    <div className="space-y-1 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2.5">
      <label className="block text-xs font-bold text-slate-300">{label}</label>
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={draft}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          className="flex-1 min-w-0 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => onCommit(draft)}
          className="shrink-0 rounded-lg border border-cyan-400/35 bg-cyan-500/20 px-3 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50"
        >
          ส่ง
        </button>
      </div>
    </div>
  );
}

export default function RemoteScriptControlPage() {
  const [clients, setClients] = useState<RemoteClient[]>([]);
  const [presets, setPresets] = useState<QuickActionPreset[]>([]);
  const [managePresetsMode, setManagePresetsMode] = useState<boolean>(false);
  const [showPresetModal, setShowPresetModal] = useState<boolean>(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState<string>("");
  const [presetIcon, setPresetIcon] = useState<string>("☀️");
  const [presetColor, setPresetColor] = useState<QuickActionColor>("amber");
  const [presetQuickAction, setPresetQuickAction] = useState<string>("");
  const [presetConfigRaw, setPresetConfigRaw] = useState<string>("");
  const [savingPreset, setSavingPreset] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [storageMode, setStorageMode] = useState<string>("local-kv");
  const [inspectedId, setInspectedId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [activeTab, setActiveTab] = useState<ControlTab>("place");
  const [busyCmd, setBusyCmd] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [importDraft, setImportDraft] = useState<string>("");
  const [copiedScript, setCopiedScript] = useState<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const loadClients = useCallback(async () => {
    try {
      const res = await fetch("/api/remote", { cache: "no-store" });
      const data = await res.json();
      if (data.ok && Array.isArray(data.clients)) {
        const list = data.clients as RemoteClient[];
        setClients(list);
        if (Array.isArray(data.presets)) {
          setPresets(data.presets as QuickActionPreset[]);
        }
        if (data.storage_mode) setStorageMode(String(data.storage_mode));
        setInspectedId((prev) => {
          if (prev && list.some((c) => c.user_id === prev)) return prev;
          return list[0]?.user_id ?? null;
        });
      }
    } catch {
      // ignore network hiccup
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClients();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadClients();
    }, 4000);
    return () => clearInterval(timer);
  }, [loadClients]);

  const inspectedClient = useMemo(
    () => clients.find((c) => c.user_id === inspectedId) || clients[0] || null,
    [clients, inspectedId]
  );

  // Target IDs: checked IDs if any are checked; otherwise ONLY the inspected account
  const targetIds = useMemo(() => {
    if (selectedIds.length > 0) return selectedIds;
    return inspectedClient ? [inspectedClient.user_id] : [];
  }, [selectedIds, inspectedClient]);

  const targetClients = useMemo(() => {
    const idSet = new Set(targetIds);
    return clients.filter((c) => idSet.has(c.user_id));
  }, [clients, targetIds]);

  const toggleCheckedId = (uid: number) => {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const applyOptimisticPatch = (
    section: string,
    patch: Record<string, unknown>,
    ids: number[]
  ) => {
    const idSet = new Set(ids);
    setClients((prev) =>
      prev.map((c) => {
        if (!idSet.has(c.user_id)) return c;
        const nextConfig = { ...(c.config || {}) };
        const prevSec = (nextConfig[section] || {}) as Record<string, unknown>;
        nextConfig[section] = { ...prevSec, ...patch };
        return { ...c, config: nextConfig, pending_count: c.pending_count + 1 };
      })
    );
  };

  const sendCommand = async (
    type: "patch_config" | "import_config" | "quick_action",
    payload: Record<string, unknown>,
    label: string,
    optimisticSection?: string,
    optimisticPatch?: Record<string, unknown>
  ) => {
    if (targetIds.length === 0) {
      showToast("⚠️ กรุณาเลือกไอดีเป้าหมายอย่างน้อย 1 ไอดี");
      return;
    }
    if (optimisticSection && optimisticPatch) {
      applyOptimisticPatch(optimisticSection, optimisticPatch, targetIds);
    }
    setBusyCmd(true);
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_command",
          target_user_ids: targetIds,
          type,
          payload,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        const names = targetClients.map((c) => `@${c.username}`).join(", ");
        showToast(`✅ ส่ง "${label}" → ${names || `${targetIds.length} ไอดี`}`);
      } else {
        showToast(`❌ ส่งคำสั่งไม่สำเร็จ: ${data.error || "error"}`);
      }
    } catch {
      showToast("❌ เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    } finally {
      setBusyCmd(false);
    }
  };

  const patchSection = (
    section: string,
    patch: Record<string, unknown>,
    label: string
  ) => {
    sendCommand("patch_config", { [section]: patch }, label, section, patch);
  };

  const handleRunPreset = async (preset: QuickActionPreset) => {
    if (targetIds.length === 0) {
      showToast("⚠️ กรุณาเลือกไอดีเป้าหมายอย่างน้อย 1 ไอดี");
      return;
    }
    setBusyCmd(true);
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run_preset",
          preset_id: preset.id,
          target_user_ids: targetIds,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        const names = targetClients.map((c) => `@${c.username}`).join(", ");
        showToast(
          `⚡ ใช้คำสั่งด่วน "${preset.name}" → ${names || `${targetIds.length} ไอดี`}`
        );
      } else {
        showToast(`❌ ${data.error || "สั่งไม่สำเร็จ"}`);
      }
    } catch {
      showToast("❌ เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    } finally {
      setBusyCmd(false);
    }
  };

  const openCreatePresetModal = () => {
    setEditingPresetId(null);
    setPresetName("");
    setPresetIcon("⚡");
    setPresetColor("amber");
    setPresetQuickAction("");
    setPresetConfigRaw("");
    setShowPresetModal(true);
  };

  const openEditPresetModal = (preset: QuickActionPreset) => {
    setEditingPresetId(preset.id);
    setPresetName(preset.name);
    setPresetIcon(preset.icon || "⚡");
    setPresetColor(preset.color || "cyan");
    setPresetQuickAction(preset.quick_action || "");
    setPresetConfigRaw(
      preset.config && Object.keys(preset.config).length > 0
        ? `BBP1;${JSON.stringify(preset.config)}`
        : ""
    );
    setShowPresetModal(true);
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) {
      showToast("⚠️ กรุณาตั้งชื่อคำสั่งด่วน");
      return;
    }
    if (!presetConfigRaw.trim() && !presetQuickAction) {
      showToast("⚠️ กรุณาใส่ Config หรือเลือกคำสั่งเสริมอย่างน้อย 1 อย่าง");
      return;
    }
    setSavingPreset(true);
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_preset",
          id: editingPresetId || undefined,
          name: presetName.trim(),
          icon: presetIcon.trim() || "⚡",
          color: presetColor,
          quick_action: presetQuickAction,
          config_raw: presetConfigRaw.trim(),
        }),
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.presets)) {
        setPresets(data.presets);
        setShowPresetModal(false);
        showToast(
          editingPresetId
            ? `✅ แก้ไขคำสั่งด่วน "${presetName.trim()}" แล้ว`
            : `🎉 สร้างคำสั่งด่วน "${presetName.trim()}" เรียบร้อย!`
        );
      } else {
        showToast(`❌ ${data.error || "บันทึกไม่สำเร็จ"}`);
      }
    } catch {
      showToast("❌ เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeletePreset = async (preset: QuickActionPreset) => {
    if (!confirm(`ต้องการลบคำสั่งด่วน "${preset.name}" ใช่หรือไม่?`)) return;
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_preset", id: preset.id }),
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.presets)) {
        setPresets(data.presets);
        showToast(`🗑️ ลบคำสั่งด่วน "${preset.name}" แล้ว`);
      }
    } catch {
      showToast("❌ ลบไม่สำเร็จ");
    }
  };

  const handleResetPresets = async () => {
    if (!confirm("ต้องการคืนค่าปุ่มคำสั่งด่วนเริ่มต้นทั้งหมดหรือไม่?")) return;
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset_presets" }),
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.presets)) {
        setPresets(data.presets);
        setManagePresetsMode(false);
        showToast("🔄 คืนค่าคำสั่งด่วนเริ่มต้นเรียบร้อย");
      }
    } catch {
      // ignore
    }
  };

  const handleCopyConfigToSelected = async () => {
    if (!inspectedClient) return;
    const targets = selectedIds.filter((id) => id !== inspectedClient.user_id);
    if (targets.length === 0) {
      showToast("⚠️ กรุณาติ๊กเลือกไอดีปลายทางอย่างน้อย 1 ไอดี (คนละตัวกับต้นทาง)");
      return;
    }
    setBusyCmd(true);
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "copy_config",
          source_user_id: inspectedClient.user_id,
          target_user_ids: targets,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(
          `📋 ก๊อป Config จาก @${inspectedClient.username} → ${targets.length} ไอดีเรียบร้อย!`
        );
      } else {
        showToast(`❌ ${data.error || "ก๊อปไม่สำเร็จ"}`);
      }
    } finally {
      setBusyCmd(false);
    }
  };

  const handleImportConfig = async () => {
    const raw = importDraft.trim();
    if (!raw) {
      showToast("⚠️ กรุณาวาง JSON หรือโค้ด BBP1;... ก่อน");
      return;
    }
    try {
      const cleaned = raw.startsWith("BBP1;") ? raw.slice(5) : raw;
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      await sendCommand("import_config", { config: parsed }, "นำเข้า Config");
      setImportDraft("");
    } catch {
      showToast("❌ โค้ด/JSON Config ไม่ถูกต้อง");
    }
  };

  const handleClearPending = async () => {
    if (targetIds.length === 0) return;
    await fetch("/api/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "clear_commands", target_user_ids: targetIds }),
    });
    showToast("🧹 ล้างคิวคำสั่งค้างของไอดีที่เลือกแล้ว");
    loadClients();
  };

  const handleRemoveClient = async (uid: number, username: string) => {
    await fetch("/api/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "remove_client", user_id: uid }),
    });
    setSelectedIds((prev) => prev.filter((id) => id !== uid));
    showToast(`🗑️ ลบ @${username} ออกจากรายการแล้ว`);
    loadClients();
  };

  const handleRemoveOffline = async () => {
    const offline = clients.filter((c) => !c.online);
    for (const c of offline) {
      await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove_client", user_id: c.user_id }),
      });
    }
    showToast(`🧹 ลบตัวออฟไลน์ ${offline.length} รายการแล้ว`);
    loadClients();
  };

  const cfg = inspectedClient?.config || {};
  const placeCfg = (cfg.place || {}) as Record<string, unknown>;
  const mainCfg = (cfg.main || {}) as Record<string, unknown>;
  const summerCfg = (cfg.summer || {}) as Record<string, unknown>;
  const eventsCfg = (cfg.events || {}) as Record<string, unknown>;
  const extrasCfg = (cfg.extras || {}) as Record<string, unknown>;
  const miscCfg = (cfg.misc || {}) as Record<string, unknown>;
  const webhookCfg = (cfg.webhook || {}) as Record<string, unknown>;

  const slotEnabled = (placeCfg.SlotEnabled || {}) as Record<string, boolean>;
  const slotLimit = (placeCfg.SlotLimit || {}) as Record<string, number>;

  const onlineClients = clients.filter((c) => c.online);

  return (
    <div className="min-h-screen bg-[#070913] text-slate-100 selection:bg-cyan-500/30">
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 rounded-2xl border border-cyan-400/40 bg-slate-900/95 px-4 py-3 text-sm font-semibold text-cyan-200 shadow-2xl backdrop-blur-xl">
          {toastMsg}
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
        {/* Header */}
        <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between rounded-3xl border border-white/10 bg-slate-900/75 p-5 sm:p-6 backdrop-blur-xl">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-cyan-500/15 px-3 py-0.5 text-xs font-bold text-cyan-300">
                🎛️ AA_BBPCENTER REMOTE CONTROL
              </span>
              <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                ออนไลน์ {onlineClients.length} / {clients.length} จอ ({storageMode})
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              สั่งการสคริปต์ AA_BBPCENTER ผ่านเว็บ (แยกทีละไอดี)
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              กดเลือกไอดีฝั่งซ้าย หรือติ๊กเลือกหลายไอดีเฉพาะเจาะจง — คำสั่งจะส่งเฉพาะไอดีที่เป็นเป้าหมายเท่านั้น ไม่กระจายมั่วทุกจอ
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadClients}
              className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 transition"
            >
              ↻ รีเฟรช ({clients.length})
            </button>
            {clients.some((c) => !c.online) && (
              <button
                type="button"
                onClick={handleRemoveOffline}
                className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/20 transition"
              >
                🧹 ลบตัวออฟไลน์
              </button>
            )}
          </div>
        </header>

        {/* Main 12-Col Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT: Account List & Multi-ID Target Selector */}
          <section className="lg:col-span-4 rounded-3xl border border-white/10 bg-slate-900/75 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-black text-white">
                🎮 รายชื่อไอดีในเกม ({clients.length})
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(onlineClients.map((c) => c.user_id))
                  }
                  className="rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/20"
                >
                  ติ๊กออนไลน์ทั้งหมด
                </button>
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-bold text-slate-300 hover:bg-white/10"
                  >
                    ล้าง ({selectedIds.length})
                  </button>
                )}
              </div>
            </div>

            {loading ? (
              <div className="py-12 text-center text-xs text-slate-400">
                กำลังโหลดรายชื่อไอดี...
              </div>
            ) : clients.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/15 bg-slate-950/60 p-5 text-center space-y-2">
                <p className="text-sm font-bold text-slate-200">
                  ยังไม่มีจอรัน AA_BBPCENTER เชื่อมต่อเข้ามา
                </p>
                <p className="text-xs text-slate-400">
                  เอาคำสั่งนี้ไปรันในเกมก่อน แล้วจอจะเด้งขึ้นมาตรงนี้อัตโนมัติภายใน 4 วินาที:
                </p>
                <code className="block rounded-xl bg-slate-900 p-2 text-[10px] text-cyan-300 break-all font-mono">
                  {LOADER_SCRIPT}
                </code>
              </div>
            ) : (
              <div className="space-y-2 max-h-[680px] overflow-y-auto pr-1">
                {clients.map((c) => {
                  const isInspected = inspectedClient?.user_id === c.user_id;
                  const isChecked = selectedIds.includes(c.user_id);
                  return (
                    <div
                      key={c.user_id}
                      onClick={() => setInspectedId(c.user_id)}
                      className={`cursor-pointer rounded-2xl border p-3 transition space-y-2 ${
                        isInspected
                          ? "border-cyan-400/60 bg-cyan-950/30 shadow-lg shadow-cyan-500/10"
                          : "border-white/10 bg-slate-950/60 hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleCheckedId(c.user_id)}
                            className="h-4 w-4 rounded accent-cyan-400 shrink-0 cursor-pointer"
                            title="ติ๊กเพื่อสั่งการไอดีนี้"
                          />
                          <img
                            src={c.avatar_url}
                            alt={c.username}
                            className="h-10 w-10 rounded-xl border border-white/10 bg-slate-800 object-cover shrink-0"
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (img.dataset.fallbackApplied) return;
                              img.dataset.fallbackApplied = "1";
                              const ch = (c.username || "R").slice(0, 2).toUpperCase();
                              img.src = `data:image/svg+xml;utf8,${encodeURIComponent(
                                `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#0f172a"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#67e8f9" font-family="sans-serif" font-weight="800" font-size="30">${ch}</text></svg>`
                              )}`;
                            }}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-extrabold text-white truncate">
                                @{c.username}
                              </span>
                              <span
                                className={`h-2 w-2 rounded-full shrink-0 ${
                                  c.online
                                    ? "bg-emerald-400 animate-pulse"
                                    : "bg-rose-500"
                                }`}
                              />
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {c.in_lobby ? "🏠 Lobby" : "⚔️ In-Match"} •{" "}
                              {c.map_name || `Place ${c.place_id}`}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                              c.online
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/30"
                                : "bg-rose-500/20 text-rose-300 border border-rose-400/30"
                            }`}
                          >
                            {c.online
                              ? "ONLINE"
                              : `OFF ${c.seconds_since_seen}s`}
                          </span>
                          {!c.online && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveClient(c.user_id, c.username);
                              }}
                              className="text-[10px] text-rose-400 hover:underline"
                            >
                              ลบ
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Running Engines + Pending Queue */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap gap-1">
                          {ENGINE_BADGES.map((b) => {
                            const on = Boolean(c.running?.[b.key]);
                            return (
                              <span
                                key={b.key}
                                className={`rounded px-1.5 py-0.5 text-[9px] font-black ${
                                  on
                                    ? "bg-emerald-500/25 text-emerald-200 border border-emerald-400/40"
                                    : "bg-slate-900 text-slate-500 border border-white/5"
                                }`}
                              >
                                {b.label}
                              </span>
                            );
                          })}
                        </div>
                        {c.pending_count > 0 && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            คิว {c.pending_count}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* RIGHT: Targeted Controller */}
          <section className="lg:col-span-8 space-y-4">
            {/* Target Banner */}
            <div className="rounded-2xl border border-cyan-400/35 bg-cyan-950/25 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs sm:text-sm font-bold text-cyan-100">
                🎯 เป้าหมายคำสั่งตอนนี้:{" "}
                {targetClients.length === 0 ? (
                  <span className="text-slate-400">ยังไม่ได้เลือกไอดี</span>
                ) : selectedIds.length > 0 ? (
                  <span className="text-amber-300">
                    {targetClients.length} ไอดีที่ติ๊กเลือก (
                    {targetClients.map((c) => `@${c.username}`).join(", ")})
                  </span>
                ) : (
                  <span className="text-emerald-300">
                    เฉพาะ 1 ไอดีที่กำลังดู (@{targetClients[0].username})
                  </span>
                )}
              </div>
              {targetIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearPending}
                  className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-white/10"
                >
                  🧹 ล้างคิวคำสั่งค้าง
                </button>
              )}
            </div>

            {/* Quick Actions Bar */}
            <div className="rounded-3xl border border-white/10 bg-slate-900/75 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-black uppercase tracking-wider text-slate-400">
                  ⚡ คำสั่งด่วน ({presets.length} ปุ่ม — ยิงตรงเข้าไอดีเป้าหมาย)
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={openCreatePresetModal}
                    className="rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-2.5 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/30 transition"
                  >
                    ＋ สร้างคำสั่งด่วน
                  </button>
                  <button
                    type="button"
                    onClick={() => setManagePresetsMode((v) => !v)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      managePresetsMode
                        ? "border-amber-400/50 bg-amber-500/25 text-amber-200"
                        : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {managePresetsMode ? "✓ เสร็จสิ้น" : "✏️ แก้ไข / ลบปุ่ม"}
                  </button>
                  {managePresetsMode && (
                    <button
                      type="button"
                      onClick={handleResetPresets}
                      className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-bold text-slate-400 hover:text-white"
                      title="คืนค่าปุ่มเริ่มต้น"
                    >
                      ↺ คืนค่าเดิม
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {presets.map((preset) => {
                  const style =
                    PRESET_COLOR_STYLES[preset.color || "cyan"]?.btn ||
                    PRESET_COLOR_STYLES.cyan.btn;
                  const hasCfg =
                    Boolean(preset.config) &&
                    Object.keys(preset.config || {}).length > 0;
                  return (
                    <div
                      key={preset.id}
                      className="inline-flex items-center gap-1"
                    >
                      <button
                        type="button"
                        disabled={busyCmd || !inspectedClient}
                        onClick={() => handleRunPreset(preset)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-50 ${style}`}
                        title={
                          hasCfg
                            ? "กดเพื่อส่ง Config + คำสั่งด่วนนี้เข้าไอดีเป้าหมาย"
                            : "กดเพื่อส่งคำสั่งด่วนนี้เข้าไอดีเป้าหมาย"
                        }
                      >
                        <span>{preset.icon || "⚡"}</span>
                        <span>{preset.name}</span>
                        {hasCfg && (
                          <span className="rounded bg-black/30 px-1.5 py-0.2 text-[9px] font-black uppercase tracking-wider border border-white/15">
                            CFG
                          </span>
                        )}
                      </button>
                      {managePresetsMode && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditPresetModal(preset)}
                            className="rounded-lg border border-white/15 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                            title="แก้ไขคำสั่งด่วนนี้"
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePreset(preset)}
                            className="rounded-lg border border-rose-500/35 bg-rose-950/60 px-2 py-1.5 text-[11px] text-rose-300 hover:bg-rose-500/25"
                            title="ลบคำสั่งด่วนนี้"
                          >
                            🗑️
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}

                {clients.length > 1 && inspectedClient && (
                  <button
                    type="button"
                    disabled={busyCmd || selectedIds.length === 0}
                    onClick={handleCopyConfigToSelected}
                    className="rounded-xl border border-teal-400/40 bg-teal-500/15 px-3 py-2 text-xs font-bold text-teal-200 hover:bg-teal-500/25 disabled:opacity-40"
                    title="คัดลอกค่าตั้งค่าทั้งหมดจากไอดีที่กำลังดู ไปยังไอดีอื่นๆ ที่ติ๊กเลือกไว้"
                  >
                    📋 ก๊อป Config ไอดีนี้ → ไอดีที่ติ๊ก
                  </button>
                )}
              </div>
            </div>

            {/* Category Tabs + Controls */}
            <div className="rounded-3xl border border-white/10 bg-slate-900/75 p-4 space-y-4">
              <div className="flex flex-wrap gap-1.5 border-b border-white/10 pb-3">
                {[
                  { id: "place", label: "⚔️ Placement & Wave" },
                  { id: "main", label: "🏰 Main & Lobby" },
                  { id: "summer", label: "☀️ Summer Hunt" },
                  { id: "events", label: "🌀 Events & Extras" },
                  { id: "misc", label: "⚙️ Misc & Webhook" },
                  { id: "import", label: "📥 Import & Script" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as ControlTab)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                      activeTab === t.id
                        ? "bg-cyan-500/25 text-cyan-200 border border-cyan-400/50"
                        : "bg-slate-950/60 text-slate-400 border border-white/10 hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {!inspectedClient && activeTab !== "import" ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  ยังไม่มีไอดีที่เชื่อมต่อ — เปิดแท็บ 📥 Import & Script เพื่อก๊อปสคริปต์ไปรันในเกม
                </div>
              ) : (
                <>
                  {/* TAB 1: PLACEMENT */}
                  {activeTab === "place" && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {[
                          ["AutoPlace", "Auto Place (วางตัวอัตโนมัติ)"],
                          ["AutoUpgrade", "Auto Upgrade (อัปเกรด)"],
                          ["AutoStart", "Auto Start (กดเริ่มเวฟ)"],
                          ["AutoSkip", "Auto Skip Wave"],
                          ["PlaceFarms", "วางตัวฟาร์มเงิน"],
                          ["FarmsBeforeAttackers", "วางตัวฟาร์มก่อนตัวตี"],
                          ["UpgradeFarmsFirst", "อัปตัวฟาร์มก่อน"],
                          ["SmartFarmUpgrade", "Smart Farm Upgrade"],
                          ["AutoUseAbilities", "Auto Use Abilities"],
                          ["AntiPunishments", "Anti Punishments"],
                          ["AutoCommander", "Auto Commander Buff"],
                          ["AutoWindsong", "Auto Windsong Buff"],
                          ["AutoElfy", "Auto Elfy Buff"],
                          ["AutoSellFarmsAtWave", "ขายตัวฟาร์มตามเวฟ"],
                          ["AutoSellAllAtWave", "ขายทุกตัวตามเวฟ"],
                        ].map(([key, label]) => (
                          <ToggleRow
                            key={key}
                            label={label}
                            checked={boolVal(placeCfg, key)}
                            disabled={busyCmd}
                            onChange={(v) => patchSection("place", { [key]: v }, label)}
                          />
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <NumberInputRow
                          label="ขายตัวฟาร์มที่เวฟ (SellFarmsWave)"
                          value={numVal(placeCfg, "SellFarmsWave", 15)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("place", { SellFarmsWave: v }, "SellFarmsWave")
                          }
                        />
                        <NumberInputRow
                          label="ขายทุกตัวที่เวฟ (SellAllWave)"
                          value={numVal(placeCfg, "SellAllWave", 25)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("place", { SellAllWave: v }, "SellAllWave")
                          }
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="text-xs font-bold text-slate-300">
                          สล็อตตัวละคร Slot 1 – Slot 6 (เปิด/ปิด & จำกัดจำนวนวาง)
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                          {[1, 2, 3, 4, 5, 6].map((slot) => {
                            const sKey = String(slot);
                            const enabled = slotEnabled[sKey] !== false;
                            const limit = Number(slotLimit[sKey] ?? 6);
                            return (
                              <div
                                key={slot}
                                className="rounded-xl border border-white/10 bg-slate-950/70 p-2.5 space-y-2"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-black text-white">
                                    Slot {slot}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busyCmd}
                                    onClick={() =>
                                      patchSection(
                                        "place",
                                        {
                                          SlotEnabled: {
                                            ...slotEnabled,
                                            [sKey]: !enabled,
                                          },
                                        },
                                        `Slot ${slot}`
                                      )
                                    }
                                    className={`rounded px-2 py-0.5 text-[10px] font-black ${
                                      enabled
                                        ? "bg-emerald-400 text-slate-950"
                                        : "bg-slate-800 text-slate-400"
                                    }`}
                                  >
                                    {enabled ? "ON" : "OFF"}
                                  </button>
                                </div>
                                <div className="flex items-center gap-1">
                                  <span className="text-[10px] text-slate-400">
                                    Max:
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busyCmd}
                                    onClick={() => {
                                      const nextLim = limit >= 6 ? 1 : limit + 1;
                                      patchSection(
                                        "place",
                                        {
                                          SlotLimit: {
                                            ...slotLimit,
                                            [sKey]: nextLim,
                                          },
                                        },
                                        `Slot ${slot} Limit=${nextLim}`
                                      );
                                    }}
                                    className="flex-1 rounded bg-slate-900 border border-white/10 py-0.5 text-xs font-mono font-bold text-cyan-200 hover:bg-slate-800"
                                  >
                                    {limit}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 2: MAIN & LOBBY */}
                  {activeTab === "main" && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400">
                            โหมด (ModeKind)
                          </label>
                          <select
                            value={strVal(mainCfg, "ModeKind", "Story")}
                            disabled={busyCmd}
                            onChange={(e) =>
                              patchSection(
                                "main",
                                { ModeKind: e.target.value },
                                `Mode=${e.target.value}`
                              )
                            }
                            className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-cyan-200 focus:outline-none"
                          >
                            {MODE_KINDS.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400">
                            ระดับความยาก (Difficulty)
                          </label>
                          <select
                            value={strVal(mainCfg, "Difficulty", "Normal")}
                            disabled={busyCmd}
                            onChange={(e) =>
                              patchSection(
                                "main",
                                { Difficulty: e.target.value },
                                `Difficulty=${e.target.value}`
                              )
                            }
                            className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-amber-200 focus:outline-none"
                          >
                            <option value="Normal">Normal</option>
                            <option value="Hard">Hard</option>
                          </select>
                        </div>

                        <NumberInputRow
                          label="Act ด่าน"
                          min={1}
                          value={numVal(mainCfg, "Act", 1)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("main", { Act: v }, `Act=${v}`)
                          }
                        />
                      </div>

                      <TextInputRow
                        label="WorldId / แมพ (เช่น aot, namek, tokyo_ghoul)"
                        value={strVal(mainCfg, "WorldId", "aot")}
                        onCommit={(v) =>
                          patchSection("main", { WorldId: v }, `WorldId=${v}`)
                        }
                        disabled={busyCmd}
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {[
                          ["AutoJoin", "Auto Join (เข้าแมพจาก Lobby)"],
                          ["AutoStartLobby", "Auto Start ในห้อง Lobby"],
                          ["FriendsOnly", "Friends Only (ห้องส่วนตัว)"],
                          ["FindMatch", "Find Match (จับคู่)"],
                          ["JoinLastAct", "Join Last Act"],
                          ["AutoReplay", "Auto Replay (เล่นซ้ำหลังจบ)"],
                          ["AutoNextStory", "Auto Next Story"],
                          ["AutoNextRoom", "Auto Next Room (Mansion)"],
                          ["AutoNextPortal", "Auto Next Portal"],
                          ["AutoLeave", "Auto Leave หลังจบด่าน"],
                          ["AutoJoinOtherPortals", "Auto Join Portals"],
                          ["AutoDeletePortals", "Auto Delete Portals"],
                          ["VoteLoseAtWave", "Vote Lose ตามเวฟ"],
                          ["AutoLeaveAtWave", "ออกด่านตามเวฟ"],
                        ].map(([key, label]) => (
                          <ToggleRow
                            key={key}
                            label={label}
                            checked={boolVal(mainCfg, key)}
                            disabled={busyCmd}
                            onChange={(v) => patchSection("main", { [key]: v }, label)}
                          />
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <NumberInputRow
                          label="VoteLoseWave"
                          min={1}
                          value={numVal(mainCfg, "VoteLoseWave", 15)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("main", { VoteLoseWave: v }, "VoteLoseWave")
                          }
                        />
                        <NumberInputRow
                          label="LeaveWave"
                          min={1}
                          value={numVal(mainCfg, "LeaveWave", 20)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("main", { LeaveWave: v }, "LeaveWave")
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* TAB 3: SUMMER HUNT */}
                  {activeTab === "summer" && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400">
                            เข้าด้วย (JoinWith)
                          </label>
                          <select
                            value={strVal(summerCfg, "JoinWith", "Own Room")}
                            disabled={busyCmd}
                            onChange={(e) =>
                              patchSection(
                                "summer",
                                { JoinWith: e.target.value },
                                `JoinWith=${e.target.value}`
                              )
                            }
                            className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-amber-200 focus:outline-none"
                          >
                            <option value="Own Room">Own Room</option>
                            <option value="Random">Random</option>
                            <option value="Matchmaking">Matchmaking</option>
                          </select>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400">
                            เลือกการ์ด (PickMode)
                          </label>
                          <select
                            value={strVal(summerCfg, "PickMode", "Smart")}
                            disabled={busyCmd}
                            onChange={(e) =>
                              patchSection(
                                "summer",
                                { PickMode: e.target.value },
                                `PickMode=${e.target.value}`
                              )
                            }
                            className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-cyan-200 focus:outline-none"
                          >
                            <option value="Smart">Smart</option>
                            <option value="Priority">Priority</option>
                            <option value="Random">Random</option>
                          </select>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400">
                            Smart Level
                          </label>
                          <select
                            value={strVal(summerCfg, "SmartLevel", "Balanced")}
                            disabled={busyCmd}
                            onChange={(e) =>
                              patchSection(
                                "summer",
                                { SmartLevel: e.target.value },
                                `SmartLevel=${e.target.value}`
                              )
                            }
                            className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-emerald-200 focus:outline-none"
                          >
                            <option value="Balanced">Balanced</option>
                            <option value="Aggressive">Aggressive</option>
                            <option value="Safe">Safe</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {[
                          ["AutoJoinSummerHunt", "Auto Join Summer Hunt"],
                          ["AutoPickCards", "Auto Pick Cards (เลือกการ์ด)"],
                          ["BestForEventCurrency", "เน้นเหรียญอีเว้นสูงสุด"],
                          ["AutoClaimMapBoard", "Auto Claim Map Board"],
                          ["AutoEventQuests", "Auto Event Quests"],
                          ["AutoBuyTravelingMerchant", "Auto ซื้อร้านพ่อค้า"],
                          ["AutoDeleteCharms", "Auto Delete Charms"],
                          ["LeaveIfLowLevelPlayer", "ออกถ้าเจอคนเวลน้อย"],
                          ["LeaveIfFewPlayers", "ออกถ้าคนในห้องน้อย"],
                        ].map(([key, label]) => (
                          <ToggleRow
                            key={key}
                            label={label}
                            checked={boolVal(summerCfg, key)}
                            disabled={busyCmd}
                            onChange={(v) => patchSection("summer", { [key]: v }, label)}
                          />
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <NumberInputRow
                          label="KeepSummerPearls"
                          value={numVal(summerCfg, "KeepSummerPearls", 0)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection(
                              "summer",
                              { KeepSummerPearls: v },
                              "KeepSummerPearls"
                            )
                          }
                        />
                        <NumberInputRow
                          label="KeepGems"
                          value={numVal(summerCfg, "KeepGems", 0)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("summer", { KeepGems: v }, "KeepGems")
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* TAB 4: EVENTS & EXTRAS */}
                  {activeTab === "events" && (
                    <div className="space-y-4">
                      <div className="text-xs font-bold text-slate-400">
                        🌀 Events (Misty Village / Tower / Dungeon)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {[
                          ["AutoJoinMistyVillage", "Auto Join Misty Village"],
                          ["AutoMistyQuests", "Auto Misty Quests"],
                          ["AutoJoinEventTower", "Auto Join Event Tower"],
                          ["AutoNextEventFloor", "Auto Next Event Floor"],
                          ["AutoDungeon", "Auto Dungeon"],
                          ["AutoOpenChests", "Auto Open Chests"],
                          ["AutoFarmKeys", "Auto Farm Keys"],
                          ["AutoCursedWomb", "Auto Cursed Womb"],
                          ["AutoLeaveDungeon", "Auto Leave Dungeon"],
                        ].map(([key, label]) => (
                          <ToggleRow
                            key={key}
                            label={label}
                            checked={boolVal(eventsCfg, key)}
                            disabled={busyCmd}
                            onChange={(v) => patchSection("events", { [key]: v }, label)}
                          />
                        ))}
                      </div>

                      <div className="text-xs font-bold text-slate-400 pt-2">
                        ✨ Extras (Relics / Evolve)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {[
                          ["AutoRelics", "Auto Craft Relics"],
                          ["AutoEvolve", "Auto Evolve Units"],
                        ].map(([key, label]) => (
                          <ToggleRow
                            key={key}
                            label={label}
                            checked={boolVal(extrasCfg, key)}
                            disabled={busyCmd}
                            onChange={(v) => patchSection("extras", { [key]: v }, label)}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* TAB 5: MISC & WEBHOOK */}
                  {activeTab === "misc" && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {[
                          ["AntiAFK", "Anti AFK"],
                          ["AutoReconnect", "Auto Reconnect"],
                          ["LowGraphics", "Low Graphics (ลดแลค)"],
                          ["HideOtherPlayers", "Hide Other Players"],
                          ["HideUnitsEffects", "Hide Units Effects"],
                          ["DeleteMap", "Delete Map (ลบฉาก)"],
                          ["BlackScreen", "Black Screen (จอดำประหยัดไฟ)"],
                          ["AutoClaimQuests", "Auto Claim Quests"],
                          ["AutoClaimBattlepass", "Auto Claim Battlepass"],
                          ["AutoClaimDailyReward", "Auto Claim Daily"],
                          ["AutoClaimLevelRewards", "Auto Claim Level Rewards"],
                          ["AutoTakeMissions", "Auto Take Missions"],
                          ["AutoSummon", "Auto Summon"],
                          ["AutoSellUnits", "Auto Sell Units"],
                        ].map(([key, label]) => (
                          <ToggleRow
                            key={key}
                            label={label}
                            checked={boolVal(miscCfg, key)}
                            disabled={busyCmd}
                            onChange={(v) => patchSection("misc", { [key]: v }, label)}
                          />
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <NumberInputRow
                          label="FPS Cap (0 = ไม่ล็อก)"
                          value={numVal(miscCfg, "FpsCap", 0)}
                          disabled={busyCmd}
                          onCommit={(v) =>
                            patchSection("misc", { FpsCap: v }, `FpsCap=${v}`)
                          }
                        />
                        <ToggleRow
                          label="เปิดส่ง Discord Webhook"
                          checked={boolVal(webhookCfg, "Enabled")}
                          disabled={busyCmd}
                          onChange={(v) =>
                            patchSection("webhook", { Enabled: v }, "Webhook Enabled")
                          }
                        />
                      </div>

                      <TextInputRow
                        label="Discord Webhook URL"
                        value={strVal(webhookCfg, "WebhookUrl", "")}
                        placeholder="https://discord.com/api/webhooks/..."
                        onCommit={(v) =>
                          patchSection("webhook", { WebhookUrl: v }, "WebhookUrl")
                        }
                        disabled={busyCmd}
                      />
                    </div>
                  )}
                </>
              )}

              {/* TAB 6: IMPORT & SCRIPT */}
              {activeTab === "import" && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-cyan-400/25 bg-slate-950/75 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-cyan-200">
                        📜 โค้ดรันสคริปต์ในเกม (ใส่ใน autoexec หรือ executor ได้เลย)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(LOADER_SCRIPT);
                          setCopiedScript(true);
                          setTimeout(() => setCopiedScript(false), 2000);
                        }}
                        className="rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-3 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/30"
                      >
                        {copiedScript ? "✓ คัดลอกแล้ว" : "📋 คัดลอก Loadstring"}
                      </button>
                    </div>
                    <code className="block rounded-xl bg-slate-900 p-3 text-xs font-mono text-emerald-300 break-all">
                      {LOADER_SCRIPT}
                    </code>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-slate-950/75 p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-slate-200">
                      📥 วาง JSON Config (เช่นจาก AutoHub_Config.json) เพื่อส่งทับไอดีเป้าหมาย
                    </label>
                    <textarea
                      rows={6}
                      value={importDraft}
                      onChange={(e) => setImportDraft(e.target.value)}
                      placeholder='{"version":3,"place":{...},"main":{...},"summer":{...}}'
                      className="w-full rounded-xl border border-white/15 bg-slate-900 p-3 text-xs font-mono text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-2">
                      {inspectedClient && (
                        <button
                          type="button"
                          onClick={() =>
                            setImportDraft(
                              JSON.stringify(
                                { version: 3, ...(inspectedClient.config || {}) },
                                null,
                                2
                              )
                            )
                          }
                          className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-white/10"
                        >
                          📤 ดึง JSON ของ @{inspectedClient.username} มาแก้
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyCmd || targetIds.length === 0}
                        onClick={handleImportConfig}
                        className="rounded-xl border border-cyan-400/50 bg-cyan-500/25 px-4 py-2 text-xs font-black text-cyan-100 hover:bg-cyan-500/35 disabled:opacity-50"
                      >
                        🚀 ส่ง Config เข้า {targetIds.length} ไอดีเป้าหมาย
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      {/* Create / Edit Quick Action Modal */}
      {showPresetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-3xl border border-white/15 bg-slate-900 p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <h3 className="text-base sm:text-lg font-black text-white">
                {editingPresetId
                  ? "✏️ แก้ไขคำสั่งด่วน"
                  : "＋ สร้างคำสั่งด่วนใหม่"}
              </h3>
              <button
                type="button"
                onClick={() => setShowPresetModal(false)}
                className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-bold text-slate-400 hover:text-white"
              >
                ✕ ปิด
              </button>
            </div>

            <form onSubmit={handleSavePreset} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-bold text-slate-300">
                    ชื่อปุ่มคำสั่งด่วน <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="เช่น ฟาร์ม Summer Hunt (สูตรหลัก)"
                    className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs sm:text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300">
                    สีปุ่ม
                  </label>
                  <select
                    value={presetColor}
                    onChange={(e) =>
                      setPresetColor(e.target.value as QuickActionColor)
                    }
                    className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs sm:text-sm text-cyan-200 font-bold focus:outline-none"
                  >
                    {Object.entries(PRESET_COLOR_STYLES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  ไอคอนปุ่ม
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {PRESET_ICON_OPTIONS.map((ic) => (
                    <button
                      key={ic}
                      type="button"
                      onClick={() => setPresetIcon(ic)}
                      className={`h-8 w-8 rounded-lg border text-sm transition ${
                        presetIcon === ic
                          ? "border-cyan-400 bg-cyan-500/25"
                          : "border-white/10 bg-slate-950 hover:bg-white/10"
                      }`}
                    >
                      {ic}
                    </button>
                  ))}
                  <input
                    type="text"
                    value={presetIcon}
                    onChange={(e) => setPresetIcon(e.target.value)}
                    className="w-16 rounded-lg border border-white/15 bg-slate-950 px-2 py-1 text-center text-xs text-white focus:outline-none"
                    placeholder="อื่นๆ"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  คำสั่งเสริมในเกม (ไม่บังคับ — ถ้าวาง Config ด้านล่างแล้วเลือก &quot;ไม่มี&quot; ได้เลย)
                </label>
                <select
                  value={presetQuickAction}
                  onChange={(e) => setPresetQuickAction(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs sm:text-sm text-white focus:outline-none"
                >
                  {QUICK_ACTION_BUILTINS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2 rounded-2xl border border-cyan-400/25 bg-slate-950/75 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-cyan-200">
                    ⚙️ Config ประจำปุ่ม (วางโค้ด `BBP1;...` หรือ JSON)
                  </label>
                  <div className="flex items-center gap-1.5">
                    {inspectedClient && (
                      <button
                        type="button"
                        onClick={() =>
                          setPresetConfigRaw(
                            `BBP1;${JSON.stringify({
                              version: 3,
                              ...(inspectedClient.config || {}),
                            })}`
                          )
                        }
                        className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        📥 ดึง Config ของ @{inspectedClient.username}
                      </button>
                    )}
                    {presetConfigRaw && (
                      <button
                        type="button"
                        onClick={() => setPresetConfigRaw("")}
                        className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-400 hover:text-white"
                      >
                        ล้าง Config
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={presetConfigRaw}
                  onChange={(e) => setPresetConfigRaw(e.target.value)}
                  placeholder='วาง BBP1;{"misc":...,"summer":...,"place":...} หรือเว้นว่างถ้าใช้เฉพาะคำสั่งเสริม'
                  className="w-full rounded-xl border border-white/15 bg-slate-900 p-2.5 text-xs font-mono text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
                {(() => {
                  const info = summarizeConfigText(presetConfigRaw);
                  if (!info.summary) return null;
                  return (
                    <div
                      className={`text-[11px] font-semibold ${
                        info.valid ? "text-emerald-300" : "text-rose-400"
                      }`}
                    >
                      {info.summary}
                    </div>
                  );
                })()}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => setShowPresetModal(false)}
                  className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-white/10"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingPreset}
                  className="rounded-xl border border-cyan-400/50 bg-cyan-500/25 px-5 py-2 text-xs font-black text-cyan-100 hover:bg-cyan-500/35 disabled:opacity-50"
                >
                  {savingPreset
                    ? "กำลังบันทึก..."
                    : editingPresetId
                    ? "💾 บันทึกการแก้ไข"
                    : "＋ สร้างคำสั่งด่วน"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

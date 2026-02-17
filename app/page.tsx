"use client";

import React, { useEffect, useMemo, useState } from "react";
import { io } from "socket.io-client";

/* ===================== Types ===================== */

type Player = { id: string; name: string };

type GamePhase =
  | "ROLE_ASSIGN"
  | "INVESTIGATION"
  | "SYSTEM_UPDATE"
  | "REVIEW"
  | "DISCUSSION"
  | "VOTING"
  | "RESULTS";

type RoomPhase = "LOBBY" | "ROLES" | "CASE";

type RoomUpdate = {
  hostId: string;
  started: boolean;
  roomPhase?: RoomPhase;
  players: Player[];
  maxPlayers: number;
  minPlayers?: number;
  game?: {
    phase: GamePhase;
    round: number;
    discussionEndsAt: number | null;
  } | null;
};

type CreateRoomResponse = { code?: string; error?: string };
type JoinRoomResponse = { success?: true; error?: string };
type StartGameResponse = { success?: true; error?: string };

type Step = "ENTRY" | "CREATE" | "JOIN" | "LOBBY" | "CASE";

type GameState = {
  started: boolean;
  phase: string;
  round: number;
  evidenceFeed: Array<{ id: string; t: string; tag: string; text: string }>;
  actionsLog: Array<{ ts: number; by: string; role: string; action: string; msg: string }>;
};

type RoleKey = "LEAD_DETECTIVE" | "FORENSICS" | "CYBER" | "FIELD";

/**
 * Your backend currently emits:
 *   io.to(socket.id).emit("my_role", { code, role: me.role })
 * but it could be either:
 *   - a string role key
 *   - OR an object { key, name, perk }
 *
 * We'll support both to avoid crashes.
 */
type RoleFromServer =
  | RoleKey
  | { key: RoleKey; name: string; perk: string }
  | null;

/* ===================== Helpers ===================== */

function cx(...classes: Array<string | false | undefined | null>) {
  return classes.filter(Boolean).join(" ");
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  const a = parts[0]?.[0] ?? "";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase();
}

function formatPhase(phase?: GamePhase | null) {
  if (!phase) return "—";
  return phase.replaceAll("_", " ");
}

function useClickSound() {
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  useEffect(() => {
    // Safe audio init that won't crash if file missing
    const a = document.createElement("audio");
    a.preload = "auto";
    a.src = "/sfx/click.mp3";
    a.volume = 0.35;

    const canPlay = a.canPlayType("audio/mpeg");
    if (!canPlay) {
      setAudio(null);
      return;
    }

    const onError = () => setAudio(null);
    a.addEventListener("error", onError);

    setAudio(a);

    return () => {
      a.removeEventListener("error", onError);
    };
  }, []);

  return () => {
    if (!audio) return;
    try {
      audio.currentTime = 0;
      void audio.play();
    } catch {
      // ignore
    }
  };
}

/* ===================== UI Atoms ===================== */

function SpinnerFingerprint() {
  return (
    <div className="relative h-16 w-16">
      <div className="absolute inset-0 rounded-full border border-[#2a3d5c] opacity-60" />
      <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-blue-500 animate-spin" />
      <div className="absolute inset-0 flex items-center justify-center">
        <svg width="30" height="30" viewBox="0 0 24 24" className="text-blue-300 animate-pulse">
          <path
            fill="currentColor"
            d="M12 2a7 7 0 0 0-7 7v3a1 1 0 0 0 2 0V9a5 5 0 0 1 10 0v3c0 3-1 6-3 8a1 1 0 0 0 1.5 1.3C19.7 18.9 21 15.5 21 12V9a7 7 0 0 0-7-7Zm-5 9a1 1 0 0 0-1 1c0 3 .7 5.7 2.2 8.1a1 1 0 0 0 1.7-1c-1.3-2.1-1.9-4.5-1.9-7.1a1 1 0 0 0-1-1Zm5-3a3 3 0 0 0-3 3v2.2c0 2 .4 3.8 1.3 5.6a1 1 0 0 0 1.8-.8c-.7-1.5-1.1-3.1-1.1-4.8V11a1 1 0 0 1 2 0v2.4c0 2.6.7 5 2.1 7.1a1 1 0 0 0 1.7-1c-1.2-1.8-1.8-3.9-1.8-6.1V11a3 3 0 0 0-3-3Zm0 5a1 1 0 0 0-1 1c0 2.3.6 4.4 1.7 6.2a1 1 0 1 0 1.7-1.1C19.4 17.6 19 15.9 19 14a1 1 0 0 0-1-1Z"
          />
        </svg>
      </div>
    </div>
  );
}

function ConsoleShell({
  connected,
  children,
}: {
  connected: boolean;
  children: React.ReactNode;
}) {
  const [blink, setBlink] = useState(true);

  useEffect(() => {
    const t = window.setInterval(() => setBlink((b) => !b), 650);
    return () => window.clearInterval(t);
  }, []);

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#070d17] text-white">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(63,99,255,0.18),transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_120%,rgba(0,0,0,0.9),transparent_55%)]" />
        <div
          className="absolute inset-0 opacity-[0.07] mix-blend-overlay animate-noiseDrift"
          style={{
            backgroundImage:
              "url('data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"160\" height=\"160\"><filter id=\"n\"><feTurbulence type=\"fractalNoise\" baseFrequency=\"0.8\" numOctaves=\"3\" stitchTiles=\"stitch\"/></filter><rect width=\"160\" height=\"160\" filter=\"url(%23n)\" opacity=\"0.35\"/></svg>')",
          }}
        />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,transparent_0%,rgba(0,0,0,0.25)_55%,rgba(0,0,0,0.6)_100%)]" />
      </div>

      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-1/2 top-0 h-[2px] w-[200%] bg-gradient-to-r from-transparent via-blue-500/45 to-transparent animate-scan" />
        <div className="absolute -left-1/2 top-0 h-[1px] w-[200%] bg-gradient-to-r from-transparent via-white/10 to-transparent animate-scanSlow" />
      </div>

      <div className="relative mx-auto flex min-h-screen w-full max-w-md flex-col px-4 pb-6 pt-5">
        <div className="rounded-2xl border border-[#1a2740] bg-[#0b1320]/80 px-4 py-3 backdrop-blur">
          <div className="flex items-center justify-between text-[11px] font-mono tracking-wide text-[#9fb3d6]">
            <span>POLICE • INVESTIGATION CONSOLE</span>

            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "bg-emerald-400 animate-pulse" : "bg-red-400"
                }`}
              />
              <span
                className={[
                  connected ? "text-emerald-300" : "text-red-300",
                  blink ? "opacity-100" : "opacity-60",
                  "transition-opacity duration-200",
                ].join(" ")}
              >
                STATUS: {connected ? "CONNECTED" : "OFFLINE"}
              </span>
            </span>
          </div>
        </div>

        {children}
      </div>

      <style jsx global>{`
        @keyframes scan {
          0% {
            transform: translateY(-20%);
            opacity: 0;
          }
          10% {
            opacity: 1;
          }
          50% {
            opacity: 0.65;
          }
          100% {
            transform: translateY(120vh);
            opacity: 0;
          }
        }
        .animate-scan {
          animation: scan 3.5s linear infinite;
        }

        @keyframes scanSlow {
          0% {
            transform: translateY(-10%);
            opacity: 0;
          }
          15% {
            opacity: 0.25;
          }
          60% {
            opacity: 0.12;
          }
          100% {
            transform: translateY(120vh);
            opacity: 0;
          }
        }
        .animate-scanSlow {
          animation: scanSlow 6.5s linear infinite;
        }

        @keyframes noiseDrift {
          0% {
            transform: translate3d(0, 0, 0);
          }
          25% {
            transform: translate3d(-2%, 1%, 0);
          }
          50% {
            transform: translate3d(2%, -1%, 0);
          }
          75% {
            transform: translate3d(-1%, -2%, 0);
          }
          100% {
            transform: translate3d(0, 0, 0);
          }
        }
        .animate-noiseDrift {
          animation: noiseDrift 10s ease-in-out infinite;
        }
      `}</style>
    </div>
  );
}

function ConsolePanel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-5 rounded-3xl border border-[#1a2740] bg-[#0b1320]/80 p-5 backdrop-blur shadow-xl">
      {children}
    </div>
  );
}

function ConsoleTitle({
  overline,
  title,
  subtitle,
}: {
  overline: string;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="mt-5 rounded-3xl border border-[#1a2740] bg-gradient-to-b from-[#0c1626] to-[#0a1220] p-5 shadow-2xl">
      <div className="text-[11px] font-mono text-[#8fa3c7]">{overline}</div>
      <div className="mt-2 text-2xl font-bold tracking-tight">{title}</div>
      {subtitle && <div className="mt-2 text-sm text-[#a9c0e8]">{subtitle}</div>}
    </div>
  );
}

/* ===================== Role Meta (MATCH BACKEND) ===================== */

const ROLE_META: Record<
  RoleKey,
  { title: string; short: string; advantages: string[]; callouts: string[] }
> = {
  LEAD_DETECTIVE: {
    title: "Lead Detective",
    short: "Owns the investigation flow and prioritizes evidence.",
    advantages: [
      "Can request CCTV export (1 per round).",
      "Gets 1 evidence item earlier than others.",
      "Can force clarity by summarizing the current hypothesis.",
    ],
    callouts: ["Focus on: sequencing, prioritization, decision calls."],
  },
  FORENSICS: {
    title: "Forensics Analyst",
    short: "Evidence integrity & physical trace logic.",
    advantages: [
      "Can verify 1 evidence item per round.",
      "Gets extra detail on physical artifacts (prints/tears/ink).",
      "Can flag contradictions in chain-of-custody.",
    ],
    callouts: ["Focus on: tampering, timelines, physical feasibility."],
  },
  CYBER: {
    title: "Cyber Cell",
    short: "Access logs, device traces, digital patterns.",
    advantages: [
      "Can run 1 phone trace per round.",
      "Sees expanded access metadata (timestamps & gaps).",
      "Can correlate two digital events per round (light hint).",
    ],
    callouts: ["Focus on: access logs, device pings, anomaly clusters."],
  },
  FIELD: {
    title: "Field Officer",
    short: "Witness interviews & ground truth checks.",
    advantages: [
      "Can interview 1 witness per round.",
      "Gets extra context around suspect movements.",
      "Can probe motive/opportunity with targeted questions.",
    ],
    callouts: ["Focus on: motive, opportunity, contradictions."],
  },
};

function normalizeRoleKey(role: RoleFromServer): RoleKey | null {
  if (!role) return null;
  if (typeof role === "string") return role as RoleKey;
  if (typeof role === "object" && role.key) return role.key;
  return null;
}

function roleChip(role: RoleFromServer) {
  const key = normalizeRoleKey(role);
  const label = key ? ROLE_META[key]?.title ?? "Unassigned" : "Unassigned";

  return (
    <span className="rounded-full bg-blue-600/15 px-3 py-1 text-[11px] font-mono text-blue-200 ring-1 ring-blue-500/25">
      ROLE: {label}
    </span>
  );
}

/* ===================== Main Page ===================== */

export default function Home() {
  const [socket, setSocket] = useState<ReturnType<typeof io> | null>(null);

  const [step, setStep] = useState<Step>("ENTRY");
  const [myId, setMyId] = useState("");
  const [name, setName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [room, setRoom] = useState<RoomUpdate | null>(null);
  const [toast, setToast] = useState("");

  const playClick = useClickSound();
  const [loading, setLoading] = useState<null | "CREATE" | "JOIN">(null);
  const [connected, setConnected] = useState(false);
  const [game, setGame] = useState<GameState | null>(null);

  // ✅ ONE role state only
  const [myRole, setMyRole] = useState<RoleFromServer>(null);

  // Local "role briefing seen" gate per device
  const [roleAcknowledged, setRoleAcknowledged] = useState(false);

  // phase / timer derived
  const phase = room?.game?.phase ?? null;
  const discussionEndsAt = room?.game?.discussionEndsAt ?? null;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!discussionEndsAt) return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [discussionEndsAt]);

  const discussionRemaining = useMemo(() => {
    if (!discussionEndsAt) return null;
    return discussionEndsAt - now;
  }, [discussionEndsAt, now]);

  const isNameValid = name.trim().length > 0;
  const isRoomCodeValid = roomCode.trim().length > 0;

  // ✅ Socket boot
  useEffect(() => {
    const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL || "https://yyyy.trycloudflare.com";
  const s = io(SOCKET_URL, { transports: ["websocket"] });

    setSocket(s);

    s.on("me", (data: { id: string }) => setMyId(data.id));

    s.on("room_update", (data: RoomUpdate) => {
      setRoom(data);
      if (data.started) setStep("CASE");
      else setStep("LOBBY");
    });

    // ✅ Role comes via event; safe + resets acknowledgement
    s.on("my_role", (data: { code: string; role: RoleFromServer }) => {
      setMyRole(data.role ?? null);
      setRoleAcknowledged(false);
    });

    s.on("connect", () => setConnected(true));
    s.on("disconnect", () => setConnected(false));

    s.on("game_state", (gs: GameState) => {
      setGame(gs);
      if (gs.started) setStep("CASE");
    });

    return () => {
      s.removeAllListeners();
      s.disconnect();
    };
  }, []);

  // If user refreshes on CASE, request role again
  useEffect(() => {
    if (!socket) return;
    if (step !== "CASE") return;
    if (!roomCode.trim()) return;
    if (myRole) return;

    socket.emit("request_my_role", { code: roomCode.trim().toUpperCase() });
  }, [socket, step, roomCode, myRole]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2200);
  };

  const createRoom = () => {
    if (!socket) return;
    const cleanName = name.trim();
    if (!cleanName) return;

    playClick();
    setLoading("CREATE");

    socket.emit("create_room", { name: cleanName }, (res: CreateRoomResponse) => {
      setLoading(null);
      if (res?.error) return alert(res.error);
      if (!res?.code) return alert("Unexpected response from server.");
      setRoomCode(res.code);
      setStep("CREATE");
    });
  };

  const goJoin = () => {
    if (!isNameValid) return;
    playClick();
    setStep("JOIN");
  };

  const joinRoom = () => {
    if (!socket) return;
    const cleanName = name.trim();
    const cleanCode = roomCode.trim().toUpperCase();
    if (!cleanName || !cleanCode) return;

    playClick();
    setLoading("JOIN");

    socket.emit("join_room", { code: cleanCode, name: cleanName }, (res: JoinRoomResponse) => {
      setLoading(null);
      if (res?.error) return alert(res.error);
    });
  };

  const startGame = () => {
    if (!socket) return;
    const code = roomCode.trim().toUpperCase();
    if (!code) return;

    socket.emit("start_game", { code }, (res: StartGameResponse) => {
      if (res?.error) return alert(res.error);
      showToast("Game started ✅");

      // ✅ Backend emits role via event; request just triggers server to send it
      socket.emit("request_my_role", { code });
    });
  };

  const advancePhase = () => {
    if (!socket) return;
    const code = roomCode.trim().toUpperCase();
    if (!code) return;

    socket.emit(
      "advance_phase",
      { code },
      (res: { success?: true; error?: string; phase?: GamePhase }) => {
        if (res?.error) return alert(res.error);
        showToast(`Phase → ${formatPhase(res.phase ?? null)}`);
      }
    );
  };

  const copyCode = async () => {
    const code = roomCode.trim().toUpperCase();
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast("Code copied");
    } catch {
      showToast("Copy failed");
    }
  };

  const resetToEntry = () => {
    setRoom(null);
    setRoomCode("");
    setMyRole(null);
    setRoleAcknowledged(false);
    setStep("ENTRY");
  };

  const playerCount = room?.players.length ?? 0;
  const maxPlayers = room?.maxPlayers ?? 4;
  const minPlayers = room?.minPlayers ?? 1;
  const isHost = !!room?.hostId && !!myId && room.hostId === myId;

  const shouldShowRoleBriefing = step === "CASE" && !!room?.started && !roleAcknowledged;

  return (
    <div className="relative min-h-screen bg-[#070d17] text-white">
      {toast && (
        <div className="pointer-events-none fixed left-1/2 top-6 z-50 -translate-x-1/2">
          <div className="rounded-full border border-[#1a2740] bg-[#0b1320]/90 px-4 py-2 text-sm shadow-xl backdrop-blur">
            {toast}
          </div>
        </div>
      )}

      <ConsoleShell connected={connected}>
        {/* ====== ENTRY ====== */}
        {step === "ENTRY" && (
          <>
            <ConsoleTitle
              overline="UNIT: CYBER & FIELD OPERATIONS"
              title="Detective"
              subtitle="Structured deduction. India-based cases. 1–4 operatives (testing mode)."
            />

            <ConsolePanel>
              <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">
                INITIALIZE OPERATION
              </div>

              <div className="mt-4">
                <label className="text-xs font-semibold text-[#c9d7f0]">Operative Name</label>
                <div className="mt-2 flex items-center gap-2 rounded-2xl bg-[#0f1c2e] border border-[#22314a] px-4 py-4">
                  <svg width="18" height="18" viewBox="0 0 24 24" className="text-[#7c92b4]">
                    <path
                      fill="currentColor"
                      d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5Z"
                    />
                  </svg>
                  <input
                    className="w-full bg-transparent text-sm text-white outline-none placeholder:text-[#5c6f92]"
                    placeholder="Detective Alpha"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                {!isNameValid && (
                  <div className="mt-2 text-xs text-red-400 font-mono">NAME REQUIRED.</div>
                )}
              </div>

              <div className="mt-5 grid gap-3">
                <button
                  onClick={createRoom}
                  disabled={!isNameValid || !!loading}
                  className={cx(
                    "rounded-2xl py-4 text-sm font-semibold tracking-wide transition",
                    !isNameValid || !!loading
                      ? "bg-[#1f2a3d] text-[#5c6f92]"
                      : "bg-blue-600 hover:bg-blue-500 text-white shadow-lg"
                  )}
                >
                  CREATE OPERATION
                </button>

                <button
                  onClick={goJoin}
                  disabled={!isNameValid || !!loading}
                  className={cx(
                    "rounded-2xl py-4 text-sm font-semibold tracking-wide transition border",
                    !isNameValid || !!loading
                      ? "border-[#22314a] text-[#5c6f92]"
                      : "border-[#334866] text-[#c9d7f0] hover:bg-[#0f1c2e]"
                  )}
                >
                  JOIN OPERATION
                </button>
              </div>

              <div className="mt-4 text-center text-xs font-mono text-[#6e84a6]">
                CREATE → SHARE CODE • JOIN → ENTER CODE
              </div>
            </ConsolePanel>

            {loading && (
              <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur">
                <div className="rounded-3xl border border-[#1a2740] bg-[#0b1320] p-6 text-center shadow-2xl">
                  <SpinnerFingerprint />
                  <div className="mt-4 text-sm font-semibold">
                    {loading === "CREATE" ? "Creating operation..." : "Joining operation..."}
                  </div>
                  <div className="mt-1 text-xs font-mono text-[#8fa3c7]">
                    AUTHENTICATING • SYNCING • VERIFYING
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* ====== CREATE ====== */}
        {step === "CREATE" && (
          <>
            <ConsoleTitle
              overline="OPERATION CREATED"
              title={`ROOM CODE: ${roomCode.trim().toUpperCase() || "—"}`}
              subtitle="Share this code with your squad. System will sync players automatically."
            />

            <ConsolePanel>
              <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">DISTRIBUTION</div>

              <div className="mt-4 rounded-2xl border border-[#22314a] bg-[#0f1c2e] p-4">
                <div className="text-xs font-semibold text-[#c9d7f0]">INVITE TOKEN</div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="text-3xl font-bold tracking-[0.25em] text-white">
                    {roomCode.trim().toUpperCase() || "—"}
                  </div>

                  <button
                    onClick={copyCode}
                    className="rounded-2xl border border-[#334866] bg-[#0b1320]/60 px-4 py-3 text-xs font-semibold text-[#c9d7f0] hover:bg-[#0f1c2e]"
                  >
                    COPY
                  </button>
                </div>

                <div className="mt-3 text-xs font-mono text-[#6e84a6]">
                  PROTOCOL: CREATE → SHARE CODE • JOIN → ENTER CODE
                </div>
              </div>

              <div className="mt-4 grid gap-3">
                <button
                  onClick={() => setStep("LOBBY")}
                  className="rounded-2xl bg-blue-600 py-4 text-sm font-semibold tracking-wide text-white shadow-lg hover:bg-blue-500"
                >
                  ENTER LOBBY
                </button>

                <button
                  onClick={resetToEntry}
                  className="rounded-2xl border border-[#334866] py-4 text-sm font-semibold tracking-wide text-[#c9d7f0] hover:bg-[#0f1c2e]"
                >
                  ABORT OPERATION
                </button>
              </div>

              <div className="mt-4 rounded-2xl border border-[#22314a] bg-[#0b1320]/50 p-3 text-xs font-mono text-[#8fa3c7]">
                WAITING FOR OPERATIVES… (MIN {minPlayers}, MAX {maxPlayers})
              </div>
            </ConsolePanel>
          </>
        )}

        {/* ====== JOIN ====== */}
        {step === "JOIN" && (
          <>
            <ConsoleTitle
              overline="JOIN OPERATION"
              title="ENTER INVITE TOKEN"
              subtitle="Code is case-sensitive. Your operative name is already armed."
            />

            <ConsolePanel>
              <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">AUTH • ACCESS</div>

              <div className="mt-4">
                <label className="text-xs font-semibold text-[#c9d7f0]">Invite Token</label>
                <div className="mt-2 flex items-center gap-2 rounded-2xl bg-[#0f1c2e] border border-[#22314a] px-4 py-4">
                  <input
                    className="w-full bg-transparent text-sm text-white outline-none placeholder:text-[#5c6f92] tracking-[0.2em]"
                    placeholder="ABCDE"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  />
                </div>
              </div>

              <button
                onClick={joinRoom}
                disabled={!isRoomCodeValid || !isNameValid || !!loading}
                className={cx(
                  "mt-4 w-full rounded-2xl py-4 text-sm font-semibold tracking-wide transition",
                  !isRoomCodeValid || !isNameValid || !!loading
                    ? "bg-[#1f2a3d] text-[#5c6f92]"
                    : "bg-blue-600 hover:bg-blue-500 text-white shadow-lg"
                )}
              >
                AUTHORIZE & JOIN
              </button>

              <div className="mt-4 rounded-2xl border border-[#22314a] bg-[#0b1320]/50 p-3 text-xs text-[#8fa3c7]">
                <span className="font-mono">OPERATIVE:</span>{" "}
                <b className="text-[#c9d7f0]">{name.trim() || "—"}</b>
              </div>

              <button
                onClick={() => setStep("ENTRY")}
                className="mt-3 w-full rounded-2xl border border-[#334866] py-4 text-sm font-semibold tracking-wide text-[#c9d7f0] hover:bg-[#0f1c2e]"
              >
                BACK TO CONSOLE
              </button>
            </ConsolePanel>
          </>
        )}

        {/* ====== LOBBY ====== */}
        {step === "LOBBY" && (
          <>
            <ConsoleTitle
              overline="OPERATION LOBBY"
              title={`ROOM ${roomCode.trim().toUpperCase() || "—"}`}
              subtitle={`OPERATIVES: ${playerCount}/${maxPlayers} • MIN ${minPlayers} • ${
                isHost ? "HOST CONTROL ENABLED" : "AWAITING HOST"
              }`}
            />

            <ConsolePanel>
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">LIVE ROSTER</div>
                <button
                  onClick={resetToEntry}
                  className="rounded-2xl border border-[#334866] bg-[#0b1320]/60 px-3 py-2 text-xs font-semibold text-[#c9d7f0] hover:bg-[#0f1c2e]"
                >
                  LEAVE
                </button>
              </div>

              <div className="mt-4 space-y-2">
                {(room?.players ?? []).map((p) => {
                  const isThisHost = p.id === room?.hostId;
                  const isMe = p.id === myId;

                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-2xl border border-[#22314a] bg-[#0f1c2e] p-3"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={cx(
                            "flex h-10 w-10 items-center justify-center rounded-xl text-xs font-bold border",
                            isThisHost
                              ? "bg-blue-600/20 text-blue-200 border-blue-500/30"
                              : "bg-[#0b1320] text-[#c9d7f0] border-[#22314a]"
                          )}
                        >
                          {initials(p.name)}
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-white">{p.name}</div>
                          <div className="text-xs font-mono text-[#8fa3c7]">
                            {isMe ? "THIS DEVICE" : "LINK ACTIVE"}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {isThisHost && (
                          <span className="rounded-full bg-blue-600/20 px-2 py-1 text-xs font-semibold text-blue-200 border border-blue-500/30">
                            HOST
                          </span>
                        )}
                        {isMe && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-1 text-xs font-semibold text-emerald-200 border border-emerald-400/30">
                            YOU
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {playerCount < maxPlayers && (
                  <div className="rounded-2xl border border-dashed border-[#22314a] bg-[#0b1320]/40 p-4 text-sm text-[#8fa3c7]">
                    Awaiting <b className="text-[#c9d7f0]">{maxPlayers - playerCount}</b> more
                    operative(s)…
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <button
                  onClick={copyCode}
                  className="rounded-2xl border border-[#334866] py-4 text-sm font-semibold tracking-wide text-[#c9d7f0] hover:bg-[#0f1c2e]"
                >
                  COPY TOKEN
                </button>

                <button
                  onClick={startGame}
                  disabled={!isHost || !!room?.started || playerCount < minPlayers}
                  className={cx(
                    "rounded-2xl py-4 text-sm font-semibold tracking-wide transition",
                    !isHost || !!room?.started || playerCount < minPlayers
                      ? "bg-[#1f2a3d] text-[#5c6f92]"
                      : "bg-blue-600 hover:bg-blue-500 text-white shadow-lg"
                  )}
                >
                  INITIATE CASE
                </button>
              </div>

              {playerCount < minPlayers && (
                <div className="mt-3 text-xs font-mono text-[#6e84a6]">
                  Need at least <b className="text-[#c9d7f0]">{minPlayers}</b> operative(s) to start.
                </div>
              )}
            </ConsolePanel>
          </>
        )}

        {/* ====== CASE ====== */}
        {step === "CASE" && (
          <>
            {shouldShowRoleBriefing ? (
              <>
                <ConsoleTitle
                  overline="ROLE ASSIGNMENT • PRIVATE"
                  title="ROLE BRIEFING"
                  subtitle="Only you can see this. Use your advantages to solve from a different angle."
                />

                <ConsolePanel>
                  <div className="flex items-center justify-between gap-3">
                    {roleChip(myRole)}
                    <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-[11px] font-mono text-emerald-300 ring-1 ring-emerald-500/20">
                      SECURE CHANNEL
                    </span>
                  </div>

                  <div className="mt-4 rounded-3xl border border-[#1a2740] bg-[#0f1c2e] p-4">
                    <div className="text-xs font-mono text-[#9fb3d6]">YOUR ROLE</div>

                    {(() => {
                      const key = normalizeRoleKey(myRole);
                      const meta = key ? ROLE_META[key] : null;

                      return (
                        <>
                          <div className="mt-2 text-xl font-bold">
                            {meta?.title ?? "Assigning…"}
                          </div>
                          <div className="mt-2 text-sm text-[#a9c0e8]">
                            {meta?.short ?? "Await secure assignment from host."}
                          </div>

                          <div className="mt-4">
                            <div className="text-[11px] font-mono text-[#8fa3c7]">ADVANTAGES</div>
                            <div className="mt-2 space-y-2">
                              {(meta?.advantages ?? ["—", "—", "—"]).map((a, i) => (
                                <div
                                  key={i}
                                  className="rounded-2xl border border-[#1a2740] bg-[#0b1320]/60 p-3 text-sm text-[#c9d7f0]"
                                >
                                  <span className="text-[#8fa3c7] font-mono">•</span> {a}
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="mt-4 rounded-2xl border border-[#22314a] bg-[#0b1320]/60 p-3 text-xs font-mono text-[#6e84a6]">
                            {meta?.callouts?.[0] ?? "Waiting for role metadata…"}
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="mt-4 grid gap-3">
                    <button
                      onClick={() => setRoleAcknowledged(true)}
                      disabled={!myRole}
                      className={cx(
                        "rounded-2xl py-4 text-sm font-semibold tracking-wide transition",
                        !myRole
                          ? "bg-[#1f2a3d] text-[#5c6f92]"
                          : "bg-blue-600 hover:bg-blue-500 text-white shadow-lg"
                      )}
                    >
                      ACKNOWLEDGE & ENTER CASE
                    </button>

                    <button
                      onClick={() => setStep("LOBBY")}
                      className="rounded-2xl border border-[#334866] py-4 text-sm font-semibold tracking-wide text-[#c9d7f0] hover:bg-[#0f1c2e]"
                    >
                      BACK TO LOBBY
                    </button>
                  </div>

                  <div className="mt-4 text-center text-xs font-mono text-[#6e84a6]">
                    Note: Roles are private — don’t screenshot/share.
                  </div>
                </ConsolePanel>
              </>
            ) : (
              <>
                <ConsoleTitle
                  overline="ACTIVE CASE FILE"
                  title="CASE: THE MISSING LEDGER"
                  subtitle="Evidence stream is live. Work as a unit to identify motive, method, and suspect."
                />

                <CaseConsole
                  isHost={isHost}
                  myRole={normalizeRoleKey(myRole)}
                  phase={phase}
                  discussionRemainingMs={discussionRemaining}
                  onAdvancePhase={advancePhase}
                  onLeave={() => setStep("LOBBY")}
                />
              </>
            )}
          </>
        )}
      </ConsoleShell>
    </div>
  );
}

/* ===================== CASE CONSOLE (Fixed bottom tabs) ===================== */

type CaseTab = "CASE_LOG" | "SUSPECTS" | "CONSOLE" | "ANALYSIS";

function CaseConsole({
  isHost,
  myRole,
  phase,
  discussionRemainingMs,
  onAdvancePhase,
  onLeave,
}: {
  isHost: boolean;
  myRole: RoleKey | null;
  phase: GamePhase | null;
  discussionRemainingMs: number | null;
  onAdvancePhase: () => void;
  onLeave: () => void;
}) {
  const [tab, setTab] = useState<CaseTab>("CASE_LOG");

  return (
    <div className="mt-5 flex min-h-[70vh] flex-col rounded-3xl border border-[#1a2740] bg-[#0b1320]/70 backdrop-blur shadow-2xl overflow-hidden">
      {/* Top Header */}
      <div className="border-b border-[#1a2740] bg-[#0b1320]/80 px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">
              LIVE CASE WORKSPACE
            </div>
            <div className="mt-1 text-lg font-semibold text-white truncate">THE MISSING LEDGER</div>
            <div className="mt-1 text-xs font-mono text-[#9fb3d6]">
              Phase: {formatPhase(phase)}{" "}
              {discussionRemainingMs != null ? `• Timer: ${Math.max(0, Math.floor(discussionRemainingMs / 1000))}s` : ""}
            </div>
          </div>

          <button
            onClick={onLeave}
            className="shrink-0 rounded-2xl border border-[#334866] bg-[#0f1c2e] px-3 py-2 text-xs font-semibold text-[#c9d7f0] hover:bg-[#13233a]"
          >
            EXIT
          </button>
        </div>

        {/* Controls */}
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button
            onClick={onAdvancePhase}
            disabled={!isHost}
            className={cx(
              "rounded-2xl py-3 text-xs font-semibold tracking-wide transition",
              !isHost
                ? "bg-[#1f2a3d] text-[#5c6f92]"
                : "bg-blue-600 hover:bg-blue-500 text-white shadow-lg"
            )}
          >
            NEXT STAGE
          </button>

          <button
            onClick={() => alert(`Your role: ${myRole ? ROLE_META[myRole].title : "Unassigned"}`)}
            className="rounded-2xl border border-[#334866] bg-[#0f1c2e] py-3 text-xs font-semibold tracking-wide text-[#c9d7f0] hover:bg-[#13233a]"
          >
            MY ROLE
          </button>
        </div>

        {!isHost && (
          <div className="mt-2 text-[11px] font-mono text-[#6e84a6]">
            Host advances stages. Use your role advantage in analysis.
          </div>
        )}
      </div>

      {/* Middle Content (scrollable) */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {tab === "CASE_LOG" && <CaseLog />}
        {tab === "SUSPECTS" && <SuspectsPanel />}
        {tab === "CONSOLE" && <OpsConsole isHost={isHost} />}
        {tab === "ANALYSIS" && <AnalysisPanel />}
      </div>

      {/* Bottom Tabs (fixed, fits screen) */}
      <div className="border-t border-[#1a2740] bg-[#0b1320]/90 px-3 py-3">
        <div className="grid grid-cols-4 gap-2">
          <FixedTab label="CASE LOG" active={tab === "CASE_LOG"} onClick={() => setTab("CASE_LOG")} />
          <FixedTab label="SUSPECTS" active={tab === "SUSPECTS"} onClick={() => setTab("SUSPECTS")} />
          <FixedTab label="CONSOLE" active={tab === "CONSOLE"} onClick={() => setTab("CONSOLE")} />
          <FixedTab label="ANALYSIS" active={tab === "ANALYSIS"} onClick={() => setTab("ANALYSIS")} />
        </div>
      </div>
    </div>
  );
}

function FixedTab({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "rounded-2xl border px-2 py-3 text-[11px] font-mono tracking-wide transition",
        active
          ? "border-blue-500/40 bg-blue-600/15 text-blue-200"
          : "border-[#1a2740] bg-[#0f1c2e] text-[#9fb3d6] hover:bg-[#13233a]"
      )}
    >
      {label}
    </button>
  );
}

/* -------------------- CASE LOG -------------------- */

function CaseLog() {
  const items = [
    { t: "08:41", tag: "EVIDENCE", msg: "CCTV still captured a figure entering the records room." },
    { t: "08:45", tag: "ALERT", msg: "Ledger vault access logged using HOST credentials." },
    { t: "08:50", tag: "NOTE", msg: "A torn invoice slip found near the printer tray." },
    { t: "08:56", tag: "EVIDENCE", msg: "Phone ping: suspect device near back stairwell." },
  ];

  return (
    <ConsolePanel>
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">
          EVIDENCE FEED • REAL-TIME
        </div>
        <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-[11px] font-mono text-emerald-300 ring-1 ring-emerald-500/20">
          STREAM: LIVE
        </span>
      </div>

      <div className="relative mt-4 overflow-hidden rounded-2xl border border-[#1a2740] bg-[#0f1c2e]">
        <div className="absolute inset-0 opacity-[0.25] bg-[radial-gradient(circle_at_30%_20%,rgba(63,99,255,0.35),transparent_55%)]" />
        <div className="absolute -left-1/2 top-0 h-[2px] w-[200%] bg-gradient-to-r from-transparent via-blue-500/45 to-transparent animate-scan" />
        <div className="relative p-4">
          <div className="space-y-3">
            {items.map((it, idx) => (
              <div
                key={idx}
                className="flex gap-3 rounded-2xl border border-[#1a2740] bg-[#0b1320]/60 p-3"
              >
                <div className="w-14 text-[11px] font-mono text-[#8fa3c7]">{it.t}</div>
                <div className="flex-1">
                  <div className="text-[11px] font-mono text-[#9fb3d6]">{it.tag}</div>
                  <div className="mt-1 text-sm text-[#cfe0ff]">{it.msg}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 text-xs font-mono text-[#6e84a6]">
            Tip: Cross-check feed items with SUSPECTS → motives & access levels.
          </div>
        </div>
      </div>
    </ConsolePanel>
  );
}

/* -------------------- SUSPECTS -------------------- */

function SuspectsPanel() {
  const suspects = [
    { name: "R. Kannan", role: "Records Clerk", risk: "MED", note: "Seen near printer at 08:49." },
    { name: "M. Isha", role: "Security Contractor", risk: "LOW", note: "Badge logs clean; knows cameras." },
    { name: "A. Prasad", role: "Finance Intern", risk: "HIGH", note: "Access request denied last week." },
  ];

  return (
    <ConsolePanel>
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">
          SUSPECT LIST • INITIAL TRIAGE
        </div>
        <span className="rounded-full bg-blue-500/10 px-3 py-1 text-[11px] font-mono text-blue-200 ring-1 ring-blue-500/20">
          3 SUBJECTS
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {suspects.map((s, i) => (
          <div key={i} className="rounded-3xl border border-[#1a2740] bg-[#0f1c2e] p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">{s.name}</div>
                <div className="mt-1 text-xs font-mono text-[#9fb3d6]">{s.role}</div>
              </div>
              <RiskBadge level={s.risk as any} />
            </div>
            <div className="mt-3 text-sm text-[#c9d7f0]">{s.note}</div>
          </div>
        ))}
      </div>
    </ConsolePanel>
  );
}

function RiskBadge({ level }: { level: "LOW" | "MED" | "HIGH" }) {
  const cls =
    level === "HIGH"
      ? "bg-red-500/10 text-red-300 ring-red-500/20"
      : level === "MED"
      ? "bg-amber-500/10 text-amber-300 ring-amber-500/20"
      : "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20";

  return (
    <span className={cx("rounded-full px-3 py-1 text-[11px] font-mono ring-1", cls)}>
      RISK: {level}
    </span>
  );
}

/* -------------------- OPS CONSOLE -------------------- */

function OpsConsole({ isHost }: { isHost: boolean }) {
  const logs = [
    "AUTH ✓ Operative session verified.",
    "SYNC ✓ Evidence feed attached.",
    "TRACE ⟳ Mobile tower request queued.",
    "LOCK ✓ Chain-of-custody enabled.",
  ];

  return (
    <ConsolePanel>
      <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">OPERATIONS CONSOLE</div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <ConsoleAction title="REQUEST CCTV EXPORT" hint="Generate camera clip bundle" />
        <ConsoleAction title="PULL BADGE LOGS" hint="Access timeline by ID" />
        <ConsoleAction title="RUN PHONE PING" hint="Approx location trace" />
        <ConsoleAction title="FREEZE EVIDENCE" hint="Lock evidence order" disabled={!isHost} />
      </div>

      {!isHost && (
        <div className="mt-3 text-xs font-mono text-[#6e84a6]">
          Note: “FREEZE EVIDENCE” requires HOST control.
        </div>
      )}

      <div className="mt-5 rounded-2xl border border-[#1a2740] bg-[#0b1320]/60 p-4">
        <div className="text-[11px] font-mono text-[#8fa3c7]">SYSTEM LOG</div>
        <div className="mt-3 space-y-2">
          {logs.map((l, i) => (
            <div key={i} className="text-sm text-[#c9d7f0]">
              <span className="text-[#8fa3c7] font-mono">•</span> {l}
            </div>
          ))}
        </div>
      </div>
    </ConsolePanel>
  );
}

function ConsoleAction({
  title,
  hint,
  disabled,
}: {
  title: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <button
      disabled={!!disabled}
      className={cx(
        "rounded-3xl border border-[#1a2740] bg-[#0f1c2e] p-4 text-left transition",
        disabled ? "opacity-50 cursor-not-allowed" : "hover:bg-[#13233a]"
      )}
    >
      <div className="text-xs font-mono text-[#9fb3d6]">{title}</div>
      <div className="mt-2 text-sm text-white">{hint}</div>
    </button>
  );
}

/* -------------------- ANALYSIS -------------------- */

function AnalysisPanel() {
  const [hypothesis, setHypothesis] = useState("");
  const [confidence, setConfidence] = useState(55);

  return (
    <ConsolePanel>
      <div className="text-[11px] font-mono tracking-wide text-[#8fa3c7]">ANALYSIS WORKBENCH</div>

      <div className="mt-4 rounded-3xl border border-[#1a2740] bg-[#0f1c2e] p-4">
        <div className="text-xs font-mono text-[#9fb3d6]">PRIMARY HYPOTHESIS</div>
        <textarea
          value={hypothesis}
          onChange={(e) => setHypothesis(e.target.value)}
          placeholder="Example: Ledger taken to hide unauthorized transactions. Suspect used host badge after CCTV blind spot..."
          className="mt-3 h-28 w-full resize-none rounded-2xl border border-[#22314a] bg-[#0b1320]/70 p-3 text-sm text-white outline-none placeholder:text-[#5c6f92]"
        />

        <div className="mt-4">
          <div className="flex items-center justify-between text-xs font-mono text-[#9fb3d6]">
            <span>CONFIDENCE</span>
            <span className="text-white">{confidence}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={confidence}
            onChange={(e) => setConfidence(parseInt(e.target.value, 10))}
            className="mt-2 w-full"
          />
        </div>

        <div className="mt-4 rounded-2xl border border-[#22314a] bg-[#0b1320]/60 p-3 text-xs font-mono text-[#6e84a6]">
          Use CASE LOG evidence + SUSPECT access to support your hypothesis.
        </div>
      </div>
    </ConsolePanel>
  );
}

import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

const MAX_PLAYERS = 4;
const MIN_PLAYERS = 1;

const ROLES = [
  { key: "LEAD_DETECTIVE", name: "Lead Detective", perk: "Sees 1 extra evidence early" },
  { key: "FORENSICS", name: "Forensics Analyst", perk: "Can verify 1 evidence item per round" },
  { key: "CYBER", name: "Cyber Cell", perk: "Can run 1 phone trace per round" },
  { key: "FIELD", name: "Field Officer", perk: "Can interview 1 witness per round" },
];

const ACTIONS = {
  REQUEST_CCTV: {
    label: "Request CCTV Export",
    allowedRoles: ["LEAD_DETECTIVE"],
    usesPerRound: 1,
  },
  VERIFY_EVIDENCE: {
    label: "Verify Evidence",
    allowedRoles: ["FORENSICS"],
    usesPerRound: 1,
  },
  RUN_PHONE_TRACE: {
    label: "Run Phone Trace",
    allowedRoles: ["CYBER"],
    usesPerRound: 1,
  },
  INTERVIEW_WITNESS: {
    label: "Interview Witness",
    allowedRoles: ["FIELD"],
    usesPerRound: 1,
  },
};

const GAME_PHASES = [
  "ROLE_ASSIGN",
  "INVESTIGATION",
  "SYSTEM_UPDATE",
  "REVIEW",
  "DISCUSSION",
  "VOTING",
  "RESULTS",
];

function getPhaseIndex(phase) {
  const i = GAME_PHASES.indexOf(phase);
  return i === -1 ? 0 : i;
}

function getNextPhase(currentPhase) {
  const idx = getPhaseIndex(currentPhase);
  return GAME_PHASES[(idx + 1) % GAME_PHASES.length];
}

function nowTs() {
  return Date.now();
}

/**
 * rooms: code -> {
 *   hostId: string,
 *   started: boolean,
 *   roomPhase: "LOBBY" | "ROLES" | "CASE",
 *   players: [{ id, name }]
 *   game?: {
 *     phase, round, evidenceFeed, actionsLog, actionsById,
 *     votesById, readyById, timers, rolesById
 *   }
 * }
 */
const rooms = new Map();

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function normalizeName(name) {
  return (name || "").trim().toLowerCase();
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function safeRoomPayload(room) {
  return {
    hostId: room.hostId,
    started: room.started,
    roomPhase: room.roomPhase ?? "LOBBY",
    players: room.players.map(({ id, name }) => ({ id, name })), // do NOT leak roles
    maxPlayers: MAX_PLAYERS,
    minPlayers: MIN_PLAYERS,
    game: room.game
      ? {
          phase: room.game.phase,
          round: room.game.round,
          discussionEndsAt: room.game.timers?.discussionEndsAt ?? null,
        }
      : null,
  };
}

function getPublicGameState(room) {
  const g = room.game || {};
  return {
    started: room.started,
    phase: g.phase,
    round: g.round,
    evidenceFeed: g.evidenceFeed || [],
    actionsLog: (g.actionsLog || []).slice(0, 20),
  };
}

function emitGameState(room, code) {
  io.to(code).emit("game_state", getPublicGameState(room));
}

/* -------------------- ROLES -------------------- */

function assignRolesToPlayers(room) {
  const players = room.players || [];
  const n = players.length;

  // Solo testing: always Lead Detective
  const rolePool =
    n === 1
      ? [ROLES.find((r) => r.key === "LEAD_DETECTIVE")]
      : shuffle(ROLES).slice(0, Math.min(n, ROLES.length));

  room.game.rolesById ??= {};

  players.forEach((p, idx) => {
    const role = rolePool[idx] || ROLES[idx % ROLES.length];
    room.game.rolesById[p.id] = role.key;
  });
}

function emitPrivateRoles(room, code) {
  for (const p of room.players) {
    const roleKey = room.game.rolesById?.[p.id];
    const roleMeta = ROLES.find((r) => r.key === roleKey) || null;
    io.to(p.id).emit("my_role", { code, role: roleMeta });
  }
}

function getRoleKey(room, socketId) {
  return room?.game?.rolesById?.[socketId] || null;
}

/* -------------------- EVIDENCE / LOG -------------------- */

function pushLog(room, code, entry) {
  room.game.actionsLog ??= [];
  room.game.actionsLog.unshift(entry); // newest first
  room.game.actionsLog = room.game.actionsLog.slice(0, 50);
  rooms.set(code, room);
  io.to(code).emit("actions_log", room.game.actionsLog);
}

function addEvidence(room, code, item) {
  room.game.evidenceFeed ??= [];
  const exists = room.game.evidenceFeed.some((e) => e.id === item.id);
  if (exists) return;
  room.game.evidenceFeed.push(item);

  rooms.set(code, room);
  io.to(code).emit("evidence_added", item);
  emitGameState(room, code);
}

/* -------------------- ACTION USAGE -------------------- */

function getActionUsage(room, socketId, actionKey) {
  room.game.actionsById ??= {};
  room.game.actionsById[socketId] ??= {};
  room.game.actionsById[socketId][room.game.round] ??= {};
  return room.game.actionsById[socketId][room.game.round][actionKey] || 0;
}

function incrementActionUsage(room, socketId, actionKey) {
  room.game.actionsById ??= {};
  room.game.actionsById[socketId] ??= {};
  room.game.actionsById[socketId][room.game.round] ??= {};
  room.game.actionsById[socketId][room.game.round][actionKey] =
    (room.game.actionsById[socketId][room.game.round][actionKey] || 0) + 1;
}

/* -------------------- PHASE CONTROL -------------------- */

function advancePhase(room, code, nextPhase) {
  if (!room.game) return;

  room.game.phase = nextPhase;

  // reset "ready" when leaving ROLE_ASSIGN
  if (nextPhase !== "ROLE_ASSIGN") {
    room.game.readyById = {};
  }

  rooms.set(code, room);
  io.to(code).emit("phase_changed", { phase: nextPhase });
  emitGameState(room, code);
}

function maybeAutoAdvanceFromRoleAssign(room, code) {
  if (!room.game) return;
  if (room.game.phase !== "ROLE_ASSIGN") return;

  const playerIds = room.players.map((p) => p.id);
  const allReady =
    playerIds.length > 0 && playerIds.every((id) => room.game.readyById?.[id]);

  if (allReady) {
    advancePhase(room, code, "INVESTIGATION");
  } else {
    rooms.set(code, room);
    emitGameState(room, code);
  }
}

/* -------------------- SOCKET.IO -------------------- */

io.on("connection", (socket) => {
  console.log("✅ socket connected:", socket.id);

  // tell client its id
  socket.emit("me", { id: socket.id });

  socket.on("create_room", ({ name }, cb) => {
    const cleanName = (name || "").trim();
    if (!cleanName) return cb?.({ error: "Player name is required" });

    const code = generateCode();

    const room = {
      _code: code,
      hostId: socket.id,
      started: false,
      roomPhase: "LOBBY",
      players: [{ id: socket.id, name: cleanName }],
    };

    rooms.set(code, room);
    socket.join(code);

    cb?.({ code });
    io.to(code).emit("room_update", safeRoomPayload(room));
  });

  socket.on("join_room", ({ code, name }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const cleanName = (name || "").trim();

    if (!cleanName) return cb?.({ error: "Player name is required" });

    const room = rooms.get(cleanCode);
    if (!room) return cb?.({ error: "Room not found" });
    if (room.started) return cb?.({ error: "Game already started. Create a new room." });

    if (room.players.length >= MAX_PLAYERS) {
      return cb?.({ error: `Room is full (max ${MAX_PLAYERS} players)` });
    }

    // Prevent duplicate names (case-insensitive)
    const newNameKey = normalizeName(cleanName);
    const exists = room.players.some((p) => normalizeName(p.name) === newNameKey);
    if (exists) return cb?.({ error: "Name already taken in this room. Choose a different name." });

    room.players.push({ id: socket.id, name: cleanName });
    rooms.set(cleanCode, room);
    socket.join(cleanCode);

    cb?.({ success: true });
    io.to(cleanCode).emit("room_update", safeRoomPayload(room));
  });

  // Private role fetch (after game starts)
  socket.on("request_my_role", ({ code }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room?.game) return cb?.({ error: "Game not started" });

    const roleKey = room.game.rolesById?.[socket.id];
    if (!roleKey) return cb?.({ error: "Role not assigned yet" });

    const roleMeta = ROLES.find((r) => r.key === roleKey);
    if (!roleMeta) return cb?.({ error: "Role meta missing" });

    cb?.({ success: true, role: roleMeta });
  });

  // Only host can start
  socket.on("start_game", ({ code }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb?.({ error: "Room not found" });

    if (room.hostId !== socket.id) return cb?.({ error: "Only host can start the game" });

    if (room.players.length < MIN_PLAYERS) {
      return cb?.({ error: `Need at least ${MIN_PLAYERS} player(s) to start` });
    }

    room.started = true;

    room.game = {
      phase: "ROLE_ASSIGN",
      round: 1,

      evidenceFeed: [],
      actionsLog: [],
      actionsById: {},

      votesById: {}, // ✅ required by submit_vote
      readyById: {}, // ✅ for ROLE_ASSIGN ready gating
      timers: {},

      rolesById: {}, // ✅ assign below
    };

    // ✅ assign roles and emit privately
    assignRolesToPlayers(room);
    emitPrivateRoles(room, cleanCode);

    rooms.set(cleanCode, room);

    cb?.({ success: true });
    io.to(cleanCode).emit("room_update", safeRoomPayload(room));
    emitGameState(room, cleanCode);
    io.to(cleanCode).emit("game_started", { ts: Date.now() });
  });

  // Host manually advances phases
  socket.on("advance_phase", ({ code }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room?.game) return cb?.({ error: "Game not started" });

    if (room.hostId !== socket.id) return cb?.({ error: "Only host can advance stages" });

    const cur = room.game.phase || "ROLE_ASSIGN";
    const next = getNextPhase(cur);

    // ✅ "round" means case-number: increment only when RESULTS -> ROLE_ASSIGN
    const isNewRound = cur === "RESULTS" && next === "ROLE_ASSIGN";
    if (isNewRound) {
      room.game.round = (room.game.round || 1) + 1;

      // (optional) re-assign roles each new round:
      // room.game.rolesById = {};
      // assignRolesToPlayers(room);
      // emitPrivateRoles(room, cleanCode);

      // reset per-round action usage naturally happens via round index
    }

    room.game.phase = next;

    room.game.actionsLog ??= [];
    room.game.actionsLog.unshift({
      ts: Date.now(),
      by: "SYSTEM",
      role: "SYSTEM",
      action: "PHASE_ADVANCE",
      msg: `Phase advanced: ${cur} → ${next}${isNewRound ? ` (Round ${room.game.round})` : ""}`,
    });
    room.game.actionsLog = room.game.actionsLog.slice(0, 50);

    rooms.set(cleanCode, room);
    emitGameState(room, cleanCode);

    cb?.({ success: true, phase: room.game.phase, round: room.game.round });
  });

  // Player ready during ROLE_ASSIGN (auto-advance when all ready)
  socket.on("player_ready", ({ code }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room?.game) return cb?.({ error: "Game not started" });

    if (room.game.phase !== "ROLE_ASSIGN") {
      return cb?.({ error: "Ready is only valid in ROLE_ASSIGN phase" });
    }

    room.game.readyById ??= {};
    room.game.readyById[socket.id] = true;

    rooms.set(cleanCode, room);
    cb?.({ success: true });

    maybeAutoAdvanceFromRoleAssign(room, cleanCode);
  });

  // Host can force-investigation (skip waiting)
  socket.on("host_force_investigation", ({ code }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room?.game) return cb?.({ error: "Game not started" });
    if (room.hostId !== socket.id) return cb?.({ error: "Only host can force advance" });

    advancePhase(room, cleanCode, "INVESTIGATION");
    cb?.({ success: true });
  });

  // Perform an action (role-gated, per-round limited)
  socket.on("perform_action", ({ code, action }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const actionKey = (action || "").trim().toUpperCase();

    const room = rooms.get(cleanCode);
    if (!room?.game) return cb?.({ error: "Game not started" });

    if (room.game.phase !== "INVESTIGATION") {
      return cb?.({ error: "Actions are only allowed in INVESTIGATION" });
    }

    const roleKey = getRoleKey(room, socket.id);
    if (!roleKey) return cb?.({ error: "Role not assigned" });

    const meta = ACTIONS[actionKey];
    if (!meta) return cb?.({ error: "Unknown action" });

    if (!meta.allowedRoles.includes(roleKey)) {
      return cb?.({ error: "Action not allowed for your role" });
    }

    const used = getActionUsage(room, socket.id, actionKey);
    if (used >= meta.usesPerRound) {
      return cb?.({ error: "Action already used this round" });
    }

    incrementActionUsage(room, socket.id, actionKey);

    const actorName = room.players.find((p) => p.id === socket.id)?.name || "Unknown";

    pushLog(room, cleanCode, {
      ts: nowTs(),
      by: actorName,
      role: roleKey,
      action: actionKey,
      msg: `${actorName} executed: ${meta.label}`,
    });

    // Demo evidence injections (replace later with your case engine)
    if (actionKey === "REQUEST_CCTV") {
      addEvidence(room, cleanCode, {
        id: "E3",
        t: "09:02",
        tag: "CCTV",
        text: "Camera 3 shows a person carrying a BLUE folder toward the back stairwell.",
      });
    }

    if (actionKey === "VERIFY_EVIDENCE") {
      addEvidence(room, cleanCode, {
        id: "E4",
        t: "09:05",
        tag: "FORENSICS",
        text: "Toner smudge matches printer tray—invoice slip printed within the last hour.",
      });
    }

    if (actionKey === "RUN_PHONE_TRACE") {
      addEvidence(room, cleanCode, {
        id: "E5",
        t: "09:07",
        tag: "TRACE",
        text: "Masked device pinged near Stairwell B, then moved toward the parking exit.",
      });
    }

    if (actionKey === "INTERVIEW_WITNESS") {
      addEvidence(room, cleanCode, {
        id: "E6",
        t: "09:10",
        tag: "WITNESS",
        text: "Witness: 'I heard the printer run and saw someone rush out—looked like a badge lanyard.'",
      });
    }

    rooms.set(cleanCode, room);
    emitGameState(room, cleanCode);

    cb?.({ success: true });
  });

  // Voting (private votes; only progress count is shared)
  socket.on("submit_vote", ({ code, suspectId }, cb) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb?.({ error: "Room not found" });
    if (!room.game) return cb?.({ error: "Game not initialized" });
    if (room.game.phase !== "VOTING") return cb?.({ error: "Not in voting phase" });

    const me = room.players.find((p) => p.id === socket.id);
    if (!me) return cb?.({ error: "Not in room" });

    room.game.votesById ??= {};
    room.game.votesById[socket.id] = suspectId ?? null;

    rooms.set(cleanCode, room);
    cb?.({ success: true });

    const total = room.players.length;
    const voted = Object.keys(room.game.votesById || {}).length;

    if (voted >= total) {
      advancePhase(room, cleanCode, "RESULTS");
      io.to(cleanCode).emit("voting_complete", { ts: Date.now() });
    } else {
      io.to(cleanCode).emit("vote_progress", { voted, total });
    }
  });

  socket.on("disconnect", () => {
    console.log("socket disconnected:", socket.id);

    for (const [code, room] of rooms.entries()) {
      const before = room.players.length;
      room.players = room.players.filter((p) => p.id !== socket.id);

      if (room.game?.readyById) delete room.game.readyById[socket.id];
      if (room.game?.votesById) delete room.game.votesById[socket.id];
      if (room.game?.rolesById) delete room.game.rolesById[socket.id];

      if (room.players.length !== before) {
        // transfer host
        if (room.hostId === socket.id && room.players.length > 0) {
          room.hostId = room.players[0].id;
        }

        // delete empty room
        if (room.players.length === 0) {
          if (room.game?.timers?.discussionTimeout) clearTimeout(room.game.timers.discussionTimeout);
          rooms.delete(code);
        } else {
          rooms.set(code, room);
          io.to(code).emit("room_update", safeRoomPayload(room));
          emitGameState(room, code);
        }
      }
    }
  });
});

httpServer.listen(4000, () => {
  console.log("✅ Backend listening on http://localhost:4000");
});

export enum Role {
  FORENSIC_ANALYST = "FORENSIC_ANALYST",
  CYBER_INTELLIGENCE = "CYBER_INTELLIGENCE",
  BEHAVIORAL_PROFILER = "BEHAVIORAL_PROFILER",
  SCENE_RECON_SPECIALIST = "SCENE_RECON_SPECIALIST",
}

export enum GameMode {
  COOPERATIVE = "COOPERATIVE",
  HIDDEN_TRAITOR = "HIDDEN_TRAITOR",
}

export type GamePhase =
  | "ROLE_ASSIGN"
  | "INVESTIGATION"
  | "SYSTEM_UPDATE"
  | "REVIEW"
  | "DISCUSSION"
  | "VOTING"
  | "RESULTS";

export type Player = {
  id: string;
  name: string;
  role?: Role;
  isReady?: boolean;
  isTraitor?: boolean; // optional later
};

export type RoomUpdate = {
  hostId: string;
  started: boolean;
  players: Player[];
  maxPlayers: number;
  minPlayers: number;
  phase: "LOBBY" | "ROLES" | "CASE";
  game?: {
    phase: GamePhase;
    round: number;
    discussionEndsAt?: number;
  };
};
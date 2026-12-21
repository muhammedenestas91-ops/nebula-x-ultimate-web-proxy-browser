import type { ComponentType, ReactNode } from "react";
import { Brain, Grid3x3, Rocket, Swords, Zap } from "lucide-react";
import { StarWing } from "./StarWing.tsx";
import { Memory } from "./Memory.tsx";
import { Xox } from "./Xox.tsx";
import { NeonDuel } from "./NeonDuel.tsx";
import { ReflexArena } from "./ReflexArena.tsx";

export interface GameInfo { id: string; name: string; about: string; players: string; icon: ReactNode; Component: ComponentType }

/** The built-in games. They run entirely in the page: nothing is downloaded or sent anywhere. */
export const GAMES: GameInfo[] = [
  { id: "starwing", name: "Star Wing", about: "Fly through the gaps between asteroid pillars.", players: "1", icon: <Rocket size={22} />, Component: StarWing },
  { id: "memory", name: "Memory", about: "Find the eight pairs in as few moves as you can.", players: "1", icon: <Brain size={22} />, Component: Memory },
  { id: "xox", name: "Tic-tac-toe", about: "Three in a row, taking turns on one screen.", players: "2", icon: <Grid3x3 size={22} />, Component: Xox },
  { id: "duel", name: "Neon Duel", about: "Paddle duel face to face. First to 5 wins.", players: "2", icon: <Swords size={22} />, Component: NeonDuel },
  { id: "reflex", name: "Reflex Arena", about: "Wait for the light, then tap first.", players: "2–4", icon: <Zap size={22} />, Component: ReflexArena },
];

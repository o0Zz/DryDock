import { OctagonX, Pause, Play, RotateCw, Square, type LucideIcon } from "lucide-react";
import { lazy } from "react";
import { msg } from "./i18n";
import type { ContainerAction } from "./types";

export const CONTAINER_ACTION_ICONS: Record<ContainerAction, LucideIcon> = {
  start: Play,
  stop: Square,
  restart: RotateCw,
  pause: Pause,
  unpause: Play,
  kill: OctagonX,
};

/** Button text per action; the action itself is the API value. */
export const CONTAINER_ACTION_LABELS: Record<ContainerAction, string> = {
  start: msg("start"),
  stop: msg("stop"),
  restart: msg("restart"),
  pause: msg("pause"),
  unpause: msg("unpause"),
  kill: msg("kill"),
};

// Docker's container states as shown in badges; the raw state stays the CSS class.
const CONTAINER_STATE_LABELS: Record<string, string> = {
  created: msg("created"),
  running: msg("running"),
  paused: msg("paused"),
  restarting: msg("restarting"),
  removing: msg("removing"),
  exited: msg("exited"),
  dead: msg("dead"),
};

/** The text to translate for a state; an unknown state is shown as Docker reports it. */
export function containerStateLabel(state: string): string {
  return CONTAINER_STATE_LABELS[state] ?? state;
}

// Running first when sorting by status; unknown states go last.
const CONTAINER_STATE_ORDER = ["running", "restarting", "paused", "created", "exited", "dead"];

/** Sort key for a container state. */
export function containerStateRank(state: string): number {
  const rank = CONTAINER_STATE_ORDER.indexOf(state);
  return rank === -1 ? CONTAINER_STATE_ORDER.length : rank;
}

/**
 * The actions offered for a container in this state.
 *
 * No pause: nobody uses it on a server. Unpause stays for a container paused
 * elsewhere. No kill either: stop already sends SIGKILL after the grace period,
 * and while a stop waits, its button turns into kill (`actionWhileBusy`).
 */
export function containerActionsFor(state: string): ContainerAction[] {
  switch (state) {
    case "running":
      return ["stop", "restart"];
    case "paused":
      return ["unpause", "kill"];
    case "restarting":
      return ["stop"];
    default:
      return ["start"];
  }
}

/** A stop waiting for the container to exit can be cut short: its button becomes kill. */
export function actionWhileBusy(action: ContainerAction, busy: ContainerAction | null): ContainerAction {
  return action === "stop" && (busy === "stop" || busy === "kill") ? "kill" : action;
}

// xterm.js is heavy; only load it when a console is opened.
export const ContainerConsole = lazy(() => import("./components/ContainerConsole"));

import { Trash2 } from "lucide-react";
import { useCallback } from "react";
import { api } from "../api";
import { msg, useT } from "../i18n";
import type { Job } from "../types";
import { useConfirm } from "./ConfirmDialog";

/** What each prune removes, and the job that does it. */
const PRUNES = {
  image: {
    title: msg("Prune unused images?"),
    message: msg(
      "Removes every image no container uses, running or stopped. They will need to be pulled again.",
    ),
    hint: msg("Remove every image no container uses"),
    run: api.pruneImages,
  },
  volume: {
    title: msg("Prune unused volumes?"),
    message: msg("Removes every volume no container uses. This cannot be undone."),
    hint: msg("Remove every volume no container uses"),
    run: api.pruneVolumes,
  },
  network: {
    title: msg("Prune unused networks?"),
    message: msg(
      "Removes every custom network no container uses. Networks of stopped containers are kept.",
    ),
    hint: msg("Remove every custom network no container uses"),
    run: api.pruneNetworks,
  },
} as const;

export type PruneKind = keyof typeof PRUNES;

/** Asks first, then hands the prune job to `start` (a page's useJobs, or Settings' run now). */
export function usePrune(
  kind: PruneKind,
  start: (queueJob: () => Promise<Job>) => Promise<unknown>,
): () => Promise<void> {
  const confirm = useConfirm();
  const t = useT();
  return useCallback(async (): Promise<void> => {
    const prune = PRUNES[kind];
    const confirmed = await confirm({
      title: t(prune.title),
      message: t(prune.message),
      confirmLabel: t("Prune"),
      tone: "danger",
    });
    if (confirmed) await start(prune.run);
  }, [kind, start, confirm, t]);
}

/** The list pages' "Prune unused" button. */
export default function PruneButton({
  kind,
  start,
  disabled,
}: {
  kind: PruneKind;
  start: (queueJob: () => Promise<Job>) => Promise<unknown>;
  disabled?: boolean;
}) {
  const t = useT();
  const prune = usePrune(kind, start);
  return (
    <button
      type="button"
      className="secondary"
      disabled={disabled}
      title={t(PRUNES[kind].hint)}
      onClick={() => void prune()}
    >
      <Trash2 size={15} /> {t("Prune unused")}
    </button>
  );
}

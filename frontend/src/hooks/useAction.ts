import { useCallback, useState } from "react";
import { useT } from "../i18n";

/**
 * Runs a page's quick actions (create, delete, toggle): clears the last error and
 * notice, runs the action, shows the success notice, then refreshes the page's data.
 * `busy` is true while one runs.
 */
export function useAction(
  refresh: () => unknown,
  setError: (message: string | null) => void,
  setNotice?: (message: string | null) => void,
) {
  const t = useT();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (action: () => Promise<unknown>, successNotice?: string): Promise<void> => {
      setBusy(true);
      setError(null);
      setNotice?.(null);
      try {
        await action();
        if (successNotice) setNotice?.(successNotice);
        await refresh();
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : t("Action failed"));
      } finally {
        setBusy(false);
      }
    },
    [refresh, setError, setNotice, t],
  );

  return { busy, run };
}

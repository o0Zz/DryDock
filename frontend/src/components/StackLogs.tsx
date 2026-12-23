import { useT } from "../i18n";
import { useFilterQuery, usePageFilter } from "../pageFilter";
import type { Project } from "../types";
import LogPanel from "./LogPanel";

/** The stack's containers' logs, filtered by the topbar filter. */
export default function StackLogs({ project }: { project: Project }) {
  const t = useT();
  const filter = useFilterQuery();
  usePageFilter({ placeholder: t("Filter lines…") });
  return (
    <LogPanel
      inline
      title={t("{name} (stack)", { name: project.name })}
      url={`/api/logs/project/${project.id}?tail=200`}
      filter={filter}
    />
  );
}

import { useT } from "../i18n";
import { useFilterQuery, usePageFilter } from "../pageFilter";
import LogPanel from "./LogPanel";

/** A page's Logs tab (a stack, a container): its log, filtered by the topbar filter. */
export default function LogsTab({ title, url }: { title: string; url: string }) {
  const t = useT();
  const filter = useFilterQuery();
  usePageFilter({ placeholder: t("Filter lines…") });
  return <LogPanel inline title={title} url={url} filter={filter} />;
}

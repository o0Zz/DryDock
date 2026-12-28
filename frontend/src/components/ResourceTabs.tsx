import { HardDrive, Layers, Network } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { msg, useT } from "../i18n";
import Tabs from "./Tabs";

type Resource = "images" | "volumes" | "networks";

const TABS: { id: Resource; label: string; icon: typeof Layers }[] = [
  { id: "images", label: msg("Images"), icon: Layers },
  { id: "volumes", label: msg("Volumes"), icon: HardDrive },
  { id: "networks", label: msg("Networks"), icon: Network },
];

/** The paths of the Resources page's tabs: each tab keeps its own URL. */
export const RESOURCE_PATHS = TABS.map((tab) => `/${tab.id}`);

/** Images, Volumes and Networks are one page in the menu: this is its tab row. */
export default function ResourceTabs({ active }: { active: Resource }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <Tabs
      items={TABS.map((tab) => ({ ...tab, label: t(tab.label) }))}
      active={active}
      onChange={(id) => navigate(`/${id}`)}
    />
  );
}

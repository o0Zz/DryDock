import {
  ArrowDownCircle,
  ArrowUpCircle,
  Download,
  Play,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Square,
  type LucideIcon,
} from "lucide-react";
import { api } from "./api";
import type { MenuItem } from "./components/ActionMenu";
import type { Choose, Confirm } from "./components/ConfirmDialog";
import { msg, translate, type Translate } from "./i18n";
import type { Job, Project, ProjectAction, UpdateSummary } from "./types";

/** Stack actions in menu order: the usual ones, then those that interrupt the stack. */
export const STACK_ACTIONS: ProjectAction[] = ["up", "update", "pull", "reload", "stop", "down"];

export const STACK_ACTION_ICONS: Record<ProjectAction, LucideIcon> = {
  up: Play,
  update: ArrowUpCircle,
  down: ArrowDownCircle,
  pull: Download,
  reload: RotateCw,
  stop: Square,
};

/** Menu text per action; `reload` is shown as restart, `pull` as pull only. */
export const STACK_ACTION_LABELS: Record<ProjectAction, string> = {
  up: msg("Up"),
  update: msg("Update"),
  down: msg("Down…"),
  pull: msg("Pull only"),
  reload: msg("Restart"),
  stop: msg("Stop"),
};

export const STACK_ACTION_HINTS: Record<ProjectAction, string> = {
  up: msg("Start the stack; recreates services whose config changed"),
  update: msg(
    "Pull newer images, rebuild services with a build: section, then up: only the services whose image changed are recreated",
  ),
  down: msg("Stop and remove the stack's containers and networks"),
  pull: msg(
    "Download newer images and rebuild services with a build: section, without recreating anything",
  ),
  reload: msg("Stop the stack, then up: applies your Compose file changes"),
  stop: msg("Stop the containers without removing them"),
};

/** Must match the job label built by the backend route (`Up web`, `Pull web`). */
export function stackActionLabel(action: ProjectAction, projectName: string): string {
  return `${action[0].toUpperCase()}${action.slice(1)} ${projectName}`;
}

/** What to do after asking: run the action, open the file to change a tag, or nothing. */
export type StackDecision = { run: true } | { retag: string } | null;

/**
 * Ask first where an action needs it: `update` (recreates) and `down` (removes). An
 * update of a stack whose pinned images have newer tags offers to change the tag first.
 */
export async function confirmStackAction(
  choose: Choose,
  project: Project,
  action: ProjectAction,
  updates: Record<string, UpdateSummary>,
): Promise<StackDecision> {
  if (action === "update") return askUpdateStack(choose, project, updates);
  if (action !== "down") return { run: true };
  const accepted = await choose({
    title: translate("Bring this stack down?"),
    message: translate("Its containers and networks will be removed. Named volumes are kept."),
    confirmLabel: "Down",
    tone: "danger",
  });
  return accepted === "confirm" ? { run: true } : null;
}

/** The stack's images with a newer version tag; applying one means editing the file. */
export function newerTags(
  project: Project,
  updates: Record<string, UpdateSummary>,
): { image: string; tag: string }[] {
  return stackImages(project).flatMap((image) => {
    const tag = updates[image]?.newest_tag;
    return tag ? [{ image, tag }] : [];
  });
}

/** The stack's main button: up when nothing runs, else update. */
export function primaryStackAction(project: Project): ProjectAction {
  return project.containers.some((container) => container.state === "running") ? "update" : "up";
}

/** Restart only means something when a container runs; it then gets a button of its own. */
export function stackQuickRestart(project: Project, primary: ProjectAction): boolean {
  return (
    primary !== "reload" && project.containers.some((container) => container.state === "running")
  );
}

/** The distinct images a stack's containers run (built services included). */
export function stackImages(project: Project): string[] {
  return [...new Set(project.containers.map((container) => container.image))];
}

/**
 * The ⋯ menu items every stack shares: the actions without a button of their own, then
 * Scan for CVEs (one job per image) and Check for updates. Callers append their own.
 */
export function stackMenuItems({
  project,
  primary,
  quickRestart,
  disabled,
  run,
  start,
  t,
}: {
  project: Project;
  primary: ProjectAction;
  quickRestart: boolean;
  disabled: boolean;
  run: (action: ProjectAction) => void;
  start: (launch: () => Promise<Job>) => Promise<void>;
  t: Translate;
}): MenuItem[] {
  const images = stackImages(project);
  return [
    ...STACK_ACTIONS.filter(
      (action) => action !== primary && !(quickRestart && action === "reload"),
    ).map((action) => ({
      label: t(STACK_ACTION_LABELS[action]),
      icon: STACK_ACTION_ICONS[action],
      title: t(STACK_ACTION_HINTS[action]),
      danger: action === "down",
      disabled,
      onSelect: () => run(action),
    })),
    ...(images.length > 0
      ? [
          {
            label: t("Scan for CVEs"),
            icon: ShieldCheck,
            separator: true,
            onSelect: () =>
              void (async () => {
                for (const image of images) await start(() => api.scanImage(image));
              })(),
          },
          {
            label: t("Check for updates"),
            icon: RefreshCw,
            onSelect: () => void start(() => api.checkUpdates(images)),
          },
        ]
      : []),
  ];
}

/** Ask before deleting a stack. Resolves to null when cancelled. */
export async function askDelete(
  confirm: Confirm,
  project: Project,
): Promise<{ removeVolumes: boolean } | null> {
  // The dialog renders its message once, so the checkbox writes here.
  const choice = { removeVolumes: false };
  const accepted = await confirm({
    title: translate("Delete stack {name}?", { name: project.name }),
    message: (
      <>
        <p>
          {translate("DryDock runs")} <code>down</code>
          {translate(", backs the stack up to")} <code>/data/backups</code>
          {translate(
            ", then deletes it. A folder that holds only this stack goes as a whole, data folders included. In a shared folder only its Compose files go.",
          )}
        </p>
        <label className="checkbox-label">
          <input
            type="checkbox"
            onChange={(event) => {
              choice.removeVolumes = event.target.checked;
            }}
          />
          {/* One span: the label is a flex row, and loose text nodes would wrap apart. */}
          <span>
            {translate("Also remove its named volumes")} (<code>-v</code>).{" "}
            {translate("Their data is lost.")}
          </span>
        </label>
      </>
    ),
    confirmLabel: translate("Delete"),
    tone: "danger",
  });
  return accepted ? choice : null;
}

/** Ask before updating one service: pull or rebuild its image, recreate its container. */
export function askUpdateService(confirm: Confirm, name: string): Promise<boolean> {
  return confirm({
    title: translate("Update {name}?", { name }),
    icon: ArrowUpCircle,
    message: translate(
      "Pull or rebuild its image, then recreate this container only (brief downtime). Volumes and their data are kept.",
    ),
    confirmLabel: translate("Update"),
  });
}

/** Where a newer version tag is applied: the stack's Compose file, with the tag change ready. */
export function retagUrl(project: Project, image: string, tag?: string): string {
  const preset = tag ? `&tag=${encodeURIComponent(tag)}` : "";
  return `/projects/${project.id}?retag=${encodeURIComponent(image)}${preset}`;
}

/**
 * Ask before moving a pinned image to a newer version tag. Pulling the same
 * pinned tag again would change nothing: the Compose file is what has to change.
 */
export function askRetag(
  confirm: Confirm,
  name: string,
  image: string,
  tag: string,
): Promise<boolean> {
  return confirm({
    title: translate("Update {name} to {tag}?", { name, tag }),
    icon: ArrowUpCircle,
    message: translate(
      "{image} is pinned in the Compose file. DryDock opens the file with the tag changed to {tag}: review the change, then Save & deploy.",
      { image, tag },
    ),
    confirmLabel: translate("Change to {tag}", { tag }),
  });
}

/**
 * Ask before updating a whole stack (`update`: pull, build, then `up -d`). Pulling a
 * pinned tag again brings nothing new, so newer version tags come first, one at a time.
 */
async function askUpdateStack(
  choose: Choose,
  project: Project,
  updates: Record<string, UpdateSummary>,
): Promise<StackDecision> {
  const pull = translate(
    "Pull every image and rebuild the ones built from source (a git source builds its latest commit), then recreate only the services whose image changed. Volumes and their data are kept.",
  );
  const newer = newerTags(project, updates);
  if (newer.length === 0) {
    const choice = await choose({
      title: translate("Update stack {name}?", { name: project.name }),
      icon: ArrowUpCircle,
      message: pull,
      confirmLabel: translate("Update"),
    });
    return choice === "confirm" ? { run: true } : null;
  }
  const [first] = newer;
  const choice = await choose({
    title: translate("Update stack {name}?", { name: project.name }),
    icon: ArrowUpCircle,
    message: (
      <>
        <p>
          {translate(
            "Newer versions are out. These images are pinned in the Compose file, so pulling them again changes nothing:",
          )}
        </p>
        <ul>
          {newer.map(({ image, tag }) => (
            <li key={image}>
              <code>{image}</code> → <code>{tag}</code>
            </li>
          ))}
        </ul>
        <p>
          {translate(
            "Change to {tag} opens the file with {image} set to {tag}: review it, then Save & deploy. Update as is pulls the current tags.",
            { image: first.image, tag: first.tag },
          )}
        </p>
      </>
    ),
    confirmLabel: translate("Change to {tag}", { tag: first.tag }),
    alternativeLabel: translate("Update as is"),
  });
  if (choice === "confirm") return { retag: retagUrl(project, first.image, first.tag) };
  return choice === "alternative" ? { run: true } : null;
}

import { useState } from "react";
import { api } from "../api";
import type { Container, Project } from "../types";

export interface IconSource {
  image?: string | null;
  icon?: string | null;
  host?: string | null;
}

/** A stable hue per name, so a lettered badge keeps its color. */
function hue(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

/**
 * The app's icon, looked up by the server (label, image name, then the exposed
 * site's favicon). Without one, the first letter of the name on a colored square.
 */
export default function AppIcon({ name, source }: { name: string; source: IconSource }) {
  const url = source.image || source.icon || source.host ? api.iconUrl(source) : null;
  // Keyed by URL: a new source gets a fresh try after an earlier miss.
  const [failed, setFailed] = useState<string | null>(null);
  if (url && failed !== url) {
    return (
      <img
        className="app-icon"
        src={url}
        alt=""
        loading="lazy"
        onError={() => setFailed(url)}
      />
    );
  }
  const letter = name.replace(/^[^A-Za-z0-9]+/, "").charAt(0).toUpperCase() || "?";
  return (
    <span className="app-icon app-icon-letter" style={{ background: `hsl(${hue(name)} 45% 45%)` }} aria-hidden>
      {letter}
    </span>
  );
}

export function containerIcon(container: Container): IconSource {
  return { image: container.image, icon: container.icon, host: container.expose_host };
}

/**
 * A stack's icon: a service's own `drydock.icon` first, then its exposed service
 * (the one people open), then its first container, then the first image of the file.
 */
export function projectIcon(project: Project): IconSource {
  const labelled =
    project.containers.find((container) => container.icon) ??
    project.services.find((service) => service.icon);
  if (labelled) return { image: labelled.image, icon: labelled.icon };
  const container =
    project.containers.find((candidate) => candidate.expose_host) ?? project.containers[0];
  if (container) return containerIcon(container);
  const service = project.services.find((candidate) => candidate.image);
  return { image: service?.image };
}

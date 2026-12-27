import { Globe } from "lucide-react";
import { Fragment } from "react";
import { useT } from "../i18n";
import type { ContainerPort, WebPort } from "../types";

/**
 * Where the browser opens a web port: the address Docker binds it to, or, for every
 * address, the host name DryDock itself was opened with (the Docker host).
 */
export function webUrl(web: WebPort): string {
  const everywhere = !web.host_ip || web.host_ip === "0.0.0.0" || web.host_ip === "::";
  const host = everywhere ? window.location.hostname : web.host_ip!;
  const bracketed = host.includes(":") ? `[${host}]` : host;
  const standard =
    (web.scheme === "http" && web.port === 80) || (web.scheme === "https" && web.port === 443);
  return `${web.scheme}://${bracketed}${standard ? "" : `:${web.port}`}/`;
}

/**
 * Published ports as `8080→80/tcp, …`; those that answer HTTP(S) link to the app.
 * `withHost` prefixes the bind address, as the container page shows it.
 */
export function PortList({
  ports,
  web = [],
  withHost = false,
}: {
  ports: ContainerPort[];
  web?: WebPort[];
  withHost?: boolean;
}) {
  const t = useT();
  const published = ports.filter((port) => port.public_port);
  // Docker lists one binding per host IP (0.0.0.0 and ::), so the same mapping comes twice.
  const mappings = new Map<string, ContainerPort>();
  for (const port of published) {
    const text = `${withHost && port.host_ip ? `${port.host_ip}:` : ""}${port.public_port}→${port.private_port}/${port.protocol}`;
    if (!mappings.has(text)) mappings.set(text, port);
  }
  if (mappings.size === 0) return <>—</>;
  return (
    <>
      {[...mappings].map(([text, port], index) => {
        const target =
          port.protocol === "tcp"
            ? web.find((candidate) => candidate.port === port.public_port)
            : undefined;
        return (
          <Fragment key={text}>
            {index > 0 && ", "}
            {target ? (
              <a
                className="port-link"
                href={webUrl(target)}
                target="_blank"
                rel="noreferrer"
                title={t("Open {url}", { url: webUrl(target) })}
              >
                {text}
              </a>
            ) : (
              text
            )}
          </Fragment>
        );
      })}
    </>
  );
}

/** A link button to the container's first web port; nothing when it has none. */
export function OpenWebButton({ web, small = false }: { web?: WebPort[]; small?: boolean }) {
  const t = useT();
  const first = web?.[0];
  if (!first) return null;
  const url = webUrl(first);
  const label = t("Open {url}", { url });
  return (
    <a
      className={`button secondary${small ? " small icon-only" : ""}`}
      href={url}
      target="_blank"
      rel="noreferrer"
      title={label}
      aria-label={label}
    >
      <Globe size={small ? 14 : 15} />
      {!small && t("Open")}
    </a>
  );
}

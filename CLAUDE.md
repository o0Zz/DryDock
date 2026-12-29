# DryDock

A self-hosted control board for one Docker host: a homelab, a NAS, a Raspberry Pi. It is a focused alternative to Portainer, with security built in. A mounted folder of Compose files is the source of truth.

DryDock has three jobs. Every feature belongs to one of them:

- **Run:** list, edit, start and update the stacks, and manage containers, images, volumes and networks.
- **Expose:** map host names to containers. A service gets `https://<name>.<domain>` through neutral `expose.*` labels, and the Proxy page shows which host name leads to which stack, service and port. Traefik carries the traffic.
- **Secure:** keep what runs and what is exposed safe. CVE scans (Trivy), image and host OS updates, fail2ban jails on the proxy's access log, an IP allowlist for private services, HTTPS with HSTS everywhere, backups before every write, and auth.

A new feature should make one of these better for a single host, and stay cheap enough for a Pi.

The repo folder is named `HarborGuard`, an earlier name. The product, the env prefix (`DRYDOCK_`), the package and the image are all **DryDock**.

`README.md` is the short, user-facing pitch (why, highlights with screenshots, quick start, labels, config). User detail lives in `docs/` (`features.md`, `reverse-proxy.md`, `git.md`, `troubleshooting.md`). Contributor detail lives here. Keep all three in sync when behaviour changes.

## Stack

- **Backend:** Python 3.11, FastAPI, SQLAlchemy 2 (sync) on SQLite, Alembic, docker-py, APScheduler, httpx. Managed with `uv`.
- **External CLIs:** the backend calls the `docker compose` CLI as a subprocess for stack actions, and the `trivy` CLI for CVE scans.
- **Frontend:** React 18, Vite 5, TypeScript, react-router 6, CodeMirror (YAML), xterm.js (console), lucide-react icons. Plain CSS in `frontend/src/styles.css`, no UI framework.
- **Packaging:** one Docker image (amd64 + arm64). FastAPI serves the API and the built frontend on port 8080.
- **Version:** `release/X.Y.Z` gives `X.Y.Z+<commit count>` (`release/X.Y` counts as `X.Y.0`), a `vX.Y.Z` tag gives `X.Y.Z`, any other branch gives `0.0.0-<branch>+<commit count>`. Docker tags do not allow `+`, so the release image tag uses `-` (`1.1.1-445`). CI passes it as `APP_VERSION`. A local `docker compose build` computes it from `.git` in the Dockerfile's `version` stage. A git URL context only has a `.git` with the build arg `BUILDKIT_CONTEXT_KEEP_GIT_DIR=1` (an `ARG` in the Dockerfile does not work). That clone is shallow with a detached HEAD, so the stage fetches the commit history (`--filter=tree:0`) and takes the branch from `refs/heads`. A tag context (`#v1.0.0`) has no `refs/heads`, only the tag: the stage then takes a `v*` tag at HEAD. The image stores it in `/app/VERSION`. A backend run from a checkout reports `0.0.0-dev`, and the Vite frontend computes its own.

## Layout

```text
backend/
  app/
    main.py            app setup, router mounting, SPA fallback, logging
    proxy_sync.py      side container: expose.* labels to Traefik's dynamic config
    api/               one router per area (projects, containers, console, images,
                       volumes, networks, scans, updates, jobs, logs, settings, users, auth, dashboard, git,
                       proxy)
    core/              config (env), database, migrations (Alembic runner), security
                       (sessions, bcrypt), log_buffer (in-memory app log), files
                       (atomic write, backup stamp)
    models/            SQLAlchemy models
    schemas/           Pydantic API models
    services/          logic: docker_service, helper_containers, compose_service, repo_service,
                       trivy_service, registry_service, update_service, job_service, tasks,
                       image_sources, scheduler_service, settings_service, notify_service,
                       history_service, host_service, dashboard_service, host_path_service,
                       volume_files_service, host_updates_service, fail2ban_service,
                       stats_history_service, git_service, git_auth_service, repo_git_service,
                       proxy_service, fail2ban_config_service, fail2ban_jails,
                       fail2ban_ini,
                       blocklist_service, icon_service
  migrations/versions/ Alembic revisions
  tests/               pytest
frontend/src/
  pages/               one file per route; a page's tabs sit in a folder of their own
                       (container/, stack/, settings/, proxy/, security/)
  components/          shared UI (PageHeader, Messages, Badges, PruneButton, RunTable,
                       ContainerRow, StackRow, RowTitle, ActionMenu, Tabs, LogPanel, JobList,
                       JobsIndicator, ContainerConsole, ExposurePanel, EnvFile, RetagPanel,
                       LogsTab, ResourceTabs, ...)
  hooks/               useJobs (and waitForJob), useLoad (load on open, error), useAction (run,
                       then refresh), useUrlTab (`?tab=`), useContainerStats, useSort
                       (click-to-sort tables with SortHeader, and the filter bar's rows)
  pageFilter.tsx       the topbar filter's context (FilterBar)
  api.ts, types.ts     typed API client and response types
  i18n.tsx, i18n/fr/   translations: English text is the key, one JSON file per UI area
docs/                  user docs (features, reverse-proxy, git, troubleshooting) and
                       screenshots/ for the README
Dockerfile             3-stage build (frontend, backend venv, runtime on python:3.11-alpine with
                       docker/compose/buildx/trivy/git; busybox, so scripts stay POSIX sh)
.github/workflows/     multi-arch build and push to ghcr.io
```

## Key behaviour

- **Project discovery** (`repo_service`): walks `DRYDOCK_REPO_PATH` and skips dot folders.
  - A project is any `docker-compose.y(a)ml` or `compose.y(a)ml`, plus any other `*.yml` or `*.yaml` with a top-level `services:` mapping. `*.override.*` files are skipped.
  - The project ID is a hash of the file path.
  - Containers are matched to a project by the `com.docker.compose.project.config_files` label: the exact path first, then a path ending in the same repo-relative path (host and container mount roots differ), then by project name.
- **Host paths** (`host_path_service`): the Docker daemon resolves bind-mount paths on the host, but Compose builds them from where DryDock sees the file (`/repo/...`). At startup DryDock reads the host source of its own `/repo` mount and creates a symlink at that host path pointing to `/repo`. Compose then runs through that path, so `./file` mounts resolve on the host. `DRYDOCK_REPO_HOST_PATH` overrides detection.
- **Compose commands** (`compose_service`): DryDock passes `-f`, which turns off Compose's own override merge. So it adds `-f <stem>.override.y(a)ml` itself when that file sits next to the Compose file.
  - `-p`: a canonical file (`docker-compose.yml` and friends) keeps Compose's default, the folder name. A freely named file (`media.yml`) gets its own name, so files in one folder (the repo root included) do not share a project. A running stack keeps the project name of its containers, so `down` still finds them. See `repo_service.compose_project_name`.
- **Editing:** validate the YAML first, then back up to `/data/backups/<project-id>/`, then write. New stacks are created as `<repo>/<name>/docker-compose.yml`. The name must match `^[a-z0-9][a-z0-9_-]*$`.
  - The stack page flags a Compose file newer than its newest container: the edit was likely not deployed. `up` only recreates changed services, so the newest container is the one to compare.
  - The `.env` next to the Compose file gets the same flow (admin only). `compose_service._validate_env` checks the dotenv syntax Compose accepts: `KEY=value`, `export KEY=value`, `KEY: value`, a bare `KEY`, and quoted values that span lines. Stacks in one folder share one `.env`.
- **Stack management** (`stack_service`, jobs of kind `stack_change`): delete, rename, duplicate. A stack owns its folder when the folder is not the repo root and holds no other stack (nested ones count). Then the whole folder is the stack: delete archives it to `/data/backups/<project-id>/<stamp>-stack.tar.gz` and removes it, rename moves it, duplicate copies it. Otherwise only the Compose file and its override are backed up, moved or copied, and the rest of the folder (`.env` included) stays.
  - The new name is the new Compose project name: a canonical file keeps its name in the renamed folder, any other file is renamed `<name>.yml`. Routes check the name (free, no existing path) before queueing, and return the stack's new ID.
  - Delete and rename run `down` first when the stack has containers (delete also with `-v` on request). A rename leaves the stack down: its named volumes keep the old project name.
- **Background jobs** (`job_service`, `tasks`): anything slow (scans, update checks, container update, project compose actions, image and volume prunes) returns a job with status 202. Command output goes in `Job.output`. The UI polls `/api/jobs`. `useJobs` re-attaches to active jobs when a page opens. `JobsIndicator` in the topbar shows them from any page, and pages do not list their own: the pill turns red with the count of jobs that ended in error until they are dismissed or cleared. A summary with "N failed" stays a warning in the list: update checks of locally built images would keep the pill red. The stack page keeps its last command's output. "Clear finished jobs" only hides them in that browser (localStorage keeps the newest finish time cleared); the server keeps them for the history and the Logs filter. Jobs run in this process's threads, so startup marks any job still pending or running as failed (`job_service.fail_interrupted`): a restart kills it.
  - Compose commands of a job (stack actions, container update, `down` before a delete or rename) run in a helper container (`compose_service._run_in_helper`, `helper_containers.start_compose_helper`): a detached copy of DryDock with its image, mounts (`volumes_from`) and user, labelled `drydock.job=<job id>`. The image is the container's own, or what its tag points to now: with the containerd image store, rebuilding the tag makes the old image ID unresolvable while DryDock still runs on it (`docker_service.container_image`). The helper is created and started, never `run`, so docker-py never tries to pull an image ID. Compose stops a container before it creates the new one, so a Compose process inside DryDock would die when it updates DryDock itself, and the stack would stay down. The job follows the helper's logs. On shutdown it lets go (`job_service.Interrupted`) and the job stays active; startup resumes it from the helper (`tasks.resume_compose_jobs`). Steps after the Compose run (the update re-check) are skipped then.
  - The helper does not have the host-path symlink, so it mounts the repo's host path at that same path. Outside Docker (dev) and outside a job, Compose runs as a plain subprocess.
- **Update checks** (`update_service`): two independent signals for registry images, a third for git builds.
  - Digest: the same tag was rebuilt (`latest`, `stable`).
  - Running version: `Container.image_version` comes from the `org.opencontainers.image.version` label (container labels include image labels, so no extra inspect). It is dropped when `ref.name` names another image, such as a version inherited from an ubuntu base. Many official Docker Hub images do not set it.
  - Newer tag: `registry_service` lists the registry's tags over the v2 API with a bearer token (anonymous, or logged in with the stored credentials). Only tags of the same shape count (same prefix, same number of parts, same suffix), so prereleases and other variants are ignored. It reports the newest tag and the newest within the current major, and skips outlier majors (a jump of more than 3). ghcr.io and lscr.io list tags in push order, not by name, so the walk starts after the current tag (`last=<tag>`, `PUSH_ORDER_REGISTRIES`): immich has a `commit-<sha>` tag per commit. A 429 waits for `Retry-After` (at most 60s, 3 times), then the tag check fails for that image.
  - Git build (`git_service`): a service whose `build:` is a git URL (`https://…/app.git#ref`) is checked by commit, not digest. `git_service.remote_commit` reads the refs over git smart HTTP (`/info/refs`), like `git ls-remote`, with no git binary and no clone. The `UpdateCheck` row gets `git_source`, and its digests hold commits: the one built and the latest. The built commit carries over from the previous git row. A container update, or a project "update" or "pull only", stores the current commit as built. Without a previous row, the first check takes the current commit as the baseline. Only http(s). A private repo uses the git login for its host. The image name of a service without `image:` comes from its containers (`image_sources.git_images`).
  - Container update runs `pull --ignore-buildable`, `build --pull`, then `up -d --no-deps` on the service. Each step is a no-op for the other kind of service.
  - Stack actions (`compose_service.run_action`, `ALLOWED_ACTIONS`): `up`, `update` (pull, build, then `up -d`: Compose recreates only the services whose image changed; then every `image:` of the file gets a fresh update check), `reload` (shown as "restart": stop then `up -d`, so file changes apply), `stop`, `pull` (shown as "pull only": pull and build, nothing recreated) and `down` (confirmed). The stack page also has an Update button per container, which is the container update above. The Stacks page (`Stacks.tsx`) has the stack's main action (`update` when a container runs, else `up`) and each Compose container's update, both confirmed. These buttons are always shown, not only when a check found an update: a moved git ref is often known before the next check.
  - UI pattern (`RunTable`, `ContainerRow`, `StackRow`, `RowTitle`, `ActionMenu`, `stackActions`): every list shares one table style (`.projects-table`, wrapped in `.run-table-wrap` so it scrolls inside the page). The first cell is a `RowTitle` (icon, bold name, badges, muted lines under it); the last holds `.row-actions`: at most one main button, the rest in a `⋯` menu with labelled items. Stack and container rows add two icon buttons before it, Logs and Restart (`QuickButton`), since they are used every day. The stack menu and its quick Restart come from `stackMenuItems` and `stackQuickRestart`, shared by the row and the stack page. Pages with tabs use `Tabs` and `useUrlTab`. Images, Volumes and Networks are the tabs of one Resources page in the menu (`ResourceTabs`); each tab keeps its own route (`/images`, `/volumes`, `/networks`). The stack and container page headers (`PageHeader`) follow the same rule, plus a Restart button on the stack page. Editable rows (logins) keep Save as their button. The Stacks page groups containers under their stack (stack rows sum CVEs over unique images, and CPU and memory), then the containers no stack claims. `?view=containers` is the flat list; `/containers` redirects there. A stack page has tabs (`?tab=compose|env|logs`; `?retag=<image>` opens the file with the tag choices, and `&tag=` applies one at once). A container's Update with a known `newest_tag` asks to retag (`askRetag`) instead of pulling the same pinned tag again. A stack's Update does the same for its images (`confirmStackAction`, `newerTags`): "Change to <tag>" for the first one, or "Update as is". That three-button dialog is `useChoose` in `ConfirmDialog`.
- **Auto-update** (`tasks.auto_update_runner`, jobs of kind `auto_update`, `POST /api/updates/auto` admin only): opt-in per service with the label `drydock.update=auto` (the Services panel's checkbox writes it), read from the running container (`Container.auto_update`), so it takes effect once deployed. Settings `auto_update_enabled` (off by default) and `auto_update_hour`: a daily `CronTrigger` on the server's clock, not an interval, so recreates happen at night.
  - Only running containers: an update must never start a stopped stack. A scaled service is updated once.
  - Each target gets a fresh update check, then the container update steps only when `update_available` (same tag rebuilt, or a new git commit), or when a container still runs an image its tag no longer points to (`_runs_older_image`: another service with the same image, such as DryDock and its proxy sync, or a manual pull moved the tag first, so the check finds it current). A newer version tag (`newest_tag`) is never applied: that means editing the Compose file, and a new major can break.
  - After the recreate it waits `AUTO_UPDATE_SETTLE_SECONDS`, then up to `AUTO_UPDATE_HEALTH_TIMEOUT` for every container of the service to be running, with no restart and not `unhealthy` or `starting`. A failure does not stop the others; the job ends in error and lists them. No rollback: the old image is kept for a manual one. A failed recreate is not retried, since the pull already made the local digest current.
  - DryDock's own container (`host_path_service.own_container_id`) goes last, and the webhook (`update.applied`, under `notify_on_update`) is sent before it: Compose stops this process halfway, and the job resumes from the helper as usual.
- **Image prune schedule** (`scheduler_service`, settings `image_prune_enabled`, off by default, `image_prune_day` (0 is Monday) and `image_prune_hour`): a weekly `CronTrigger` that queues the same `image_prune` job as the Images page's Prune (`docker image prune -a`), with trigger `schedule`. It also removes the images of stacks that are down; their next pull or build brings them back.
- **Git logins** (`git_auth_service`, admin only): one login per host, in `<data>/git/credentials` (git's credential store format, mode 600), plus a file per host with its `Authorization` header value.
  - Update check: `git_service.list_refs` sends it as basic auth.
  - Build: BuildKit clones a git context with the build secret `GIT_AUTH_HEADER.<host>`. `compose_service._command` adds one more `-f`: a generated `<data>/git/compose/<project-id>.yml` that declares that secret for each service built from a host with a login. It is an `environment:` secret (`DRYDOCK_GIT_AUTH_<n>`): bake refuses a `file:` secret outside the project without `--allow fs.read`, which Compose 5.6 does not pass. A plain run gets the variables in its env. The helper container's script sets them from the header files in `/data` first, so its config holds no token. Compose's config hash ignores `build:`, so `up` does not recreate anything for it.
  - Saving with a repo URL checks it with `/info/refs` first. A bare host is stored unchecked.
  - Registry and git logins share the UI (`LoginTable`): every field of a stored row is editable. The API never returns a password, so `PUT` with an empty one keeps the stored one, and a new host or registry moves the login.
- **Repo git** (`repo_git_service`, jobs of kind `repo_git`, admin only): status, commit, push, pull of the repo folder. The `.git` may be in a parent of `DRYDOCK_REPO_PATH` (mount the repo root, point the path at the sub-folder; `mount_source` maps a path inside a mount for the host-path alias).
  - `-- .` from the repo folder: the change list and the commit cover only that folder, whatever else is staged.
  - git runs as the owner of `.git` (`subprocess.run(user=...)`), so objects and pulled files stay theirs and git's ownership check passes. `HOME` moves to the temp dir, because root's home is unreadable for that user.
  - Push and pull get the login as `http.<host>.extraheader` through `GIT_CONFIG_*` env vars: out of the process list, and no credential file the owner cannot read. https only. Pull is `--ff-only`.
  - Without `user.name` in the repo config, the author is the DryDock user (`<name>@drydock.local`). The host's global git config is not visible.
- **App icons** (`icon_service`, `GET /api/icons?image=&icon=&host=`): the lists show an icon per container and stack (`AppIcon`). Docker has none, so the first found wins: the `drydock.icon` label (a name or an http(s) URL), then a name taken from the image (`lscr.io/linuxserver/jellyfin` gives `jellyfin`; role words like `server` are skipped), then the favicon of the first `expose.host` (completed with `proxy_domain`; `apple-touch-icon` first, then `/favicon.ico`).
  - Names match an index built from dashboard-icons' `metadata.json` and selfh.st's `index.json` on jsDelivr (dashboard-icons first; names before aliases). It is kept in `<data>/icons/index.json` for 7 days; a failed download waits an hour.
  - Each icon is downloaded once and cached in `<data>/icons/<key>.<ext>`, keyed by label, image without its tag, and host. A miss is cached for a day (`.miss`). Only image media types, 512 kB at most. The browser only talks to DryDock; the route sends a sandboxing CSP, since an SVG may hold scripts.
  - The `app_icons_enabled` setting (on by default) turns it off: every icon is a 404, and `AppIcon` shows the name's first letter on a colored square.
  - A stack takes a service's `drydock.icon` first, then its exposed container, its first container, then the first `image:` of the file. The Services panel edits the label (`/api/proxy/projects/{id}/icon`, same round-trip as auto-update).
- **Labels:** user-facing labels are `expose.host`, `expose.port`, `expose.private`, `expose.frameable`, `drydock.update` and `drydock.icon`. A new one goes in three places: the README's Labels table, `LABELS` in `ExposurePanel`, and this file. Other `drydock.*` labels are DryDock's own.
- **Reverse proxy** (`proxy_service`, `/api/proxy`, `proxy_sync`): Traefik routes `https://<host>` to containers. DryDock never carries traffic, so a DryDock restart cuts nothing.
  - The Compose files carry neutral labels that name no proxy: `expose.host` (comma-separated; spaces work too, and `proxy_sync.split_hosts` is the one parser for the sync, the Proxy page and the container icons), `expose.port` (container port) and `expose.private` (anything but `false` is private) and `expose.frameable` (`true`: the `frameable` middleware removes `X-Frame-Options` and sets `Content-Security-Policy: frame-ancestors 'self'` plus the sync's `FRAME_ANCESTORS` origins, for a dashboard's iframe; it replaces the service's whole CSP). Every route gets HSTS, no label: everything is HTTPS. They are real Docker labels, so a plain `docker compose up` keeps them.
  - `app/proxy_sync.py` runs as a side container from DryDock's own image (`python -m app.proxy_sync`, label `drydock.proxy-sync=true`). Every 5s it lists the running containers with `expose.host` (one API call) and writes `OUTPUT/expose.yml` for Traefik's file provider, only when it changes (temp file with a dot name, then rename: Traefik must never read a half-written file). It holds one router and one service per route, with the `private` (ipAllowList) and `hsts` middlewares. Traefik watches the folder and keeps its last good config when it refuses a file. Another proxy would need another renderer here, not other labels.
  - Targets: `http://<container name>:<port>` on the proxy network (a recreate changes the IP, not the name); `network_mode: host` gives `host.docker.internal`, which the template maps with `extra_hosts: host-gateway`. A container off the network, a bad host or port, or a host two containers claim is skipped and logged.
  - Private = `LAN_RANGES`, the public IP (ipify, every 5 min, the last known one kept on failure) and `TRUSTED_IPS`. Not separate LAN/WAN entrypoints: without a local DNS, LAN and VPN clients come back through the public IP (hairpin NAT) like the internet.
  - Proxy stack template (`stackTemplates.ts`, `PROXY_TEMPLATES` on the Proxy page): Traefik on :443 with certificates set by a choice in New stack (`CertSetup`, `CERT_CHOICES`: OVH, Cloudflare, another DNS provider by name, or the HTTP challenge; `compose`/`env` render from it). With a DNS provider: one wildcard certificate per domain (`dnschallenge.provider=<name>`, any of lego's; OVH and Cloudflare have their variables pre-filled in the `.env`, another provider gets `env_file: .env` so its variables pass as they are). With the HTTP challenge: `httpchallenge.entrypoint=web`, no wildcard `tls.domains`. Always: an access log for fail2ban, the sync (`proxySync()`), `extra_hosts: host-gateway`. Never: the Docker provider, the Docker socket or the dashboard. Traefik is the one container that faces the internet, and the socket is root on the host; only the sync mounts it. Traefik's container carries `drydock.proxy=traefik`. Everything lives under `PROXY_DATA` (`/data/proxy` by default): `letsencrypt/`, `dynamic/`, `logs/access.log`, and `allowlist.txt`, which the sync writes (`ALLOWLIST_FILE`) for fail2ban's `ignorecommand`. `{image}` is DryDock's own image (`/api/proxy` `drydock_image`), filled in when the stack is created.
  - DryDock does not update DNS records (dynamic DNS): the docs point at the router or a `ddns-updater` stack.
  - The Services panel (`ExposurePanel`) sends the editor's content to `/api/proxy/projects/{id}/expose`, `/unexpose` or `/auto-update` (the `drydock.update` label, same round-trip edit) and puts the answer back in the editor. It ends with the list of labels DryDock reads (`LABELS`). Saving stays the normal flow. Expose drops hand-written `traefik.*` labels (`legacy` flags them), so Traefik never routes a service twice.
  - Edits go through `ruamel.yaml` round-trip, so comments stay. ruamel writes one indent style per file: `_guess_indent` takes the file's most common one. It also ties the blank line before the next block to the last entry of a block, so `_take_trailing_comment` moves it after the new labels. CRLF files stay CRLF (ruamel keeps the `\r` inside comments, so `_load` strips it first).
  - The service joins the proxy network and keeps `default` (a service without `networks:` is only on `default`); a host-network service joins none. The top-level network is `external: true`; unexpose removes it when no service uses it and DryDock wrote it. Other network modes (`service:`, `container:`, `none`) cannot be exposed.
  - The route list reads every Compose file, and resolves `${VAR}` in host names from the stack's `.env`. A host another stack uses is refused (409). The Proxy page shows the proxy's container and the sync's as badges by its title; its Settings tab (`?tab=settings`) holds `proxy_domain` and `proxy_network`. The proxy is found by its `drydock.proxy` label (its value is the `kind`), else by image name (`traefik`); the running one wins over a stopped copy.
  - Settings: `proxy_domain` (a bare name gets `.<domain>`) and `proxy_network`. The Settings tab also shows **Private access** (admin only, `ProxyOverview.allowlist`, `proxy_service.allowlist`): the sync's `LAN_RANGES` and `TRUSTED_IPS` read from its container env (`proxy_sync.Config.from_env`), and the public IP as the one line of its `ALLOWLIST_FILE` that is neither (`helper_containers.read_container_file`, `docker cp`). A read failure leaves it out; the page still loads.
- **Networks** (`docker_service`): a network's inspect only lists running containers, and `docker network prune` goes by that, so it would remove the networks of stopped stacks. DryDock builds usage from every container's `NetworkSettings.Networks`, keyed by network name (a container that never started has no `NetworkID` yet). Remove and prune refuse used networks and Docker's own (`bridge`, `host`, `none`); prune is a job that removes the free ones one by one.
- **Filter bar** (`FilterBar`, `pageFilter.tsx`): one filter in the topbar for every page. A key press outside a field, an editor or a dialog lands in it, so a page filters as soon as it opens. `/` and Ctrl+K focus it, Escape clears it, and it empties on every navigation (path or query, so a tab or folder too). A link can preset it with `?filter=` (a failed job links to `/settings?tab=logs&filter=<job id>`).
  - A page opts in with `usePageFilter({ placeholder, shown, total, onSubmit })` and reads the text with `useFilterQuery()`. A table does both through `useSort`'s `filter` option (`text` per row, `open` for Enter on the first sorted row). Registrations stack: a tab registers over its page, and the page's comes back when it unmounts. `matchesQuery` needs every word somewhere in the row's texts.
  - With no registration (dashboard, settings, detail pages) it is a "go to": it lists the stacks and containers that match (fetched once, kept 30s), and Enter or a click opens one.
- **Web ports** (`web_port_service`, `GET /api/containers/web`, `?id=` for one): which published TCP ports of the running containers answer HTTP(S), for the Open button and the port links (`WebLinks`). DryDock probes each port: a TLS handshake then `HEAD /`, then a plain `HEAD /`, and checks the answer starts with `HTTP/` (TLS first, since nginx answers plain HTTP on its TLS port with a 400). Inside a container it reaches the host through its network's gateway (`docker_service.host_address`; the loopback on the host network or outside Docker). A port bound to the host's loopback is skipped then. Results are cached 10 minutes per container start and port. The link host (`link_host`, from `?via=<the browser's host name>`): a specific bind address, else the `web_link_host` setting, else `via` when it is an IP or a single-label name, else the host's LAN address (`lan_address`: a host-network helper reads the default route's source address, cached an hour; none outside Docker), else `via`. A domain name in `via` is usually DryDock's proxy route, which leads to the public IP.
- **Live data:** logs use SSE (`/api/logs/...`). Container stats are polled every 5s; callers within `STATS_SHARE_SECONDS` (3s) share one reading (`docker_service.running_stats`), since a reading costs Docker about a second per container. Each poll also feeds `stats_history_service`, an in-memory ring buffer (60 samples, about 5 min, lost on restart) behind the CPU and memory sparklines. It has no sampler of its own, so it only fills while a page polls. The console is a WebSocket (`/api/containers/{id}/exec`).
- **Dashboard:** `/api/dashboard` (`dashboard_service`) returns counts and the "needs attention" lists in one call. CVE and update counts only include tracked images (`image_sources.all_known_images`: running or named in a Compose file), so replaced tags stop counting. Host facts come from `docker info`.
  - Host load (`/api/dashboard/host`, polled every 5s) comes from `host_service`. It reads `/proc` and `/sys/class/thermal`. These are not namespaced, so inside the container they describe the host. Each value is `null` where missing (Windows dev, VMs without a sensor).
- **Volume files** (`volume_files_service`, helpers in `helper_containers`): volume data lives under the Docker root on the host, which DryDock cannot see. Each request uses a throwaway helper container with the volume mounted read-only at `/volume` and no network.
  - Listing runs `find <dir>/ -mindepth 1 -maxdepth 1 -exec stat -c '%f %s %Y %n' {} +`. It works with GNU and busybox tools. Folders over 2000 entries are cut and flagged `truncated`.
  - Download creates the helper without starting it and streams the file out with `get_archive` (`docker cp`). Only regular files download. The helper is removed when the stream ends.
  - The helper uses DryDock's own image (`host_path_service.helper_image`), so nothing is pulled. Outside a container (dev) it falls back to `DRYDOCK_HELPER_IMAGE`, pulled on first use.
- **Host helpers** (`helper_containers.run_on_host`, `read_host_file`): same idea as volume files, for host paths. They mount with a `Mount`, not a `volumes` bind, so a missing source fails instead of creating an empty folder on the host. The host's root is read-only; `run_on_host(writable=...)` adds read-write mounts for the folders a script may change (fail2ban's config), `host_network=True` runs it in the host's network namespace with `NET_ADMIN` (nftables), and errors must go to stderr, which is what a failed helper reports.
  - Host updates (`host_updates_service`): a helper mounts `/` read-only at `/host` and runs `chroot /host sh -c SCRIPT`. The host's own `apt list --upgradable` reads the host's package state. Packages from a `*-security` suite count as security updates. "Reboot required" is `/var/run/reboot-required`, or the running kernel's `/lib/modules` folder being gone. It runs with the image update check schedule and keeps the last 30 rows. No apt on the host gives `supported = false`. `auto_upgrades` is true when `unattended-upgrade` exists and `APT::Periodic::Unattended-Upgrade` is above 0. DryDock never upgrades the host: the page shows the commands to run there.
  - The list is only as fresh as the host's last `apt update`. The page flags lists older than 7 days.
  - fail2ban (`fail2ban_service`, admin only): `read_host_file` copies `DRYDOCK_FAIL2BAN_DB` out, and `sqlite3` opens it in memory (`deserialize`). Active bans come from `bips` (fail2ban 0.11+ required), history from `bans`. The history only goes back fail2ban's `dbpurgeage` (1 day by default).
  - The UI is the Security page (`Security`, `/security`, tabs in `pages/security/`): `?tab=updates` (host updates), `fail2ban` and `blocklist` (admin only). The Proxy page stays Expose only (routes and settings). The fail2ban tab lists the jails one line each (`Fail2banJails`), then the active bans, each with an Unban button (`/api/host/fail2ban/unban`, `fail2ban_config_service.unban`: a host helper runs `fail2ban-client set <jail> unbanip <ip>`, or `unban <ip>` for every jail; the server lifts the nftables rule and updates its database, so the root stays read-only; the IP and jail are checked by the schema and passed in the environment); fail2ban's expired-ban history is not shown. A jail is edited on its own page (`Fail2banJail`, `/security/jails/<name>`), and a new one is made at `/security/jails/new` (`?from=<jail>` to copy one). Both pages share `fail2banParts`. The page's Reload remounts the open tab, so it reads the host again. `/host` redirects to `/security`. The API stays under `/api/host`, since both run on the host.
  - Jails (`fail2ban_jails`, `fail2ban_ini`, `fail2ban_config_service`, `/api/host/fail2ban/jails`, `/new`, `/duplicate`, `/plan`, `/apply`, `/test`, jobs of kind `fail2ban_apply`, admin only): every jail of the host, sshd included, shown as the raw blocks that define it. The host's files are the only source of truth; DryDock keeps no copy. A read is one host helper: `fail2ban-client -d` (what fail2ban makes of the files, interpolated) plus a tar of `jail.conf`, `jail.local`, `jail.d/` and `filter.d/`. The summary line (log, maxretry, findtime, bantime, backend) comes from the dump when the jail is on, else from the files: a logpath under the systemd backend is not in the dump, so it shows as the journal.
    - Blocks, in fail2ban's read order: the jail's `[name]` section in each jail file (`jail.conf`, `jail.d/*.conf`, `jail.local`, `jail.d/*.local`), then its whole filter files (`filter.d/<filter>.conf`, `.local`). A block owned by the package (`.conf`) is read only: apt replaces it. When every block of a kind is the package's, an empty block marks where an override goes (`jail.local`, `filter.d/<filter>.local`). The list: enabled jails, jails DryDock created, and jails a `.local` file sets `enabled` for; the disabled jails of `jail.conf` stay out.
    - An edit is raw text: a section block goes back where it was in its file (`fail2ban_ini.replace_section`, the rest of the file untouched), a filter file is replaced whole. A section block must hold only its own `[section]`. `plan` refuses any `.conf` DryDock did not create. A comment paragraph after a blank line belongs to the next section (jail.conf puts a section's comments above it).
    - The jail page edits every block in one text (`fail2banParts.combineBlocks`): each starts with `# --- /etc/fail2ban/<path>[:line]  (<owner>)`. `splitBlocks` cuts it back by those lines, so an AI's answer pastes back whole; a block left out stays as it is, a header naming no block of the jail stops apply, and a change to a package block is shown and not written. "Copy" copies that text. `clipboard.copyText` falls back to `execCommand`, since `navigator.clipboard` only exists on HTTPS.
    - The default set (`DEFAULT_JAILS`, `/fail2ban/defaults`, nothing written): `default_edit` returns one `Fail2banEdit` that removes every `drydock-*` file starting with the marker (the old single `jail.d/drydock.local` included) and writes `drydock-<template>` for each template but `custom`. The UI plans and applies it like any other edit, so the diff shows what goes. DryDock never writes it on its own: the host's files stay the only source of truth.
    - A new jail (`/new`, nothing written) starts from a template (401, 403, scanners, bad bots, unknown host names, your own regex) rendered into its own `jail.d/<name>.local` and `filter.d/<name>.conf`, both starting with `# Managed by DryDock`, shown whole to edit before applying. They are written with `new`: the files must not exist and the name must be free in every jail file. Only DryDock's files can be removed. The regexes follow Traefik's CLF access log line. `botsearch` and `badbots` include Debian's `botsearch-common.conf` and `apache-badbots.conf` for their lists. `auth` skips icon requests (`/favicon.ico`, `apple-touch-icon*`, `robots.txt`) and gets `maxretry = 10` (`MAXRETRY`): a password prompt starts with a 401 even when the login works, and a browser fetches the page's icons without credentials. DryDock's own `/api/auth/me` answers `null`, not 401, when signed out, so its login page writes no 401 either. `unknownhost` matches a request for a name no route claims (a wildcard DNS record answers for every name): Traefik logs that 404 with no router (`"-" "-"` after the request count). The "your own regex" template only matches `/change-me`: a bare `<HOST>` would ban every visitor. The `ignorecommand` reads `allowlist.txt` next to the log's folder, so it follows `PROXY_DATA`.
    - A copy (`duplicate`, `/duplicate`, nothing written) takes the source's own keys (the last value of each, in read order), not its `[DEFAULT]` ones, which apply to the copy anyway. Its filter files are copied too, with the marker, so the copy's regexes change on their own; `filter` keeps its arguments (`sshd[mode=...]`). It is written like a new jail.
  - Bans of the proxy's jails go to an nftables chain on the forward hook (`chain_hook=forward`, chain `f2b-docker`): Docker forwards published ports, so the default input hook never sees proxy traffic. The input hook is for a proxy on the host network.
  - `/plan` returns each changed file before and after; the UI shows the diff. Apply is a job: it reads the host again, plans, copies the files it changes to `<data>/backups/fail2ban/<stamp>/`, then a host helper with `/etc/fail2ban` writable writes them (a base64 tar in its environment), runs `fail2ban-client -t`, puts every touched file back if it fails, and reloads. Test blocks instead (the user waits, it only reads): a helper with `/tmp` writable copies `filter.d` to `/tmp`, puts the edited filter files on top, and runs the host's `fail2ban-regex --print-all-matched` on the last 5000 log lines with `filter.d/<filter>.conf`. A filter inside a `filter.d` folder loads like fail2ban loads it, with its `.local` and includes. A journal jail cannot be tested from DryDock.
- **IP blocklist** (`blocklist_service`, `/api/host/blocklist`, `/apply`, `/check`, jobs of kind `blocklist_apply`, admin only): known bad IPs (FireHOL level1 by default) dropped by the host's nftables. fail2ban bans what it sees misbehave; this blocks ranges known to be bad before they connect.
  - Config in the `ip_blocklist` setting: on/off, up to 5 list URLs (one IP or CIDR per line), the allowlist file and `ignore_ips`.
  - Apply downloads the lists with httpx, merges them (`collapse_addresses`) and loads one table, `inet drydock_blocklist`, through a host-network helper: `table`, `delete table`, then the full table in one `nft -f`, so the swap is atomic. The ruleset goes gzip and base64 in an environment variable (Linux caps one at 128 kB; FireHOL level1 is about 23 kB).
  - Drops on the forward hook (ports Docker publishes) and the input hook (host-network services, SSH), priority -1, with a counter. The allow sets (`NEVER`, `ignore_ips`, the allowlist file) accept first.
  - Private and reserved ranges are dropped from every list: FireHOL level1 includes the bogons, `192.168.0.0/16` and `172.16.0.0/12` among them, which would cut off the LAN and the containers. So are ranges broader than /8 (v4) or /16 (v6), and a list with no valid range (an error page).
  - `<data>/blocklist/blocklist.json` keeps what was loaded, per source. A source that fails keeps its previous ranges, so a download error never shrinks the list. `/check` answers from it.
  - The table does not survive a host reboot. DryDock loads it again at startup (`scheduler_service.start`) and every 24 hours. Off removes the table.
- **Auth:** signed session cookie (Starlette `SessionMiddleware`), users table with an `is_admin` flag. A bootstrap admin is created on first start.
  - Default password: the bootstrap admin on `admin` (`DEFAULT_ADMIN_PASSWORD`) gets `must_change_password`. `get_current_user` then answers 403 everywhere, tokens included. Only `/api/auth/me`, `/password` and `/logout` work, through `get_authenticated_user`. The console WebSocket refuses too. The UI shows only `ChangeDefaultPassword` until the change.
  - API tokens (`api_tokens` table, `/api/tokens`): `get_current_user` also accepts `Authorization: Bearer ddt_...`. Only a SHA-256 of the token is stored, and the token acts as its user. `last_used_at` is written at most once a minute.
  - Admin only: settings writes, users, app logs, console, unmasked env values, `.env` files, volume files, registry credentials, git logins and repo git, fail2ban, the IP blocklist.
  - The console WebSocket is outside the HTTP auth dependency. It checks the session and the `Origin` header itself. Keep that check: other apps on the same host are same-site, so the browser sends them the cookie too.
- **Registry credentials** (`registry_auth_service`): stored in a standard Docker `config.json` at `<data>/docker/` (base64 `auths`, mode 600). `docker compose` and `trivy` get `DOCKER_CONFIG` pointing there (`subprocess_env()`), the digest check passes `auth_config` to the daemon, and the tag check logs in to the token endpoint. Saving a login first checks it with `docker login` on a throwaway client. Credential helpers (`credsStore`) are not supported.
- **Trivy** runs with `--cache-dir <data>/trivy-cache`, so its DB survives the container being recreated.
- **Scans and image IDs:** scans are keyed by image reference, and a rebuilt or pulled tag keeps its name. So each `Scan` row also stores `image_id`, the local image ID the reference pointed to just before the scan (`None` when the image is not local). `Container.image_id` is the image a container runs; `ScanBadge` shows "rescan" when the two differ (`isStaleScan`), and the container's CVE tab says the scan is of an older image. A row from before this column has no `image_id` and never counts as stale in the UI.
  - After a container update, an auto-update, or a stack `up`, `update` or `reload`, `tasks.queue_stale_scans` queues a scan (one `Scan <image>` job each) for every image the containers run whose newest scan is missing or of another ID. A stack's images come from its running containers (`image_sources.project_images`), so built services without `image:` count.
- **Database:** Alembic owns the schema. Startup upgrades to head and snapshots the database to `<data>/backups/db/` first (keeps 5). Never use `create_all`. See "Database migrations" below.
- **API:** REST under `/api`; every router except `auth` and `/api/health` requires a session or an API token. FastAPI docs at `/docs` list all routes.

## Development

Run from the repo root. VS Code: the compound launch config **"Full stack (backend + frontend)"** starts both with the debugger.

```powershell
# backend (port 8080)
cd backend
uv sync --extra dev
# .repo holds your own test stacks (gitignored)
New-Item -ItemType Directory -Force .repo | Out-Null
$env:DRYDOCK_REPO_PATH = "$PWD\.repo"; $env:DRYDOCK_DATA_PATH = "$PWD\.data"
.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8080

# frontend (port 5173, proxies /api including WebSockets)
cd frontend; npm install; npm run dev
```

Login: `admin` / `admin` (dev default).

Checks before you finish a change:

```powershell
cd backend;  uv run ruff check app tests;  .venv\Scripts\python.exe -m pytest -q
cd frontend; npx tsc --noEmit -p .;  npm run i18n:check;  npm run build
```

Windows gotchas:
- `uv run uvicorn` or `uv run pytest` can fail with `Failed to canonicalize script path`, because the venv launchers are stale. Use `python -m ...`, or run `uv sync --reinstall`.
- `uvicorn --reload` sometimes hangs after an edit: the old process keeps serving. Restart it.
- Trivy is not installed locally (`winget install AquaSecurity.Trivy`), so scans fail in dev without it. The Docker image includes it.

## Database migrations

After changing a model in `backend/app/models/`, generate a revision and review it before committing:

```powershell
cd backend
$env:DRYDOCK_DATA_PATH = "$PWD\.data"
uv run alembic upgrade head
uv run alembic revision --autogenerate -m "add foo to scans"
uv run alembic check       # fails if models and migrations differ
```

- Never edit a released revision. Add a new one.
- SQLite cannot alter most things in place, so autogenerate emits `batch_alter_table` blocks that rebuild the table. Keep them.
- Autogenerate misses renames and data changes. Write those by hand.
- A new `NOT NULL` column on an existing table needs a `server_default` or a backfill.
- `tests/test_migrations.py` checks a fresh upgrade matches the models and a downgrade to base works.

## Conventions

- Match the surrounding style. Comments explain why, not what. Ruff with line length 100.
- Every route that does Docker work maps `docker_service.DockerUnavailable` to an HTTP error. Never let docker-py exceptions escape.
- Anything slower than about 1s goes through `job_service`, not a blocking request.
- Shell out with argument lists only (`subprocess.run([...])`), never `shell=True`.
- Frontend: all calls go through `api.ts`, and all types live in `types.ts`. Load heavy components lazily (`YamlEditor`, `ContainerConsole`).
- Every page starts with `PageHeader` (way back, icon, title, badges, muted line, actions; `RefreshButton` for a reload). Errors, notices and placeholders go through `Messages` and `Loading`, yes/no badges through `StateBadge`. A page loads with `useLoad` and runs its quick actions with `useAction`, instead of its own loading, error and busy state. A prune is `PruneButton` (or `usePrune`). Run tables share their header and sort columns (`RunTableHead`, `containerColumns`).
- UI text goes through `t("English text", { vars })` from `useT()` (`i18n.tsx`). Text defined outside a component is marked `msg("...")` and passed to `t()` where shown; plain helpers use `translate()`. Add the French to `src/i18n/fr/<area>.json` (shared words in `common.json`). `npm run i18n:check` fails on a missing key or a placeholder mismatch. Keep whole sentences as one key; never translate API data or values used in logic.
- Layout: one breakpoint at 768px in `styles.css`. Below it the sidebar is a drawer (menu button in the topbar), tables scroll sideways, and panels become bottom sheets. New wide content must not push the page wider than the screen.
- Docs (`README.md`, `docs/`, this file) use plain, short sentences.
- Git: once the checks pass, commit each change on its own (Conventional Commits, one feature or fix per commit), then push straight to `main`. No branch, no pull request.

## Principles

- Simple over complete. Local-first. Pi-friendly: few dependencies, cheap polling.
- Safe defaults: back up before writing, confirm destructive actions, never auto-update without an explicit opt-in per service.
- Security is built in, not an add-on: show the risk where the thing is (CVEs on the image, exposure on the route, bans on the host), and make the safe choice the default (private routes, HTTPS, HSTS, read-only host access).
- DryDock observes and writes config; the real tools do the work. Traefik carries traffic, fail2ban bans, apt upgrades, Trivy scans. DryDock never sits in the data path.
- Proxy-neutral: Compose files carry `expose.*` labels, never a proxy's own. Another proxy means another renderer in `proxy_sync`, not other labels.
- Mounting the Docker socket gives root on the host. LAN, VPN or Tailscale only, behind auth.

## Non-goals

Kubernetes, Swarm, multi-host, RBAC beyond admin/user, plugins, an auto-update engine beyond the per-service opt-in (no tag bumps, no rollback), registry mirroring, public internet exposure of DryDock itself (exposing other services through the proxy is fine), DNS record management. DryDock shows which host name leads to which container, but it does not create DNS records: a wildcard record points at the public IP once, by hand.

## Known gaps

- Volume files are read-only: no upload, edit or delete.
- YAML backups cannot be browsed or restored from the UI yet.
- Server messages (API errors, job labels and output) are English only.

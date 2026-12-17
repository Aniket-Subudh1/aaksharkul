# infra · the server as scripts

What runs on an Aaksharkul server, kept here so that a server can be rebuilt, or a second one added, in an hour (M19b,
EDG-08). Settings and secrets are never in this folder: they live on the server in `/etc/aaksharkul/app.env` (and, for
live classes, `/etc/livekit/livekit.yaml`).

| File | Installed as | What it is |
|---|---|---|
| `bootstrap.sh` | run from a copy of the repository | Firewall, SSH by key only, the journal capped, swap, Node, Redis, Caddy with the layer-4 module, the app's user and folders, the services and the deploy timer; `--live` adds LiveKit |
| `deploy.sh` | `/usr/local/bin/aaksharkul-deploy` | Every minute: builds the newest commit on GitHub `main` beside the running release, syncs the indexes, restarts the worker and the web processes one at a time, goes back if one is unhealthy, clears the edge |
| `caddy.json` | `/etc/caddy/caddy.json` | Port 443 shared by name (layer 4) between LiveKit, TURN and the sites; addresses' certificates on demand, asked of `/api/address/known`; the two web processes behind one name, with health checks |
| `caddy.service.d/json.conf` | `/etc/systemd/system/caddy.service.d/` | Caddy reads the JSON above instead of a Caddyfile |
| `units/aaksharkul-web@.service` | `/etc/systemd/system/` | One web process per port: `aaksharkul-web@3100`, `aaksharkul-web@3101` |
| `units/aaksharkul-worker.service` | `/etc/systemd/system/` | The job worker |
| `units/aaksharkul-deploy.{service,timer}` | `/etc/systemd/system/` | The deploy, every minute |
| `units/aaksharkul-copy.{service,timer}` | `/etc/systemd/system/` | A copy of the database every six hours to the bucket of copies (`scripts/db-copy.ts`) |
| `units/aaksharkul-copy-check.{service,timer}` | `/etc/systemd/system/` | Every Sunday, the newest copy restored into a temporary MongoDB and counted (`scripts/db-copy-check.ts`) |
| `units/livekit.service`, `livekit.example.yaml` | with `--live` | The live classes' media server and its settings, to fill in |

The domains in `caddy.json` and `livekit.example.yaml` are the test server's (`aaksharkul.com`, `www.` sent to it, its
addresses `*.aaksharkul.com`, `live.` and `turn.aaksharkul.com`; since 18 Dec 2026, before which it was
`lms.devsomeware.com`). Another server changes them there. In Cloudflare, `turn.` and `live.` are "DNS only": the relay
and the media are not web traffic. The addresses and `www.` may be proxied, as Cloudflare's free certificate covers one
level under the domain.

## A new server

1. An Ubuntu 24.04 or later server; an SSH key for root; the DNS names above pointing at it.
2. As root: `mkdir -p /etc/aaksharkul`, then write `/etc/aaksharkul/app.env` from the repository's `.env.example`, with
   production values. For live classes also `/etc/livekit/livekit.yaml` from `livekit.example.yaml`.
3. `git clone https://github.com/Aniket-Subudh1/aaksharkul.git /root/aaksharkul && /root/aaksharkul/infra/bootstrap.sh`
   (add `--live` for live classes).
4. The first deploy starts within two minutes: `journalctl -fu aaksharkul-deploy`. It ends with `deployed <commit>`.
5. Check: `curl -s https://<main site>/api/health` answers `"ok":true`.

The recorder of live classes (LiveKit Egress) runs in Docker beside LiveKit and is set up by hand when a workspace pays
for recordings: `docker run -d --name livekit-egress --restart unless-stopped --network host -e
EGRESS_CONFIG_FILE=/etc/egress/egress.yaml -v /etc/livekit/egress.yaml:/etc/egress/egress.yaml livekit/egress:v1.15.0`.

## The database's copies

`/etc/aaksharkul/backup.env`, written by hand (root, readable by the `lms` group), holds `BACKUP_MONGODB_URI` (a
database user that may only read, with the database named in the address, as in `…/test`), `BACKUP_S3_BUCKET` and that
bucket's own keys. `bootstrap.sh` then starts both timers. By hand: `systemctl start aaksharkul-copy` and
`journalctl -u aaksharkul-copy`. To restore a copy for real, read `scripts/db-copy-check.ts`: it shows the
`mongorestore` call; point it at a new, empty database, never over the live one.

## Changing what runs

Edit the file here, commit it, then on the server pull the repository copy and run `bootstrap.sh` again. It changes
only what differs. A deploy (`git push` to `main`) changes the app, never these files.

## A deploy without a gap

Caddy sends pages to whichever of the two web processes answers `/api/health`, and a request that finds one restarting
tries the other for up to 10 seconds. The deploy restarts them one after the other and waits for each. Stopping the
timer (`systemctl stop aaksharkul-deploy.timer`) holds deploys, for example during a demonstration.

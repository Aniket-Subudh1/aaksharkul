# infra · the server as scripts

What runs on an Aaksharkul server, kept here so that a server can be rebuilt, or a second one added, in an hour (M19b,
EDG-08). Settings and secrets are never in this folder: they live on the server in `/etc/aaksharkul/app.env` (and, for
live classes, `/etc/livekit/livekit.yaml`). How to deploy is below; which servers there are and how to reach them is in
`infra/servers.local.md`, on the owner's laptop only (never committed).

| File | Installed as | What it is |
|---|---|---|
| `bootstrap.sh` | run from a copy of the repository | Firewall, SSH by key only, the journal capped, swap, Redis, Caddy with the layer-4 module; then Node, the app's user and folders, the services and the deploy timer. `--live` sets up the live server instead: LiveKit behind Caddy and, where `/etc/aaksharkul/app.env` is there, the worker that makes videos with its own deploy timer |
| `deploy.sh` | `/usr/local/bin/aaksharkul-deploy` | Every minute: builds the newest commit on GitHub `main` beside the running release, syncs the indexes, restarts the worker and the web processes one at a time, goes back if one is unhealthy, clears the edge. On the live server it only fetches the code and restarts the worker |
| `caddy.json` | `/etc/caddy/caddy.json` on the main server | Port 443 for the main site, `www.` sent to it, the addresses and, last, any other name, which may be a workspace's own domain (M25); read by name (layer 4) so that another name can be sent elsewhere. The main site's and `www.`'s certificates are kept ready; an address's or another name's is fetched the first time it is opened, after asking `/api/address/known` by this machine's number (the app answers nobody who asks it by a name of the site, and says yes for an own domain only once its record was seen right). On another name https is kept for that one name (`Strict-Transport-Security` without `includeSubDomains`). Cloudflare's ranges (cloudflare.com/ips), from which alone a visitor's address is believed; the two web processes behind one name, with health checks |
| `caddy.live.json` | `/etc/caddy/caddy.json` on the live server | Port 443 for `live.` (LiveKit's signalling, 7880) and `turn.` (its relay over TLS, 5349), told apart by name; Caddy holds both certificates; port 80 for their renewal |
| `caddy.service.d/json.conf` | `/etc/systemd/system/caddy.service.d/` | Caddy reads the JSON above instead of a Caddyfile |
| `units/aaksharkul-web@.service` | `/etc/systemd/system/` | One web process per port: `aaksharkul-web@3100`, `aaksharkul-web@3101` |
| `units/aaksharkul-worker.service` | `/etc/systemd/system/` | The job worker. Its temporary files are on the disk (`/tmp` is in memory) and go when it stops |
| `units/aaksharkul-worker.service.d/video.conf` | the same folder's `aaksharkul-worker.service.d/`, on the live server only | That worker serves `media` alone and takes the processor time live classes leave. The file also tells `deploy.sh` that this server has no site |
| `units/aaksharkul-deploy.{service,timer}` | `/etc/systemd/system/` | The deploy, every minute |
| `units/aaksharkul-copy.{service,timer}` | `/etc/systemd/system/` | A copy of the database every six hours to the bucket of copies (`scripts/db-copy.ts`) |
| `units/aaksharkul-copy-check.{service,timer}` | `/etc/systemd/system/` | Every Sunday, the newest copy restored into a temporary MongoDB and counted (`scripts/db-copy-check.ts`) |
| `units/livekit.service`, `livekit.example.yaml` | on the live server | LiveKit and its settings, to fill in |

The domains in `caddy.json` and `livekit.example.yaml` are the test server's (`aaksharkul.com`, `www.` sent to it, its
addresses `*.aaksharkul.com`; `live.` and `turn.aaksharkul.com` for the live server; since 18 Dec 2026, before which it
was `lms.devsomeware.com`). Another server changes them there. In Cloudflare, `turn.` and `live.` are "DNS only": the
relay and the media are not web traffic. Since 27 Dec 2026 so are the main site, `www.` and `*.` (01 D32): the app's
pages go straight to the server, which holds a Let's Encrypt certificate for each name. `sit.` is proxied: it is the
edge service's own address. To put Cloudflare in front again, the server first needs the settings that answer
Cloudflare alone and its origin certificate (`git show ce67c82:infra/caddy.json`, `ce67c82:infra/README.md`), and only
then are the records proxied; taking it away is the other order.

## The servers

Since 21 Dec 2026 (the owner's word) the app has a server of its own, and live classes and their relay another. Files
are in Cloudflare R2 (`aaksharkul-files`), sent and fetched by presigned addresses: no server of ours holds them.

| Server | Runs | Names |
|---|---|---|
| main | Caddy, the two web processes, the worker (every queue but `media`: `WORKER_QUEUES=mail,sync,compute`), the deploy timer, the database's copies; Redis, idle since 21 Dec 2026, when the queues moved to an Aiven Valkey (M19b Q9) | `aaksharkul.com`, `www.`, `*.aaksharkul.com` |
| live | LiveKit and its TURN relay behind Caddy; Redis for LiveKit; the worker that makes videos (M22) | `live.`, `turn.aaksharkul.com` ("DNS only") |

The server that ran all of these until 20 Dec 2026 no longer answers. Their addresses, SSH users and keys, and what is
set on each, are in `infra/servers.local.md`.

Both came with Google's monitoring agent (`google-cloud-ops-agent`). It had no permission to send anything, took about
120 MB of memory and 4 % of a processor, and filled the journal with its failures, so it was taken off both on 31 Dec
2026. Google's hourly policy would install it again; `/etc/apt/preferences.d/no-ops-agent` refuses that one package. The
rule may go once the label `goog-ops-agent-policy` is taken off each server in Google's console (Edit, Labels).

## Deploying

When the owner says "deploy", any agent does this, from the owner's laptop:

1. On `main`, the work committed: `npm run check` and `npm run build` pass, and `npm run test:integration` too if the
   server side changed since it last ran. The build is made in a copy of the commit without any `.env*` file: the server
   gives a build no settings, and the laptop's own hide a route that reads them while it is built.
2. `git push origin main`. That is the deploy: within a minute the main server's timer builds that commit beside the
   running release.
3. Follow it on the main server (its SSH command is in `infra/servers.local.md`): `sudo journalctl -fu
   aaksharkul-deploy`. It ends with `deployed <commit>`. On `deploy of <commit> failed: <step>` the previous release
   still runs and `/opt/aaksharkul/failed` names the commit: read the log, fix, commit, push again.
4. Check: `curl -s https://aaksharkul.com/api/health` answers `"ok":true`, and a page opens through the site. The live
   server deploys the same commit to its own worker: `systemctl is-active aaksharkul-worker` there, and its log.
5. Report the commit deployed and what was checked.

A push changes the app only. A change in this folder is put on a server by "Changing what runs" below: when the owner
says "deploy" after such a change, do that too, on the server the file belongs to (the live server for `caddy.live.json`,
`livekit.example.yaml`, `units/livekit.service`, `video.conf` and the `--live` part of `bootstrap.sh`), and check the live server with
`curl -s https://live.aaksharkul.com`, which answers `OK`. Never print a value from `/etc/aaksharkul/*.env` or
`/etc/livekit/livekit.yaml`: read names, or yes and no.

## A new server

1. An Ubuntu 24.04 or later, or Debian 13, server (the main one is Debian 13 since 21 Dec 2026), on Google Cloud without
   its Ops Agent; an SSH key for root or a user with `sudo`; the DNS names above pointing at it. A disk made larger
   after the server started is grown with `growpart /dev/sda 1 && resize2fs /dev/sda1` (`apt-get install
   cloud-guest-utils`).
2. As root: `mkdir -p /etc/aaksharkul`, then write `/etc/aaksharkul/app.env` from the repository's `.env.example`, with
   production values. For the live server instead, `mkdir -p /etc/livekit` and write `/etc/livekit/livekit.yaml` from
   `livekit.example.yaml`, its key pair that of `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in the main server's
   `app.env`, copied from server to server, never printed.
   For the live server to make videos as well, write `/etc/aaksharkul/app.env` there: `MONGODB_URI`, `REDIS_URL` and the
   `S3_` lines as the main server has them, copied the same way. The settings
   are checked as a whole when the worker starts, so the others `lib/env.ts` requires (`APP_URL`, `SESSION_PASSWORD`,
   `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM`, `LIVEKIT_`) are written too, with made-up values: making a video uses none of
   them, and this server need not hold them. MongoDB Atlas and the queues' Redis must let its address in.
3. `git clone https://github.com/Aniket-Subudh1/aaksharkul.git /root/aaksharkul && /root/aaksharkul/infra/bootstrap.sh`
   (`--live` on the live server).
4. The main server's first deploy starts within two minutes: `journalctl -fu aaksharkul-deploy`. It ends with
   `deployed <commit>`. The live server needs, in its cloud's firewall, TCP 80, 443 and 7881 and UDP 3478 and
   50000–60000 let in; Caddy fetches its two certificates once `live.` and `turn.` point at it.
5. Check: `curl -s https://<main site>/api/health` answers `"ok":true`; `curl -s https://live.aaksharkul.com` answers
   `OK`.

The recorder of live classes (LiveKit Egress) runs in Docker beside LiveKit and is set up by hand when a workspace pays
for recordings: `docker run -d --name livekit-egress --restart unless-stopped --network host -e
EGRESS_CONFIG_FILE=/etc/egress/egress.yaml -v /etc/livekit/egress.yaml:/etc/egress/egress.yaml livekit/egress:v1.15.0`.

## The edge service

`edge/` runs on Cloudflare, not on a server: a test while it is taken (M20c). Deployed since 26 Dec 2026. What it needs, once
for each environment, so that two never take each other's hand-ins; from the laptop, with `CLOUDFLARE_API_TOKEN` (Workers
Scripts: Edit, Queues: Edit, Workers R2 Storage: Edit for the bucket's binding) and `CLOUDFLARE_ACCOUNT_ID` in the
environment:

1. The queue, which keeps a hand-in for 14 days: `npx wrangler queues create aaksharkul-hand-ins
   --message-retention-period-secs 1209600`.
2. Its other end, our worker. Cloudflare takes this by command only, not from `wrangler.jsonc`: `npx wrangler queues
   consumer http add aaksharkul-hand-ins --batch-size 100 --message-retries 100 --visibility-timeout-secs 120`. The
   retries matter: a hand-in given out that many times without being acknowledged is dropped from the queue, and the
   default is a few. Its sheet stays in the bucket.
3. The service: `npx wrangler deploy --config edge/wrangler.jsonc`, with, as its bucket (`SHEETS`), the server's own
   `S3_BUCKET`: the server puts the papers there and reads the sheets. Then its address, once: a custom domain
   (`sit.<the domain>`), in the dashboard under Workers & Pages → the service → Settings → Domains & Routes, or by
   `PUT accounts/<id>/workers/domains`. Cloudflare makes the record and the certificate. A later
   `wrangler deploy` keeps it, though the settings file does not name it (seen on 29 Dec 2026). Ask the address after
   each deploy of the service all the same (a stranger gets 403). When a change touches both the service and the app, the
   service goes first: the app may ask what an older one cannot answer. Neither while a test is open: a new version of
   the service closes every connection for a moment, and a page that was open goes on as it was built.
4. The key it shares with our server, 32 characters or more, typed or piped and never printed: `npx wrangler secret put
   EDGE_TICKET_KEY --config edge/wrangler.jsonc`. For some seconds after it is set, a call may still be refused.
5. In the server's `app.env`: `EDGE_URL` (that address), `EDGE_TICKET_KEY`, `EDGE_PAPER_KEY`, `EDGE_QUEUE_ID` (the id, not
   the name), and `CLOUDFLARE_ACCOUNT_ID`; `CLOUDFLARE_API_TOKEN` there needs Queues: Edit and nothing else of the three.
   `EDGE_PAPER_KEY` is another key, of 32 characters or more, made on the server (`openssl rand -hex 32`) and given to
   nobody, the service least of all: papers are locked with it, so the service can open none by itself. A server with
   `EDGE_TICKET_KEY` and without it does not start. Then the worker and each web process are restarted in turn. With
   `CLOUDFLARE_ZONE_ID` set as well, the same token must be allowed to clear the cache (Zone: Cache Purge), or every
   clearing fails.

**Changing a key**, also while tests run (M27). Each setting may hold the new key and the old one, in that order, in quotes
and with a space between: the new one signs, and what the old one made still holds.

- `EDGE_TICKET_KEY`: first in the service, then in every `app.env` that has it, and the processes restarted in turn. The
  service may forget the old one when no ticket made with it is good any more, seven days after the last test that was
  open then has closed. Our server keeps it, last in its setting, as long as tests packed before M27 are kept: their
  papers and attempts were made with it.
- `EDGE_PAPER_KEY`: in every `app.env` that has it. Each test remembers by a name which key it was first packed with
  (`pack.keyName`) and keeps it, so an old one stays in the setting as long as a test names it. Tests published from then
  on get the new one.

**The first `EDGE_PAPER_KEY`** is put into `app.env` before the push that brings M27: without it the new release stops at
its index sync, and the running one goes on. Publish no test while that deploy runs: for about a minute the worker already
locks with the new key and a web process may still name attempts with the old one.

**A copy for a load run** (`tests/load/exam-start.js`) is the same steps with other names: a queue, a bucket and a key of
its own, and a copy of `edge/wrangler.jsonc` in the git-ignored `edge/.wrangler/` with those names, `workers_dev` on and
`main` one folder up. `EDGE_URL` is then the address `wrangler deploy` prints. Afterwards delete the service
(`npx wrangler delete --config <the copy>`), the queue and the bucket.

## The code runner

`runner/` runs on Cloudflare (M20d): a Worker, and benches that each start a machine of their own from the image in
`runner/image/`. It needs the Workers Paid plan and, on the laptop, a Docker-compatible engine (Colima: `colima start`),
because `wrangler` builds the image where it deploys from. With `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the
environment:

1. The service and its image: `cd runner && npx wrangler deploy`. A new image is pulled by each machine the first time
   it starts there, which takes some seconds: run step 3 after every deploy, so that no learner meets that wait.
2. The key it shares with our server, typed or piped and never printed: `npx wrangler secret put RUNNER_TOKEN`
   (in `runner/`). The server sends the same value as `CODE_RUNNER_TOKEN`.
3. The checks, which also wake bench 0: `CODE_RUNNER_TOKEN=… npx tsx runner/checks/check.ts <the address>`. They run a
   right, a wrong, a slow and a broken program in each language and then the attack list; an image that does not end
   "Every check held." is not used: deploy the last one that did.
4. In the server's `app.env`: `CODE_RUNNER_URL` (the address `wrangler deploy` prints) and `CODE_RUNNER_TOKEN`.

Only our server calls it, so it keeps the address Cloudflare gives a Worker; anyone else is answered 404. `GET /state`
with the key shows how many benches are open and whether each one's machine is running: ten minutes after the last run,
none is.

The image's versions are pinned in `runner/image/Dockerfile`. Once a month: move `ARCHIVE` to the day, and `GOJUDGE` and
`NODE` with their checksums to their newest releases; build, deploy and run the checks.

## Mail

Amazon SES sends it, by SMTP (`SMTP_*` and `MAIL_FROM` in `app.env`). In its console, once:

1. **Identities → Create identity → Domain** `aaksharkul.com`, with Easy DKIM and the custom MAIL FROM domain
   `mail.aaksharkul.com`. Its records go into Cloudflare's DNS as it shows them, **DNS only**: three `CNAME`s for DKIM, and for
   `mail.` an `MX` and a `TXT` (SPF). Then `_dmarc.aaksharkul.com` as `v=DMARC1; p=quarantine; rua=mailto:<an address that is
   read>`. When the identity says **Verified**: `MAIL_FROM="Aaksharkul <hello@aaksharkul.com>"`.
2. **Account dashboard**: the most e-mails a second and a day. The first goes into `MAIL_PER_SECOND`.
3. **Suppression list → Account-level settings**: on, for **Bounces** alone. With complaints there too, someone who once
   pressed "spam" would never get a code to sign in again; we stop their reminders ourselves.
4. Amazon SNS, in the same region: **Create topic** (Standard) `aaksharkul-mail`; its ARN goes into `MAIL_TOPIC_ARN`, and the
   web processes are restarted in turn. Then **Create subscription**, HTTPS,
   `https://aaksharkul.com/api/webhooks/mail`: it confirms itself.
5. The identity's **Notifications → Feedback notifications**: that topic for **Bounce** and **Complaint**. To try it, invite
   `bounce@simulator.amazonses.com`: within a minute People says that e-mails to it come back.

What follows a bounce: the person is marked on **People**, and once more than 5 in 100 of a workspace's invitations of the
day came back, the rest wait until the next day (`lib/data/bounces.ts`), as the service stops an account at 10 in 100.

## What Cloudflare rounds up

Cloudflare charges by the started unit, so one use of some features costs the whole unit for the month. The bill of
December 2026 was $14.80 for six file operations and one day of a cache:

- **R2, Infrequent Access:** $9.00 a started million of writes and $0.90 of reads, with nothing included. Not used
  (01 D36): nothing sets a storage class, and no lifecycle rule may move objects there, as that is a charged write too.
- **Cache Reserve:** $4.50 a started million of writes. Keep it off for every site, by hand in the dashboard (Caching →
  Cache Reserve): no token here can read or change it. Off, it takes no new files; what it holds goes after 30 days, or
  at once by **Delete Storage** there. Nothing of ours uses it: pages come from our server, videos from R2 (01 D32, D33).
- **R2, ordinary storage:** each month 10 GB, 1 million writes and 10 million reads are included; then $0.0185 a started
  GB, $4.50 and $0.36 a started million. Deleting is free.

Before a paid feature is switched on, read its smallest charge, not its price a million.

## The alerts

A monitor outside asks three addresses every minute and rings the owner's phone when one does not answer 200:

1. `https://aaksharkul.com/api/health`: the site, its database and its Redis.
2. `https://aaksharkul.com/api/health/platform?key=<HEALTH_KEY>`: the work behind it, on both servers. The body says what is
   wrong, one line each (`lib/domain/health.ts` has the list); so does **Health** in the superadmin's console.
3. `https://live.aaksharkul.com`: live classes.

`HEALTH_KEY` is 32 characters or more, made on the main server and kept in `/etc/aaksharkul/app.env`; without it the
second address answers 404. Each server's worker says every minute that it is there and how full its disk is.

## The load a server holds

Measured in one night, before there are customers and only with the owner's word for that night (M26 P10). The real site's
processes, database and queues are not touched; it shares the machine, and the run stops by itself when the site takes
over two seconds to answer.

1. The database is on Flex or higher: Free allows 100 operations a second, and the run would measure that alone.
2. On the main server, as `lms`, with `app.env` and over it a `MONGODB_URI` whose database is `lms_load`, a `REDIS_URL` and a
   `REDIS_FAST_URL` of the server's own Redis with a number nothing uses, and no worker: `scripts/sync-indexes.ts`, then
   `scripts/seed-load.ts --sessions 3000 --allow-host <the database's host>`; it refuses a database that holds anyone.
3. Two more web processes of the running release with those settings, on ports 3200 and 3201, bound to the inner network.
4. From the live-class server: `tests/load/step.js` against both, `REAL` the site's `/api/health`; then `pages.js` for ten
   minutes at two thirds of what it held (`RATE`).
5. The two processes stopped, the database `lms_load` and that Redis number dropped, `.sessions.json` removed. What was
   found goes into `docs/PROGRESS.md` and the ladder of `docs/02-ARCHITECTURE.md` §15.4.

## The database's copies

`/etc/aaksharkul/backup.env`, written by hand (root, readable by the `lms` group), holds `BACKUP_MONGODB_URI` (a
database user that may only read, with the database named in the address, as in `…/test`), `BACKUP_S3_BUCKET` and that
bucket's own keys. `bootstrap.sh` then starts both timers. By hand: `systemctl start aaksharkul-copy` and
`journalctl -u aaksharkul-copy`. To restore a copy for real, read `scripts/db-copy-check.ts`: it shows the
`mongorestore` call; point it at a new, empty database, never over the live one.

## Changing what runs

Edit the file here, commit and push it, then on the server: `sudo git -C /root/aaksharkul pull && sudo
/root/aaksharkul/infra/bootstrap.sh` (`--live` on the live server). It changes only what differs, but on the live
server it restarts LiveKit, which ends the classes in progress: do it when none runs. A deploy (`git push` to `main`)
changes the app, never these files.

For `caddy.json` alone, nothing needs to restart: copy it to the server, check it there with `caddy validate --config`,
keep the old one beside it, put it in place and `systemctl reload caddy`. Commit it too, or the next `bootstrap.sh` puts
the earlier one back.

Two things in that file are easy to break and show only later:

- **The main site's name stays in the first certificate rule.** A name no rule lists falls to the last rule, which asks
  the app first, and the app says no for the main site. The reload still works, because the certificate is in memory;
  after the next restart the main site refuses every connection.
- **The page route of our own names keeps its list of names.** Caddy keeps a certificate ready only for a name a route
  lists, so the main site's route is not merged with the one for any other name.

A change can be tried on a laptop first, with the server's own Caddy (`caddy version` and `caddy list-modules --versions`
there; `xcaddy build <version> --with github.com/mholt/caddy-l4@<version>`), on a copy of the file with other ports,
a stand-in for the app and `"issuers": [{ "module": "internal" }]` in every certificate rule. Give the copy a last rule
with no names if the file has none, with the same issuer: a name no rule lists is otherwise asked of Let's Encrypt, from
the laptop, for the real site's name.

## A deploy without a gap

Caddy sends pages to whichever of the two web processes answers `/api/health`, and a request that finds one restarting
tries the other for up to 10 seconds. The deploy restarts them one after the other and waits for each. Stopping the
timer (`systemctl stop aaksharkul-deploy.timer`) holds deploys, for example during a demonstration.

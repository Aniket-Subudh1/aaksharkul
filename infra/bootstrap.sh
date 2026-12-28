#!/usr/bin/env bash
# M19b (EDG-08): makes a fresh Ubuntu 24.04 or later, or Debian 13, server (as root) an Aaksharkul server, or brings an
# existing one back in line: firewall, SSH by key only, a capped journal, swap for the build, Redis, Caddy with the
# layer-4 module; then Node, the app's user and folders, two web processes, the worker and the deploy timer. `--live`
# makes the live server instead: LiveKit and its relay behind Caddy and, once it has the settings, the worker that makes
# videos (M22). Every step checks first, so it can be run again at any time. Read infra/README.md first.
set -euo pipefail
NODE_VERSION=24.22.0
# MongoDB's dump tools, and its server for the weekly restore check only (never run as a service); the same version as
# Atlas.
TOOLS_VERSION=100.16.1
MONGOD_VERSION=8.0.40
WEBS=(3100 3101)
here=$(cd "$(dirname "$0")" && pwd)
live=false
[ "${1:-}" = "--live" ] && live=true
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
if $live; then
  [ -f /etc/livekit/livekit.yaml ] || { echo "write /etc/livekit/livekit.yaml first: infra/README.md" >&2; exit 1; }
else
  [ -f /etc/aaksharkul/app.env ] || { echo "write /etc/aaksharkul/app.env first: infra/README.md" >&2; exit 1; }
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq curl git ufw redis-server gnupg debian-keyring debian-archive-keyring apt-transport-https

# Firewall: SSH and the web; LiveKit's media with --live. Everything else, the app's ports included, stays inside.
ufw default deny incoming
ufw default allow outgoing
for port in 22/tcp 80/tcp 443/tcp; do ufw allow "$port"; done
if $live; then for port in 7881/tcp 3478/udp 50000:60000/udp; do ufw allow "$port"; done; fi
ufw --force enable

# SSH by key only; the journal capped; 8 GB of swap, which the build needs on a small server.
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' >/etc/ssh/sshd_config.d/10-keys-only.conf
sshd -t && systemctl restart ssh
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=300M\nSystemKeepFree=2G\n' >/etc/systemd/journald.conf.d/size.conf
systemctl restart systemd-journald
if [ ! -f /swapfile ]; then
  fallocate -l 8G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

# Redis holds the job queues, or LiveKit's rooms with --live: it never evicts and writes every change down.
sed -i -E 's/^#? *maxmemory-policy .*/maxmemory-policy noeviction/; s/^appendonly no/appendonly yes/' /etc/redis/redis.conf
systemctl restart redis-server

# Caddy from its own apt source (caddyserver.com/docs/install), with the layer-4 module added by `caddy add-package`
# (caddyserver.com/docs/command-line), then held so that an upgrade cannot drop the module.
if ! caddy list-modules 2>/dev/null | grep -qx layer4; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
    gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt >/etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -yq caddy
  caddy add-package github.com/mholt/caddy-l4
  apt-mark hold caddy
  # The Caddy that apt started has no layer-4 module, so a reload alone would refuse caddy.json.
  systemctl restart caddy
fi
install -D -m 644 "$here/caddy.service.d/json.conf" /etc/systemd/system/caddy.service.d/json.conf

# The live server: LiveKit (get.livekit.io installs it into /usr/local/bin), its settings readable by it alone, and
# Caddy in front of its signalling and its relay.
if $live; then
  command -v livekit-server >/dev/null || curl -sSL https://get.livekit.io | bash
  id livekit >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin livekit
  chown root:livekit /etc/livekit /etc/livekit/livekit.yaml
  chmod 750 /etc/livekit
  chmod 640 /etc/livekit/livekit.yaml
  install -m 644 "$here/caddy.live.json" /etc/caddy/caddy.json
  install -m 644 "$here/units/livekit.service" /etc/systemd/system/livekit.service
  systemctl daemon-reload
  systemctl enable caddy livekit
  systemctl restart livekit
  systemctl reload-or-restart caddy
  echo "LiveKit: journalctl -fu livekit; its certificates: journalctl -fu caddy"
  if [ ! -f /etc/aaksharkul/app.env ]; then
    echo "done. No videos are made here: there is no /etc/aaksharkul/app.env"
    exit 0
  fi
  WEBS=()
else
  install -m 644 "$here/caddy.json" /etc/caddy/caddy.json
fi

# Node, from nodejs.org.
if [ "$(/usr/local/bin/node -v 2>/dev/null)" != "v$NODE_VERSION" ]; then
  arch=$(dpkg --print-architecture | sed 's/amd64/x64/')
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$arch.tar.xz" |
    tar -xJ -C /usr/local --strip-components=1
fi

# MongoDB's tools and server from MongoDB's own downloads, for the database's copies (scripts/db-copy*.ts), which only the
# main server makes.
arch=$(uname -m)
if ! $live && [ "$(mongodump --version 2>/dev/null | head -1)" != "mongodump version: $TOOLS_VERSION" ]; then
  curl -fsSL "https://fastdl.mongodb.org/tools/db/mongodb-database-tools-ubuntu2404-$arch-$TOOLS_VERSION.tgz" |
    tar -xz -C /usr/local --strip-components=1 --wildcards '*/bin/*'
fi
if ! $live && [ "$(mongod --version 2>/dev/null | head -1)" != "db version v$MONGOD_VERSION" ]; then
  curl -fsSL "https://fastdl.mongodb.org/linux/mongodb-linux-$arch-ubuntu2404-$MONGOD_VERSION.tgz" |
    tar -xz -C /usr/local --strip-components=1 --wildcards '*/bin/mongod'
fi

# The app's user, folders and settings.
id lms >/dev/null 2>&1 || useradd --system --home-dir /opt/aaksharkul --shell /usr/sbin/nologin lms
install -d -o lms -g lms /opt/aaksharkul /var/cache/aaksharkul
chown root:lms /etc/aaksharkul /etc/aaksharkul/app.env
chmod 750 /etc/aaksharkul
chmod 640 /etc/aaksharkul/app.env

# The services and the deploy. The single web unit of before M19b gives way to one per port.
install -m 755 "$here/deploy.sh" /usr/local/bin/aaksharkul-deploy
install -m 644 "$here"/units/aaksharkul-*.{service,timer} /etc/systemd/system/
if $live; then
  install -D -m 644 -t /etc/systemd/system/aaksharkul-worker.service.d "$here/units/aaksharkul-worker.service.d/video.conf"
fi
if [ -f /etc/systemd/system/aaksharkul-web.service ]; then
  systemctl disable --now aaksharkul-web.service
  rm /etc/systemd/system/aaksharkul-web.service
fi
systemctl daemon-reload
for port in "${WEBS[@]}"; do systemctl enable "aaksharkul-web@$port"; done
systemctl enable aaksharkul-worker aaksharkul-deploy.timer caddy
# The database's copies start once their settings are written (infra/README.md).
if [ -f /etc/aaksharkul/backup.env ]; then
  chown root:lms /etc/aaksharkul/backup.env
  chmod 640 /etc/aaksharkul/backup.env
  systemctl enable --now aaksharkul-copy.timer aaksharkul-copy-check.timer
fi
systemctl reload-or-restart caddy
systemctl start aaksharkul-deploy.timer
if [ -e /opt/aaksharkul/current ]; then
  for port in "${WEBS[@]}"; do systemctl restart "aaksharkul-web@$port"; done
fi
echo "done. The first deploy starts within two minutes: journalctl -fu aaksharkul-deploy"

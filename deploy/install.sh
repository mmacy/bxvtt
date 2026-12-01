#!/bin/sh
# Installs bxvtt and its bxapi as rootless Podman containers that update themselves from each bxvtt release, or
# updates an existing install's unit files. Run it as the user who will own the servers, on a Linux host with
# Podman 5 or later and systemd:
#
#   deploy/install.sh [PUBLIC_ORIGIN]
#
# PUBLIC_ORIGIN is the address that players open, such as http://192.168.0.200:8660 or https://table.example. It
# defaults to http://<this host's first address>:8660, and the script uses it only when it first writes
# ~/.config/bxvtt/bxvtt.env. The script is safe to run again: it keeps existing settings, keys, and data.
#
# bxapi stores each client's data under the client's name. The script names bxvtt's client `bxvtt`. To move a
# database from a bxapi that ran in anonymous mode, whose client is `local`, set BXVTT_BXAPI_CLIENT=local before the
# first run.
# See docs/hosting/containers.md.

set -eu
umask 077

here=$(cd "$(dirname "$0")" && pwd)
state="$HOME/.local/share/bxvtt"
config="$HOME/.config/bxvtt"
quadlets="$HOME/.config/containers/systemd"
timer_dropins="$HOME/.config/systemd/user/podman-auto-update.timer.d"

command -v podman > /dev/null || { echo "install.sh: Podman isn't installed." >&2; exit 1; }

mkdir -p "$state/data" "$state/bxapi" "$state/backups" "$config" "$quadlets" "$timer_dropins"
chmod 700 "$state" "$state/data" "$state/bxapi" "$state/backups" "$config"

cp "$here"/quadlet/bxvtt-bxapi.container "$here"/quadlet/bxvtt.container "$quadlets/"
cp "$here"/podman-auto-update.timer.d/bxvtt.conf "$timer_dropins/"

if [ ! -f "$config/bxvtt.env" ]; then
  if [ $# -gt 0 ]; then
    origin=$1
  else
    address=$(hostname -I 2> /dev/null | awk '{print $1}')
    [ -n "$address" ] || { echo "install.sh: pass the address players open, such as http://192.168.0.200:8660." >&2; exit 1; }
    origin="http://$address:8660"
  fi
  printf '# Settings for this host. Restart bxvtt after a change: systemctl --user restart bxvtt\nBXVTT_PUBLIC_ORIGINS=%s\n' \
    "$origin" > "$config/bxvtt.env"
  echo "install.sh: wrote $config/bxvtt.env with BXVTT_PUBLIC_ORIGINS=$origin."
fi

new_key() { head -c 24 /dev/urandom | base64 | tr '+/' '-_'; }
client=${BXVTT_BXAPI_CLIENT:-bxvtt}
if ! printf '%s' "$client" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'; then
  echo "install.sh: BXVTT_BXAPI_CLIENT must be letters, digits, dots, hyphens, and underscores." >&2
  exit 1
fi
# The two bxapi secrets contain the same key, so the script replaces both when either is missing.
if ! podman secret exists bxvtt-bxapi-key || ! podman secret exists bxvtt-bxapi-keys; then
  podman secret rm bxvtt-bxapi-key > /dev/null 2>&1 || true
  podman secret rm bxvtt-bxapi-keys > /dev/null 2>&1 || true
  key=$(new_key)
  printf '%s' "$key" | podman secret create bxvtt-bxapi-key - > /dev/null
  printf '[{"client": "%s", "key": "%s", "role": "referee"}]' "$client" "$key" | podman secret create bxvtt-bxapi-keys - > /dev/null
  echo "install.sh: created the bxapi key."
fi
if ! podman secret exists bxvtt-host-key; then
  new_key | tr -d '\n' | podman secret create bxvtt-host-key - > /dev/null
  echo "install.sh: created the host key."
fi

# The units' backup step runs from the bxapi image without pulling it, so pull both images before the first start.
podman pull --quiet ghcr.io/mmacy/bxvtt-bxapi:stable > /dev/null
podman pull --quiet ghcr.io/mmacy/bxvtt:stable > /dev/null

# Keeps the user's services running when nobody is signed in.
loginctl enable-linger "$(id -un)"

systemctl --user daemon-reload
systemctl --user enable --now podman-auto-update.timer
systemctl --user restart bxvtt-bxapi.service bxvtt.service

# PublishPort is [address:]host-port:container-port.
port=$(sed -n 's/^PublishPort=//p' "$quadlets/bxvtt.container" | awk -F: '{print $(NF-1)}')
if curl -fsS "http://127.0.0.1:$port/api/health" > /dev/null; then
  echo "install.sh: bxvtt is running at $(grep '^BXVTT_PUBLIC_ORIGINS=' "$config/bxvtt.env" | cut -d= -f2-)."
else
  echo "install.sh: bxvtt didn't answer its health check. Run: journalctl --user -u bxvtt -u bxvtt-bxapi" >&2
  exit 1
fi
echo "install.sh: show the host key with: podman secret inspect --showsecret --format '{{.SecretData}}' bxvtt-host-key"

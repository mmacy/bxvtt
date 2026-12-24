---
title: Run bxvtt in containers
sidebar_label: Containers
description: Run bxvtt and bxapi as rootless Podman containers that update themselves from each release, roll back a failed update, and back up both databases.
sidebar_position: 2
---

# Run bxvtt in containers

On a Linux server, you can run bxvtt and its bxapi as two rootless Podman containers that systemd starts at boot. Each bxvtt release publishes new images, and the server pulls them within an hour, restarts the containers, and returns to the previous image if a new container fails its health check. Before a container starts, a backup step copies both databases. If your server runs bxvtt 0.25.0 or earlier, read [The update to bxapi 0.25](#the-update-to-bxapi-025) before the next update.

## Requirements

- A Linux server with systemd and Podman 5 or later. Fedora Server 40 or later has both.
- A user account to run the servers. The containers run as that user, not as root.
- Port 8660 open to your players. bxapi listens on port 8641 on the server's loopback address, so that port must be free.

## Install

1. Sign in to the server as the user who will run bxvtt, and get the `deploy` directory from the latest bxvtt release. Replace `v0.25.0` with the [latest release tag](https://github.com/mmacy/bxvtt/releases/latest):

   ```sh
   git clone --depth 1 --branch v0.25.0 https://github.com/mmacy/bxvtt.git
   ```

2. Run the install script with the address your players will open. Replace the address with your server's:

   ```sh
   bxvtt/deploy/install.sh http://192.168.0.200:8660
   ```

   The script creates the data directories, generates the bxapi key and the host key as Podman secrets, pulls the images, starts both containers, and turns on hourly updates. Leave out the address to use `http://<the server's first IP address>:8660`. The script prints the address when bxvtt answers its health check.

3. If the server runs a firewall, open port 8660 to your local network only. On Fedora, replace `192.168.0.0/24` with your network's range:

   ```sh
   sudo firewall-cmd --permanent --add-rich-rule='rule family="ipv4" source address="192.168.0.0/24" port port="8660" protocol="tcp" accept'
   sudo firewall-cmd --reload
   ```

   Don't forward port 8660 on your router. Anyone on the path can read the host key and every browser token, because bxvtt serves plain HTTP on this port. To let players join over the internet, see [Play over the internet](#play-over-the-internet).

4. Show the host key, which you enter once in each browser to start a game, create a table, or add an adventure:

   ```sh
   podman secret inspect --showsecret --format '{{.SecretData}}' bxvtt-host-key
   ```

You can run the script again at any time. It replaces the unit files with the versions from your checkout, keeps your settings, keys, and data, and restarts both containers.

## How updates work

When a bxvtt release is published, the [release workflow](https://github.com/mmacy/bxvtt/blob/main/.github/workflows/release.yml) builds two images and points each image's `stable` tag at the new build:

| Image | Contents | Version tag |
| --- | --- | --- |
| `ghcr.io/mmacy/bxvtt` | The bxvtt server and the built web client. | The bxvtt version, such as `0.25.0`. |
| `ghcr.io/mmacy/bxvtt-bxapi` | bxapi at the release that this version of bxvtt was built and tested on. | The bxapi version, such as `0.25.1`. |

The file `.bxapi-version` in the repository names that bxapi release, and CI tests against the same release. bxapi's version changes only when a bxvtt release raises `.bxapi-version`. The workflow rebuilds the bxapi image for every release anyway, so it picks up security updates to its base image, and both containers restart for each release.

The workflow builds only commits on `main`, and a release's tag must match the version in `package.json`.

On the server, `podman-auto-update.timer` checks the `stable` tags every hour. For each image that changed, it pulls the image and restarts that container. A container counts as started when its health check passes. If the new container exits or doesn't pass its health check within 2 minutes, Podman restarts that container on the previous image. Each container goes back by itself, so one can run the new version while the other runs the old one.

To update now instead of waiting for the timer, run:

```sh
podman auto-update
```

To see what the next check would update without changing anything, run `podman auto-update --dry-run`.

## The update to bxapi 0.25

bxapi 0.25 stores its data in another layout than bxapi 0.24.0, which came with bxvtt 0.25.0 and 0.24.0. The first start after the update converts `bxapi.db` into a new file, `bxapi-layout-5.db`. Every game, save, character, and adventure keeps its ID. The hourly update brings the new version by itself, and the conversion needs no command from you. It does need free space and time, so check both before the update. The unit files haven't changed since 0.25.0, so you don't need to run the install script again.

### Before the update

1. To choose when the update happens, stop the timer:

   ```sh
   systemctl --user stop podman-auto-update.timer
   ```

   A restart of the server starts the timer again.

2. Compare the size of the databases with the free space on their disk:

   ```sh
   du -h ~/.local/share/bxvtt/bxapi/bxapi.db ~/.local/share/bxvtt/data/bxvtt.db
   df -h ~/.local/share/bxvtt
   ```

   The first start copies both databases into `backups/`, and then writes the converted file. Together they need about twice the size of `bxapi.db`, plus the size of `bxvtt.db`. The new images need space too.

3. If `bxapi.db` is larger than 1 GB or the disk is slow, give the conversion more time. The unit waits 2 minutes for bxapi to start (`TimeoutStartSec=120`), and the conversion is part of the start. In one test, a database of 2.6 GB took 40 seconds on a fast computer. This drop-in file raises the limit to 10 minutes:

   ```sh
   mkdir -p ~/.config/systemd/user/bxvtt-bxapi.service.d
   printf '[Service]\nTimeoutStartSec=600\n' > ~/.config/systemd/user/bxvtt-bxapi.service.d/start.conf
   systemctl --user daemon-reload
   ```

4. Update, and start the timer again:

   ```sh
   podman auto-update
   systemctl --user start podman-auto-update.timer
   ```

### Check the conversion

Read what the conversion did, and look for `bxapi-layout-5.db` beside `bxapi.db`:

```sh
journalctl --user -u bxvtt-bxapi | grep 'bxvtt-bxapi-start'
ls -lh ~/.local/share/bxvtt/bxapi
```

Then open your games. The conversion doesn't change `bxapi.db`, which is your way back to bxapi 0.24.0, without anything played since the update. Delete it when you don't want to go back.

If you have your own backup or restore steps, use `bxapi-layout-5.db` in them. The copies in `backups/` have it already.

### If the backup or the conversion fails

- **The backup fails, such as on a full disk:** Neither container starts until a backup succeeds. The previous version makes the same backup, so going back to it doesn't help. Free some space, and follow [When a backup fails](#when-a-backup-fails).
- **The conversion fails or runs out of time:** bxapi doesn't start, `bxapi.db` is unchanged, and Podman restarts bxapi on its previous image. bxvtt can be on the new version all the same. It then says **The game service is out of date** and opens no game until bxapi is updated too. When the log says `the conversion failed`, the lines above it have the reason. When it says `converting` and nothing after that, the start ran out of time, so raise `TimeoutStartSec`. Then run `podman auto-update` to try again.

### Go back to bxvtt 0.25.0

bxvtt 0.25.0 can't open the `bxvtt.db` of a later version, so you restore the copy from before the update. You lose what people did since then, in the games and at the tables.

1. Turn off the hourly update, which would bring the new version back, and stop both servers:

   ```sh
   systemctl --user disable --now podman-auto-update.timer
   systemctl --user stop bxvtt bxvtt-bxapi
   ```

2. Find the last backup from before the update. The directories in `~/.local/share/bxvtt/backups/` have their UTC time as a name.
3. Restore `bxvtt.db` from it. Replace the directory name with yours. Leave the files in `bxapi/` as they are, because bxapi 0.24.0 uses `bxapi.db`, which the update didn't change:

   ```sh
   cd ~/.local/share/bxvtt
   rm -f data/bxvtt.db*
   cp backups/20261201T031608Z/bxvtt.db data/
   ```

4. Give the earlier images the `stable` tag that the units start:

   ```sh
   podman pull ghcr.io/mmacy/bxvtt:0.25.0
   podman pull ghcr.io/mmacy/bxvtt-bxapi:0.24.0
   podman tag ghcr.io/mmacy/bxvtt:0.25.0 ghcr.io/mmacy/bxvtt:stable
   podman tag ghcr.io/mmacy/bxvtt-bxapi:0.24.0 ghcr.io/mmacy/bxvtt-bxapi:stable
   ```

5. Start bxvtt, which starts bxapi first:

   ```sh
   systemctl --user start bxvtt
   ```

   If bxvtt doesn't start and its log says that the database `has table layout version` 25, the backup is from after the update. Restore an earlier one.

To update again later, turn the timer on:

```sh
systemctl --user enable --now podman-auto-update.timer
podman auto-update
```

If people played on bxapi 0.24.0 in the meantime, the next start of bxapi 0.25 finds that in `bxapi.db` and converts it again. It renames the earlier converted file, such as to `bxapi-layout-5-until-20261230T031608Z.db`, and deletes nothing. If nobody did, the games go on from `bxapi-layout-5.db`, with what people played there before you went back.

## Change settings and keys

`~/.config/bxvtt/bxvtt.env` contains the settings for this server, such as `BXVTT_PUBLIC_ORIGINS`. You can add any variable from [Environment variables and limits](../reference/environment-variables.md). Restart bxvtt after a change:

```sh
systemctl --user restart bxvtt
```

The keys are Podman secrets. Podman stores them in a file that only your user can read, passes them to the containers as environment variables, and masks them in `podman inspect` output. Don't put a key in `bxvtt.env`, because `podman inspect` shows the values from that file.

| Secret | Contents |
| --- | --- |
| `bxvtt-host-key` | The host key that a person enters to start a game, create a table, or add an adventure. |
| `bxvtt-bxapi-key` | The key bxvtt sends to bxapi. |
| `bxvtt-bxapi-keys` | bxapi's list of keys, which contains the same key for the client `bxvtt` with the referee role. |

To replace the host key, remove the secret and run the install script again, which creates a new one:

```sh
podman secret rm bxvtt-host-key
bxvtt/deploy/install.sh
```

## Change the memory limit

The bxapi container can use at most 2 GB of memory and no swap. When it reaches the limit, the kernel stops bxapi, and systemd starts it again and restarts bxvtt. Browsers reconnect without a reload. The limit protects the rest of the server from an adventure file that makes bxapi use gigabytes of memory (see [Security and trust model](security.md#what-bxvtt-does-not-protect-against)).

The hourly update replaces the images only, not the unit files. To get the limit on a server that you installed from release 0.24.0 or earlier, update your copy of the repository to a later release, and then run `bxvtt/deploy/install.sh` again. The script keeps your settings, keys, and data, and restarts both containers.

On a server with less than 4 GB of memory, lower the limit. If bxapi reaches the limit in normal play, raise it. A bxapi that had answered automated tests for 14 hours used about 500 MB, so don't set the limit below 1 GB.

1. Create a drop-in file with the new limit. Replace `3G` with yours:

   ```sh
   mkdir -p ~/.config/systemd/user/bxvtt-bxapi.service.d
   printf '[Service]\nMemoryMax=3G\n' > ~/.config/systemd/user/bxvtt-bxapi.service.d/memory.conf
   ```

   Don't change the limit in `bxvtt-bxapi.container`, because the install script replaces that file.

2. Load the file and restart bxapi, which also restarts bxvtt:

   ```sh
   systemctl --user daemon-reload
   systemctl --user restart bxvtt-bxapi
   ```

3. Check the limit, in bytes, and how much memory bxapi uses:

   ```sh
   systemctl --user show bxvtt-bxapi -p MemoryMax -p MemorySwapMax -p MemoryCurrent
   ```

To see whether bxapi reached the limit, run `journalctl --user -u bxvtt-bxapi` and look for `OOM killer` or `status=137`.

## Data and backups

| Path | Contents |
| --- | --- |
| `~/.local/share/bxvtt/data/bxvtt.db` | bxvtt's database: users, tables, the feed, notes, and map annotations. |
| `~/.local/share/bxvtt/bxapi/bxapi-layout-5.db` | bxapi's database: characters, adventures, games, and saves. |
| `~/.local/share/bxvtt/bxapi/bxapi.db` | The database that bxapi 0.24.0 used, on a server that ran it. See [The update to bxapi 0.25](#the-update-to-bxapi-025). |
| `~/.local/share/bxvtt/backups/` | Copies of both databases, one directory for each copy, named by its UTC time. |

Each container's unit copies both databases into `backups/` before the container starts, so you have a copy from before every update and every restart. It skips the copy when the newest one is less than 10 minutes old. It keeps the 20 newest copies and the newest copy from each of the last 30 days. The copy uses SQLite's online backup, so each file is consistent while the other server is running, but the two files can be a few seconds apart.

The copies are on the same disk as the databases. To survive a disk failure, copy `backups/` to another machine on a schedule.

### When a backup fails

When a copy fails, such as on a full disk, the backup removes what it wrote and the container doesn't start. To start it again:

1. Find the reason in the log. The line begins with `bxvtt-backup: the backup failed` and ends with the cause, such as `bxvtt.db: database or disk is full`:

   ```sh
   journalctl --user -u bxvtt -u bxvtt-bxapi | grep 'the backup failed'
   ```

2. Fix the cause. On a full disk, free at least as much space as both databases take. You can delete old directories in `backups/`.
3. Start bxvtt, which starts bxapi first:

   ```sh
   systemctl --user start bxvtt
   ```

### Restore a backup

1. Stop both servers:

   ```sh
   systemctl --user stop bxvtt bxvtt-bxapi
   ```

2. Look in the backup directory for `bxapi.db`. If it's there, restore it, even when `bxapi-layout-5.db` is there too. The backup is then from bxapi 0.24.0, and the next start converts the file. Remove the databases, with any `-wal` and `-shm` files beside them, and copy the backup:

   ```sh
   cd ~/.local/share/bxvtt
   rm -f data/bxvtt.db* bxapi/bxapi.db* bxapi/bxapi-layout-5.db*
   cp backups/20261201T031608Z/bxvtt.db data/
   cp backups/20261201T031608Z/bxapi.db bxapi/
   ```

   If the backup directory has no `bxapi.db`, restore `bxapi-layout-5.db`:

   ```sh
   cd ~/.local/share/bxvtt
   rm -f data/bxvtt.db* bxapi/bxapi-layout-5.db bxapi/bxapi-layout-5.db-*
   cp backups/20261230T031608Z/bxvtt.db data/
   cp backups/20261230T031608Z/bxapi-layout-5.db bxapi/
   ```

3. Start bxvtt, which starts bxapi first:

   ```sh
   systemctl --user start bxvtt
   ```

Starting runs the backup step again, unless the newest copy is less than 10 minutes old.

### Move an existing install into containers

1. Stop your existing bxvtt and bxapi.
2. Copy `bxvtt.db` to `~/.local/share/bxvtt/data/`, and bxapi's database to `~/.local/share/bxvtt/bxapi/`. Name it `bxapi.db` if bxapi 0.24.0 wrote it, and `bxapi-layout-5.db` if bxapi 0.25 did.
3. Run the install script. bxapi stores each client's data under the client's name, and the script names bxvtt's client `bxvtt`. If your bxapi ran in anonymous mode (`BXAPI_ALLOW_ANONYMOUS=true`), its client is `local`, so run `BXVTT_BXAPI_CLIENT=local bxvtt/deploy/install.sh` instead.

## Check status and logs

```sh
systemctl --user status bxvtt bxvtt-bxapi
journalctl --user -u bxvtt -u bxvtt-bxapi -f
curl -s http://127.0.0.1:8660/api/health
```

`podman ps` shows each container's health. To see which updates Podman applied or rolled back, run `journalctl --user -u podman-auto-update`.

## Use the images without Podman

The images run under Docker or any other OCI runtime. The bxvtt image listens on port 8660 and stores its database in `/data`. The bxapi image listens on port 8640 and stores its database in `/data`. Put both containers on one network, set `BXAPI_URL` on bxvtt to bxapi's address on that network, and pass the keys as described in [Run and maintain a server](running-a-server.md). Publish bxvtt's port only, never bxapi's. Limit the memory of the bxapi container and let it restart. With Docker, pass `--memory 2g --memory-swap 2g --restart on-failure` to `docker run`. The two equal values leave the container no swap. Without Podman's auto-update, you pull new images and restart the containers yourself.

## Play over the internet

The container setup serves bxvtt over plain HTTP on your local network. To let players join from the internet, put an HTTPS tunnel such as a [named Cloudflare Tunnel](running-a-server.md#use-a-permanent-address-with-a-named-tunnel) in front of port 8660, and set `BXVTT_PUBLIC_ORIGINS` in `~/.config/bxvtt/bxvtt.env` to the tunnel's `https://` address.

On your local network, leave `BXVTT_TRUSTED_PROXY` unset. bxvtt receives each player's address from Podman and counts its [rate limits](security.md) by it.

With a tunnel, bxvtt uses the visitor address that the tunnel forwards only when both of these are true:

- **bxvtt.env names the tunnel:** Add `BXVTT_TRUSTED_PROXY=cloudflare` to `~/.config/bxvtt/bxvtt.env` for a Cloudflare Tunnel. For the other value, see [Environment variables and limits](../reference/environment-variables.md).
- **The tunnel connects from the loopback address of the bxvtt container's network:** A `cloudflared` container that shares that network does.

A tunnel that runs on the server outside the container reaches bxvtt from the server's address instead, and the setting has no effect. bxvtt then counts every tunnel visitor as one address for its rate limits, so one visitor who mistypes the host key 10 times blocks table creation for everyone for 10 minutes.

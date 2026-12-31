---
title: Run bxvtt in containers
sidebar_label: Containers
description: Run bxvtt and bxapi as rootless Podman containers that update themselves from each release, roll back a failed update, and back up both databases.
sidebar_position: 2
---

# Run bxvtt in containers

On Linux, systemd starts bxvtt and bxapi in two rootless Podman containers. By default, Podman checks for updates every hour. Back up both databases before you update from [bxvtt 0.31.0 or 0.30.0](#update-from-bxvtt-0300) or [0.29.0](#update-from-bxvtt-0290). If you run 0.28.0 or earlier, start with [the update to bxapi 0.28](#the-update-to-bxapi-028).

## Requirements

- A Linux server with systemd and Podman 5 or later. Fedora Server 40 or later has both.
- A user account to run the servers. The containers run as that user, not as root.
- Port 8660 open to your players. bxapi listens on port 8641 on the server's loopback address, so that port must be free.

## Install

1. Sign in to the server as the user who will run bxvtt, and get the `deploy` directory from the latest bxvtt release. Replace `v0.32.0` with the [latest bxvtt release tag](https://github.com/mmacy/bxvtt/releases/latest):

   ```sh
   git clone --depth 1 --branch v0.32.0 https://github.com/mmacy/bxvtt.git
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
| `ghcr.io/mmacy/bxvtt` | The bxvtt server and the built web client. | The bxvtt version, such as `0.32.0`. |
| `ghcr.io/mmacy/bxvtt-bxapi` | bxapi at the release that this version of bxvtt was built and tested on. | The bxapi version, such as `0.29.0` for bxvtt 0.32.0. |

The file `.bxapi-version` in the repository names that bxapi release, and CI tests against the same release. bxapi's version changes only when a bxvtt release raises `.bxapi-version`. The workflow rebuilds the bxapi image for every release anyway, so it picks up security updates to its base image, and both containers restart for each release.

The workflow builds only commits on `main`, and a release's tag must match the version in `package.json`.

On the server, `podman-auto-update.timer` checks the `stable` tags every hour. For each image that changed, it pulls the image and restarts that container. A container counts as started when its health check passes. If the new container exits or doesn't pass its health check within 2 minutes, Podman restarts that container on the previous image. Podman updates each container separately, so after a failed update one can run the new version while the other runs the old one or is stopped. To find out, see [Check which versions run](#check-which-versions-run).

To update now instead of waiting for the timer, run:

```sh
podman auto-update
```

To see what the next check would update without changing anything, run `podman auto-update --dry-run`.

### Check which versions run

1. Check whether both containers run:

   ```sh
   systemctl --user is-active bxvtt-bxapi bxvtt
   ```

   The first line of the answer is for bxapi, and the second is for bxvtt. `active` means that the container runs and has passed its health check. `activating` means that it's starting, or that systemd is trying it again after a failure. `inactive` or `failed` means that it doesn't run.

2. Check the version of each running container.

   ```sh
   curl -s http://127.0.0.1:8660/api/health
   podman exec bxvtt-bxapi python -c 'from importlib.metadata import version; print(version("bxapi"))'
   ```

   In the health response, `version` identifies bxvtt and `bxapi.reachable` tells you whether bxvtt can reach bxapi. The second command prints the bxapi version. Compare it with the version in `.bxapi-version` for your bxvtt release. The `outdated` flag checks minimum versions only.

3. See what Podman did at each hourly check:

   ```sh
   journalctl --user -u podman-auto-update
   ```

   The `UPDATED` column has `true` for a container that Podman updated, `false` for one with no new image, `rolled back` for one that Podman restarted on its previous image, and `failed` when the previous image didn't start either or Podman couldn't get the new image. When you run `podman auto-update` yourself, it prints the same table in your terminal.

## Update from bxvtt 0.30.0

Use these steps for bxvtt 0.31.0 as well. Both databases stay at their current layouts. bxapi 0.29.0 uses the same layout 6 file and save schema 7 as 0.28.0. Check [how much room a party needs to go on](campaigns.md#what-going-on-costs-the-host). Use your existing units.

1. Follow steps 1 and 2 of [Before the update](#before-the-update) to stop updates and both services and copy both directories.
2. Follow step 4 to pull both images and start the services.
3. [Check the versions](#check-which-versions-run). Open your tables and check **Saves**. If you use hourly updates, run `systemctl --user start podman-auto-update.timer`.

## Update from bxvtt 0.29.0

**Back up both databases together.** On its first start after 0.29.0, bxvtt upgrades `bxvtt.db` in place from layout 26 through 27 to 28. It adds tables for campaigns and copies pins and drawings to each adventure the table, its current game or its saves identify. bxapi 0.29.0 uses the same `bxapi-layout-6.db`. There is no bxapi conversion.

Each unit runs [the backup command](#data-and-backups) before it starts its container. It skips the copy if the last one is less than 10 minutes old. Podman can switch back to an older image after a failed health check, but it leaves the databases alone. **bxvtt 0.29.0 refuses the upgraded database.**

1. Between games, follow steps 1 and 2 of [Before the update](#before-the-update). Stop the timer and both services, then copy `data` and `bxapi` together. Keep that copy outside the automatic backup directory.
2. Follow step 4 to pull both images and start the services. You can use your existing units.
3. [Check the versions](#check-which-versions-run). Check the bxvtt release you installed and look for bxapi 0.29.0. Open your games and check your saves.
4. If you use hourly updates, run `systemctl --user start podman-auto-update.timer` to resume them.

### Go back to bxvtt 0.29.0

**You lose all play and table changes since the backup.** Use both directories from the same copy you made on 0.29.0.

1. Stop updates and both services.

   ```sh
   systemctl --user disable --now podman-auto-update.timer
   systemctl --user stop bxvtt bxvtt-bxapi
   ```

2. Replace the example directory with your backup directory. Move the current data aside and restore both directories, including any SQLite logs. If you use an automatic backup instead, follow steps 2 and 3 of [Restore a backup](#restore-a-backup) with a copy from before the upgrade.

   ```sh
   cd ~/.local/share/bxvtt
   backup="$HOME/bxvtt-before-update.ABC12345"
   ls -lh "$backup/data/bxvtt.db" "$backup/bxapi/bxapi-layout-6.db" &&
   kept=$(mktemp -d "$HOME/bxvtt-after-update.XXXXXXXX") &&
   mv data bxapi "$kept/" &&
   cp -a "$backup/data" "$backup/bxapi" .
   ```

3. After both copies succeed, point the local `stable` tags at bxvtt 0.29.0 and bxapi 0.28.0.

   ```sh
   podman pull ghcr.io/mmacy/bxvtt:0.29.0 &&
   podman pull ghcr.io/mmacy/bxvtt-bxapi:0.28.0 &&
   podman tag ghcr.io/mmacy/bxvtt-bxapi:0.28.0 ghcr.io/mmacy/bxvtt-bxapi:stable &&
   podman tag ghcr.io/mmacy/bxvtt:0.29.0 ghcr.io/mmacy/bxvtt:stable &&
   systemctl --user start bxvtt
   ```

4. [Check both versions](#check-which-versions-run) and open your games. Leave hourly updates off until you're ready to upgrade again.

## The update to bxapi 0.28

On bxvtt 0.28.0, bxapi 0.25.1 stores games in `bxapi-layout-5.db`. When Podman pulls the new `stable` image, the container runs `bxapi convert-database` and starts bxapi 0.29.0 on `bxapi-layout-6.db`. The conversion preserves the IDs of games, saves, characters and adventures. It leaves layout 5 in place for [rollback](#go-back-to-bxvtt-0280). bxvtt updates `bxvtt.db` in place.

If you already run bxapi 0.27.0 or 0.28.0, back up both databases as described below. All three versions use layout 6 and save schema 7, so the container uses the same file without conversion.

You don't need to reinstall the units. Older units pass `bxapi.db` to the backup command, and the new image checks the directory for both layouts. If you last played on bxapi 0.24.0, [run bxvtt 0.28.0 once](#the-update-to-bxapi-025) before you update. If you chose your own database name, [prepare the file](#use-the-images-without-podman) before changing `BXAPI_DATABASE`.

### Before the update

1. Between games, stop hourly updates and check which files you have. Allow space for a backup of both databases and the new images. If you need to convert layout 5, allow space for another copy of the bxapi database. The units can also make a backup when they start.

   ```sh
   systemctl --user stop podman-auto-update.timer
   cd ~/.local/share/bxvtt
   ls -lh bxapi/
   du -sh data bxapi
   df -h .
   ```

2. Stop both services and copy both directories, including any SQLite logs. Save the directory name that `echo` prints. Check the copies before you continue. Keep a copy on another machine.

   ```sh
   systemctl --user stop bxvtt bxvtt-bxapi
   backup=$(mktemp -d "$HOME/bxvtt-before-update.XXXXXXXX") &&
   echo "$backup" &&
   cp -a data bxapi "$backup/" &&
   ls -lh "$backup/data" "$backup/bxapi"
   ```

3. The units allow two minutes for startup, including backup and conversion. If your database is large or the disk is slow, give bxapi ten minutes.

   ```sh
   mkdir -p ~/.config/systemd/user/bxvtt-bxapi.service.d
   printf '[Service]\nTimeoutStartSec=600\n' > ~/.config/systemd/user/bxvtt-bxapi.service.d/start.conf
   systemctl --user daemon-reload
   ```

4. If you last played on bxapi 0.24.0, [convert that file](#the-update-to-bxapi-025) before this step. Pull both images and start the services. Wait for both pulls to finish successfully.

   ```sh
   podman pull ghcr.io/mmacy/bxvtt-bxapi:stable &&
   podman pull ghcr.io/mmacy/bxvtt:stable &&
   systemctl --user start bxvtt
   ```

### Check the conversion

1. [Check which versions run](#check-which-versions-run). Both services should be `active`. Check that bxapi reports `0.29.0` and bxvtt reports `"reachable":true`.
2. If you upgraded from layout 5, check the journal and look for `bxapi-layout-6.db` beside `bxapi-layout-5.db`.

   ```sh
   journalctl --user -u bxvtt-bxapi | grep -E 'bxvtt-bxapi-start: |bxapi: '
   ls -lh ~/.local/share/bxvtt/bxapi
   ```

   Look for `bxapi: converted` and the counts of games, saves, characters and adventures. If osrlib refuses a document, bxapi logs its ID and copies it anyway. A game or save it refuses can appear in the list even though you can't open it.

3. Ask everyone to reload every bxvtt page they had open during the update. Open your games and check your saves. If you run separate backups, switch them to `bxapi-layout-6.db`.
4. Resume hourly updates.

   ```sh
   systemctl --user enable --now podman-auto-update.timer
   ```

### If the backup or the conversion fails

The container stops before bxapi can start an empty database. The layout 5 file stays unchanged. During an hourly update Podman tries the previous image again. It updates each container separately, so bxvtt can stop or run a different release than you expect. A manual pull leaves the new images in place.

1. Stop the timer, [check which versions run](#check-which-versions-run) and read the journal.

   ```sh
   systemctl --user stop podman-auto-update.timer
   journalctl --user -u bxvtt-bxapi -u bxvtt
   ```

2. For `the backup failed`, [check the backup error](#when-a-backup-fails). For `the conversion failed`, fix the error immediately above it. Check free space and permissions on the data directory. If systemd reports a timeout during conversion, [raise the timeout](#before-the-update). If the journal reports layout 4 or new play in `bxapi.db`, [run bxvtt 0.28.0 once](#the-update-to-bxapi-025).
3. Stop both services, then repeat step 4 of [Before the update](#before-the-update) and [check the conversion](#check-the-conversion). To resume play on the previous version, [go back to bxvtt 0.28.0](#go-back-to-bxvtt-0280).

### Go back to bxvtt 0.28.0

**You lose everything played on layout 6 and all table changes since the backup.** bxapi 0.25.1 uses the original `bxapi-layout-5.db`. It can't import saves that bxapi 0.29.0 writes.

1. Disable hourly updates and stop both services.

   ```sh
   systemctl --user disable --now podman-auto-update.timer
   systemctl --user stop bxvtt bxvtt-bxapi
   ```

2. Restore the matching bxvtt data from the copy you made before the update. Replace the example directory with yours. Check that `bxapi-layout-5.db` still exists. If it's missing, restore the `bxapi` directory from the same copy before you start either service.

   ```sh
   cd ~/.local/share/bxvtt
   backup="$HOME/bxvtt-before-update.ABC12345"
   ls -lh bxapi/bxapi-layout-5.db "$backup/data/bxvtt.db" &&
   kept=$(mktemp -d "$HOME/bxvtt-after-update.XXXXXXXX") &&
   mv data "$kept/" &&
   cp -a "$backup/data" .
   ```

3. [Start the bxvtt 0.28.0 images](#start-the-bxvtt-0280-images). Leave the timer disabled. Running `deploy/install.sh` would pull the latest images and enable updates again.

To [update again](#before-the-update), leave both bxapi files and `bxapi-layout-6.db.converted-from.json` together. The image compares the games, saves, characters and adventures in layout 5 with that record. If anyone added or changed one, the image renames the previous conversion to a name such as `bxapi-layout-6-until-20261230T031608Z.db` and converts layout 5 again. Otherwise it uses the existing layout 6 file. It can't combine changes from the two files.

If your server began on layout 6, it has no conversion record. When both files exist and the record is missing or damaged, the image uses layout 6 and records the current contents of layout 5 for future comparisons. Later backups omit layout 5 until someone adds or changes something there. To continue the games on layout 5 instead, [restore a backup](#restore-a-backup) with that file and the matching `bxvtt.db`.

### Start the bxvtt 0.28.0 images

With both services stopped, give the two earlier images the local `stable` tags that the units use. Start bxvtt and [check the versions](#check-which-versions-run). Check for bxvtt `0.28.0` and bxapi `0.25.1`.

```sh
podman pull ghcr.io/mmacy/bxvtt:0.28.0 &&
podman pull ghcr.io/mmacy/bxvtt-bxapi:0.25.1 &&
podman tag ghcr.io/mmacy/bxvtt:0.28.0 ghcr.io/mmacy/bxvtt:stable &&
podman tag ghcr.io/mmacy/bxvtt-bxapi:0.25.1 ghcr.io/mmacy/bxvtt-bxapi:stable &&
systemctl --user start bxvtt
```

## The update to bxapi 0.25

bxapi 0.29.0 can't convert `bxapi.db` from bxapi 0.24.0 directly. The container stops if this is your only bxapi database. If you also have `bxapi-layout-5.db`, the container checks `bxapi-layout-5.db.converted-from.json` and stops if anyone played on 0.24.0 after the conversion. Without a readable record, it warns you and continues with the newer layout.

If you last played on bxapi 0.24.0, convert those games before you update.

1. Follow steps 1 through 3 of [Before the update](#before-the-update).
2. If you have a layout 5 file with a missing or damaged record, move that file and its logs out of the directory. Keep `bxapi.db`, its logs and the matching `bxvtt.db` in place.
3. [Start the bxvtt 0.28.0 images](#start-the-bxvtt-0280-images) once. bxapi 0.25.1 converts `bxapi.db` to `bxapi-layout-5.db`. Check that your games open.
4. Stop both services and back up the two directories again. Keep both backups. Resume at step 4 of [Before the update](#before-the-update).

### Go back to bxvtt 0.25.0

If you started with bxapi 0.24.0, use the backup from before either conversion and the [rollback steps for that release](https://github.com/mmacy/bxvtt/blob/v0.28.0/docs/hosting/containers.md#go-back-to-bxvtt-0250).

## Change settings and keys

`~/.config/bxvtt/bxvtt.env` contains the settings for this server, such as `BXVTT_PUBLIC_ORIGINS`. Add [bxvtt server settings](../reference/environment-variables.md) here. Restart bxvtt after a change.

```sh
systemctl --user restart bxvtt
```

Set [bxapi limits](../reference/environment-variables.md#bxapi-settings) in `~/.config/containers/systemd/bxvtt-bxapi.container` under `[Container]`. For example, to raise the shared storage limit to 2 GiB, add this line.

```ini
Environment=BXAPI_MAX_CLIENT_BYTES=2147483648
```

Reload the units and restart both services. If you rerun `install.sh`, it replaces the unit files, so add your settings again.

```sh
systemctl --user daemon-reload
systemctl --user restart bxvtt-bxapi bxvtt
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

Restore both databases from the same backup. A table can lose its party if the IDs in bxvtt refer to a campaign or visit missing from bxapi. [Move the whole service](campaigns.md#move-the-service-to-another-server) to preserve the links.

| Path | Contents |
| --- | --- |
| `~/.local/share/bxvtt/data/bxvtt.db` | bxvtt's database: users, tables, the feed, notes, and map annotations. |
| `~/.local/share/bxvtt/bxapi/bxapi-layout-6.db` | Characters, adventures, campaigns, games and saves on bxapi 0.29.0. |
| `~/.local/share/bxvtt/bxapi/bxapi-layout-5.db` | The database from bxapi 0.25.1. Keep it for [rollback](#go-back-to-bxvtt-0280). |
| `~/.local/share/bxvtt/bxapi/bxapi.db` | The database that bxapi 0.24.0 used, on a server that ran it. See [The update to bxapi 0.25](#the-update-to-bxapi-025). |
| `~/.local/share/bxvtt/backups/` | Copies of both databases, one directory for each copy, named by its UTC time. |

Before either container starts, its unit runs `bxvtt-backup`. It copies `bxvtt.db` and the current bxapi database into `backups/`. Before conversion it copies layout 5. After conversion it copies layout 6. If layout 5 contains new play or the conversion record is missing or unreadable, it copies both layouts. It also copies `bxapi.db` if you played there after conversion, if layout 5 is missing or if it can't read the layout 5 conversion record.

The command skips the copy when the newest one is less than 10 minutes old. It keeps the 20 newest copies and the newest copy from each of the last 30 days. The copy uses SQLite's online backup, so each file is consistent while the other server is running, but the two files can be a few seconds apart.

The copies are on the same disk as the databases. To survive a disk failure, copy `backups/` to another machine on a schedule.

### When a backup fails

When a copy fails, such as on a full disk, the backup removes what it wrote and the container doesn't start. To start the container again:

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

2. Choose a complete copy from `backups/` and the bxapi file that went with `bxvtt.db`. Use `bxapi-layout-6.db` for games on bxapi 0.27.0, 0.28.0 or 0.29.0 and `bxapi-layout-5.db` for games on bxapi 0.25.1. If both files exist, check which bxapi version ran at the time. The bxapi 0.29.0 image converts a layout 5 backup when it starts. For `bxapi.db` from bxapi 0.24.0, [run bxvtt 0.28.0 once](#the-update-to-bxapi-025).
3. Move the current directories aside, including all SQLite logs and conversion records. Replace the timestamp and filename below with yours. Check that both copies succeed.

   ```sh
   cd ~/.local/share/bxvtt
   backup=backups/20261230T031608Z
   kept=$(mktemp -d "$HOME/bxvtt-before-restore.XXXXXXXX") &&
   mv data bxapi "$kept/" &&
   mkdir -m 700 data bxapi &&
   cp "$backup/bxvtt.db" data/ &&
   cp "$backup/bxapi-layout-6.db" bxapi/
   ```

4. Run `systemctl --user start bxvtt` and open your games.

### Move an existing install into containers

1. Stop your existing bxvtt and bxapi.
2. Copy `bxvtt.db` to `~/.local/share/bxvtt/data/`, and bxapi's database to `~/.local/share/bxvtt/bxapi/`. Name it `bxapi-layout-6.db` for bxapi 0.26, 0.27, 0.28 or 0.29, or `bxapi-layout-5.db` for 0.25. For 0.24.0, [convert to layout 5](running-a-server.md#convert-the-database-of-bxapi-0240) before copying.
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

If you set `BXAPI_DATABASE` yourself on bxapi 0.25.1, check the name of the file you use before you upgrade. Changing the setting alone can start an empty database or convert an older copy.

1. Stop both containers and back up both data directories, including the SQLite logs.
2. If your live file is `/data/bxapi-layout-5.db`, leave it and its logs in place. For any other name, including `bxapi.db`, copy the live file to an empty directory as `bxapi-layout-5.db`. Copy any `-wal`, `-shm` and `-journal` files with it. For example, copy `games.db-wal` as `bxapi-layout-5.db-wal`. Mount the new directory at `/data` in the bxapi container.
3. Set `BXAPI_DATABASE=/data/bxapi-layout-6.db` and start both containers. Ask everyone to reload every open bxvtt page. Check that your games open.

## Play over the internet

The container setup serves bxvtt over plain HTTP on your local network. To let players join from the internet, put an HTTPS tunnel such as a [named Cloudflare Tunnel](running-a-server.md#use-a-permanent-address-with-a-named-tunnel) in front of port 8660, and set `BXVTT_PUBLIC_ORIGINS` in `~/.config/bxvtt/bxvtt.env` to the tunnel's `https://` address.

On your local network, leave `BXVTT_TRUSTED_PROXY` unset. bxvtt receives each player's address from Podman and counts its [rate limits](security.md) by it.

With a tunnel, bxvtt uses the visitor address that the tunnel forwards only when both of these are true:

- **bxvtt.env names the tunnel:** Add `BXVTT_TRUSTED_PROXY=cloudflare` to `~/.config/bxvtt/bxvtt.env` for a Cloudflare Tunnel. For the other value, see [Environment variables and limits](../reference/environment-variables.md).
- **The tunnel connects from the loopback address of the bxvtt container's network:** A `cloudflared` container that shares that network does.

A tunnel that runs on the server outside the container reaches bxvtt from the server's address instead, and the setting has no effect. bxvtt then counts every tunnel visitor as one address for its rate limits, so one visitor who mistypes the host key 10 times blocks table creation for everyone for 10 minutes.

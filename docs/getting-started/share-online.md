---
title: Play over the internet
description: Publish your local bxvtt server through a Cloudflare quick tunnel, invite friends or players, and bring them back the next time.
sidebar_position: 2
---

# Play over the internet

`npm run share` publishes your local bxvtt server at a public HTTPS URL using a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/). You do not need a Cloudflare account, a domain name, or port forwarding on your router. `bxapi` stays bound to `127.0.0.1` and is never exposed to the internet.

Before exposing a server publicly, review the protections and limits in [Security and trust model](../hosting/security.md).

## Share your server and invite people

1. Make sure `bxapi` is running (see [Quickstart](quickstart.md#3-start-bxapi)) and that you have built bxvtt with `npm run build`.
2. If `npm start` is running in your bxvtt terminal, press `Ctrl+C` to stop it. `npm run share` launches the bxvtt server process for you.
3. Start the tunnel and server from the `bxvtt` directory:

   ```sh
   npm run share
   ```

   Wait a few seconds for the startup banner:

   ```text
   Starting a tunnel with the cloudflared that npm installed with bxvtt...
   {"level":30,...,"msg":"Server listening at http://127.0.0.1:8660"}
   {"level":30,...,"bxapi":"http://127.0.0.1:8640","api":"0.28.0","engine":"4.1.0","msg":"bxapi is reachable"}

     bxvtt is shared at https://example-words-here.trycloudflare.com
     Host key (needed to create a table, add an adventure file, or start or roll an adventure with no referee): 3f9Xk2LmQ0aVb7TnR4sYw8Hd
     Run your own table at http://127.0.0.1:8660, so your sign-in survives the next session.
     Players open the shared address and paste your invite link into "Open a link". They need no key.
     Press Ctrl+C to stop sharing.
   ```

4. Open [http://127.0.0.1:8660](http://127.0.0.1:8660) in your browser. Always use this address yourself, not the `trycloudflare.com` URL. Your browser ties your sign-in to the exact web address (origin) that you open, and a quick tunnel has a different URL each time you run `npm run share`. At `127.0.0.1`, your games and tables are there every time.
5. Open your game or your table:

   - **To play with no referee:** Select an adventure, select **Play**, and gather the party (see [Play alone or with friends](../playing/play-with-no-referee.md)). To go on with a game you began earlier, select **Continue** on its card.
   - **To referee:** Select your table under **Tables you referee**. If you have none, select **Referee a table**, enter a **Table name**, and select **Create table**.

   The page asks for the **Host key** printed in your terminal when you start a game, create a table, or add an adventure. You enter it once in each browser. Joining by link and going on with the same party need no key. Starting a separate game from a save needs the key.

6. Copy the invite link. In a game, select **Copy link** on the party page, or **Invite friends** in the **Game menu** during play. At a table, select **Copy** under **Invite players** in the lobby.
7. The copied link has your local address, because you opened `http://127.0.0.1:8660`. Replace `http://127.0.0.1:8660` with your `https://*.trycloudflare.com` URL, keep `/join/...` unchanged, and send the result:

   ```text
   Copied:  http://127.0.0.1:8660/join/ABCD1-EFGH2-JKLM3-NPQR4
   Share:   https://example-words-here.trycloudflare.com/join/ABCD1-EFGH2-JKLM3-NPQR4
   ```

8. When you stop playing, press `Ctrl+C` in the terminal to close the tunnel and stop the server.

By default, `npm run share` generates a fresh host key on every run. If you prefer a fixed host key, generate one once, store it privately, and pass that saved value when starting `npm run share`:

```sh
openssl rand -base64 24                         # run once and save the output
BXVTT_HOST_KEY="paste-your-saved-key" npm run share
```

## Bring people back the next time

Each run of `npm run share` has a new `https://*.trycloudflare.com` URL, and a browser doesn't know its person at a new address. Start `bxapi`, run `npm run share`, and open your game or table at [http://127.0.0.1:8660](http://127.0.0.1:8660). Then send everyone the invite link again, with the new URL in it.

People come back in one of three ways, and each one keeps their characters:

- **With a return link:** Nobody has to approve it, and it brings back all of a person's games and tables. The person opens the new URL and pastes the link under **Open a link**, whatever address the link has. Tell people to copy one while they still have their old browser: they select their name at the top right, and then **Return link** (see [Play from another browser](../playing/getting-started.md#play-from-another-browser)).
- **Through a friend, in a game with no referee:** The person opens the invite link and selects **I'm already in** and their name. A friend who is playing lets them in (see [Join a friend's game](../playing/play-with-no-referee.md#join-a-friends-game)).
- **Through the referee, at a table:** The person opens the invite link, selects their name under **I've played here before**, and keeps the page open. A banner in your lobby or on your play screen reads **Someone asked to rejoin as** followed by the name. Ask the person by voice or chat whether the request is theirs, and select **Approve**.

A person whom a referee or a friend lets back in should not enter a new name on the home page first, because that makes a second profile. After a referee approves, the browser gets a new sign-in, and every other browser where the person was signed in is signed out.

If you want a permanent URL, configure a named Cloudflare tunnel on your own domain as described in [Run and maintain a server](../hosting/running-a-server.md#use-a-permanent-address-with-a-named-tunnel).

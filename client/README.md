# Jugaady

Run every command from the top folder of the repository.

## Run it

You need [Node](https://nodejs.org) and [Rust](https://rustup.rs). Once:

```
rustup target add wasm32-unknown-unknown
npm --prefix client install
```

Then:

```
npm run dev
```

- Host panel: http://localhost:3000/host (passcode `party`)
- TV: click **Open TV window** in the host panel
- Phones: scan the QR code on the TV, or open http://localhost:3000

The first start takes a couple of minutes while the server compiles. The game is saved in
`server/.wrangler`, so it is still there after a restart. To start clean, click
**New game** and then **Remove everyone**.

Once nobody has been connected for 2 hours, the game ends and everything is deleted:
players, scores, settings and the clues you loaded. An open host panel or TV window
counts as connected while its computer is awake.

To choose your own passcode:

```
HOST_SECRET=pick-something npm run dev
```

## Use it from other devices on your Wi-Fi

Open the same pages at your computer's network address instead of `localhost`. To
find it on a Mac:

```
ipconfig getifaddr en0
```

The QR code uses whichever address the TV window was opened with.

## Load your own clues

In the lobby, use **Load clues from a file** on the host panel. Copy
`server/game/sample-board.json` for the format, and keep the real one out of the
repository. Put any audio or video in `client/public/media`.

Each category's `instructions` go on its slide in the intro, which plays when you click
**Start game**. Move through it with the arrow keys on the host panel, or click
**Skip intro**. The other slides are in `server/game/src/intro.rs`. To play music under
the intro, add a file at the top of the clue file:

```
"introMusic": "/media/intro-music.m4a"
```

Then turn on **Intro music** in the lobby. It is off by default.

The TV downloads every clip while it is in the lobby, and shows how many are left.

A clue can also have a poll, with 2 to 6 options:

```
"poll": { "question": "Should that answer count?", "options": ["Yes", "No"] }
```

After a correct answer, **Open poll** on the host panel puts it on every phone, in
place of the buzzer. The results show on the host panel and the TV when you close it.
Polls never change the scores.

## Test it

```
npm test
```

After changing `server/game/src/protocol.rs`, run `npm run types`.

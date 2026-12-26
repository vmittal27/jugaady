# Juggardy client

## Run it

```
npm install
npm run dev
```

- Host panel: http://localhost:3000/host (passcode `party`)
- TV: click **Open TV window** in the host panel
- Phones: scan the QR code on the TV, or open http://localhost:3000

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

## Build it

```
npm run build
```

This writes the static site to `out/`. It connects to a game server at `/ws` on the
same address.

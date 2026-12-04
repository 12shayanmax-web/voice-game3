# Voice Game 3.0

A standalone Persian group voice-room application built with Node.js, Express, Socket.IO and browser WebRTC.

- No LiveKit.
- No separate desktop/mobile application.
- Mesh WebRTC voice for small groups (server-enforced maximum: 5 members).
- Group chat and leader-controlled shared MP3 playback.
- Automatic Socket.IO reconnect and WebRTC ICE restart attempts.
- Server-issued upload token for leader-only music uploads.

## Deploy on Render

Use a Render **Web Service** connected to this repository.

- Build command: `npm install`
- Start command: `npm start`
- Node.js: 18 or newer (Node 20+ recommended)

Render deploys the app when the connected Git branch receives a new commit.

## Voice connection

The server provides public STUN servers by default. STUN helps peers discover direct network paths, but it does not relay media. Some mobile networks, strict NATs, school/work Wi-Fi networks, and firewalls require TURN. If direct ICE connectivity cannot be established, the call may fail even while the website and chat work.

If a TURN service is available, set `ICE_SERVERS_JSON` in the hosting environment. Keep TURN credentials server-side; never put credentials in `public/app.js` or commit them to GitHub.

Example format (replace placeholders with credentials supplied by your TURN provider):

```json
[
  {
    "urls": [
      "turn:YOUR_TURN_HOST:3478?transport=udp",
      "turn:YOUR_TURN_HOST:3478?transport=tcp"
    ],
    "username": "YOUR_TURN_USERNAME",
    "credential": "YOUR_TURN_PASSWORD"
  }
]
```

## Audio behavior

- Requests mono 48 kHz audio and a low-latency target where supported.
- Keeps echo cancellation, noise suppression, and automatic gain control enabled for typical speaker/microphone use.
- Uses Opus through browser WebRTC negotiation and sets a moderate 48 kbps maximum per outgoing audio encoding where supported.
- Uses one peer connection per other room member. With five people, each participant sends audio to four peers. Network quality and device performance still affect results.
- Attempts ICE restart after temporary network failures. This cannot overcome every NAT/firewall restriction without TURN.

Browser audio constraints are hints; browsers and devices may ignore unsupported or unavailable settings.

## Rooms, chat, and music

- Maximum 5 participants per room, enforced by the server.
- Chat message length is limited and rapid message spam is rate-limited.
- MP3 upload maximum is 20 MB.
- Only the current room leader can upload or control music.
- Music uploads are stored in `./uploads`.

## Important hosting limitations

Render Free web services can spin down after 15 minutes without inbound traffic and use an ephemeral filesystem. Uploaded music can disappear after restarts, redeploys, or spin-down. Rooms are stored in server memory and are not persistent. This project is intended for small private groups and testing, not as a guaranteed always-on production voice service.

## Local run (optional)

1. Install Node.js 18 or newer.
2. Run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000`.

Microphone access from other devices requires HTTPS.


## UI and suggestions

- Refreshed responsive Persian interface for desktop and mobile.
- Feedback form posts suggestions to `/api/suggestions`.
- Submitted suggestions are printed in the Render service logs with the marker `[VOICE_GAME_SUGGESTION]`.
- The endpoint accepts 5-600 characters and rate-limits each IP to four suggestions per hour.

## Microphone processing

The app requests browser-native echo cancellation and noise suppression, while asking the browser not to apply automatic gain control. This is a conservative balance intended to reduce steady background noise and echo without adding a custom noise gate that could cut off the beginning or end of words. Browser/device support varies, and these are requested constraints rather than guaranteed hardware settings. For best results, use a headset and avoid placing the microphone directly in front of speakers.

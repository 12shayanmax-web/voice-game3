# Virtual Classroom — isolated feature branch

This branch is dedicated to the school's live virtual classroom concept. It is intentionally isolated from the existing Voice Game 3 application.

## Preview
Open `/virtual-classroom/` after serving the repository's `public` directory, or open `public/virtual-classroom/index.html` directly in a browser.

## Product decisions
- Lightweight, constrained classroom scene; no free-roaming 3D world.
- First-person feeling is represented by a fixed classroom viewpoint, not a heavy 3D engine.
- Teacher controls the shared classroom presentation mode (class / teaching focus / board-only).
- Students cannot freely move around the room or override a teacher-locked presentation view.
- Teacher moderation controls: mute all, grant/revoke speaking permission, grant presentation permission, remove a participant, end class.
- Important teacher actions use clear confirmation/feedback animations.
- Responsive layout for phones, tablets, and desktops; compact controls.
- Board zoom/focus is a first-class view.

## Current prototype limitations
This is an interactive front-end mockup only. It does not yet provide real multi-user synchronization, authentication/roles, WebRTC audio/video, persistent chat, a real collaborative whiteboard, or server-enforced moderation. Those require a backend and must be implemented with teacher permissions enforced server-side (never only in the browser).

## Isolation guarantee
Only files under `public/virtual-classroom/` and this README are added for this feature. Existing Voice Game 3 files and other branches are not modified.

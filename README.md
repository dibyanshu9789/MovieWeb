# PhuleraStream (MovieWeb)

A modern, zero-dependency **Node.js + HTML + CSS** 4K series preview & streaming studio built for **Panchayat Season 5** (all 8 episodes linked from `C:\Users\dibya\OneDrive\Desktop\Panchayat`).

## Features
- **Pure-Node Matroska (EBML/MKV) Header Parser** (`lib/mkvParser.js`): Reads real runtimes, 3840×2160 HEVC video tracks, E-AC-3 5.1 audio tracks, and English/Hindi subtitle tracks directly from the 4K `.mkv` files.
- **HTTP Range Streaming (`206 Partial Content`)** (`server.js`): Instant seeking across 32.27 GB of 4K video with switchable MIME headers (`video/webm`, `video/x-matroska`, `video/mp4`) + direct MKV downloads + `.m3u` playlist export for VLC / MPV / PotPlayer.
- **Cinema Theater Player**: Custom HUD controls, keyboard shortcuts (`Space`, `J`/`L`, `←`/`→`, `M`, `F`, `P`, `N`, `C`), picture filters (Brightness, Contrast, Saturation, Warmth), external `.srt`/`.vtt` subtitle loader, Picture-in-Picture, ambient lights-off mode, auto next-episode countdown, and interactive Preview Trailer Reel.
- **Persistence & Discovery**: Continue Watching progress bars, My List watchlist, Scene Timestamp Bookmarks, Community Reviews & Star Ratings, `Ctrl+K` Command Palette, Grid/List/Storyboard views, and 3 switchable themes.
- **Real-Time Watch Party (SSE)** (`lib/watchParty.js`): Sync playback, chat, and floating emoji reactions across browser tabs or LAN devices.

## Run Locally
```bash
cd c:\Users\dibya\OneDrive\Desktop\important\Website\MovieWeb
node server.js
```
Then open **http://localhost:3000** in your browser.

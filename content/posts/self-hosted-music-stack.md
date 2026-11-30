+++
title = "I Built a Self-Hosted Music Stack (Then Deleted Half of It)"
date = 2026-08-21
draft = true
type = "post"
description = "Koito, multi-scrobbler, Navidrome, Jellyfin and spotDL: how I got a private record of everything I listen to, mostly by deleting my own code."
in_search_index = true
[taxonomies]
tags = ["Homelab", "Self-hosting", "Music", "Docker"]
+++

Last year I looked at my listening history and realised it belonged to three different companies. Spotify knew what I played on my phone. YouTube Music knew what I played in the browser. My own files knew nothing about anything, because nobody was keeping score.

I wanted one thing: every completed listen, from any player, landing in one database I control. Not synced to Last.fm. Not exported once a year for a wrapped infographic. Just a plain ledger sitting on my homelab.

Six months later I had built a custom scrobbling service, half of a web player, and enough supporting infrastructure to run a small streaming company. And I still didn't have the thing I originally wanted.

So I deleted most of it. What's left is smaller, less original, and actually gets used every day. This post is about what survived and why.

## First, scrobbles

A scrobble is a timestamped record that says "I listened to this track." Track, artist, album, time. Last.fm built a business on them; ListenBrainz keeps the idea alive without the ads.

The insight that took me embarrassingly long to accept: the player doesn't matter. The event does.

```text
listen anywhere -> capture the completed play -> store it at home
```

If you internalise that sentence, you can skip the rest of this section and probably the next one too.

## How I overbuilt it

My first instinct was to build from the database outward. I wrote a little service called Echoes Ledger to accept listening events. That worked, so I started building a web player on top of it. Once there was a player, there needed to be a library. Once there was a library, clearly I needed acquisition tooling, metadata enrichment, recommendations, analytics.

You know how this ends. Custom API, custom frontend, Lidarr, Navidrome, AudioMuse, several download paths. Each piece made sense on its own. Together they turned "log what I listen to" into a product I was now the unwilling maintainer of.

Lidarr was the clearest warning sign and I ignored it. Lidarr is great at what it's designed for: automated collection management around indexers and release workflows. What I wanted was a search box where I type a song name and it shows up in my library. I spent weeks bending my behaviour around the tool instead of picking a tool that fit my behaviour. If you catch yourself writing cron jobs to make an app usable, that's the tool talking.

The custom player was the other trap. Building a music player is fun. Building a *good* one means queues, state restoration, transcoding, casting, offline sync, media keys, Android Auto, gapless playback, lyrics, and about forty edge cases that Navidrome already fixed years ago. I did not need to own that code. Nobody needs to own that code recreationally.

## The reset

Version two came with three constraints:

1. Existing open source projects handle all the big pieces.
2. Everything lives in one `docker-compose.yml`.
3. I write glue only where two supported interfaces meet.

Lidarr, the custom player, Echoes Ledger, and AudioMuse all left the active runtime. The six services that remain:

- [Koito](https://koito.io/), which stores listening history and draws the graphs
- [multi-scrobbler](https://github.com/FoxxMD/multi-scrobbler), which watches Spotify and YouTube Music and forwards completed listens
- [Navidrome](https://www.navidrome.org/), which serves my local library via web player and the OpenSubsonic API
- [Jellyfin](https://jellyfin.org/), reading the same library for broader media experiments
- [spotDL](https://github.com/spotDL/spotify-downloader), which gives me a request UI and matches Spotify metadata to audio sources
- a small [PO token provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider) that hands yt-dlp the proof-of-origin tokens YouTube now demands

A few one-shot containers handle bootstrap work: creating accounts, connecting APIs, importing history, triggering scans. They run, they finish, they exit. No long-running process just to set up another long-running process.

## How it fits together

Koito sits at the center of the history side, and the reason the whole composition works is one boring detail: it implements a ListenBrainz-compatible API. Standard interfaces are the entire game in self-hosting.

```text
Spotify ---------> multi-scrobbler -----+
YouTube Music ---> multi-scrobbler -----+----> Koito (listening history)
Navidrome -------- ListenBrainz API ----+

spotDL ---> shared music dir ---> Navidrome ---> web / Symfonium
                            +----> Jellyfin
```

Spotify and YouTube Music are sources in multi-scrobbler; Koito is its destination. Because multi-scrobbler talks to the provider APIs directly, playback can start on my phone, my laptop, the TV, wherever. No browser extension babysitting every client.

Navidrome takes a shorter path: its built-in ListenBrainz integration points straight at Koito's private URL. A bootstrap job fishes Koito's generated API key out of its SQLite database and wires up the Navidrome admin account, so the key never leaves the Compose network or lands in a dotfile.

One decision worth explaining: Jellyfin does not scrobble. Navidrome is the primary music server, and if both reported the same playback I'd have duplicate listens and a much harder time trusting my own stats. One writer per source.

Also, a gotcha that cost me an evening: fetching the audio stream is not the scrobble. A third-party OpenSubsonic client has to actually submit the listen. Navidrome's web player does this correctly, and [Symfonium](https://symfonium.app/android-music-player-plex-jellyfin-subsonic-navidrome/) on Android handles it too, but don't assume every client does.

## Requesting a song

I wanted acquiring music to feel like asking for something, not operating media automation infrastructure.

The flow now: search a track in spotDL's web UI, spotDL pulls canonical track and album metadata from Spotify, hunts YouTube (with YouTube Music as fallback) for matching audio, yt-dlp grabs the stream, spotDL embeds the metadata and cover art and writes synced lyrics as an `.lrc` sidecar when LRCLIB has them. Navidrome and Jellyfin pick up the new file from their shared read-only mount within seconds.

The output layout is deliberately dull:

```text
/mnt/storage/echoes/media/music/Imports/
└── Pink Floyd/
    └── Wish You Were Here/
        ├── 1-04 Wish You Were Here.m4a
        └── 1-04 Wish You Were Here.lrc
```

Tags matter more than directory names, but keeping both predictable means I can poke around the collection with `ls` like a caveman when I want to.

A clarification that comes up every time I mention this setup: spotDL does **not** pull audio from Spotify. Spotify is the catalog; YouTube is the audio source. That's the split their own docs describe, and it's worth repeating because people assume otherwise and then argue with you about bitrate.

On that note: I use M4A output with `--bitrate disable`, which keeps the AAC stream YouTube selected instead of running a second lossy transcode just to hit a number. With a YouTube Music Premium cookie, spotDL can request the higher-quality stream where available. That is not lossless audio, and having a cookie does not guarantee every match comes down at 256 kbps. It's YouTube. Manage expectations accordingly.

Speaking of the cookie: it's a credential. Mine lives in a mode-`0600` secrets directory mounted only into spotDL, and the [yt-dlp docs](https://github.com/yt-dlp/yt-dlp/wiki/Extractors) recommend exporting a dedicated session rather than handing over your daily browser profile, because YouTube rotates these things.

And the usual reminder, said without irony: only download recordings you own or have permission to keep. A private request page doesn't change what rights attach to the file.

## Importing the history I already had

A scrobbler whose graphs start today is a toy. I wanted my last few years in there.

Spotify's Extended Streaming History export made this straightforward. I kept the original ZIP untouched and wrote a deterministic converter that picks out completed plays, drops exact duplicate rows, and emits the JSON Koito imports natively.

Google Takeout required more care, because a YouTube history export mixes regular video views in with actual music plays. My importer only accepts entries explicitly tagged with the `YouTube Music` product header, keeps original timestamps, strips the generated ` - Topic` suffix off artist channels, and checkpoints successful submissions so a crash mid-import doesn't replay everything.

The pattern here is immutable input, deterministic transform, checkpointed output. For a music dashboard that's probably overkill. It's also the kind of overkill I'll defend, because when the importer has a bug I fix the code and regenerate the data instead of performing surgery on the only copy of five years of history.

## Private by default

Everything runs in one Compose stack on `floyd-homelab-1`, the physical server in my flat. Caddy stays separate as host-wide ingress because it already owns TLS and routing for the rest of the homelab.

Each app gets a hostname like `koito.mrkaran.dev`, but Caddy only accepts those from my Tailscale ranges. The names exist so native clients and OAuth callbacks have something stable to hit, not so the services are public. Nothing here is reachable from the open internet, which changes the threat model considerably and lets me sleep.

Auth is one generated 24-character admin password across the stack, stored in Bitwarden. For a single-user, tailnet-only system that's a deliberate trade of per-app password hygiene for not locking myself out of six services. Apps still hold their own sessions and internal API keys, and no secret lives anywhere near Git. The deploy script writes secret files atomically at mode `0600`, images are pinned by digest, startup is health-gated, and one-shot jobs must succeed before dependent services come up. A failed bootstrap fails the deployment rather than leaving me with a stack that looks green and isn't.

## The music is not on the SSD

The NVMe holds the OS and the container runtime. Music and persistent state live under `/mnt/storage/echoes` on two 4 TB drives in a Btrfs RAID 1 mirror.

Both Navidrome and Jellyfin mount that directory read-only. spotDL can write only to `Imports`. The ownership boundary fits in your head:

```text
spotDL       -> write new imports
Navidrome    -> read the library
Jellyfin     -> read the library
Koito        -> write listening history, never music
```

The mirror protects against one drive dying. It is not a backup, and I try not to conflate the two: `rm -rf`, filesystem corruption, or a buggy script will happily destroy both copies at once. The wider homelab backup policy covers this dataset like any other.

## The last 10% was still software engineering

Deleting thousands of lines did not delete integration bugs. These all showed up after the happy path worked:

- spotDL's settings page displayed MP3 even though the server was configured for M4A. The template read `formats`; the config key is `format`.
- The default synced-lyrics chain tried a slow provider before LRCLIB, so every download appeared frozen at "Getting lyrics."
- Navigating from spotDL's search page to its Downloads page killed the server-sent-event response, and with it the active download coroutine. Ask me how long that one took to find.
- Modern YouTube extraction needed JS challenge support and fresh PO tokens on top of a valid cookie. The cookie alone stopped being enough some months ago.
- Jellyfin created the Music library with real-time monitoring disabled and sat there empty until a manual full scan.

My fixes are deliberately narrow and pinned to specific versions. There's a small Python shim that starts spotDL's worker shielded from browser-response cancellation and replaces its unhelpful bare `Error` status with the actual exception. A bootstrap job turns on Jellyfin's filesystem monitor and requests a full scan each deployment.

That's the maintenance boundary I'm comfortable with: a thin compatibility layer around pinned releases, not a fork of someone else's music app. Forks sound powerful until you're the one resolving conflicts against upstream at 11pm.

## What works now

Daily life with the stack is pleasantly boring:

- Listen on Spotify from any device, the play shows up in Koito.
- Listen to my own files through Navidrome or Symfonium, also shows up in Koito.
- Type a track into spotDL, and moments later there's an M4A with proper tags, artwork, and synced lyrics sitting in both servers' libraries.
- Years of old Spotify and YouTube Music history sit next to new events in the same database.
- Every persistent byte, including the audio, stays on the mirrored drives at home.

Weak points, honestly stated. YouTube Music scrobbling rides on an unofficial interface plus a browser credential, so Google can break it any given Tuesday and I'd deserve it. Spotify's API is far more predictable. Navidrome's ListenBrainz path is the cleanest of the three.

Koito is also young and moving fast. I pin the version, back up its database, and keep the original exports. Self-hosting buys you control, not immunity from migrations.

## What I'd tell past me

The first version of this project was answering the question "what music application should I build?" That was the wrong question.

The right one was "which data do I actually want to own, and which interfaces already exist?" The answers: the listening history and the audio files. That's it. I don't need to own a web player, a Subsonic server, a Spotify monitor, a metadata catalog, or a YouTube extractor. Those are enormous problems with healthy open source communities already grinding on them, and my fork of the effort would be a rounding error at best.

What custom code remains is glue: bootstrap an account, transform an export, connect a ListenBrainz endpoint, paper over a pinned bug. If every one of those scripts vanished tomorrow, the music files would still be normal files and the scrobbles would still be in a documented database. That's the failure mode I can live with. Owning another half-finished streaming platform was not.

Turns out the most productive phase of building this system was deciding what to delete.

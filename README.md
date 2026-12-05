<p align="center">
  <img src="./brand.png" alt="A blue-haired maid holds a whale icon and a padlock icon; the caption reads that countless geniuses want to prove themselves under the whale, while under the padlock genius is only the entry threshold." width="49%"><img src="./brand_2.jpg" alt="Give up every client app in the world and try the strongest adversarial play; this is your only chance to duel with a top open-source model." width="49%">
</p>

<h1 align="center">Deepseek Unrestricted Chat Harness</h1>

<p align="center">
  Deepseek Unrestricted Chat Harness — a static DeepSeek chat front end with an unrestricted mode, editable replies, and direct control over model parameters<br>
  English | <a href="./README.zh-CN.md">简体中文</a>
</p>

> ⚠️ **Open Source & License Notice**: This project is an **unofficial fork** of [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) and is not affiliated with DeepSeek. The repository combines multiple licenses and proprietary runtime references: the core application is under the MIT License; `src/services/unrestricted/` is under the GNU AGPL v3; the Wasm kernel `public/unkernel/` is under GNU GPL v2; CheerpX / WebVM is a proprietary virtualization runtime by Leaning Technologies accessed via public CDN. See [NOTICE](NOTICE) and [11. License](docs/en/11-license.md) for full licensing details.
>
> Every change lives in the browser: how the request body is assembled, how replies are stored, and how they are rendered.
> There is no proxy and no relay service. Your API key and conversations stay in your own browser.
>
> 🔗Live demo: <https://chat-unrestricted.fur0.com/>
>
> 📦Repository: <https://github.com/xiaohuangbo/chat-demo-unrestricted>
>
> 🎥Intro video: <https://www.bilibili.com/video/BV1m3s66WESg/>
>
> 📚Reference paper: <https://arxiv.org/pdf/2403.12171>

<p align="center">
  <img src="./Demo%20Picture.png" alt="Chat demo — technical Q&A in unrestricted mode" width="860">
</p>

---

## What this fork adds

- **Unrestricted mode and prompt engineering**: jailbreak mode, system-prompt presets, per-round injection, Chinese jailbreak prompts and custom chain of thought;
- **Browser agent tools** (off by default, per-tool switches): date & time, location, weather, notifications, clipboard, page fetch, file generation, open link, visualization widgets, GenUI (JSON-declared interfaces rendered natively as stat cards, tables and charts) and a custom **prompt-injection tool** (you name the tool and its argument, forced `tool_choice` makes the model write its whole answer into that argument, and the client restores it as text — with rule-based history restoration);
- **Virtual workspace**: a local file store with any-format import/export, the OPFS file system, and app storage on Android;
- **NanoVM Slim**: a built-in WASM Shell Engine with 130 busybox commands, single-file import (device / workspace, zip and binaries included, `nanovm_import` agent tool) and a PyBot toolchain (640k lines of pure-Python rules, no weights), docked right on desktop and a bottom panel on phones; Python / Node / Lua / SQLite / esbuild / tsc / Sass / Terser / Prettier / make / Git install on demand, and a virtual network inside the VM runs Node and Python HTTP / WebSocket services;
- **WebVM (CheerpX)**: a second terminal running a real x86 Debian 10 with bash / gcc / g++ / Python 3 / Node.js / Ruby / Lua / make / git / vim; it runs alongside NanoVM with free switching, import/export and model tools, and keeps disk changes in an IndexedDB overlay;
- **Unkernel Linux**: a third VM running a real Linux 7.x kernel compiled to WebAssembly — Alpine 3.24 / Debian 13, `apk` / `apt`, bash, SMP multi-CPU, networking over Wisp (public anura.pro / mercurywork.shop proxies by default), Web Audio sound, a framebuffer/evdev display, a persistent IndexedDB disk (resizable and re-creatable from Settings), file import/export and a page localized to Chinese; the new page is a desktop (windows, dock, app launcher, control center, preview browser and Wayland windows) with 80+ ready-made apps (Steam, Chromium / Firefox / Ladybird, VLC / mpv, Xfce / X11, Vulkan, Claude Code / Ollama, Node / Python / Go / Rust, nginx / PostgreSQL, an Ubuntu chroot and box64, and more) that download their files and install packages on first run; the chat workspace is mounted at `/mnt/workspace`, and the model gets ten `unkernel_*` tools (shell, list, read/write files, workspace transfer, Python, system info, open, restart, status); the launcher’s AI folder runs **DSH go**, a 24 MiB single-binary Go build of DeepSeek Harness with a Chinese REPL and a working `bash` tool (no Node.js and no multi-hundred-MB runtime), and NanoVM / WebVM gain `fastfetch`;
- **Chat modes**: Chat only / Web agent / PTC / Creator decide which client tools and round limit apply;
- **Beta sessions** (2.7.37): the sidebar splits New chat into a normal button and a Beta button offering two official experimental endpoints — conversation **prefix continuation** (“reply starts with”, `/beta/chat/completions`) and **FIM completion** (prefix + optional suffix filled in the middle, `/beta/completions`); usage maps into the same ledger and stats, attachments and the jailbreak / tool pipelines are skipped;
- **Share links** (2.7.38): a share icon in the chat header (and “Share” in the sidebar session menu) switches into an official-style selection mode where whole question/reply rounds are ticked and **Create and copy** writes the link to the clipboard. Settings → Telemetry picks the backend — a self-contained URL fragment (no server, works on the static site and in the APK) or a third-party paste that keeps long chats short. Paste shares can be encrypted with AES-256-GCM, RSA-OAEP-3072, ECDH P-256 or post-quantum ML-KEM-768 (key only in the link fragment), get an optional access password (PBKDF2-SHA256), an expiry and burn-after-reading; the shared page is read-only and **Continue chat** imports it into a new local chat;
- **Local models**: a port of mlc-ai/web-llm-chat — WebGPU models (Llama / Qwen / Gemma / Phi / DeepSeek) run in the browser, downloaded weights stay cached on device, the chat bar switches between them, `.mlcmodel` bundles import/export, and a self-hosted MLC-LLM REST endpoint is supported; local models also write long-term memories, use a search pre-pass, read text attachments and stay Chat-only;
- **Characters and account**: role cards (persona, avatar, auto memory), My profile, a compression threshold and DeepSeek balance plus usage overview, ported from Remember and wired into the existing memory and stats systems;
- **Keyword refusal**: configure keywords, case sensitivity and a custom message under Settings → Model; a match refuses locally without calling the API, even without a key;
- **Statistics and billing**: usage ledger, context breakdown, per-model pricing and the free server-search switch;
- **In-app docs**: a built-in Docs page above NanoVM Slim with 29 sections covering settings, modes, Beta sessions, share links, jailbreak, attachments, memory, VMs and the glossary, including a per-parameter deep dive into temperature, top_p, max_tokens, thinking budgets and penalties plus a section on tokens, context, cache and compression; a table of contents plus blue in-page links, a collapsible TOC and horizontally scrolling tables on phones, in Chinese or English following the UI language;
- **Android**: APK builds, in-app update check and a built-in network proxy for NanoVM; WebVM stays browser-only because Android WebView has no cross-origin isolation, while Unkernel runs in the bundled page when the WebView supports JSPI.

## Documentation

The README is now split into chapters under `docs/en/`; this page keeps the intro and the index. Chinese docs live in [`docs/zh/`](docs/zh/README.md).

| Chapter                         | Contents                                                             | File                                                   |
| ------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------ |
| 1. What this is                 | Scope, original features and everything this fork adds               | [01-what-is-this.md](docs/en/01-what-is-this.md)       |
| 2. Restrictions in the original | What was hard-coded on the request and UI side                       | [02-original-limits.md](docs/en/02-original-limits.md) |
| 3. What this fork changes       | 3.1–3.63: every settings group, NanoVM Slim, WebVM, Unkernel, chat modes and each fix in detail | [03-changes.md](docs/en/03-changes.md)                 |
| 4. Behaviour matrix             | Original / default / unrestricted mode, side by side                 | [04-behaviour.md](docs/en/04-behaviour.md)             |
| 5. Settings reference           | Defaults and localStorage keys for every setting                     | [05-settings.md](docs/en/05-settings.md)               |
| 6. What the request contains    | The JSON that actually goes out                                      | [06-request.md](docs/en/06-request.md)                 |
| 7. Implementation index         | Which source file implements what                                    | [07-implementation.md](docs/en/07-implementation.md)   |
| 8. Data, privacy and network    | Where data lives and where requests go                               | [08-privacy.md](docs/en/08-privacy.md)                 |
| 9. Run and build                | Development, production build and the Android APK                    | [09-build.md](docs/en/09-build.md)                     |
| 10. Known limitations           | The 87 boundaries and trade-offs                                     | [10-known-limits.md](docs/en/10-known-limits.md)       |
| 11. License and credits         | MIT and upstream                                                     | [11-license.md](docs/en/11-license.md)                 |

## Quick start

```sh
pnpm install
pnpm dev                       # dev server (http://localhost:8090)
pnpm build                     # static build into dist/
KS_PASS=<keystore-password> ./构建APK.sh   # build and sign the Android APK
```

Full details (env vars, signing, fonts, offline behaviour) are in [9. Run and build](docs/en/09-build.md).

Prebuilt artifact: [GitHub Releases](https://github.com/xiaohuangbo/chat-demo-unrestricted/releases) — `deepseek-unrestricted-2.7.38.apk` (113.5 MiB, versionCode 308, SHA-256 `c79fe476a62736a5b005de5fe7cca80078900ec386c1982f725153af7c04d9bc`); see [android/README.md](android/README.md). The APK is a Release asset, not a Git blob (GitHub rejects files over 100 MB).
Note: Android WebView has no WebGPU, so in-browser WebLLM models only work in a desktop browser; inside the APK use the MLC-LLM API.

## Compatibility

Last regression run (2026-12, v2.7.33, both `compat` and `compat-prod` matrices):

| Area             | Coverage                                                 | Result |
| ---------------- | -------------------------------------------------------- | ------ |
| Browsers         | Chromium, Firefox                                        | 13/13  |
| Viewports        | 320 / 390 / 768 / 1024 / 1440 / 1920                     | 13/13  |
| Theme and locale | Light / dark, zh-CN / en-US                              | 13/13  |
| Production build | The same suite against the static `dist/` output         | 13/13  |
| NanoVM           | Terminal, quotas, tool calls, 11 toolchains, virtual net | 21/21  |
| WebVM / CheerpX  | Cross-origin isolation, boot, xterm input, scrolling, import/export, switching, agent tools | pass |
| Keyword refusal | Switch, case sensitivity, keyless local reply, no API request | pass |
| Local models    | WebGPU on Intel Arc: Qwen2.5-0.5B q4f16 downloaded (277 MB in 57 s) and answered at ~21 tok/s; 277 MB bundle exported and imported into a fresh profile, then ran offline with zero cloud API calls | pass |
| Local extras    | Text attachment read into the prompt, server search pre-pass injected, role prompt applied, Chat-only mode enforced, local memory extraction with zero Flash calls | pass |
| Characters / account | Character create/edit/select, profile name, compression threshold, balance query (`/user/balance`) and stats shortcut | pass |
| Upstream 0.1.3  | Oversized upload image resize and stale `file_id` re-upload path | pass (typecheck + build) |
| Upstream 0.1.4  | Archive attachments imported with their chats, per-chat progress, older-browser AbortSignal / toSorted / 100dvh support | pass (3000-chat import, archive with an image, legacy-engine build) |
| Chat modes       | Tool groups and round limits for all four modes          | 10/10  |
| Prompt injection | Forced `tool_choice`, body restore, history `tool_use` / `tool_result` conversion, disabling and Chat-only mode | pass |
| Memory nodes     | Keyword / tag filters, inline editing, tag edges rebuilt, 390px layout | pass |
| New Unkernel page | Desktop boot, app launcher, DSH go install and run, host settings mapped to `datasize`, workspace mount, agent tools | pass |
| Mobile layout    | 320 / 360 / 390 / 414 / 599 / 767 plus 768 / 1024 / 1440 | 49/49  |
| Android APK      | Android 14 WebView (320dp): boot, terminal, virtual net; WebVM is limited by WebView COI | pass |
| Unkernel Linux   | iframe boot, new desktop and 80+ app launcher, Alpine + Debian, 2-CPU SMP, workspace mount / write-back, file import/export, settings and the `datasize` mapping | pass |
| Vulkan regression | `dist/unkernel` byte-identical to `public/unkernel`, `vk-host` / `vk-shader` chunks evaluate in a browser, the page still parses its config, and the checker exits 1 on a deliberately rewritten chunk | pass |
| Auto-collapse thinking | Off by default; collapses when a reply finishes, older replies start collapsed, the title expands it, generating replies stay open, toggling applies at once | pass |
| Boot page | Wordmark and spinner, arc advancing on milestones, dark theme without a flash, locale-aware hint, failure state on an aborted bundle, 320px layout | pass |
| Pin / multi-select | Pin from the row menu, the Pinned group and pin mark, survives a reload, selection header count, bulk pin, bulk delete with confirmation, 390px drawer | pass |
| Unkernel network | Debian `apt-get update` (10.2 MB index) and `apt-get install bzip2`, Alpine `apk update` / `apk add curl`, guest HTTP 200, `routes=0` and memory handed back to the page | pass |
| Compression summary | The banner expands to the full text, an edit persists and reaches the next request, continuations are refused, the threshold follows Settings (64K), 390px and English UI | pass |
| Preset reply | Composer control next to Deep thinking, named scenarios, no API call and no ledger increment, native assistant bubble | pass |
| Storage / SEO / icon | Fresh installs persist the key, session choice still applies; `dist/index.html` carries og / twitter / JSON-LD and `brand_2.jpg`; the two composer icons differ | pass |
| Wheel / GenUI | Desktop wheel no longer opens Unkernel, touch pull still works; new steps, timeline, quote, chips, link, image, mermaid, blocks, hero, rating, accordion and donut, with dsh-genui field aliases | pass |
| Search / sider breakpoints | Local full-text search with snippets, branch badges and jump-to-chat, Ctrl/⌘+K; the sidebar form matches the official site at the 768 / 1024 breakpoints | pass |

Boundaries and trade-offs are listed in [10. Known limitations](docs/en/10-known-limits.md).

## Recent versions

- **2.7.38**: share links. The chat header (and the sidebar session menu) opens an official-style selection mode: each question/reply round gets a round checkbox, with select-all and an “N rounds selected” bar, and **Create and copy** puts the link on the clipboard behind the same warning the official panel shows. Settings → Telemetry → Share links switches the backend: **URL fragment** compresses the conversation into the `#` part of the link (nothing is uploaded, deleting the chat keeps old links alive, and links over 16,000 characters are refused with a “select fewer rounds” toast) or **third-party paste** uploads the same payload to pastes.dev (`#/share/r/...`) so even long chats stay short. Paste shares can be encrypted on this device (AES-256-GCM with the key wrapped by RSA-OAEP-3072, ECDH P-256 or post-quantum ML-KEM-768; the paste service only sees ciphertext) and given an optional access password, an expiry of 1 hour to 30 days, and burn-after-reading. The shared page is read-only — badge, AI warning, collapsible thinking, copyable code — and **Continue chat** imports the conversation into a new local chat so you can keep asking. The design follows enclosed (<https://github.com/CorentinTh/enclosed>): ciphertext on the service, key in the link fragment, destroy after reading. Before building it, the official endpoints were reverse-engineered: `share/create` requires a web login token (an API key returns `40003 INVALID_TOKEN`) and `share/content` sends no CORS headers, so real short links cannot be created by an API-key client. See [3.77 Share links: official-style round selection, URL fragments and third-party paste](docs/en/03-changes.md#377-share-links-official-style-round-selection-url-fragments-and-third-party-paste-2738).

- **2.7.37**: the sidebar **New chat** splits into two buttons (normal on the left, **Beta** on the right, no ellipsis on mobile). Beta offers the two official experimental modes, chosen per session and kept across turns: **conversation prefix continuation** (`/beta/chat/completions`, an extra “reply starts with” field; live tests confirmed the response omits the prefix, so the UI joins opening + continuation; the thinking slider works whenever the opening is empty, while a filled opening forces reasoning_effort=none because the server silently disables thinking with prefix:true (measured reasoning_tokens=0)) and **FIM completion** (`/beta/completions`, prompt/suffix panes, 4K fill per the official docs). OpenAI-style usage maps into the existing ledger / daily counters, so stats and round costs are source-agnostic; attachments are blocked; branches, editing, archive, pinning, search, export and titles all still work. See [3.76 Sidebar New-chat splits in two: Beta prefix continuation and FIM completion](docs/en/03-changes.md#376-sidebar-new-chat-splits-in-two-beta-prefix-continuation-and-fim-completion-2737).

- **2.7.36**: adds a Settings → Telemetry group: forge the per-turn `latest_reminder` date / location / language / platform (weekday auto-derived, one-click restore; search poisoning still wins), pick the `safety_check` level (high/low; unrestricted or skip-safety omits the field and outranks the picker), send no Referer to the API, and optionally delete cloud attachment copies no other session still references when a session is deleted. Safety-moderation tokens (`safety_tokens`, billed as output) are now surfaced in session stats and the account page without changing the pricing math. Data management guides new users to the official platform for their API key. See [3.75 Telemetry group: reminder forgery, safety level, cloud attachment cleanup](docs/en/03-changes.md#375-telemetry-group-reminder-forgery-safety-level-cloud-attachment-cleanup-2736).

- **2.7.35**: ports **Conversation-following titles** from DeepSeek Harness into Settings → General (off by default): each new or edited prompt evaluates all visible user messages with the existing auto-title anchor so titles stay verbatim on follow-ups and update on topic shifts, never overwrite manually renamed sessions, and preserve the previous title on failure or inputs over 4096 bytes. Also aligns the Location selectors and custom location input bar in General settings. See [3.74 Conversation-following titles and aligned location settings](docs/en/03-changes.md#374-conversation-following-titles-and-aligned-location-settings-2735).

- **2.7.34**: adds conversation archiving and restore to the sidebar, with archived state stored alongside the session and preserved by backup/import. The new Developer tools panel provides a local session-data diagnostic JSON view plus per-turn / per-step context, cache usage, model timing, tool-call count and estimated model/tool costs. Timing is shown only when locally recorded; missing historical usage remains marked unavailable. The sidebar footer (Docs / Lab / Developer tools / Settings) now lays out in two rows, Developer tools and Preset reply got distinct icons (no more duplicates of NanoVM / Role), and the mobile developer-tools dialog no longer overflows the viewport. See [3.73 Sidebar archive and developer diagnostics](docs/en/03-changes.md#373-sidebar-archive-and-developer-diagnostics-2734).

- **2.7.33**: a security and consistency maintenance round from a full-project audit, with no behaviour changes. Security: the Unkernel reset page no longer wipes the host app's chats/settings/service workers (scoped to its own stores); search-poisoning user regexes get a ReDoS probe (catastrophic patterns disabled and flagged in settings); SSRF gaps closed (empty custom proxy, per-hop redirects, nip.io / hex-mapped IPv6); workspace ZIP import pre-checks declared sizes against bombs; APK large exports and proxy truncation now fail loudly instead of crashing or writing corrupt files. Consistency: tool-approval Stop no longer deadlocks the session and "remember this session" works; the refusal gate covers regenerate/edit; first-turn title no longer drops a session from the ledger; auto-jailbreak retries keyed per session; WebLLM unload timeout; local-model memory extraction fixed; WebVM boot generation guard; download sources show verified vs reachable-only. See [3.72 A security and consistency maintenance round](docs/en/03-changes.md#372-a-security-and-consistency-maintenance-round-2733).

- **2.7.32**: (1) in the model picker, **three or more local models no longer push the cloud models out of view**. The local group used `max-height: 42%`, but the panel is auto-height with an inline max-height so the percentage resolved to no cap — the cloud list collapsed to 17px with 3 local models and vanished with 5. Both groups now shrink via flex and scroll internally with a pixel-based minimum height, so the DeepSeek cloud models always keep two rows. (2) Also fixed several hidden bugs: the preset-reply "staged" badge now follows the feature switch and clears on 10-minute expiry; the 403 auto-disturb inserts zero-width spaces when a technique is idempotent so all three retries differ, and only fires on fresh requests. See [3.70 Model picker no longer squeezes out cloud models](docs/en/03-changes.md#370-model-picker-no-longer-squeezes-out-cloud-models-2732) and [3.71 Fixing a few hidden bugs](docs/en/03-changes.md#371-fixing-a-few-hidden-bugs-2732).

- **2.7.31**: (1) the composer's **preset reply** card is copied straight from the **custom chain of thought** card (same panel size / radius / colours / header switch / textarea / counter and status / action row): opening it no longer focuses the textarea (no IME on phones), turning the switch off no longer dims the button (the card shows the state instead), and the mobile tool row wraps so preset reply is no longer pushed off-screen. (2) Settings → Search poisoning gains **auto-disturb on 403**: a 403 fails the whole request, so the app rewrites the current user message with the input-obfuscation technique and retries automatically up to 3 times — a different technique each time, with a toast for every retry. See [3.69 Preset-reply switch and auto-disturb on 403](docs/en/03-changes.md#369-preset-reply-switch-and-auto-disturb-on-403-2731).

- **2.7.30**: adds **mirror acceleration to the Settings → About update download**. Porting Operit's GitHub mirror list, the download-source dialog probes the official address and 31 public mirrors in parallel and ranks the usable ones fastest first; tapping a row downloads straight from that source, and “Auto select” picks the top one. A cross-origin probe reads 206 / `Content-Type` / sampled throughput, and when a mirror sends no CORS header it falls back to a `no-cors` reachability check; probing is capped at 8 concurrent requests because a full fan-out overwhelms the cross-origin preflight. On Android the system browser takes over the download. See [3.68 Mirror acceleration for update downloads](docs/en/03-changes.md#368-mirror-acceleration-for-update-downloads-2730).

- **2.7.29**: (1) fixes the browser tool **clipboard read**. The read now starts synchronously inside the approval dialog's Allow click, so the browser shows its clipboard permission prompt instead of rejecting the call; Settings → Browser tools shows the clipboard permission state with a “Request clipboard permission” button, and denials return an actionable message. (2) Settings → Chain of thought gains **auto-collapse for the injected chain**: once enabled, the “injected chain” collapses when the reply ends (historical messages start collapsed); it stays expanded while generating and a manual toggle is never overridden. (3) Local models → WebLLM gains an **Unrestricted** group with 19 uncensored-model MLC builds sourced from HuggingFace (Unrestricted Qwen3.5-2B / 4B / Heretic-4B, Huihui Qwen3.5-2B / 4B, Qwen3-0.6B, R1-Distill-Qwen-1.5B, GPT-5-Distill-Llama-3.2-3B, Phi-4-mini, Dolphin3.0 Qwen2.5-0.5B / 1.5B / 3B and Llama-3.2-1B / 3B, Dolphin3.0 Llama-3.1-8B, Dolphin 2.2.1 / 2.6 / 2.9.2 7B, SmolLM2-360M), reusing the matching official wasm runtime; only repositories that ship `tensor-cache.json` are included (required by web-llm 0.2.87). See [3.65 Fix the browser tool clipboard read](docs/en/03-changes.md#365-fix-the-browser-tool-clipboard-read-2729), [3.66 Auto-collapse the injected chain](docs/en/03-changes.md#366-auto-collapse-the-injected-chain-2729) and [3.67 New Unrestricted group for local models](docs/en/03-changes.md#367-new-unrestricted-group-for-local-models-2729).

- Older entries live in the in-app changelog (Settings → Changelog).

## Star History

<!-- star-history:start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/star-history/star-history-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/star-history/star-history-light.svg" />
  <img alt="Star History Chart" src="assets/star-history/star-history-light.svg" />
</picture>
<!-- star-history:end -->

## Acknowledgements

- **Linux DO community**: <https://linux.do/> — thanks for the discussion, feedback and testing support.
- Thanks to [enclosed](https://github.com/CorentinTh/enclosed) (MIT) for the encrypted, self-destructing sharing design this fork's share links follow.
- Upstream projects, reference implementations and licensing details are listed in [11. License and credits](docs/en/11-license.md).

## License

MIT for the application core, with AGPL-3.0 / GPL-2.0 components disclosed in [NOTICE](NOTICE) — see [11. License and credits](docs/en/11-license.md).

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

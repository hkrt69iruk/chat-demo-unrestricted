<p align="center">
  <img src="./brand.png" alt="A blue-haired maid holds a whale icon and a padlock icon; the caption reads that countless geniuses want to prove themselves under the whale, while under the padlock genius is only the entry threshold." width="49%"><img src="./brand_2.jpg" alt="Give up every client app in the world and try the strongest adversarial play; this is your only chance to duel with a top open-source model." width="49%">
</p>

<h1 align="center">Deepseek Unrestricted Chat Harness</h1>

<p align="center">
  Deepseek Unrestricted Chat Harness — a static DeepSeek chat front end with an unrestricted mode, editable replies, and direct control over model parameters<br>
  English | <a href="./README.zh-CN.md">简体中文</a>
</p>

> ⚠️ **Open Source & License Notice**: This project is an **unofficial fork** of [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) and is not affiliated with DeepSeek. The repository combines multiple licenses and proprietary runtime references: the core application is licensed under the GNU AGPL v3 (AGPL-3.0-only; re-licensed from MIT at 2.7.45, upstream copyright retained); `src/services/unrestricted/` is under the GNU AGPL v3; the Wasm kernel `public/unkernel/` is under GNU GPL v2; CheerpX / WebVM is a proprietary virtualization runtime by Leaning Technologies accessed via public CDN. See [NOTICE](NOTICE) and [11. License](docs/en/11-license.md) for full licensing details.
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
- **Share links** (2.7.38): a share icon in the chat header, “Share” in the sidebar session menu and the share icon in any reply’s action bar switch into an official-style selection mode (sharing from a reply preselects its round) where whole question/reply rounds are ticked and **Create and copy** writes the link to the clipboard. Settings → Telemetry picks the backend — a self-contained URL fragment (no server, works on the static site and in the APK) or an encrypted, expiring share through the default **enclosed** backend (a self-hosted Worker proxy gives real server-side TTL and delete-after-read; pastes.dev, a GitHub Gist with your token, or a custom service also work). Paste shares can be encrypted with AES-256-GCM, RSA-OAEP-3072, ECDH P-256 or post-quantum ML-KEM-768 (key only in the link fragment), get an optional access password (PBKDF2-SHA256), an expiry and burn-after-reading; the shared page is read-only and **Continue chat** imports it into a new local chat;
- **Local models**: a port of mlc-ai/web-llm-chat — WebGPU models (Llama / Qwen / Gemma / Phi / DeepSeek) run in the browser, downloaded weights stay cached on device, the chat bar switches between them, `.mlcmodel` bundles import/export, and a self-hosted MLC-LLM REST endpoint is supported; local models also write long-term memories, use a search pre-pass, read text attachments and stay Chat-only;
- **Characters and account**: role cards (persona, avatar, auto memory), My profile, a compression threshold and DeepSeek balance plus usage overview, ported from Remember and wired into the existing memory and stats systems;
- **Tavern mode** (2.7.45, ported from [SillyTavern](https://github.com/SillyTavern/SillyTavern), fully front-end / no backend): a top-bar Tavern with character cards (Character Card V2/V3 PNG `chara`/`ccv3` + JSON import/export, pixel-perfect PNG round-trip, embedded lorebooks auto-split), a macro engine (`{{char}} {{user}} {{persona}} {{random::a::b}} {{roll::2d6+1}}`, nesting, unknown passthrough), world books (keyword / regex / whole-word / selective / constant / recursive activation, priority, token budget, ST JSON import/export), ST Prompt Manager-style **context templates** (ordered toggleable parts with overrides), **regex scripts** over outgoing prompts and incoming replies (`$1` back-references, macros, depth ranges, live preview), multiple **user personas**, **multi-card group chats** (2–6 cards), author’s notes and at-depth world-info injected by depth (or appended to the live question for prefix-cache safety on non-chat-completions protocols), context-window-aware budgeting and auto-truncation, sampling presets, composer **quick replies**, per-session **ST chat export**, and “Add as chat role” bridging cards into the existing role / group / roundtable pipeline; global toggles live in Settings → Tavern;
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
| 3. What this fork changes       | 3.1–3.90: every settings group, NanoVM Slim, WebVM, Unkernel, chat modes and each fix in detail | [03-changes.md](docs/en/03-changes.md)                 |
| 4. Behaviour matrix             | Original / default / unrestricted mode, side by side                 | [04-behaviour.md](docs/en/04-behaviour.md)             |
| 5. Settings reference           | Defaults and localStorage keys for every setting                     | [05-settings.md](docs/en/05-settings.md)               |
| 6. What the request contains    | The JSON that actually goes out                                      | [06-request.md](docs/en/06-request.md)                 |
| 7. Implementation index         | Which source file implements what                                    | [07-implementation.md](docs/en/07-implementation.md)   |
| 8. Data, privacy and network    | Where data lives and where requests go                               | [08-privacy.md](docs/en/08-privacy.md)                 |
| 9. Run and build                | Development, production build and the Android APK                    | [09-build.md](docs/en/09-build.md)                     |
| 10. Known limitations           | The 87 boundaries and trade-offs                                     | [10-known-limits.md](docs/en/10-known-limits.md)       |
| 11. License and credits         | AGPL-3.0 and upstream                                                     | [11-license.md](docs/en/11-license.md)                 |

## Quick start

```sh
pnpm install
pnpm dev                       # dev server (http://localhost:8090)
pnpm build                     # static build into dist/
KS_PASS=<keystore-password> ./构建APK.sh   # build and sign the Android APK
```

Full details (env vars, signing, fonts, offline behaviour) are in [9. Run and build](docs/en/09-build.md).

Prebuilt artifact: [GitHub Releases](https://github.com/xiaohuangbo/chat-demo-unrestricted/releases) — `deepseek-unrestricted-2.7.46.apk` (113.6 MiB, versionCode 316, SHA-256 `fd2722ff8225dcdf538482d4e72ed098ee1849d5836b40064c89a866e38421ae`); see [android/README.md](android/README.md). The APK is a Release asset, not a Git blob (GitHub rejects files over 100 MB).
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
| Tavern mode | Card PNG/JSON import→edit→pixel-perfect export, macro rendering, world-book keyword/constant hits into the request body, at-depth notes (chat-completions) vs question-tail fallback (official), sampling presets, context templates (part disable), regex prompt rewrite, multi-card groups, settings section — 26 Playwright checks + 158 unit tests | pass |
| Novel-to-card & diff | TXT/EPUB import with chapter splitting, mocked extraction → entity merge → card + world-book generation, rename hit replacement, grouped diff with per-item restore, scrollbar-gutter stability across settings sections | pass |
| Tavern phase 2 | Trigger simulation (constant / keyword / sticky / group competition / probability, per-turn reasons), quick setup four formats, dice names, frontend-card preview iframe, mobile dialog viewport cap with scrolling footer — 47 Playwright checks + 100 new unit tests | pass |
| New-chat role picker | Multi-select + Mute on the welcome screen (issue #14 follow-up): pending group written into the new session's roleIds/mutedRoleIds, muted member excluded from system — 8 Playwright checks | pass |

Boundaries and trade-offs are listed in [10. Known limitations](docs/en/10-known-limits.md).

## Recent versions

- **2.7.46**: tavern phase 2, ported from [rolecard-editor](https://github.com/axxdllw/rolecard-editor) (MIT): world books gain probability / group / sticky / cooldown / delay with a per-turn **trigger-simulation panel** (paste a mock chat, see exactly what fires and why), the card editor gains **quick setup** (plain/YAML/W++/XML description skeletons), **dice-rolled names** (four styles, cliché-free) and a **frontend-card preview** (whole card as live sandboxed HTML); plus a global mobile fix — dialogs now cap at the viewport with independently scrolling bodies, so footer buttons are always reachable; and desktop stability: every page-level scroller reserves its scrollbar gutter (no more left-right shift when switching settings sections). Later the same day: novel-to-card (TXT/MD/HTML/EPUB import, chapter ticking, chunk plans, per-chunk AI extraction through the project’s own providers, entity merging with alias folding and recommendations, card + world-book generation), rename & replace with hit counts, draft-vs-saved version diff with per-item restore. Then sharing got coupled in: share payload v3 carries the tavern card names (“Tavern” badge on the share page, continue-chat re-binds matching local cards), plus live name/tag filtering in the card grid, one-tap AI polish on description/personality/greeting, and the last horizontal scrollbars eliminated page-wide (long-URL wrapping + closed overflow-x). The finale: novel-to-card became a full four-step wizard (range + time-point slider → extraction with model switching and inline bad-chunk flags → entity review with kind filters, rename, hide, merge and time-scoped appearances → generation in three modes with protagonist validation, {{user}} role, four description styles, 1–5 greetings and an AI-assist switch that drops to pure rule assembly when off), world cards cast {{char}} as the narrator of the whole book, and the card editor gained a real greeting manager (set-as-main, reorder, HTML detection, sandboxed bubble previews, token counts). See [3.90](docs/en/03-changes.md#390-novel-four-step-wizard-world-cards-and-the-greeting-editor-2746-full-port-continued). See [3.89](docs/en/03-changes.md#388-novel-to-card-rename--diff-desktop-scroll-stability-2746-continued). See [3.87](docs/en/03-changes.md#387-tavern-phase-2-trigger-simulation-quick-setup-frontend-cards-and-the-mobile-dialog-fix-2746).
- **2.7.45**: the Tavern — SillyTavern ported into the top bar with no backend at all. Character cards (SillyTavern Character Card V2/V3 PNG `chara`/`ccv3` chunks and JSON) import, edit and export back to pixel-perfect PNGs entirely in the browser; a macro engine ({{char}} {{user}} {{random::a::b}} {{roll::2d6+1}}, nesting, unknown passthrough); world books with keyword / regex / whole-word / selective / constant / recursive activation, priority ordering, token budgeting and ST JSON import/export; per-turn prompt assembly (card fields → template with system-prompt override, lore into definitions, author’s note and at-depth entries inserted by depth or appended to the live question for cache safety); sampling presets that override temperature / top_p / penalties per session; “Add as chat role” bridges cards into the existing role / group-chat / roundtable pipeline; ST chat JSONL imports as continuable sessions; the whole library exports as one JSON. **Deep adaptation** adds three more Tavern tabs and a Settings → Tavern section: ST Prompt Manager-style **context templates** (ordered, toggleable parts with main/jailbreak/author’s-note overrides), **regex scripts** (find-replace over outgoing prompts and incoming replies with `$1` back-references, macros, depth ranges and a live preview), multiple **user personas**, **multi-card group chats** (pick 2–6 cards, each persona its own block), context-window-aware **budgeting and auto-truncation** (oldest history dropped against `contextWindowFor(model)`, keeping the first system message and latest question), incomplete-sentence trimming, per-session **ST chat export**, and composer **quick replies**. Also fixed (issue #14 follow-up): the character picker on the new-chat welcome screen now supports multi-select groups and Mute, not just single-select. From this release the project is licensed AGPL-3.0-only. Ported from / referenced from SillyTavern: https://github.com/SillyTavern/SillyTavern . See [3.86](docs/en/03-changes.md#386-tavern-mode-a-pure-front-end-sillytavern-port-and-the-agpl-re-license-2745).
- **2.7.44**: multi-provider access (merged PR #15 by linmontfurry). Settings → Account gained a DeepSeek Official / Other providers toggle: custom endpoints speak OpenAI Chat Completions, OpenAI Responses, Anthropic Messages or native Google Gemini, each with its own auth header, request translation and normalized stream (reasoning deltas, refusals, thought signatures included); credentials and model choices are stored per provider with atomic rebinding and cross-tab guards, and official-only features fail cleanly with clear errors. Verified by 38 new unit tests plus a Playwright pass against a local OpenAI-compatible mock (list fetch + streamed chat). Also in this release (issue #14): multi-character group chats — the composer character panel is now multi-select (the button reads “Aria +N”, every card keeps its full 3,000-char persona in its own labeled block, and a per-character Mute drops someone from the scene without editing the selection), plus an optional “Re-inject personas every N turns” (Settings → Prompts, 0 = off) that appends the personas to the end of your message so all earlier turns keep their prefix cache, with a countdown and a one-tap Inject-now in the panel. 8 more unit tests and 14 Playwright checks; with nothing toggled the behavior is byte-identical to before. Provider integration closes the loop: under a custom provider, attachments, voice input, read-aloud and Beta new-chats explain “requires DeepSeek Official” at the entry instead of failing mid-request. New in Settings → Agent tools: the model can read your session directory (optional body excerpts), open subsessions, chat inside them and run multi-character roundtables across conversations — subsessions never re-inject tools or ask for server titles, recursion depth (1–8) and per-subsession rounds (1–20) are user-capped, and every call still asks you. Settings → Statistics takes custom billing rules (model id pattern + three prices + peak multiplier) so relay models stop being estimated at Flash pricing. Character cards gained an applies-to binding (official / other / model-id substring) honored by the picker and prompt assembly. Shared links (payload v2) now carry tool-step digests and character badges; older v1 links still open. APK versionCode is now 314. See [3.83–3.85](docs/en/03-changes.md#385-provider-integration-model-spawned-sessions-custom-billing-2744).
- **2.7.43**: mobile settings polish. Sub-page titles no longer hide under the round back button (the title box collapsed to content width, defeating the centering) and are now truly centered; level switches gained directional slide/fade animations and closing the dialog plays an exit animation first, all degrading to instant switches under the system “reduce motion” setting. The boot overlay now shows a live loading line naming the JS chunk currently downloading with a done/total counter — including async chunks injected at runtime — instead of an anonymous spinner. APK versionCode is now 313. See [3.82 Settings header fix, level animations, live boot list](docs/en/03-changes.md#382-settings-header-fix-level-animations-live-boot-list-2743).
- **2.7.42**: mobile settings became two-level, ported from fakeseek — a grouped card list (App / Privacy & security / Tools & environments / Account & data / About) with live summary values and chevrons; rows open full sub-pages with a round back button (desktop keeps the sidebar tabs). Session rename on narrow screens is now a top-anchored dialog, so the keyboard no longer covers the input and the drawer items stay out of the way. Settings → Data gains a red “Archive all” that archives every unarchived session of the workspace in one step (content and timestamps untouched). Browser tools gained the **SSH environment** — a port of the DeepSeek Harness Environment plugin: ssh_exec / ssh_read / ssh_write / ssh_edit / ssh_glob / ssh_grep run on a remote host through a self-hosted WebSocket gateway (`scripts/ssh-env-relay.mjs`) driving the system OpenSSH under the read-only / workspace-write / danger-full-access sandbox policy, with one-shot widening only via paired sandbox_permissions + justification and your approval. APK versionCode is now 312. See [3.81 Two-level mobile settings, SSH environment, archive-all](docs/en/03-changes.md#381-two-level-mobile-settings-ssh-environment-archive-all-2742).
- **2.7.41**: unkernel gains a distro-image repair layer. A Service Worker scoped to `/unkernel/` downloads each `.erofs` image once in full (full downloads are correct on every CDN), caches it, and answers the loader’s 256 KiB Range requests with exact local `206 + Content-Range` slices — so Linux boots even when the CDN in front of the site mangles Range passthrough (measured on Dooki CDN: over-long bodies, wrong content, and a 307 to `raw.githubusercontent.com` does not help either because cross-origin responses hide `Content-Range` from page scripts). Verified by booting Alpine against a server with no Range support at all. The APK skips the worker (its local server already handles Range correctly). APK versionCode is now 311. See [3.80 Distro image repair layer (2.7.41)](docs/en/03-changes.md#380-distro-image-repair-layer-2741).
- **2.7.40**: APK adaptations. The app now follows the system dark (night) mode — page theme, status bar and navigation bar switch together (a native `__dshNightMode` bridge keeps the theme correct even on WebViews with unreliable `prefers-color-scheme`). Backing out of the app and relaunching no longer shows the “bind failed: EADDRINUSE” startup error page: the local asset server is reused across Activity restarts, with a retry and a probe that adopts an already-running instance. The back gesture unwinds one layer at a time — share selection mode, the shared page, the drawer, docs, the top dialog — and only leaves the app when nothing is open. The share “Select conversation” page now matches the official design: a square checkbox beside every message, tapping a whole row toggles that round, and the bottom bar has a “Select all” checkbox plus a “Create share link” button. Fixed the in-app docs “Share links” chapter showing English text in the Chinese UI (the English chapter had been misplaced inside the Chinese document; the English document had no share chapter at all). APK versionCode is now 310. See [3.79 APK dark mode, back gesture and startup fix](docs/en/03-changes.md#379-apk-dark-mode-back-gesture-and-startup-fix-2740).

- **2.7.39**: the share site address now defaults to `https://chat-unrestricted.fur0.com`, so links created inside the APK open the hosted app instead of `127.0.0.1`; the enclosed proxy defaults to `https://worker.fur0.com` (a faster route from mainland China) and the Worker allows both the web origin and `http://127.0.0.1:18765`, so server-side expiry and delete-after-read also work in the APK; if enclosed is unreachable the share falls back to pastes.dev with a clear notice. APK versionCode is now 309. See [3.78 Default share site and APK support](docs/en/03-changes.md#378-default-share-site-and-apk-support-2739).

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
- Upstream projects, reference implementations and licensing details are listed in [11. License and credits](docs/en/11-license.md).

## License

The application core is licensed **AGPL-3.0-only** (re-licensed from the upstream MIT at 2.7.45; the fork also incorporates SillyTavern-derived concepts, itself AGPL-3.0). Other AGPL-3.0 / GPL-2.0 and proprietary components are disclosed in [NOTICE](NOTICE) — see [11. License and credits](docs/en/11-license.md).

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

## 8. Data, privacy, and network

- Settings use browser localStorage, and so does the API key by default (“Save in this browser” under Settings → Data → API key storage). Choosing Session only removes the stored copy and keeps the current key in page memory until reload or exit. The Android shell disables app backup and device transfer.
- Search-poison settings (time, replacement / filter rules, custom results) live only in localStorage; when enabled they are sent as system context to the API origin you configured.
- Attachment-poison settings live only in localStorage; original attachments stay on this device, the processed copies are uploaded, and companion text attachments are sent as ordinary files.
- Conversation search reads only local IndexedDB content and never calls an online service.
- Conversations and original attachments: IndexedDB, isolated per browser profile and site origin; a long-chat compression summary is stored there as well and travels as context to the API origin you configured.
- Chat, files and speech go to the API origin you configured (default `https://api.deepseek.com`): `/models` for key validation, `/anthropic/v1/messages` for chat, `/anthropic/v1/files` for attachments, and the ASR / TTS endpoints.
- Every turn ships a `latest_reminder` message (`date,weekday,location,platform,language` per the official guides/latest_reminder): the location segment exists only if you set one, and the language follows the UI. Settings → Telemetry can forge those four segments (the weekday is derived from the forged date; search poisoning still wins when enabled) with a one-click restore to defaults.
- `safety_check.level` defaults to `high` (basic risk control) and can be switched to `low` in Settings → Telemetry. Per the official rules: moderation tokens are billed as output (they were already inside output_tokens; the ledger now lists them separately as “Safety review”), a 400 on rejected input is still billed at cache-hit prices, and consumption before a refusal stays billed. Unrestricted mode or “skip safety check” omits the field entirely (equivalent to low).
- Telemetry also offers: `no-referrer` for API calls (hides the deployment domain; `Origin` / `User-Agent` are browser-imposed and cannot be stripped by scripts), and optional cleanup of cloud attachment copies that no other session still references when a session is deleted (`DELETE /anthropic/v1/files/{id}`, best effort).
- Browser tools / workspace: switches live in localStorage; workspace files default to `chat-demo:workspace` (binary stored as base64, roughly a third larger), and in OPFS mode live as raw bytes under the origin-private `chat-demo-workspace/` directory (inaccessible to other sites); tool results / artifacts go into IndexedDB with the reply.
- Statistics: `chat-demo:usage-ledger`, `chat-demo:context-usage` and `chat-demo:context-breakdown` store aggregate numbers only, never message text.
- Tools reach third parties only where the capability requires it: Open-Meteo (weather), BigDataCloud (reverse geocoding), and whatever page the agent is told to fetch; everything else runs locally.
- The Unkernel page runs in an iframe and ships with the app; guest networking goes through Wisp proxies (anura.pro / mercurywork.shop by default), whose operators see the host names, ports and plain-HTTP content the guest connects to, while TLS stays end to end; because the page always passes `routes=0`, Debian’s apt indexes and `.deb` files take that proxy too instead of the upstream CORS mirror (`mirror.unkernel.dev` only accepts allowlisted page origins and answers this app with 403), so those requests never reach that mirror. App first-run downloads (Steam, browsers, distro packages, and so on) are made by the page too: same-origin files with `fetch()`, external ones over Wisp or a mirror;
- Guest GL / Vulkan / VA-API render locally (WebGL2 / WebGPU / WebCodecs) and no frames are uploaded; the 24 MiB DSH go binary ships with this repository and is not downloaded;
- The prompt-injection tool only changes the request shape (`tools` / `tool_choice`) and adds no new outbound target; memory node filtering runs on the local list only and does not affect retrieval or injection;
- There is no analytics, telemetry or relay server. Optional features do load third-party resources when you use them: jsDelivr (NanoVM toolchains), Hugging Face / WebLLM weight hosts, the CheerpX CDN (WebVM), GitHub Releases (update check), Open-Meteo, BigDataCloud, and Wisp proxies for Unkernel. Webpage fetch talks to whatever URL the model asks for, except loopback and private networks.
- History import/export uses ZIP archives; exports contain conversations and locally available image originals, but no API keys or settings. See the [history archive documentation](../../src/services/chat/history/README.md) for the format and retention rules.

---

---

[← 返回 README](../../README.md) · [全部文档](README.md)

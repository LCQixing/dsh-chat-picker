# dsh-chat-picker

🌐 **English** | [简体中文](README.zh-CN.md)

**A conversation picker for DeepSeek Harness (DSH): select the turns you want, then copy, export to a file, forward to a new session, or generate a share link for others to view.**

Pulling a few useful turns out of a long conversation no longer means manually drag-selecting text, or exporting everything and deleting the rest. Open pick mode, tick the checkbox next to each question and reply you want, and do whatever you like with the selection. Everything runs locally — no session logs are read and nothing is uploaded.

![Pick mode](docs/screenshots/pick-mode.en.png)

## Highlights

- **Pick by turn, never misaligned**: one turn = one question + one full reply. The question and reply checkboxes are linked by default, so ticking one selects the whole turn; tick again to drop just one side — export only the questions, say. `Shift`+click selects a range, `Ctrl/⌘ + A` selects everything (including earlier history that hasn't loaded yet).
- **Copy**: Markdown or plain text, ready to paste anywhere.
- **Export to file**: `.md` / `.html` / `.json` / `.txt`. The HTML export is a self-contained page with no external resources — it opens offline and adapts to dark mode.
- **Forward**: fill the current composer, copy and paste into a new session, or just copy to the clipboard.
- **Share links**: save the selection as a local snapshot and generate a LAN link or a public https link, copied automatically so you can send it straight away.
- **Include-tools toggle**: exports contain body text only by default; turn it on to include tool calls and reasoning traces, handy for post-mortems.

## Quick start

1. Click the list icon at the right of the session title bar to enter pick mode;
2. Tick the turns you want (`Shift` for a range, `Ctrl/⌘ + A` for all);
3. Hit **Copy** / **Export** / **Forward** / **Generate link**, then press `Esc` to exit.

## Install

| Method | How |
|---|---|
| **Index (recommended)** | Sidebar **Plugins → Discover → Index sources**, paste this repo's URL `https://github.com/LCQixing/dsh-chat-picker`, then install from Discover |
| CLI | `dsh plugin --profile web add github:LCQixing/dsh-chat-picker` |
| Manual | `plugin_manager`'s `install_bundle`, with spec `git+https://github.com/LCQixing/dsh-chat-picker#<40-char-commit>` |

The index source can also be any JSON URL (`https://…/index.json`); this repo's root `index.json` is a format-1 index. Requires DSH `^0.2.3-alpha.2`.

## Feature details

| Capability | Description |
|---|---|
| Grouped picking | One checkbox for the question, one for the reply; linked by default, individually removable. One-sided turns (e.g. system-triggered) get a single checkbox |
| Range select | `Shift` + click to select a span of turns |
| Select all / clear | Toolbar buttons, or `Ctrl/⌘ + A`; select-all pages through earlier history and selects it too |
| Include tools | Toggle: body text only by default; on = tool calls and reasoning included |
| Copy | Markdown or plain text (host writer → `execCommand` two-level fallback) |
| Export | `.md` / `.html` (self-contained, styled, dark-mode aware) / `.json` / `.txt` |
| Forward | Fill the current composer (via the composer's `InputActions`), new session (copy + create), or copy only |
| Generate link | Three-item dropdown, see "Share links & security" below |
| Login link | Only in Settings → General: copies a token-bearing login link, with the origin rewritten to the configured public address |
| Exit | `Esc` or the toolbar's Exit button |

Export filenames look like `session-title-20261203-1745.md`, taken from the page title (falling back to a default name). Export structure:

```markdown
### 3. Turn 3

**You**

<your question>

**Assistant**

<the full reply, multiple steps merged into one>
```

One implementation note: DSH renders a single reply as multiple `assistant-step` rows, so picking by row would shred one answer into pieces. This plugin groups rows by their `data-chat-turn` attribute, tracks selection by `data-chat-flow-key`, and anchors each checkbox inside its row, leaving positioning to layout — so scrolling, streaming appends, and collapse/expand never misalign the checkboxes. Tick a question while its reply is still streaming and the reply is auto-ticked when it appears.

## Share links & security

![Create-link menu](docs/screenshots/share-menu.en.png)

The "Generate link" dropdown has three items:

- **LAN link**: saves the selection as a local snapshot and generates a link reachable on the same LAN / Tailscale network, copied automatically. The address comes from the public-address setting; when generated in a browser it follows the page address.
- **Public link**: turns the same snapshot into an https link that external services can open. If the tunnel is off, clicking starts it first.
- **Public tunnel toggle**: a sliding switch on the right — highlighted when on, grey when off, click to toggle, **auto-closes after 30 minutes**. Status is re-probed from the host every time pick mode opens, so it never shows a stale state.

![Shared snapshot page](docs/screenshots/snapshot.en.png)

Security is the point of this design: the public tunnel **does not point at DSH's port**. The host starts a separate proxy listening only on a random `127.0.0.1` port, the tunnel forwards only that proxy, and the proxy answers exactly two kinds of requests —

| Request | Response |
|---|---|
| `GET /share/chat-picker/<token>` | Snapshot HTML (self-contained, no external resources) |
| `GET /share/chat-picker/<token>?format=md` | Snapshot Markdown |
| Any other path / method / invalid token | 404 or 405, **never forwarded to DSH** |

So a public link exposes no GUI, login page, pairing exchange, or API — the snapshot token itself is the only credential. The tunnel closes three ways: 30-minute expiry (2-hour cap), the menu toggle, and forced shutdown when the plugin unloads.

Two tunnel backends, switched automatically:

| Backend | When used | Notes |
|---|---|---|
| `cloudflared` | Binary present and runnable | Preferred. Free tier is unthrottled; faster for large snapshots |
| `localhost.run` (ssh) | cloudflared unavailable or failed to start | Fallback. Uses the system ssh, **zero downloads** |

On startup the plugin probes once with `cloudflared --version` and caches the result (keyed by binary size and mtime, so replacing the binary needs no DSH restart); switching backends kills the failed child process so no stale hostname keeps answering. cloudflared lives in `$DSH_HOME/chat-picker/tools/` (or `DSH_CHAT_PICKER_TOOLS_DIR`); skipping the download is fine, the ssh backend covers it.

Snapshot responses negotiate **gzip** via `Accept-Encoding` and always carry an explicit `content-length`: snapshots are mostly repeated markup and inline CSS, so compression is typically 10× or better — an order-of-magnitude difference on slow tunnels (a 119 KB snapshot gzips to ~755 B, dropping from 24s to 2.2s over localhost.run). The explicit length lets clients distinguish a complete response from a truncated stream instead of silently accepting a 200 with half a body.

## Known limitations

- **Select-all pulls earlier history**: it pages through the host's own "load earlier" control, selecting as it goes, capped at 90 seconds and 400 pages; if it stalls (two pages with no new rows) it stops and says so. Manual picking only covers what's already loaded.
- **Collapsed process content has no rows**: folded content won't appear in exports unless expanded — which also means the selection always equals "what you see on screen".
- **Forward to new session is "copy + create"**: DSH exposes no cross-session composer handle, so it won't paste for you.
- **HTML export** preserves structure (headings/lists/code/tables/quotes) with this plugin's own lightweight styling, not a pixel-perfect copy of the host theme; images export as a placeholder since attachment URLs aren't readable on someone else's machine.
- Depends on `ui-chat`'s `data-chat-*` markers (verified on DSH 0.2.3-alpha.2). If the host restructures, the selectors live in just two places: `ROW_SELECTOR` and `collectRows()`.

## Where data lives

By default everything sits under the **DSH home directory**, independent of the machine:

```
$DSH_HOME/chat-picker/shares/   snapshots + public-origin.txt
$DSH_HOME/chat-picker/tools/    optional cloudflared binary
```

If `$DSH_HOME` is unset it falls back to `~/.dsh`. Three override layers, highest priority first:

| Layer | Form |
|---|---|
| Bundle row `config` | `config: { shareDir: "...", toolDir: "..." }` |
| Environment variables | `DSH_CHAT_PICKER_DIR`, `DSH_CHAT_PICKER_TOOLS_DIR` |
| Default | `$DSH_HOME/chat-picker/...` |

A wrongly-typed `config` value errors at activation instead of silently writing snapshots somewhere unexpected.

## Development & releasing

```bash
node scripts/run-tests.mjs          # 6 suites, 120 assertions
node scripts/generate-index.mjs     # generate index.json (needs git + origin remote)
node scripts/generate-index.mjs --check   # CI: fail if the index is stale
```

After changing `client.js`, refresh the page; host-side `index.js` changes need the bundle disabled and re-enabled. For debugging, the console has `__dshChatPicker`:

```js
__dshChatPicker.state()   // { open, sessionId, selected, rows }
__dshChatPicker.turns()   // detected turns: [{ key, turn, rows: [...kind], anchors }]
__dshChatPicker.rows()    // raw rows: [{ key, kind, turn }]
__dshChatPicker.format('md' | 'plain' | 'html' | 'json')  // export of the current selection
```

If the turn count doesn't match the Q&A pairs you see, check `turns()` first — `rows` shows how a turn was split.

DSH has **no official plugin marketplace**; Discover only lists index sources the user added. So "releasing" = pushing the repo and pointing the root `index.json` at the current commit. Steps:

1. Bump `version` in `package.json`;
2. `git commit` (the index needs a full 40-char commit, so commit before generating);
3. Run `node scripts/generate-index.mjs` to regenerate `index.json`, then commit it;
4. `git push` to the default branch (Discover reads `index.json` from the default branch root).

The git source in the index must pin a **lowercase 40-char hex commit**, so step 3 reruns every release. The validator (`@deepseek-ai/dsh-plugin-market-index`) is looked up in the `DSH_INSTALL_DIR` installation; if not found the script still writes the document but prints a "skipping official validation" warning.

## Structure

| File | Role |
|---|---|
| `client.js` | Browser side: entry button, turn picking, Markdown conversion, export, forward, link & tunnel UI |
| `index.js` | Host side: snapshot read/write routes, public-address persistence, tunnel control routes, login-link capture |
| `tunnel.js` | Host side: share-prefix-only local proxy + tunnel lifecycle (cloudflared / ssh backends) |
| `encoding.js` | Snapshot response encoding: gzip negotiation and explicit `content-length` |
| `paths.js` | Data directory resolution (config → env → `$DSH_HOME`) and cross-platform binary names |
| `cordis.patch.yml` | Bundle patch inserting the `chat-picker` row |
| `locale/` | Plugin page title & description (EN/ZH) |
| `icon.svg` | Plugin page icon |
| `docs/screenshots/` | README feature illustrations |
| `scripts/` | Index generation/validation, test runner (not in the npm package) |
| `test/` | 6 suites: UI skeleton, grouping rules, Markdown, encoding, history loading, index document |

## License

MIT

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

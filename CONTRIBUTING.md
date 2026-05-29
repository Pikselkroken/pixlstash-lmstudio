# Contributing

Thanks for your interest in improving `pixlstash-lmstudio-plugin`. This file
covers running the plugin from source, the layout of the codebase, and how to
publish a new version.

For deep architecture notes and the load-bearing gotchas (CJS-only bundle,
zod 3 pin, undici fetch quirks, …), see [CLAUDE.md](CLAUDE.md).

## Prerequisites

- [LM Studio](https://lmstudio.ai) installed, with the `lms` CLI on your
  `PATH` (usually `~/.lmstudio/bin`).
- Node is provided by LM Studio's runtime — you don't install it separately.
- A running [PixlStash](https://github.com/pikselkroken/pixlstash) server
  with a **READ-scoped share token** for end-to-end testing.

## Run from source

```bash
git clone https://github.com/pikselkroken/pixlstash-lmstudio-plugin
cd pixlstash-lmstudio-plugin
npm install
lms dev   # hot-reload; the plugin appears in LM Studio's plugin list
```

Edit anything under `src/` and save — `lms dev` rebuilds via esbuild and
re-registers the plugin automatically. Open LM Studio, set the gear-icon
config to point at your PixlStash, and start a chat.

## Source layout

```
src/
├── index.ts            # plugin entry — registers config + the prediction loop
├── config.ts           # global + per-chat config schemas
├── predictionLoop.ts   # the act() loop + the show_pixlstash_image tool
└── pixlstash.ts        # PixlStash API client + image pipeline + scope resolution
```

The plugin is a **prediction-loop handler** (not a Tools Provider or
Generator). It drives the user-selected model via `model.act()` with one tool
(`show_pixlstash_image`); the tool's implementation runs the PixlStash search
and renders the picture itself in an assistant content block — so the model
doesn't have to echo any markdown. See [CLAUDE.md](CLAUDE.md) for the full
rationale (and the dead-ends we tried before landing here).

## Commands

```bash
npm run typecheck   # tsc --noEmit
npm run build       # emit dist/  (used by package.json `main`)
lms dev             # hot-reload dev server
```

## Publishing

Maintainers can publish a new version to the LM Studio Hub:

```bash
lms login
lms push            # uploads as pikselkroken/pixlstash-lmstudio-plugin
```

Bump `version` in `package.json` before publishing a meaningful change.

## Reporting issues

Please file bugs and feature requests at the
[issue tracker](https://github.com/pikselkroken/pixlstash-lmstudio-plugin/issues).
Useful info to include:

- LM Studio version and the model you had loaded.
- Whether your PixlStash server is on `http://` or self-signed `https://`.
- The relevant `lms dev` console output (logs lines starting with
  `PixlStash:` cover most of the runtime path — `search returned …`,
  `injected picture #…`, `scope … not found`, etc.).

## Pull requests

- Run `npm run typecheck` and `npm run build` locally before opening a PR.
- Keep changes focused; if a PR touches both the search pipeline and the
  prediction-loop wiring, split it.
- For non-trivial behavior changes, update [CLAUDE.md](CLAUDE.md) so the
  architecture notes stay in sync.

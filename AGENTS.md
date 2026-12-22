# Notes for agents

## A note from the Convex Works development team

We like ambitious ideas, simple systems, and software that feels obvious. Do not preserve
complexity just because it already exists. Do not introduce machinery because it looks
architecturally impressive. Understand the real constraint, then fight for the smallest model
that makes the correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's
intent in both a minimal and realistic fashion.

The rest of this document helps you navigate the codebase and make changes effectively. Think
of these instructions less as hard rules, more as good defaults. The developer's preferences can
override anything here. Two groups are not defaults: "Privacy and permissions" and "The user's
files". TypeScript, the tests and one build check enforce a little of the rest. There is no lint
and no CI, so most of it holds only if you hold it.

If a rule here fights the task in front of you, say so loudly and get a human sign-off before
you break it.

## What this is

Ponds: a Chromium MV3 extension (WXT, Svelte 5, Tailwind) that clips anything on the web into a
private visual library, searched by meaning with a model that runs on the device. Open source,
MIT, one package. The code states each rule first (types, names, tests, a short comment), and
`docs/` holds only the deeper explanation. If the code and a doc disagree, the code wins and the
doc is updated. The vault format is the exception: see "Documentation".

Alpha is visual-first: every clip is shown as its image or video, and page content only feeds
search and embedding. Out of scope for alpha: markers on revisited pages, teams, Firefox, explicit
collections, audio, full-page screenshots, and device sync (a sync service can carry the folder).

It runs in four kinds of context: scripts injected into pages, the background worker, the
offscreen document, and the extension pages (library, popup, onboarding, options). The map of how
they talk is at the top of `src/shared/messages.ts`.

Decisions a change must not undo by accident:

1. The folder is the library, as in Obsidian. IndexedDB holds only what can be rebuilt from the
   folder, plus the outbox. Ponds requires the File System Access API: a browser without it gets
   instructions, with no OPFS fallback and no backup snapshots.
2. Clip records are JSON in `.ponds/`, and media files stay untouched, metadata included. Vectors
   sit beside them in `vectors.json`, one file per clip, so a reinstall or a second computer doesn't
   embed the library again. IndexedDB keeps a copy, since search reads all of them at once.
3. Nothing runs on a page until the user acts, so installing shows no warning about reading every
   site: `activeTab` and `scripting`, content scripts with `registration: 'runtime'`, no host
   permissions. Two opt-in exceptions, each asked for when the user turns it on: X bookmarks
   (optional access to x.com and pbs.twimg.com, with its scripts registered only while something
   needs them) and recording (optional `tabCapture`, used only after the user presses Record).
4. Saving waits for neither the model nor the folder: a clip goes to the outbox, then to the
   folder, then gets embedded.
5. The selector stays small: plain TypeScript and hand-written CSS in a shadow root, under 100 ms
   from key press to first highlight and under 3 seconds from shortcut to saved clip. Svelte and
   Tailwind stay on extension pages (Tailwind v4's `@property` rules don't register in a shadow
   root), and Defuddle is injected separately, after the screenshot.
6. The model runs in the offscreen document. ONNX Runtime ships inside the extension, since MV3
   forbids remote code, and the weights are pinned to a commit in `src/shared/model.ts`.
7. Ponds is in the Chrome Web Store and updates itself, so a change to the vault format or the
   `ponds-cache` schema keeps reading what every release so far wrote. Try it on an install of the
   last release. What no release has written may still be edited in place.

## Commits and PR titles

Use conventional commit-style messages and PR titles, in plain language: `type(scope): summary`.

Valid types are `feat`, `fix`, `perf`, `docs`, `chore`, `refactor` and `test`. Scopes are
optional. Use the affected area when it helps: `selector`, `capture`, `vault`, `embedding`,
`search`, `library`, `onboarding`, `popup`, `options`, `x`, `build`.

Examples:

- `fix(capture): refuse to clip a tab that isn't showing`
- `feat(library): add images by dropping files`
- `fix(selector): select only what is visible`
- `refactor(vault): write the record last`
- `docs(vault): describe how a record finds its image`
- `chore(build): fail on a second copy of the ONNX Runtime WASM`

## Pull requests

- Never make a PR unless the developer explicitly asks you to.
- `origin` is Forgejo (`git.convex.works`), not GitHub. Use the `forgejo-ci-api` skill for its API.
- Body: the problem in a sentence or two, then how you fixed it. End with the model and harness
  that did the work.
- One request is one PR. Split it only when the developer asks.
- UI changes need before/after images. Motion or timing needs a short video. Attach them to the
  PR. Never commit PR-only screenshots or assets.
- For user-facing `feat`, `fix` and `perf` PRs, add a small looping animated SVG of the change
  under `### Visual` in the PR body (an `svg` code block, 240×72). Draw with `currentColor` and
  opacity so it works in light and dark, make the unanimated state a good still (it is shown under
  reduced motion), animate with CSS or SMIL only, and keep it under 8 KB with no scripts or
  external references.

## Issues, plans and work artifacts

- Track work in the Forgejo issue that owns it. A merged PR is the implementation record: close
  or update its issue when the work lands, and keep no second checklist in the repository.
- Text in an issue or a PR stays true after the next merge. Write no status such as "on a local
  branch, not pushed", "output only in `/tmp`" or "the removal PR". If evidence is worth citing,
  push it, then name its branch or commit. Pin a base by its commit.
- Do not commit implementation plans, research notes or agent scratch files. Keep temporary
  working material outside the worktree.

## Style guide

- Keep things in one function unless they are composable or reusable. Do not extract single-use
  helpers preemptively. Inline the logic at the call site unless the helper is reused, hides a
  genuinely complex boundary, or has a clear independent name that improves the caller.
- Before you add complexity for a speculative or vanishingly unlikely race or security edge case,
  explain the concrete failure mode, its likelihood and the complexity cost to the developer, and
  get their buy-in. Do not silently expand scope for theoretical robustness.
- Rely on type inference. Annotate only where a signature, an export or clarity needs it. `any`
  is the enemy; a caught error is `unknown`.
- Prefer array methods (`flatMap`, `filter`, `map`) to loops when they read better.
- Reduce the variable count: inline a value that is used once.
- A module opens with a few lines on what it is and what it must uphold. Inside it, default to no
  comment: write one only for a constraint, an external quirk or an invariant the code can't show,
  in one line where you can and four at most. Don't restate names or signatures, narrate steps,
  record history, or explain the fix you just made: the PR carries that. Cite a doc by section
  rather than copying it (`docs/vault.md, "How a record finds its image"`).

## Taste

- Complexity belongs at the boundary. Transformers.js stays in `src/embedding/`, IndexedDB in
  `src/shared/db.ts`, folder access in `src/vault/`. `src/shared/model.ts` stays plain constants,
  safe to import anywhere.
- Decisions stay pure and the I/O stays around them, as `vault/reconcile.ts` does for `scan.ts`.
  The test sits beside the pure module, and vault tests use the doubles in `vault/test-helpers.ts`.
- Every message between contexts is declared in `src/shared/messages.ts` and goes through
  `request`, `handle`, `emit` and `on`. The background can't message itself, so it calls the
  functions in `background/offscreen.ts` directly. `x-bridge` has no extension APIs, so it reaches
  `x-watch` by `postMessage`.
- Injected code leaves the page as it found it: read from a clone, render in a shadow root, keep
  keystrokes from the page's shortcuts, and remove everything on exit. `x-bridge` is the one script
  in a page's own world: it wraps `fetch` and XHR to watch what X's app receives, sends no request
  of its own, and keeps its failures away from X's code.
- `src/shell/` holds what several pages share, and its components own their look. Pick a variant
  or size; use `class` for layout, not to restyle. A look that belongs to one feature stays in that
  feature's component.
- Black and white, quiet type, thin rules, content first, after Are.na. The images bring the
  colour: use the tokens in `src/ui/app.css`, with `danger` as the one hue, for real failures.
- Svelte's `$effect` is for syncing with something outside Svelte. Use `$derived` in render and
  act in handlers instead of syncing state.
- Interface copy earns its place by helping the task at hand, and it is accurate. Everyday words
  replace internal ones: "clip" is the one word for saving, and users see "library folder",
  "area" and "search" where the code says vault, region and model.
- Users trust Ponds with their references and their notes. They notice a lost note, a lag after
  the shortcut, a stale status and a dropped frame in the grid. Continuous animation is for work
  with no known percentage (`ProgressBar`) and the onboarding demo, and all motion honours
  `prefers-reduced-motion`.

## Before you commit

- Run `pnpm check` and `pnpm test`.
- After a change to `wxt.config.ts`, the manifest or a dependency, run `pnpm build`: the build
  fails on a CDN URL or a second ONNX Runtime WASM.
- After a change to the selector or an extension page, load `.output/chrome-mv3` unpacked and look
  at it. Browser automation can't press the shortcut, so use
  `PONDS_E2E=1 WXT_OUT=.output-e2e pnpm build`.
- After a change to folder access, run the manual smoke test in the README's "Development". Tests
  cover none of the browser's folder dialogs. Say which steps you couldn't run.
- Tests for `src/x/` cover parsing and clip building. Trying it on x.com takes the owner's account,
  so say when you haven't.

## Privacy and permissions

- Ponds makes three kinds of network request: the model download, an image or video the user
  asked to save and, with X bookmarks on, the pictures in their posts from pbs.twimg.com (and,
  with X videos on, their videos from video.twimg.com). It never calls x.com
  itself: `x-bridge` watches X's own traffic and a sync scrolls the page. No telemetry, analytics
  or crash reporting. Keep third-party fetches out of extraction (Defuddle's `parse()`, not
  `parseAsync()`) and favicons local.
- Log failures as `console.warn('[ponds] what failed', error)`. Identify a clip by id, path or URL.
  Notes and page text stay out of logs.
- A new permission, required or optional, changes what Ponds asks of the user, so each one needs
  the owner's sign-off. `PONDS_E2E` builds have `<all_urls>` and never ship.
- Publishing to the Chrome Web Store and uploading model weights are for the owner, not for an
  agent.

## The user's files

- Read [docs/vault.md](docs/vault.md) before you change anything in `src/vault/`. Its rules for
  reading and writing records are not optional.
- The offscreen document is the only writer of the folder, and every vault task runs through the
  one queue in `vault/service.ts`, so no two tasks see the folder half-changed.
- Ponds never modifies an image. Deleting moves the image and its record to `.ponds/trash/`.
- A record Ponds can't parse stays exactly as it is, and fields Ponds doesn't know survive a
  rewrite.
- The outbox is the one store that can't be rebuilt, so clearing caches keeps it. A clip leaves
  the outbox only once it is safely in the folder.
- Changing the model or what `meaningPrompt` produces changes every clip's fingerprint, so every
  library re-embeds and rewrites its `vectors.json`. Make that change on purpose.

## Documentation

The code is the record, and docs hold only what the code cannot say. Most code changes do not need
a documentation change. Agents can read the code.

There is no product spec. Product decisions live under "What this is", and a reason sits in a
comment beside the code it explains.

- [docs/vault.md](docs/vault.md) is a public format that other tools can read and write. A format
  change updates it in the same commit, and a mismatch with the code is a bug to resolve, since
  either side may be wrong.
- [README.md](README.md) tells users what Ponds does and how to set it up, and developers how to
  run it. Keep it in the product's voice.
- [PRIVACY.md](PRIVACY.md) and [store/listing.md](store/listing.md) state what Ponds asks for,
  keeps and sends. A new permission, network request or kind of kept data updates both.

Do not document every feature, enumerate fields or methods, narrate control flow, or append PR
summaries. A local reason the code can't show goes in a short nearby code comment. A new doc needs
a distinct, durable reason to exist.

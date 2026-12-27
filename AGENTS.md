# Instructions for agents

An MCP server that says how much pollen there is in Finland. It runs on the person's own computer, or in their own Cloudflare account, with the same tools and answers. It only reads. Keep it small. Ask the maintainer before changing a rule.

## Never

- Let a missing, failed, old or low reading become "no pollen". No level is "no level given", a failure is named, an old bulletin is "not today's situation", and a low number of a monitor isn't "none". This matters most for pine and spruce.
- Mix what's said by Norkko, measured or counted, calculated, and usual: each has its own line, its own day and its own source. No sentence draws a conclusion from two of them.
- Read `picea` from the monitors: it's broken, and says 0 while spruce flowers. The same goes for their other plants.
- Say of spruce in Finland that it's measured, or give Sweden's counts as anything but Sweden's.
- Hide that Norkko wrote of a spruce. A "six" too many is better: say "no Finnish word was found", never that it doesn't mention them.
- Shorten or reword Norkko's text without "NOT ALL", also when it came without its end. Only whole paragraphs are left out, in `pollen_conifers`. None of its text comes into this repository: it has no licence.
- Explain a code from its letter: the file's own legend does. An unknown one is "meaning not known", and a line that isn't understood is told.
- Compute a season from the bulletin, or fill a hole in the temperatures.
- Say anything about medicine, except whom to ask.
- Take, send, keep or log finer coordinates than 0.1°.
- Contact a real service from a test. While developing, fetch an answer once, keep it outside the project and work from that.
- Pass for a browser, send a cookie, or ask more often than `src/data/gate.ts` lets. A refusal is respected.
- Take a no from one address for a no from another, or the other way round. Each address is its own public service, and each one's refusal is respected by itself: after a no from Norkko's file its homepage is still asked, and after a no from the monitors' page their archive.
- Forbid an assistant to use the tools by itself, in a routine or in a summary. They're told to be proactive. The server itself has no schedule and no background work.
- Tell anyone to run `npx fi-pollen-mcp-app`: the name on npm isn't ours.

## How it's built

Shared by both versions:

- `src/data/gate.ts`: the only way to a source: its hosts and limits, pauses after a failure, what's kept and for how long. A 403 or 429 rests the whole host. Any other failure rests that question, for 2 minutes, and for 20 after another one within an hour: one monitor that's away would otherwise use up the others' requests. Silence and 5xx rest the whole host too, for 2 minutes, and for 20 only when another question failed within the hour: one place that always fails would otherwise close it for everybody. A 5xx of a host that's `apart` is about that question only, until another question gets one too before any answer: then each rests the host for 2 minutes, and never for 20, or one Swedish station's two counts would close the others for good. Several requests for one thing rest together (`of`). A 403 or 429 counts as soon as it begins, whatever its page does. One question at a time asks a host, in the order they came. After 25 seconds a question asks for nothing more and says so (`PATIENCE`), and after 45 it no longer waits for its turn either: assistants give up after about a minute. `send.ts` sends.
- `src/data/norkko.ts`: the file and the homepage. `monitors.ts`: pine. `sweden.ts`: its counts. `openmeteo.ts`: the model and the temperatures. A reader that can't use an answer throws, and never returns less. What was seen of each: `docs/sources.md`.
- `src/warmth.ts`: the estimate for pine and spruce. `src/usual.ts`: Turku's table, made by `scripts/usual.mjs`; never change it by hand.
- `src/places.ts`: Norkko's 8 places, distances, and what an assistant may ask. `src/when.ts`: days and times in Finland. `src/text.ts`: others' texts made safe.
- `src/answers.ts`: what the tools say. `src/server.ts`: the tools and the instructions for assistants.
- `src/kept.ts`: what's remembered: values by name, each until its time, in SQLite. Synchronous, so nothing comes between reading and writing. A name that shows a place goes through `named()`.

On a computer, `src/local`: `index.ts` is the command, one process for each assistant. They share a folder (`files.ts`). For each host, those in one process take turns, and a lock lets one process at a time ask it.

On Cloudflare, `src/worker`:

- `index.ts`: OAuth, limits, and which page. It passes an assistant's request on to one Durable Object, `object.ts`, which does everything else.
- `relay.ts`: where requests to the sources leave from: the Worker's `fetch` handler, which `placement` runs in Finland. It doesn't apply to Durable Objects, so the object decides what's asked and when, has the handler send it, and reads the answer itself: the handler has little computing time. Every call that may ask a source goes through `visit()`. Packed answers go on packed, and the object unpacks them. It may send a request again after the handler was lost: they only read. A change of anything would need another way. It's not a way around a refusal.
- `vault.ts`: wrong PINs and disconnected assistants. `keys.ts`: sealing and signing.
- `words.ts`: every text on the pages, in English and Finnish.
- `wrangler.jsonc`: people's copies get resource ids written into it. Never rename a binding, the class or the objects "owner" and "keyring", and only add migrations.
- `docs/update-fi-pollen-mcp-app.yml` is the update workflow for people's copies, which don't get `.github/`. The one in `.github/workflows` is the same file. A copy's workflow can't update itself, so its logic is in `scripts/merge-wrangler.mjs`.
- No script named `build`: Cloudflare would run it before each deploy.
- `durable.ts` and `address.ts`: the little that both Workers need.

For everybody, `src/public`: a second Worker, without a sign-in and with the same tools. Nobody's own copy has or needs it.

- It's a Worker, a class and an object of its own (`wrangler.public.jsonc`, with how to deploy it), and never a setting of a person's own server: one mistake would open that. `test/worker/public/apart.test.ts` keeps them apart. The domain and the list that it's in stay out of this repository.
- `public.json` (and `public.schema.json`) says what it is, in English and Finnish. The page, the server card and whoever lists the server take their texts from there.
- `own.ts` has all that's only this project's: the limits' numbers, how long a place's readings are kept, the sources, and what the page says about what's kept. The other files, and their tests but `pollen.test.ts`, name no source, tool or town, so that another project can take them unchanged. Keep it so.
- `index.ts` refuses what isn't JSON, and a list of several questions, before the object hears of it. One question can't come near the 50 requests that Cloudflare allows for a request: 11 at most (`test/gate.test.ts`).
- `limits.ts`: requests of a minute from one address, and of an hour from all, only in memory. One address gets half of what the others have left of the hour (`untilShare`). `sharing.ts`: the same share of a source's hour, but only of Open-Meteo's. The other sources are `alike`: what they say is the same for everybody, and all of it fits into an hour. A share is in the storage, because Cloudflare ends an idle object after some seconds, but by one of 64 groups. Never write an address to the storage, also not hashed, nor a row for a request: the free plan counts them.
- Anyone can try all places and see which ones somebody asked about, because an answer that's kept costs no share. So what's read for a place is kept for two days only, and an old one is told with its day and never its time (`dayOnly` in `gate.ts`). A new source with another answer for each place needs the same.
- `caller.ts` alone decides who's counted: an address, or the first 48 bits of an IPv6 one. Its `networkOf`, and `asker()` in `sharing.ts`, are for a project that keeps answers only for whoever asked, by the first 64 bits. Nothing here uses them: these answers are everybody's.
- What `noted` in `pages.ts`, `KEPT` in `own.ts` and `SECURITY.md` say about who's remembered, what's kept, and for how long, must stay exactly true. `noted` is only for what's true of every public server.
- How much a busy day asks of the sources: `docs/sources.md`.

## Adding a source

1. Write in `docs/sources.md` what was seen: address, size, form, how old, what its licence says.
2. Imitate it in `test/emulator`, with invented values in the form that was seen, and write the test first.
3. Its host in `HOSTS` in `gate.ts`, with a limit, so that a reset waits for it too. Ask through `gate.ask`, whose reader throws at what it can't use, and keep through `gate.read`.
4. A line of its own in the answer, with its day, its kind and its source.
5. In the public server, `alike` in `own.ts` when its answers are the same for everybody and all of them fit into an hour, or else a limit for everybody together. And a line in `sources` in `public.json`, with its licence.

## Work

- `npm run check`, `npm run lint`, `npm test`, `npm run build:local`, `npm run build:check` (both Workers' bundles and their size). `npx playwright install chromium` once.
- `PAGES_OUT=file` saves the pages that the tests see.
- Three tools. Whatever a tool says must be the same in both versions: `test/worker/assistants.test.ts` asks both.
- Answers are short: `pollen_now` about 700 characters and Norkko's text, `pollen_conifers` about 1,000 and its paragraphs, never over 6,000: `whole()` in `answers.ts` cuts the longest lines, whatever a source sends, and each tool that reads a source goes through it. What's missing comes first.
- A day is a text in Finland's time. A kept answer is read again with today's date.
- Tests stay on this computer (`test/support/offline.mjs` for Node.js, `--host-resolver-rules` for the browser), and wait for a result, not for a time.
- Each rule has a test that fails without it.
- Pages: one question, few words, English and Finnish, WCAG 2.2 AA.
- A pressed button says that its answer is on its way (`BUSY_SCRIPT` in `src/worker/html.ts`, on every page with a form). Every form must work without the script.
- Exact versions in package.json, the newest MCP SDK, few packages.
- `server.json` is the entry in the official MCP registry. The job `registry` in the release workflow sends it at each release (GitHub's sign-in, no token). It leads only to the README, and an entry can't be erased.
- Comments only for a why that isn't obvious. Conventional commits: release-please makes the releases from them. A change to only the public server is `fix(public)` or `feat(public)`, so that it's released and whoever runs one can deploy it. People's own copies then get an update that changes nothing for them. `chore`, `refactor`, `test` and `docs` make no release.

# fi-pollen-mcp-app: pollen in Finland today

Ask Claude, ChatGPT, Muse or another AI assistant how much pollen is in the air in Finland. For example:

- How much birch pollen is there in Helsinki today, and in the next days?
- Is pine in the air yet?
- When does grass usually start?
- Every morning in spring, tell me when something changes for my family's plants.

Suomeksi: kysy tekoälyavustajalta, mikä siitepölytilanne on tänään, onko mänty jo alkanut ja milloin heinät yleensä kukkivat. Voit kysyä suomeksi. Epävirallinen: Turun yliopisto, Norkko tai Ilmatieteen laitos eivät ole tehneet tätä.

> **Unofficial.** Norkko, the University of Turku and the Finnish Meteorological Institute (FMI) didn't make, check or approve it.

> **Not medical advice.** It says what others measured or wrote about pollen. For symptoms and medicine, ask a doctor or pharmacist.

## What it knows

| Plant | From | Good to know |
| --- | --- | --- |
| Birch, alder, hazel, grass, mugwort, ragweed | [Norkko](https://norkko.fi/), the bulletin of the University of Turku, for 8 places from Turku to Utsjoki | New on Mondays, Wednesdays and Fridays in the season |
| The same, without hazel, as numbers for the next days | The European CAMS model, through [Open-Meteo](https://open-meteo.com/) | It can be far off: in May 2026 it had several times what Norkko counted |
| Pine | FMI's monitors in Helsinki, Kuopio and Pallas | Up to yesterday or today |
| Spruce | Norkko's words, counts from [Sweden](https://pollenrapporten.se/), an estimate from the spring's temperatures | **Nobody that we found measures it live in Finland** |
| When each one usually starts, is highest and ends | Turku's counts of 1974 to 2013 | Springs have changed since |

An answer looks like this (words and numbers are invented):

> Norkko's bulletin of Friday 14 May 2027, today.
> Helsinki on 14 May: birch high, alder low. Forecast for 15–17 May: birch moderate.
> Norkko's words: “Esimerkkikoivut kukkivat rannikolla. …”

Norkko writes in Finnish, and your assistant can translate it.

**No level isn't “no pollen”.** When a source is silent, old or away, the answer says that, and never makes it a zero.

**Pine is untested in a running season.** This was made in December 2026. The monitors are experimental, by FMI's own word, and the page they're on isn't documented: it can change, have gaps, or fail for one of the three: on the day this was tried last, it did for two. A low number from them proves nothing.

## Two ways to run it

Both do the same, and are free.

| | [On Cloudflare](#on-cloudflare) | [On your own computer](#on-your-own-computer) |
| --- | --- | --- |
| Works with | any assistant, also on your phone and the web | assistants on that computer |
| Works while | always | the computer is on |
| You need | a Cloudflare and a GitHub account | [Node.js](https://nodejs.org) 22.19 or newer |

## On Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this program on GitHub, and runs your server from it.

It has been tried on Cloudflare once, in December 2026, and worked. That's outside the pollen season, when not every service is asked. If one doesn't answer a server on Cloudflare, the answer says so, and what it has works on your own computer only.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/fi-pollen-mcp-app)

1. Press **Deploy to Cloudflare**, log in, and connect GitHub when it asks. Tick **Create private Git repository**.
2. Enter **OWNER_PIN**: a new PIN that only you know, at least 6 characters. Leave everything else as it is, and press **Deploy**.
3. Open your server's address, `https://fi-pollen-mcp-app.<you>.workers.dev`. It shows how to add it to your assistant.
4. On the same page, open **Settings**, then **Updates**, and follow the steps.

Never type your PIN into a chat: your server asks for it on its own page.

### Updates

Your copy looks for a new version every day, and Cloudflare then updates your server. Your PIN and assistants stay. To update at once: your copy on GitHub, then *Actions* → **Update fi-pollen-mcp-app** → *Run workflow*.

Whoever controls this repository can then change what your server does. Turn updates on only if you trust that. Without them your server stays as it is, also when a source changes and it stops working.

### Removing it

1. In Cloudflare, open the Worker's **Bindings**, and note the name of the KV namespace behind `OAUTH_KV`. It holds which assistants are connected.
2. Delete the Worker, and then that namespace, under **Storage & databases → KV**: it isn't deleted with the Worker.
3. Delete your copy on GitHub.

## On your own computer

For assistants that run on that computer, such as Claude Code and Claude Desktop. It isn't on npm, so you build it yourself, with [Git](https://git-scm.com) and Node.js:

```sh
git clone https://github.com/chenhunghan/fi-pollen-mcp-app.git
cd fi-pollen-mcp-app
npm ci && npm run build:local
```

For Claude Code, then run this in the same folder:

```sh
claude mcp add --scope user pollen -- node "$PWD/dist/index.js"
```

For another assistant, add a local (stdio) MCP server there, with the command `node` and the full path of `dist/index.js`.

**To update,** run `git pull && npm ci && npm run build:local` in the folder, and restart your assistant.

**To delete it,** run `node dist/index.js reset` in the folder, which deletes what it kept. Then remove the server from your assistant, and delete the folder.

## A server for everybody

The code also has a public server, which anyone can use without a PIN. Your own copy isn't one, and no setting makes it one. What's different there:

- There's nothing to sign in to and nothing to set.
- Everybody shares its limits, so in a busy hour the model's numbers and the estimate can be missing for a place that nobody has asked about yet. Norkko's bulletin, the monitors and Sweden's counts are the same for everyone, so they're there for everyone.
- What it keeps isn't encrypted. It doesn't keep who asks, but others can find out that somebody asked about an area lately: [SECURITY.md](SECURITY.md#the-public-server).

How to run one is in [wrangler.public.jsonc](wrangler.public.jsonc). Open-Meteo is free for non-commercial use only, so such a server can't have subscriptions or advertisements.

## Who learns what

- **The services learn roughly where** somebody asks about, to an area of about 5 by 11 km, and nothing about who asks or why. Norkko doesn't even learn that.
- **The server doesn't remember your place or your plants.** Your assistant does. What it read is kept for up to two weeks, on Cloudflare encrypted. There's no log.
- **The server does nothing by itself.** It asks only when your assistant does, and that can be a routine you've set up.
- **The company behind your assistant sees everything** you ask and the answers.

Details: [SECURITY.md](SECURITY.md).

## When something is wrong

- **"NOT ALL"**, or "couldn't be read": a source didn't answer, or its form has changed. The rest is there. Ask again after the time that the answer names. When it says that something is too long and cut, asking again doesn't help.
- **"Not today's situation"**: Norkko's newest bulletin is more than 4 days old. That's usual from autumn to early spring.
- **Your town isn't found**: Norkko has 8 places. Ask your assistant to use the coordinates of your town instead, and you get the nearest of them.
- **It isn't what you feel outside**: pollen changes from street to street and hour to hour. These are values for a whole region.
- **You forgot your PIN**: in Cloudflare, open your Worker, then *Settings* → *Variables and Secrets*, and change `OWNER_PIN`.

## Development

```sh
npm ci
npx playwright install chromium
npm run check && npm run lint && npm test
npm run dev                    # the Worker on this computer; put OWNER_PIN in .dev.vars first
```

The tests never reach the real services: [test/emulator](test/emulator) imitates them, with invented words and numbers. [AGENTS.md](AGENTS.md) says how the program is built, and [docs/sources.md](docs/sources.md) what was seen of each source.

## Licence

The program: [MIT](LICENSE). What it reads belongs to others, and each answer names them:

- **Norkko** gives this bulletin free of charge to whoever names the source, but states no licence. Its other data needs an agreement, and isn't used here. When the file can't be read, the same bulletin is read from Norkko's homepage. It's passed on unchanged.
- **FMI's monitors** (EBAS) and **Turku's counts** are CC BY 4.0, and **Sweden's counts** CC BY-SA 4.0. The table of usual days was computed from Turku's: see [NOTICE](NOTICE).
- **Open-Meteo** is CC BY 4.0, and free for non-commercial use only.

The program asks when an assistant does, a few requests an hour, and says who it is. Whether you want to use it is your decision.

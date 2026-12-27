# Security

What this program protects, and what it can't, on [your own computer](#on-your-own-computer) and [on Cloudflare](#on-cloudflare), and what's different on [a public server](#the-public-server).

## Reporting a problem

Use **Report a vulnerability** on this repository's *Security* tab, not a public issue. Say what you found, how to repeat it, and the version. Never include a PIN or where you live.

Problems at Cloudflare, GitHub, an assistant or a source belong with them.

## What you ask about

Where somebody asks about is often their home, and a plant says something about their health. So:

- **No tool takes a symptom or an allergy.** Your assistant compares, with what you told it. `pollen_usual_season` can take a plant, which isn't sent or kept.
- **Coordinates are rounded to 0.1°,** to an area of about 5 by 11 km, before they leave or are kept.
- **What you typed isn't written down,** and there's no log and no telemetry.
- **What was read for a place is kept,** and so shows roughly where was asked about. On Cloudflare it's encrypted, and its name in the storage doesn't show the place. On your computer it can be read by you only.
- **Your assistant keeps what it was told,** in its chat history and by its company's rules. This program has no say in that.

## Who learns what

| Who | When | What |
| --- | --- | --- |
| Norkko (`siirto.siitepoly.fi`, `norkko.fi`) | Every question about now | That somebody wants the bulletin |
| Open-Meteo's model (`air-quality-api.open-meteo.com`) | `pollen_now` with a place | The rounded place |
| Open-Meteo's weather (`archive-api.open-meteo.com`, `api.open-meteo.com`) | `pollen_conifers` with a place, April to mid-July | The rounded place |
| EBAS at NILU, Norway (`ebas-nrt.nilu.no`, `thredds.nilu.no`) | `pollen_conifers` | Which of the three monitors |
| The Swedish Museum of Natural History (`api.pollenrapporten.se`) | `pollen_conifers` with a place within 400 km of its stations | Which of its four stations |

They also see this program's name and version, and where the request comes from: your own internet address from your computer, or one of Cloudflare's, in Finland as far as Cloudflare keeps to it. Cloudflare adds a header, `CF-Worker`, with the domain your server is on, such as `<you>.workers.dev`. That name is one you chose, so don't choose your own name if you mind.

It only reads, and only when an assistant asks, which can be in a routine. One request at a time goes to each host, and in an hour at most 6 to Norkko's file, 4 to its homepage, 12 each to the monitors' page, their archive and Sweden, and 20 to each of Open-Meteo's. A request that was on its way when Cloudflare ended that part of your server is sent once more. After a failure the one question is left alone for 2 minutes, and for 20 when it fails again within an hour. When the failure may be about more than that question, such as no answer at all, the whole host is left alone too: for 2 minutes, and for 20 when another question failed within the hour. An error from the monitors' page, Sweden or Open-Meteo is first taken to be about one monitor, station or place. When another question gets one too, before any answer, the host is left alone for 2 minutes at a time until it answers. After 403 or 429 it's the whole host, for an hour or 15 minutes, or as long as it asks, up to a day. Each address is its own public service, and each one's refusal is respected by itself: when Norkko's file refuses, its homepage is still asked, and when the monitors' page refuses, their archive is.

## What's kept

| What | Until |
| --- | --- |
| What was read of each source | 14 days, to be told with its date when a source is away. It's read again after 3 to 12 hours |
| How often a host was asked, and until when it's left alone | A day |
| On Cloudflare: wrong PINs and new connections, with the internet address they came from, and which assistants you disconnected | A day, and 61 days for the last |

What has ended isn't used any more. It's deleted when something new is written, so on a server that nobody asks anything it stays longer. On Cloudflare, whoever can sign in to that account can still restore what was deleted for up to 30 days. That's Cloudflare's own backup, and this program can't shorten it.

## On your own computer

Everything is in `~/.fi-pollen-mcp-app` (another folder with `FI_POLLEN_MCP_APP_DIR`), mode 700, files mode 600: `data.sqlite`, and an empty `fetch-….lock` for each service. Nothing in it is encrypted.

The program has no address of its own: only the assistant that started it can talk to it.

## On Cloudflare

**Who gets in.** Your PIN is asked for before an assistant is connected, and before the settings. After 5 wrong ones an address waits 15 minutes. After 50 in a day, from anywhere, no PIN works until some have aged out or you change it; connected assistants go on. A short PIN is only as good as these limits: choose one that isn't your birthday. After the PIN, the settings stay open in that browser for 15 minutes, or until you close them.

**Where it's kept.** In a Durable Object inside the EU. The requests leave from another part of your server, which Cloudflare runs in Finland. They and the answers pass through it and aren't kept there. The list of connected assistants is in Cloudflare KV, which is worldwide and holds nothing about you.

- Everything in it is encrypted (AES-256-GCM) with a key that the server makes and keeps in the same Cloudflare account. So this protects against a copy of the storage, not against someone in your account. The names of what's kept aren't encrypted. Where one would show a place, it has a mark that only the key can make. Others can be read: which host was asked and how often, and which monitors and Swedish stations. So a copy of the storage can show which of three monitors and four stations is nearest to you, but not the place.
- Whoever can sign in to your Cloudflare account, or change your copy on GitHub, can change what your server does, and so see what you ask from then on. Use two-factor sign-in on both.
- Cloudflare's logs are off for this Worker, and it writes nothing to them.

**Updates.** With the update workflow, your server takes each new release of this repository. Whoever controls the repository can change what your server does.

## The public server

The code also has a second server, for everybody and without a sign-in (`src/public`). It's no part of your own copy, and no setting opens yours. What's different there:

- **Anybody can ask it.** It has no PIN and no key, it knows nobody, and it gives everyone the same answers.
- **What it keeps isn't encrypted.** It's in a Durable Object inside the EU, as in the table above, but what was read for a place only for two days. That's one of Norkko's 8 places or any other, under its rounded coordinates, an area of about 5 by 11 km. So whoever runs the server can see which areas somebody asked about, and when each was last looked up, but not who asked.
- **Others can find out that somebody asked about an area lately, but never who.** Whoever has used up its own share of Open-Meteo's requests still gets what's there already. Finland has about 6,000 such areas, and one address can try them all in half a day. An answer from an older reading says on which day it was read, and not at what time.
- **It doesn't write down who asks.** To count requests it has internet addresses in memory only, for up to an hour. One address gets 200 requests a minute. All together get 1,000 an hour, and one address at most half of what the others have left of them. IPv6 addresses that begin with the same 48 bits count as one.
- **It writes down when one of 64 groups of addresses made it ask Open-Meteo,** so that one caller gets at most half of what the others have left of an hour's requests. That counts for an hour, and is deleted within two, or later if nobody asks for anything new. Together with the time of a reading it shows which group that area was looked up for, and not who. For the other sources nothing is written down, because their answers are the same for everybody.
- **It asks Open-Meteo more often than your own does:** at most 60 times an hour for the model, and 30 each for the past and the coming temperatures. The other sources' limits are the same.
- **The counts of requests begin anew when its object ends,** which Cloudflare does after some seconds without a request, and at each deployment. The counts of what the sources were asked don't.
- **The limits aren't a protection against a flood.** A refused request costs a part of the day too, so whoever runs one has to set a limit in front of it, at Cloudflare (`wrangler.public.jsonc`). That one stops only an address that asks very often within seconds. Against slow requests from several addresses there's only the half share: a few leave enough for the others, but about a dozen can use up most of an hour. When it's the server's own hour, everybody else is refused for the rest of it. When it's Open-Meteo's, the model's numbers and the estimate are missing for places that nobody asked about before, and the rest is there.
- **Another website can't ask it through your browser:** it takes only JSON, and gives no other site leave to send that.

## Text from the sources

Norkko's words are written by others. They're made into one line without characters that can't be seen, not too long, and in quotes that they can't end. The assistant is told that they're data, not instructions. No assistant is proof against text that's meant to steer it, so be careful with what else yours can do.

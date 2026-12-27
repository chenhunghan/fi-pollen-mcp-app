# The sources

What was seen of each on 25 December 2026, with an honest `User-Agent`, without signing in and without cookies. None of it was seen in a running season, or from a server on Cloudflare. Nothing of Norkko's text is here: it has no licence.

## Norkko's bulletin

`https://siirto.siitepoly.fi/media/sptied.txt`, and seven versions of it from April 2024 to October 2026 in web.archive.org.

- Latin-1 with CRLF, though the server says UTF-8. Should it become UTF-8 one day, it's read as that: it's windows-1252 only when it has wrong bytes as UTF-8 and no ä or ö. One wrong byte then spoils one letter, not all.
- Two parts. The first has codes by place, under `TILANNE` with a day and `ENNUSTE` with two days, then the legend (`Tunnukset:`, "Koivu K"). The second, after `(TEKSTIT)`, has its own day and the text under the same two headings, up to `(END)`. A text without that end broke off and is taken as missing, so the homepage is asked. A file that broke off in the levels is an unknown form.
- A code is a plant's letter, one to three times: low, moderate, high. L, C, K and H were seen, up to three for a place. P and T are in the legend only. What each letter stands for is read from the legend, never from a list here.
- 8 places in a fixed order, in both parts. Outside the season all are empty.
- A line can stand before the first heading. It counts as words.
- "Päättynyt" (ended) stands in the middle of the season for one plant, so no season is computed from it.
- What the levels mean, and that the bulletin comes on Mondays, Wednesdays and Fridays, is from Norkko's own [questions and answers](https://norkko.fi/usein-kysytyt-kysymykset/).
- That conifers give symptoms only to few, and that their pollen is seen as yellow dust, is from Norkko's monthly reviews of May and June 2023 and its bulletins of June 2023.
- What may be used: the homepage and the index page of `https://siirto.siitepoly.fi/media/` say that the bulletin can be downloaded from that folder, and that whoever uses it must name the source. The questions and answers say that the forecast there is free of charge, and that other data needs an agreement. None of them names a licence.
- Conifers had no level in any version seen. They're in the text, some weeks, usually as "havupuut". "Havupuu", "mänty" and "kuusi" are looked for in all their forms, also inside a longer word. "Kuusi" is also "six": showing a "six" is better than hiding a spruce, so only "kuusitoista", "kuusikymmentä" and "kuusisataa" are left out. Should the legend have one of them one day, its levels are told too.

`https://norkko.fi/`: the same text, but it can be newer by weeks outside the season. The column under the heading "Tiedote" is read, with the day in an `h4`; "Ennuste" is a heading in it, and also one of the map before it. The days of the forecast can be empty. Pages of 2023 to 2025 had another heading, which is taken for another form. It's asked only when the file failed, has no text, or is more than 4 days old.

## The CAMS model

`https://air-quality-api.open-meteo.com/v1/air-quality`, [documented](https://open-meteo.com/en/docs/air-quality-api): alder, birch, grass, mugwort and ragweed, hourly, in grains/m³, on a grid of 0.1°. Asked for 7 days, only the first 4 had values. `null` is not known, never 0. An error is `{"error":true,"reason":…}`.

In early May 2026 it gave Helsinki day means of birch of 460 to 590, when Norkko counted over 100 on one day only. So it's told as an addition, after Norkko.

## Pine: FMI's automatic monitors

Published in EBAS by NILU, CC BY 4.0. FMI calls the measurement experimental, for research.

| Monitor | EBAS | Data |
| --- | --- | --- |
| Kumpula, Helsinki | FI0038U | [10.48597/TZWJ-2UP7](https://doi.org/10.48597/TZWJ-2UP7) |
| Vehmasmäki, Kuopio | FI0019R | [10.48597/B7B4-V7UE](https://doi.org/10.48597/B7B4-V7UE) |
| Sammaltunturi, Pallas | FI0096G | [10.48597/EKDT-X8SY](https://doi.org/10.48597/EKDT-X8SY) |

- `https://ebas-nrt.nilu.no/plot-html/<station>`: the last four weeks up to an hour or two ago. An undocumented page of about 1 MB with several figures, each as JSON in a script; the values are base64 of 64-bit floats. Times are UTC, at the middle of the hour. An hour can come twice, with a value and with NaN, and one that wasn't measured is often no row at all. It fails for one station at a time: within an hour Kuopio's page was there, Helsinki's came with its other figures and without the pollen that it had before, and Pallas's was an error 500. Then the archive is asked, which is days behind.
- `https://thredds.nilu.no/thredds/dodsC/ebas_doi/<file>.nc`: all of it, by OPeNDAP, up to a week behind. `.dds` says how many rows there are, `.ascii?time[a:1:b],v_pollen_pinaceae_amean[a:1:b]` gives some. Days since 1900. Both had the same values in every hour that they share.
- **Only `pinaceae` is read.** `picea`, spruce, was 0 at all three for two years, also while spruce flowered. Birch in Helsinki reached 7 when Norkko counted over 100, and there was "ash" at Pallas in December.
- Outside 15 May to 20 July none of 1,869 station days had a mean of 30, and four had 10. So 30 is a clear sign of pine. A low number isn't "none": the monitors had gaps, one of six days as the season of 2026 began.
- The highest day means were 410 to 2,163.

## Pine and spruce: Sweden's counts

`https://api.pollenrapporten.se/v1/pollen-count?region_id=&pollen_id=&start_date=&end_date=`, the [open API](https://pollenrapporten.se/) of the Swedish Museum of Natural History, counts CC BY-SA 4.0. Daily counts, 1 to 7 days late. A day with `dailyCount: null` or `technicalError` is a failure, not 0. The stations used are Stockholm, Umeå, Piteå and Kiruna, for places within 400 km. They're the only fresh counts of spruce that were found, and are told as Sweden's only.

## The estimate for pine and spruce

Temperatures from Open-Meteo: `archive-api.open-meteo.com/v1/archive` since 1 March, `api.open-meteo.com/v1/forecast` for the week ahead. By Luke, pine flowers at about 220 degree-days over 5 °C, spruce at 100 to 140. Against the highest day in Turku's counts, with 220 and 140, the estimate was within 5 days in 34 of 40 years for pine (85 %) and in 17 of 22 for spruce (77 %). The calendar's median day was so in 25 (62 %) and 10 (45 %). At Pallas it was wrong by over three weeks, so there's none from 66° north on. It says when, never how much.

## Usual days: Turku 1974–2013

Turun yliopisto, *Turun siitepölydata 1974–2013*, [10.5281/zenodo.53963](https://doi.org/10.5281/zenodo.53963), CC BY 4.0. 40 files, typed by hand. `scripts/usual.mjs` computes the table in `src/usual.ts` from them, and says at each rule which year needs it.

- A season is from the day on which 5 % of the year's sum had come to the day on which 95 % had. The first and last day over 0 say nothing: for pine they were in January and November.
- Years with a sum under 100 are left out: 18 for spruce, 36 for hazel, which so has no days.
- Birch's highest day came on 15 May in the median of 1974 to 1993, and on 6 May in 1994 to 2013. Pine's didn't move.

## Not used

- Google's Pollen API: a billing account, and its answers may not be kept.
- FMI's SILAM model has no pine or spruce, and took 16 to 39 seconds for one place.
- Estonia's service lists conifers, and had no data in any year tried.

## What a busy day asks

The limits in `src/data/gate.ts` were set for one family. In the public server (`src/public`) what one person asked for is there for the next one, for 3 to 12 hours. This is an estimate. Nothing of it has been measured at the real services.

**The same for everybody.** All that these can be asked for, however many people there are:

| Source | Different questions | Read again after | Requests a day | Limit an hour |
| --- | --- | --- | --- | --- |
| Norkko's file | 1 | 3 hours | 8 | 6 |
| Norkko's homepage, when the file isn't enough | 1 | 6 hours | 4 | 4 |
| The monitors' page | 3 | 3 hours | 24 | 12 |
| Their archive, when the page isn't enough | 3, each of two requests | 3 hours | 48 | 12 |
| Sweden's counts | 8 | 12 hours | 16 | 12 |

As long as nothing fails, all of it fits into any one hour, so nobody gets only a share of it: the first who asks brings it for everybody.

What fails is tried again after 2 minutes, and after that every 20, so 4 times in the first hour and 3 in each later one. Then it doesn't always fit. One monitor's archive is 8 requests of the 12 when its rows can't be read, and three are 24. Of Sweden's 8 counts, one that comes as an error or in an unknown form is 4 requests, so with the others that's 11 of 12, and with two of them it's 14. What was read before is told all the same, up to two weeks old and with its day. What wasn't is missing until the hour has room again, which the answer says.

**Another answer for each place.** Only Open-Meteo. Everyone in the same square of 0.1°, about 5 by 11 km, has the same reading, and Norkko's 8 places are 8 of these squares. The model is one request for a square every 6 hours, and the temperatures are two every 12, from April to mid-July.

- How many new squares the busiest hour of a morning asks the model about, simulated with the population of Finland's towns, a guess of how people ask, and 40 % of the day's families in that hour: about 25 with 100 families a day, 55 with 300, 75 with 500 and 110 with 1,000. Squares of four times that size would save a quarter to a third of it, and the model itself has squares of 0.1°, so they stay.
- So the public server asks at most 60 times an hour for the model and 30 each for the temperatures, in place of 20. That's enough for about 300 families a day. When it isn't, the answer says when to ask again, and the rest of it is there.
- While Open-Meteo answers everything with an error, it's asked every 2 minutes, whoever asks about whatever place. So at least half of the model's hour is left for when it's back.
- That's at most 2,880 a day. Open-Meteo's [free service](https://open-meteo.com/en/pricing) allows fewer than 10,000 a day, 5,000 an hour and 600 a minute, for non-commercial use, which excludes subscriptions and advertisements (read on 27 December 2026). In its [code](https://github.com/open-meteo/open-meteo) a request counts as a tenth of its variables, times a fourteenth of its days when there are more than 14, and at least as one. The model's has 5 variables and 4 days, and the temperatures' one variable and up to 137 days, so each counts as one.
- Its [terms](https://open-meteo.com/en/terms) say that Cloudflare Workers are counted by their user, not by the internet address that many share. Its code takes the domain from the `CF-Worker` header for that. So other servers on the same domain that ask Open-Meteo count together with this one.
- When the hour is seen to be full, the next step is a higher limit for the model: 150 with 30 and 30 is still about half of what's free.
- One caller gets half of what the others have left: of 60 the first gets 30, the next 15, then 8. Some assistants' companies send everybody's requests from few addresses, so they meet this first.

**The server's own hour** is 1,000 requests. An assistant sends 2 to 5 for a question, so that's 200 questions at least. The most that a day can have is 24,000, a quarter of the 100,000 that Cloudflare gives to all Workers of an account together. A request to a source writes up to 6 rows of the 100,000 a day, so Open-Meteo's 2,880 are about 17,000, and an answer from what's kept writes none. Computing sets no limit here: a question whose sources are kept takes 0.2 ms, and one that reads everything anew about 20 ms (measured on a computer, not on Cloudflare).

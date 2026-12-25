/**
 * `/settings`, behind the PIN: a short list where each line opens one question.
 * After the PIN a signed cookie keeps it open for 15 minutes. It isn't sent
 * along by other sites, and whatever changes something is a form from our own page.
 */
import updateWorkflow from "../../docs/update-fi-pollen-mcp-app.yml";
import { prefilledUrl, TEMPLATE_PATH, WORKFLOW_PATH } from "../../scripts/update-link.mjs";
import { ask, escapeHtml, type Language, pick, TICK } from "./html.ts";
import { assistantAt } from "./assistants.ts";
import { forgotPin, pinInput, pinProblem } from "./authorize.ts";
import { type Env, keysOf, mine } from "./env.ts";
import type { PinAnswer } from "./vault.ts";
import { addressOf, cookie, goLink, list, ours, quietLink, readCookie, type View, view, whoMade } from "./view.ts";

const COOKIE = "settings";
const OPEN_SECONDS = 900;
interface Pass {
  round: number;
  pin: string;
  until: number;
}

export async function settingsPages(request: Request, env: Env): Promise<Response> {
  const v = view(request, env);
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405 });
  const form = request.method === "POST" ? await request.formData().catch(() => new FormData()) : undefined;
  if (form && !ours(request)) return v.show({ title: v.w.startAgain, status: 403, body: `<p>${v.w.nothingChanged}</p><div class="end">${goLink("/settings", v.w.openSettings)}</div>` });
  if (form?.has("pin")) return enter(request, v, form);
  return (await isOpen(request, env)) ? settings(v, new URL(request.url).searchParams, form) : pinPage(v);
}

// The PIN

async function isOpen(request: Request, env: Env): Promise<boolean> {
  const keys = await keysOf(env);
  const pass = keys.verify<Pass>(COOKIE, readCookie(request, COOKIE));
  return pass !== undefined && pass.until > Date.now() && pass.pin === keys.fingerprint(env.OWNER_PIN ?? "") && pass.round === (await mine(env).settingsRound());
}

/** After the PIN the browser goes to the page itself: opening that again, or going back to it, then sends no form. */
async function enter(request: Request, v: View, form: FormData): Promise<Response> {
  const { env } = v;
  const answer = await mine(env).checkPin(String(form.get("pin") ?? ""), addressOf(request));
  if (!answer.ok) return pinPage(v, answer);
  const keys = await keysOf(env);
  const pass: Pass = { round: await mine(env).settingsRound(), pin: keys.fingerprint(env.OWNER_PIN ?? ""), until: Date.now() + OPEN_SECONDS * 1000 };
  return new Response(null, { status: 303, headers: { Location: "/settings", "Set-Cookie": cookie(COOKIE, keys.sign(COOKIE, pass), OPEN_SECONDS), "Cache-Control": "no-store" } });
}

function pinPage(v: View, refused?: Exclude<PinAnswer, { ok: true }>): Response {
  const { env, w } = v;
  return v.show({
    title: w.enterPin,
    ...(refused && { error: pinProblem(v, refused), status: 400 }),
    body: `<p>${w.thenSettings}</p><form method="post" action="/settings">${pinInput(env, w.pin, refused)}<div class="end"><button class="go">${w.next}</button>${refused ? forgotPin(v) : ""}</div></form>`,
  });
}

// The settings

const press = (action: string, label: string, look: "go" | "quiet", more = ""): string =>
  `<form method="post" action="/settings"><input type="hidden" name="action" value="${action}">${more}<button class="${look}">${escapeHtml(label)}</button></form>`;

async function settings(v: View, query: URLSearchParams, form: FormData | undefined): Promise<Response> {
  const { env, w } = v;
  switch (form?.get("action")) {
    case "close": {
      await mine(env).closeSettings();
      const res = v.show({ title: w.settingsClosed, body: `<p>${w.close}</p>` });
      res.headers.append("Set-Cookie", cookie(COOKIE, "", 0));
      return res;
    }
    case "disconnect":
      return disconnect(v, String(form?.get("app") ?? ""));
  }
  switch (query.get("show")) {
    case "assistants":
      return assistants(v, query.get("app") ?? "");
    case "updates":
      return env.UPDATES_OFF ? updates(v, env.UPDATES_OFF) : home(v);
    default:
      return home(v);
  }
}

async function home(v: View): Promise<Response> {
  const { env, w } = v;
  const apps = await connected(v);
  const names = [...new Set(apps.map((a) => a.name))].join(", ");
  return v.show({
    title: w.settings,
    body: `<div class="fields">${pick(w.assistants, names || w.noneYet, "/settings?show=assistants")}${env.UPDATES_OFF ? pick(w.updates, w.off, "/settings?show=updates") : ""}</div>
<div class="end">${press("close", w.closeSettings, "quiet")}${whoMade(v)}</div>`,
  });
}

async function assistants(v: View, id: string): Promise<Response> {
  const { language, w } = v;
  const apps = await connected(v);
  const app = apps.find((a) => a.id === id);
  if (app) {
    return v.show({
      title: w.disconnectWho(app.name),
      body: `<p>${w.disconnectWhy}</p>${app.known ? "" : `<p>${escapeHtml(w.goesBackTo(app.host))}</p>`}<div class="end">${press("disconnect", w.disconnect, "go", `<input type="hidden" name="app" value="${escapeHtml(app.id)}">`)}${quietLink("/settings?show=assistants", w.keep)}</div>`,
    });
  }
  return v.show({
    title: apps.length ? w.whoCan : w.nobodyCan,
    body: `<div class="fields">${apps.map((a) => pick(a.name, w.since(dayOf(a.since, language)), `/settings?show=assistants&app=${encodeURIComponent(a.id)}`)).join("")}</div><div class="end">${apps.length ? "" : goLink("/", w.connectOne)}${quietLink("/settings", w.back)}</div>`,
  });
}

async function disconnect(v: View, id: string): Promise<Response> {
  const { env, w } = v;
  const app = (await connected(v)).find((a) => a.id === id);
  if (!app) return assistants(v, "");
  // Refused from here on, whatever happens in the library after
  await mine(env).disconnect(id);
  await env.OAUTH_PROVIDER.revokeGrant(id, "owner");
  return v.show({ title: w.disconnected(app.name), above: TICK, body: `<div class="end">${goLink("/settings", w.back)}${ask(w.didntKnow, w.didntKnowMore)}</div>` });
}

interface App {
  id: string;
  name: string;
  /** Where it takes people back to */
  host: string;
  /** Whether the name is the one we know its address by */
  known: boolean;
  since: number;
}

async function connected({ env, w }: View): Promise<App[]> {
  const grants: Awaited<ReturnType<Env["OAUTH_PROVIDER"]["listUserGrants"]>>["items"] = [];
  let cursor: string | undefined;
  do {
    const found = await env.OAUTH_PROVIDER.listUserGrants("owner", { limit: 100, ...(cursor && { cursor }) });
    grants.push(...found.items);
    cursor = found.cursor;
  } while (cursor && grants.length < 500);
  // A renewal that was on its way can have written one back
  const gone = await mine(env).areDisconnected(grants.map((g) => g.id));
  await Promise.all(grants.filter((_, i) => gone[i]).map((g) => env.OAUTH_PROVIDER.revokeGrant(g.id, "owner").catch(() => undefined)));
  const apps = grants
    .filter((_, i) => !gone[i])
    .map(async (g): Promise<App> => {
      // The id of an app that has a document is its address: that's verified, the name in it isn't
      const itsOwn = g.clientId.startsWith("https://");
      const client = itsOwn ? undefined : await env.OAUTH_PROVIDER.lookupClient(g.clientId).catch(() => undefined);
      const back = g.redirectUri ?? client?.redirectUris[0] ?? "";
      const known = assistantAt(back);
      const name = known ?? ((itsOwn ? URL.parse(g.clientId)?.host : client?.clientName) || w.noName);
      return { id: g.id, name: name.slice(0, 60), host: URL.parse(back)?.host || w.unknownAddress, known: known !== undefined, since: g.createdAt };
    });
  return (await Promise.all(apps)).sort((a, b) => b.since - a.since);
}

/** "23 December 2026" or "23. joulukuuta 2026". The library's times are in seconds. */
const dayOf = (at: number, language: Language): string => new Intl.DateTimeFormat(language === "en" ? "en-GB" : "fi-FI", { dateStyle: "long", timeZone: "Europe/Helsinki" }).format(at * 1000);

/** Cloudflare's Deploy button leaves the update job out of the copy it makes. Only the owner can add it. */
function updates({ show, w }: View, off: string): Response {
  const [, repo, branch] = /^([^#]*)#?(.*)$/.exec(off) ?? [];
  const github = prefilledUrl(repo, branch, updateWorkflow);
  return show({
    title: w.updatesTitle,
    body: `${list(github ? w.updatesSteps : w.updatesByHand(WORKFLOW_PATH, TEMPLATE_PATH))}<div class="end">${github ? `<a class="go" href="${escapeHtml(github)}" target="_blank" rel="noopener noreferrer">${w.openGitHub}</a>` : ""}${quietLink("/settings", w.back)}${ask(w.updatesWhat, w.updatesWhy)}</div>`,
  });
}

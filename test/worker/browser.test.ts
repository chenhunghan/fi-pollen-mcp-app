/** The whole way in a real browser, as a person goes it. Each page is checked against WCAG 2.2 AA, and on a narrow screen. */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WORDS } from "../../src/worker/words.ts";
import { OFFLINE, wcagProblems } from "../support/browser.ts";
import { call } from "../support/computer.ts";
import { PIN, server } from "../support/server.ts";
import { later } from "../support/setup.ts";

let browser: Browser;
beforeAll(async () => void (browser = await chromium.launch(OFFLINE)));
afterAll(() => browser?.close());

/** The page has this heading, and everyone can use it */
async function on(page: Page, title: string): Promise<void> {
  await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
  const problems = await wcagProblems(page);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 640 });
  const wide = (await page.evaluate("document.documentElement.scrollWidth")) as number;
  await page.setViewportSize(size);
  expect({ title, problems, wide }).toEqual({ title, problems: [], wide: 320 });
}

test.each([
  ["fi", "fi-FI", "dark"],
  ["en", "en-GB", "light"],
] as const)("in %s: connects an assistant, asks, and disconnects it", async (language, locale, colorScheme) => {
  const w = WORDS[language];
  const at = await server({ bindings: { UPDATES_OFF: "someone/their-copy#main" } });
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"], locale, colorScheme });
  later(() => context.close());
  const errors: string[] = [];
  context.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
  const page = await context.newPage();

  await page.goto(`${at.origin}/`);
  await on(page, w.which);
  await page.getByRole("link", { name: "Claude" }).click();
  await on(page, w.copyAddress);
  await page.getByRole("link", { name: w.copy }).click();
  await on(page, w.addIn("Claude"));
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`${at.origin}/mcp`);

  let back = "";
  await context.route("https://claude.ai/**", (route) => {
    back = route.request().url();
    return route.fulfill({ body: "back" });
  });
  const app = await at.asking();
  await page.goto(at.origin + app.page);
  await on(page, w.letUse("Claude"));
  await page.getByLabel(w.pin).fill("000000");
  await page.keyboard.press("Enter");
  await page.getByText(w.wrongPin).waitFor();
  await on(page, w.letUse("Claude"));
  // The cursor is in the field that was wrong
  await page.keyboard.type(PIN);
  await page.keyboard.press("Enter");
  await page.waitForURL("https://claude.ai/**");
  const { access_token } = await app.exchange(new URL(back).searchParams.get("code")!);
  expect(await call(await at.assistant(access_token), "now", { place: "Helsingfors" })).toContain("birch high");

  await page.goto(`${at.origin}/settings`);
  await on(page, w.enterPin);
  await page.getByLabel(w.pin).fill(PIN);
  await page.keyboard.press("Enter");
  await on(page, w.settings);
  await page.getByRole("link", { name: w.updates }).click();
  for (const more of await page.locator("summary").all()) await more.click();
  await on(page, w.updatesTitle);
  await page.getByRole("link", { name: w.back }).click();
  await page.getByRole("link", { name: w.assistants }).click();
  await on(page, w.whoCan);
  await page.getByRole("link", { name: "Claude" }).click();
  await on(page, w.disconnectWho("Claude"));
  await page.getByRole("button", { name: w.disconnect }).click();
  await on(page, w.disconnected("Claude"));
  await page.getByRole("link", { name: w.back }).click();
  await page.getByRole("button", { name: w.closeSettings }).click();
  await on(page, w.settingsClosed);
  await page.goto(`${at.origin}/settings`);
  await on(page, w.enterPin);
  expect(errors).toEqual([]);
});

// T-018 — OpenUI Ask, replay mode (no model key).
// A buyer asks the four demo questions and gets four OpenUI screens built
// from PressRecall facts. A generated button only moves the user to the
// workspace card; it never approves or pays. No request leaves the host.
import { test, expect } from "@playwright/test";
import { seedAskDemo } from "../../scripts/seed-ask-demo.mjs";

const BASE = "http://127.0.0.1:4180";

test("T-018: four questions, four OpenUI screens, actions only navigate", async ({ page }) => {
  const { cid, siteB } = await seedAskDemo(BASE, `Harborlight Fest ${Date.now().toString(36)} (synthetic)`);

  const outside = [];
  const errors = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(BASE)) outside.push(r.url());
  });
  page.on("console", (m) => {
    // Only the Ask page is under test here. The workspace's own 404 probe for a
    // missing release and the browser's automatic /favicon.ico are not ours.
    const onAsk = new URL(page.url()).pathname.startsWith("/ask/");
    if (onAsk && m.type() === "error" && !m.location().url.endsWith("/favicon.ico")) {
      errors.push(`${m.text()} @ ${m.location().url}`);
    }
  });
  page.on("pageerror", (e) => errors.push(e.message));

  // Sign in through the normal screen so the Ask page reuses the session.
  await page.goto("/");
  await page.selectOption("#si-actor", "act_buyer");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("#actor-chip")).toContainText("buyer");

  // The workspace links to Ask.
  await page.goto(`/#/c/${cid}`);
  await page.getByRole("link", { name: "Ask about this campaign" }).click();
  await expect(page.getByRole("heading", { name: "Ask about this campaign" })).toBeVisible();
  await expect(page.getByTestId("fixed-pay-card")).toContainText("SANDBOX");

  const screen = page.getByTestId("ask-screen");
  const ask = async (q) => {
    await page.getByRole("button", { name: q }).click();
    await expect(page.getByTestId("openui-source")).toBeAttached({ timeout: 10000 });
    await expect(page.getByTestId("ask-mode")).toContainText("Replay");
  };

  // 1. Which posters show the old date? → wall map + stale site card.
  await ask("Which posters show the old date?");
  await expect(screen.locator('[data-component="WallMap"]')).toBeVisible();
  await expect(screen.locator('[data-component="WallMap"] [data-site-code="B"]')).toHaveAttribute("data-state", "REPRINT");
  await expect(screen.locator('[data-component="StaleSiteCard"][data-site-code="B"]')).toBeVisible();

  // 2. Why is site B a reprint? → the planner's reason, not a model's.
  await ask("Why is site B a reprint?");
  await expect(screen.locator('[data-component="StaleSiteCard"][data-site-code="B"]')).toBeVisible();
  await expect(screen.locator('[data-component="ReprintQuote"]')).toBeVisible();

  // 3. What will a reprint cost? → both quotes, host prices, no pick.
  await ask("What will a reprint cost?");
  const compare = screen.locator('[data-component="QuoteCompare"]');
  await expect(compare).toBeVisible();
  await expect(compare).toContainText("42,000");
  await expect(compare).toContainText("39,000");
  await expect(compare).not.toContainText("acct_printer");

  // 4. Is the campaign done? → summary from the release report.
  await ask("Is the campaign done?");
  await expect(screen.locator('[data-component="RecallSummary"]')).toBeVisible();

  // No generated control approves or pays: every generated button only opens a card.
  const names = await screen.getByRole("button").allTextContents();
  expect(names.length).toBeGreaterThan(0);
  for (const n of names) expect(n).toMatch(/^Open (site [A-Za-z0-9_-]+ in the workspace|the [a-z]+ card →)$/);
  await expect(page.getByRole("button", { name: /^(approve|pay)/i })).toHaveCount(0);

  // A generated button only moves focus to the workspace card.
  await ask("Which posters show the old date?");
  await screen.getByRole("button", { name: /Open site B/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/c/${cid}$`));
  await expect(page.locator(`.site-card[data-placement-id="${siteB}"]`)).toHaveClass(/ask-focus/);

  expect(outside, "no request leaves the host").toEqual([]);
  expect(errors, "no console errors").toEqual([]);
});

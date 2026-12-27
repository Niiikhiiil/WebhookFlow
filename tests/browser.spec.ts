import { test, expect } from "@playwright/test";
test("route and inspect a signed playground event", async ({
  page,
  context,
}) => {
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => console.log(e.message));
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await click("Create account");
  const form = page.locator("form");
  await form.getByLabel("Name").fill("Browser test");
  await form.getByLabel("Email").fill(Date.now() + "@example.test");
  await form.getByLabel("Password").fill("browser-test-123");
  await form.getByRole("button").click();
  const create = async (button: string, name: string, url?: string) => {
    await click(button);
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    if (url) await dialog.getByLabel("Endpoint URL").fill(url);
    await click("Save");
  };
  await create("New organization", "Browser");
  await create("New project", "Demo");
  await create("New source", "Orders");
  await expect(page.getByText("Save this secret now")).toBeVisible();
  await click("Close");
  await click("Destinations");
  await create("New destination", "Mock", "http://127.0.0.1:4001/200");
  await expect(page.getByText("Mock", { exact: true })).toBeVisible();
  await click("Workflows");
  await click("Save workflow");
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await click("Events");
  const pg = await context.newPage();
  await pg.goto("http://localhost:3001");
  await expect(pg.locator("#source")).toHaveValue(/.+/);
  await pg.locator("#send").click();
  await expect(pg.locator("#result")).toContainText("jobs");
  await expect(page.getByText("order.completed")).toBeVisible();
  await click("Deliveries");
  await expect(page.getByText(/delivered/)).toBeVisible();
  await click("Inspect");
  await expect(page.getByRole("dialog")).toContainText("HTTP 200");
});

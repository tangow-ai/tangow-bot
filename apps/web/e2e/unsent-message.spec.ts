import { captureBothThemes, completeOnboarding, signup } from "./helpers";
import type { Page } from "./test";
import { expect, test } from "./test";

// A server that refuses one call cannot be set up through the API, so the send is intercepted;
// nothing here depends on HTTP caching.
async function loseSends(page: Page) {
  await page.route("**/rpc/threads/send", (route) => route.abort());
  return () => page.unroute("**/rpc/threads/send");
}

test("a message that did not leave comes back and can be sent again", async ({
  page,
}, testInfo) => {
  await signup(page, `unsent-${Date.now()}@tangow.test`, "password12", "Unsent Message");
  await completeOnboarding(page);
  const field = page.getByRole("combobox", { name: /^Message/ });
  const error = page.getByTestId("composer-error");
  const text = "Can you move my dentist appointment to Thursday afternoon?";

  const restore = await loseSends(page);
  await field.fill(text);
  await field.press("Enter");
  await expect(error).toHaveText("Argh, your message didn't send");
  await expect(field).toHaveValue(text);
  await captureBothThemes(page, testInfo, "unsent-message");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "unsent-message-390");

  await restore();
  await field.press("Enter");
  await expect(page.getByTestId("transcript").getByText(text, { exact: true })).toBeVisible();
  await expect(error).toBeHidden();
  await expect(field).toHaveValue("");
});

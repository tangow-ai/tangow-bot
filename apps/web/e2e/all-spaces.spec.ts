import { captureBothThemes, completeOnboarding, createNamedGroup, rpc, signup } from "./helpers";
import { expect, test } from "./test";

type Json = Record<string, unknown>;

// Three spaces of two or three sections, three to five channels each, and three or four bots:
// the lists come from the server and are swapped for this plan on their way to the page.
const PLAN = [
  {
    name: "Personal",
    sections: [
      {
        name: "Home",
        icon: "house",
        channels: ["Groceries", "Renovation", "Garden", "Holidays 2027"],
      },
      { name: "Health", icon: "beanies", channels: ["Running", "Doctor visits", "Meal plan"] },
      {
        name: "Money",
        icon: "safe",
        channels: ["Taxes", "Insurance", "Budget", "Savings", "Bills"],
      },
    ],
    bots: [
      ["Alfred", "mamie"],
      ["Warren", "roi"],
      ["Iris", "ivy"],
      ["Scout", "scout"],
    ],
  },
  {
    name: "Family",
    sections: [
      { name: "School", icon: "book", channels: ["Homework", "Parents' group", "Field trip"] },
      {
        name: "Weekends",
        icon: "suitcase",
        channels: ["Ski trip", "Birthday party", "Cinema club", "Board games"],
      },
    ],
    bots: [
      ["Maya", "princesse"],
      ["Léon", "viking"],
      ["Nina", "lotus"],
    ],
  },
  {
    name: "Tangow",
    sections: [
      {
        name: "Product",
        icon: "bulb",
        channels: ["Roadmap", "Design review", "Bugs", "Release notes", "Onboarding"],
      },
      { name: "Growth", icon: "briefcase", channels: ["Launch", "Newsletter", "Partners"] },
      { name: "Ops", icon: "clay", channels: ["Infra", "Support", "Hiring", "Billing"] },
    ],
    bots: [
      ["Writer", "savant"],
      ["Atlas", "atlas"],
      ["Genie", "genie"],
      ["Monk", "moine"],
    ],
  },
] as const;

// What has something new, and times a few minutes apart.
const UNREAD = new Set(["Groceries", "Taxes", "Alfred", "Bugs", "Launch", "Writer", "Support"]);
let clock = 0;
const nextTime = () => new Date(Date.now() - (clock++ * 47 + 3) * 60_000).toISOString();

function build(
  template: { bot: Json; group: Json; section: Json },
  spaceId: string,
  index: number,
) {
  const plan = PLAN[index]!;
  const botSections: Json[] = [];
  const groups: Json[] = [];
  const bots: Json[] = [];
  plan.sections.forEach((section, s) => {
    const sectionId = `${spaceId.slice(0, 8)}-sec-${s}`;
    botSections.push({
      ...template.section,
      id: sectionId,
      name: section.name,
      icon: section.icon,
      position: s,
    });
    for (const name of section.channels) {
      groups.push({
        ...template.group,
        id: `${spaceId.slice(0, 8)}-grp-${name.replace(/\W/g, "")}`,
        spaceId,
        name,
        pinned: false,
        muted: false,
        sectionId,
        unread: UNREAD.has(name),
        updatedAt: nextTime(),
      });
    }
  });
  for (const [name, character] of plan.bots) {
    bots.push({
      ...template.bot,
      id: `${spaceId.slice(0, 8)}-bot-${name}`,
      spaceId,
      name,
      avatarCharacter: character,
      sectionId: null,
      unread: UNREAD.has(name),
      updatedAt: nextTime(),
    });
  }
  return { bots, groups, botSections };
}

test("all spaces lists every space under its name, folds one and keeps it", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signup(page, `all-spaces-${Date.now()}@tangow.test`, "password12", "Test User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  // One real channel and section, so the plan's rows copy real shapes.
  const seed = await createNamedGroup(page, "Seed");
  await rpc(page, "botSections/create", { groupId: seed, name: "Seed section" });
  for (const name of ["Family", "Tangow"]) await rpc(page, "spaces/create", { name });
  type Lists = Json & { id: string; bots: Json[]; groups: Json[]; botSections: Json[] };
  const nav = await rpc<{ current: Lists; spaces: Lists[] }>(page, "spaces/list", {});
  const me = ((await rpc<Json>(page, "bootstrap", {})).me ?? {}) as { primaryBotId?: string };
  const currentId = nav.current.id;
  const primary = nav.current.bots.find((bot) => bot.id === me.primaryBotId);
  const ownSpace = nav.spaces.find((space) => space.id === currentId)!;
  const template = (lists: Lists) => ({
    bot: lists.bots.find((bot) => bot.id !== me.primaryBotId)!,
    group: lists.groups[0]!,
    section: nav.current.botSections[0]!,
  });
  const ordered = [currentId, ...nav.spaces.map((s) => s.id).filter((id) => id !== currentId)];
  const lists = new Map(
    ordered.map((id, i) => [
      id,
      { full: build(template(nav.current), id, i), lite: build(template(ownSpace), id, i) },
    ]),
  );
  const patchCurrent = (body: Json) => {
    const data = lists.get(currentId)!.full;
    body.bots = primary ? [primary, ...data.bots] : data.bots;
    body.groups = data.groups;
    body.botSections = data.botSections;
  };
  const patchSpaces = (spaces: Json[]) =>
    ordered.map((id, i) => {
      const lite = lists.get(id)!.lite;
      return {
        ...spaces.find((space) => space.id === id),
        name: PLAN[i]!.name,
        hasContent: true,
        bots: id === currentId && primary ? [primary, ...lite.bots] : lite.bots,
        groups: lite.groups,
        botSections: lite.botSections,
      };
    });
  await page.route("**/rpc/spaces/list", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { json: Json & { current: Json; spaces: Json[] } };
    patchCurrent(body.json.current);
    body.json.spaces = patchSpaces(body.json.spaces);
    await route.fulfill({ response, json: body });
  });
  await page.route("**/rpc/bootstrap", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { json: Json & { spaces?: Json[] } };
    patchCurrent(body.json);
    if (Array.isArray(body.json.spaces)) body.json.spaces = patchSpaces(body.json.spaces);
    await route.fulfill({ response, json: body });
  });

  await page.goto(`/app/${me.primaryBotId}`);
  const column = page.getByTestId("sidebar-column");
  const switcher = page.getByTestId("space-switcher");
  await expect(switcher).toHaveAccessibleName("Personal, switch space");
  await expect(column.getByRole("toolbar", { name: "Spaces" })).toBeVisible();

  // The menu's first entry lists every space; the header names it, on the last dot.
  await switcher.click();
  await page.getByRole("menuitemradio", { name: "All spaces" }).click();
  await expect(switcher).toHaveAccessibleName("All spaces, switch space");
  const dots = column.getByRole("toolbar", { name: "Spaces" }).getByRole("button");
  await expect(dots).toHaveCount(4);
  await expect(dots.last()).toHaveAttribute("aria-current", "true");
  const title = (name: string) =>
    column.locator("[data-space-block]").getByRole("button", { name: new RegExp(`^${name}`) });
  for (const space of PLAN)
    await expect(title(space.name)).toHaveAttribute("aria-expanded", "true");
  await expect(column.getByText("Board games")).toBeAttached();
  await captureBothThemes(page, testInfo, "all-spaces");

  // Scrolled into Family, its name stays at the top while its chats run under it.
  const list = column.locator(".rk-space-list");
  await list.evaluate((el) => {
    const family = el.querySelectorAll<HTMLElement>("[data-space-block]")[1]!;
    // Field trip's middle sits in the fade under Family's name, 44 to 88 px down.
    const row = [...family.querySelectorAll<HTMLElement>("button")].find((button) =>
      button.textContent?.includes("Field trip"),
    )!;
    el.scrollTop +=
      row.getBoundingClientRect().top - el.getBoundingClientRect().top + row.offsetHeight / 2 - 60;
  });
  await expect(list).toHaveAttribute("data-stuck", "");
  await expect(
    column.locator('[aria-hidden="true"]').getByText("Family", { exact: true }),
  ).toBeVisible();
  await captureBothThemes(page, testInfo, "all-spaces-scrolled");
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });

  // A click on a space's name folds it.
  await title("Personal").click();
  await expect(title("Personal")).toHaveAttribute("aria-expanded", "false");
  await expect(column.getByText("Groceries")).toHaveCount(0);
  // Both the view and the fold survive a reload.
  await page.reload();
  await expect(switcher).toHaveAccessibleName("All spaces, switch space");
  await expect(title("Personal")).toHaveAttribute("aria-expanded", "false");
  await expect(title("Family")).toHaveAttribute("aria-expanded", "true");
  await captureBothThemes(page, testInfo, "all-spaces-folded");

  // At phone width the list is the page, with the same view.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(switcher).toHaveAccessibleName("All spaces, switch space");
  await title("Personal").click();
  await expect(column.getByText("Groceries")).toBeVisible();
  await captureBothThemes(page, testInfo, "all-spaces-phone");
  await column.locator(".rk-space-list").evaluate((el) => {
    el.scrollTop = 420;
  });
  await expect(column.locator(".rk-space-list")).toHaveAttribute("data-stuck", "");
  await captureBothThemes(page, testInfo, "all-spaces-phone-scrolled");

  // The same menu returns to one space.
  await page.setViewportSize({ width: 1280, height: 800 });
  await switcher.click();
  await page.getByRole("menuitemradio", { name: /^Personal/ }).click();
  await expect(switcher).toHaveAccessibleName("Personal, switch space");
  await expect(dots.first()).toHaveAttribute("aria-current", "true");
  await expect(column.locator("[data-space-block]")).toHaveCount(0);
  // Back in All spaces at the top of the list, the name stuck before leaving is gone.
  await column.locator(".rk-space-list").evaluate((el) => {
    el.scrollTop = 0;
  });
  await switcher.click();
  await page.getByRole("menuitemradio", { name: "All spaces" }).click();
  await expect(column.locator("[data-space-block]")).toHaveCount(3);
  await expect(column.locator(".rk-space-list")).not.toHaveAttribute("data-stuck");
});

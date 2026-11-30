import { expect, it, vi } from "vitest";
import type { MobileMe, MobileSpace } from "./api";
import { rpc, selectSpace } from "./api";
import { followOnboarding } from "./primary-onboarding";

vi.mock("./api", () => ({
  rpc: vi.fn(async () => undefined),
  selectSpace: vi.fn(async () => true),
}));

const me = (needsOnboarding: boolean) =>
  ({ spaceId: "team", primaryBotId: "chief", needsOnboarding }) as MobileMe;
const spaces = [
  { id: "team", bots: [] },
  { id: "personal", bots: [{ id: "chief" }] },
] as unknown as MobileSpace[];

it("opens the model settings once in the personal space, then asks the primary bot's focus", async () => {
  const open = vi.fn();

  await followOnboarding(me(true), spaces, open);
  await followOnboarding(me(true), spaces, open);
  expect(selectSpace).toHaveBeenCalledWith("personal");
  expect(open).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalled();

  await followOnboarding(me(false), spaces, open);
  await followOnboarding(me(false), spaces, open);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("onboarding/promptFocus", { botId: "chief" });
});

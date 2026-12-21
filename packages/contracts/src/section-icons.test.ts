import { describe, expect, it } from "vitest";
import { pickSectionIcon, SECTION_ICON_IDS, sectionIconOrDefault } from "./section-icons.js";

describe("section icons", () => {
  it("picks the first icon for a person with no section", () => {
    expect(pickSectionIcon([])).toBe("briefcase");
  });

  it("picks the first icon, in catalog order, that is not used yet", () => {
    expect(pickSectionIcon(["briefcase", "house"])).toBe("beanies");
    expect(pickSectionIcon(["house", "beanies"])).toBe("briefcase");
  });

  it("picks the first of the least used icons once all are taken", () => {
    const allOnce = [...SECTION_ICON_IDS];
    expect(pickSectionIcon(allOnce)).toBe("briefcase");
    expect(pickSectionIcon([...allOnce, "briefcase", "safe"])).toBe("house");
  });

  it("ignores ids it does not know when counting", () => {
    expect(pickSectionIcon(["from-a-newer-server", "briefcase"])).toBe("house");
  });

  it("shows the first icon for a missing or unknown id", () => {
    expect(sectionIconOrDefault(undefined)).toBe("briefcase");
    expect(sectionIconOrDefault("from-a-newer-server")).toBe("briefcase");
    expect(sectionIconOrDefault("bulb")).toBe("bulb");
  });
});

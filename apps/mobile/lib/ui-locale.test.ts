import { describe, expect, it } from "vitest";
import { htmlLangForLocale, isUiLocale, normalizeUiLocale, resolveUiLocale } from "./ui-locale";

describe("isUiLocale", () => {
  it("accepts only supported locales", () => {
    expect(isUiLocale("de")).toBe(false);
    expect(isUiLocale("ko")).toBe(false);
    expect(isUiLocale("tr")).toBe(false);
    expect(isUiLocale("hi")).toBe(false);
    expect(isUiLocale("pt-BR")).toBe(false);
    expect(isUiLocale("ru")).toBe(true);
    expect(isUiLocale("fr")).toBe(true);
  });
});

describe("normalizeUiLocale", () => {
  it("maps regional tags onto supported locales", () => {
    expect(normalizeUiLocale("en-US")).toBe("en");
    expect(normalizeUiLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeUiLocale("zh")).toBe("zh-CN");
    expect(normalizeUiLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeUiLocale("zh-SG")).toBe("zh-CN");
    expect(normalizeUiLocale("ru-RU")).toBe("ru");
    expect(normalizeUiLocale("ru_KZ")).toBe("ru");
    expect(normalizeUiLocale("fr-CA")).toBe("fr");
  });

  it("does not fold Traditional Chinese into Simplified", () => {
    expect(normalizeUiLocale("zh-TW")).toBe("en");
    expect(normalizeUiLocale("zh-HK")).toBe("en");
    expect(normalizeUiLocale("zh-Hant")).toBe("en");
  });

  it("falls back to English for unknown locales and web-only languages", () => {
    expect(normalizeUiLocale("it-IT")).toBe("en");
    expect(normalizeUiLocale("de")).toBe("en");
    expect(normalizeUiLocale("de-DE")).toBe("en");
    expect(normalizeUiLocale("ko")).toBe("en");
    expect(normalizeUiLocale("ko-KR")).toBe("en");
    expect(normalizeUiLocale("tr")).toBe("en");
    expect(normalizeUiLocale("hi")).toBe("en");
    expect(normalizeUiLocale("pt")).toBe("en");
    expect(normalizeUiLocale("pt-BR")).toBe("en");
    expect(normalizeUiLocale("")).toBe("en");
    expect(normalizeUiLocale(null)).toBe("en");
  });
});

describe("htmlLangForLocale", () => {
  it("keeps Simplified Chinese on zh-CN", () => {
    expect(htmlLangForLocale("zh-CN")).toBe("zh-CN");
    expect(htmlLangForLocale("en")).toBe("en");
  });
});

describe("resolveUiLocale", () => {
  it("prefers the saved choice over env and device language", () => {
    expect(
      resolveUiLocale({
        stored: "zh-CN",
        envDefault: "zh-CN",
        deviceLanguage: "en-US",
      }),
    ).toBe("zh-CN");
  });

  it("uses the env default, then device language, then English", () => {
    expect(
      resolveUiLocale({
        stored: null,
        envDefault: "zh-CN",
        deviceLanguage: "en-US",
      }),
    ).toBe("zh-CN");
    expect(
      resolveUiLocale({
        stored: null,
        envDefault: null,
        deviceLanguage: "zh-CN",
      }),
    ).toBe("zh-CN");
    expect(
      resolveUiLocale({
        stored: null,
        envDefault: null,
        deviceLanguage: null,
      }),
    ).toBe("en");
  });
});

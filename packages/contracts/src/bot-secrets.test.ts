import { describe, expect, it } from "vitest";
import {
  ApiSecretDestination,
  BotSecretDestination,
  SecretHttpRequest,
  VaultPutInput,
  VaultUpdateInput,
} from "./bot-secrets.js";

const destination = {
  name: "example_api",
  origin: "https://api.example.test",
  auth: { type: "bearer" },
};

describe("credential contracts", () => {
  it.each([
    "http://api.example.test",
    "https://user:pass@api.example.test",
    "https://api.example.test/path",
    "https://api.example.test/path/..",
    "https://api.example.test?query=1",
    "https://api.example.test#fragment",
  ])("rejects non-origin destination %s", (origin) => {
    expect(BotSecretDestination.safeParse({ ...destination, origin }).success).toBe(false);
  });
  it.each([
    "Host",
    "Connection",
    "Content-Length",
    "Cookie",
    "Proxy-Authorization",
    "X-Forwarded-Host",
    "Sec-Fetch-Site",
    "X-Key\r\nHost",
  ])("rejects reserved or malformed header %s", (name) => {
    expect(
      BotSecretDestination.safeParse({ ...destination, auth: { type: "header", name } }).success,
    ).toBe(false);
  });
  it.each(["GET", "HEAD"])("rejects even an empty body on %s", (method) => {
    expect(
      SecretHttpRequest.safeParse({
        name: "example_api",
        url: destination.origin,
        method,
        body: "",
      }).success,
    ).toBe(false);
  });
  it("accepts a nameless login with five sites and no username", () => {
    expect(
      VaultPutInput.safeParse({
        origin: "https://login.example.test",
        auth: { type: "login" },
        value: "fake-password",
        otherOrigins: [1, 2, 3, 4].map((i) => `https://login${i}.example.test`),
        instructions: "x".repeat(500),
      }).success,
    ).toBe(true);
    expect(
      VaultPutInput.safeParse({ ...destination, name: undefined, value: "fake-key" }).success,
    ).toBe(false);
    expect(
      BotSecretDestination.safeParse({ ...destination, auth: { type: "basic" } }).success,
    ).toBe(false);
  });

  it.each(
    [
      ["http://login.example.test"],
      ["https://login.example.test/path"],
      ["https://API.example.test:443/"],
      ["https://login.example.test:443", "https://login.example.test/"],
      [1, 2, 3, 4, 5].map((i) => `https://login${i}.example.test`),
    ].map((sites) => ({ sites })),
  )("rejects invalid additional sites $sites", ({ sites }) => {
    expect(
      VaultUpdateInput.safeParse({ ...destination, auth: { type: "login" }, otherOrigins: sites })
        .success,
    ).toBe(false);
  });

  it("rejects secondary origins on API credentials and bounds the instructions", () => {
    const invalid = { ...destination, otherOrigins: ["https://other.example.test"] };
    expect(ApiSecretDestination.safeParse(invalid).success).toBe(false);
    expect(VaultPutInput.safeParse({ ...invalid, value: "fake-key" }).success).toBe(false);
    expect(VaultUpdateInput.safeParse(invalid).success).toBe(false);
    expect(
      VaultUpdateInput.safeParse({ ...destination, instructions: "x".repeat(501) }).success,
    ).toBe(false);
  });

  it("accepts ordinary authentication and bounds request inputs", () => {
    expect(BotSecretDestination.parse(destination)).toEqual(destination);
    expect(
      BotSecretDestination.safeParse({
        ...destination,
        auth: { type: "header", name: "X-Api-Key" },
      }).success,
    ).toBe(true);
    expect(
      SecretHttpRequest.safeParse({ name: "example_api", url: destination.origin, body: "body" })
        .success,
    ).toBe(false);
    expect(
      SecretHttpRequest.safeParse({
        name: "example_api",
        url: destination.origin,
        method: "POST",
        body: "x".repeat(100_001),
      }).success,
    ).toBe(false);
  });
});

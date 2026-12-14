import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const composeDir = path.resolve(import.meta.dirname, "../../compose");
const caddyfiles = ["Caddyfile.prod", "Caddyfile.cloudflare.example"];

describe.each(caddyfiles)("%s deployment retry", (filename) => {
  const config = readFileSync(path.join(composeDir, filename), "utf8");

  it("bounds retries while an application container is being recreated", () => {
    expect(config).toContain("(deploy_retry) {");
    expect(config).toContain("lb_try_duration 10s");
    expect(config).toContain("lb_try_interval 250ms");
  });

  it("applies the retry policy to every API and web upstream", () => {
    for (const upstream of ["api:3100", "web:5173"]) {
      const all = config.match(new RegExp(`reverse_proxy ${upstream}\\b`, "g")) ?? [];
      const retried =
        config.match(
          new RegExp(`reverse_proxy ${upstream} \\{\\s*import deploy_retry\\s*\\}`, "g"),
        ) ?? [];
      expect(all.length).toBeGreaterThan(0);
      expect(retried).toHaveLength(all.length);
    }
  });

  it("sends OAuth discovery to the API before the web fallback", () => {
    const discovery = config.search(/handle \/\.well-known\/oauth-\* \{\s*reverse_proxy api:3100/);
    expect(discovery).toBeGreaterThan(-1);
    expect(discovery).toBeLessThan(config.search(/\n\thandle \{/));
  });
});

import { describe, expect, it } from "vitest";
import catalog from "../src/catalog.json";
import { extractCatalog } from "../scripts/extract-catalog.mjs";
import appJs from "../dist/app.js?raw";

describe("src/catalog.json", () => {
  it("matches the products in dist/app.js (run `node scripts/extract-catalog.mjs` after editing products)", () => {
    const fresh = extractCatalog(appJs);
    expect(catalog).toEqual(fresh);
  });
});

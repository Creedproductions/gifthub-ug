#!/usr/bin/env node
// Reads the product catalogue out of dist/app.js and writes src/catalog.json so the
// Worker can verify prices server-side. Run after changing products in dist/app.js:
//   node scripts/extract-catalog.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
/** Parses a literal like {'Simple':0,'Grand':80000} without evaluating code. */
function numberMap(literal) {
  return Object.fromEntries([...literal.matchAll(/'((?:[^'\\]|\\.)*)':(\d+)/g)].map((m) => [m[1].replace(/\\(.)/g, "$1"), Number(m[2])]));
}

export function extractCatalog(appJs) {
  const block = appJs.match(/const products = \[(.*?)\n\];/s)?.[1];
  if (!block) throw new Error("products array not found in dist/app.js");
  const extras = appJs.match(/const packageExtras = (\{[^}]*\});/)?.[1];
  const fees = appJs.match(/const deliveryFees = (\{[^}]*\});/)?.[1];
  if (!extras || !fees) throw new Error("packageExtras / deliveryFees not found in dist/app.js");
  const products = [];
  for (const line of block.split("\n")) {
    if (!/^\s*\{id:/.test(line)) continue;
    const id = line.match(/\{id:'([^']*)'/)?.[1];
    const name = line.match(/,name:'([^']*)'/)?.[1];
    const price = Number(line.match(/,price:(\d+)/)?.[1]);
    const options = line.match(/,options:\[([^\]]*)\]/)?.[1] ?? "";
    const choicePrices = line.match(/,choicePrices:(\{[^}]*\})/)?.[1];
    if (!id || !name || !Number.isFinite(price)) throw new Error(`Could not parse product line: ${line.slice(0, 80)}`);
    products.push({
      id,
      name,
      price,
      options: [...options.matchAll(/'([^']*)'/g)].map((m) => m[1]),
      choicePrices: choicePrices ? numberMap(choicePrices) : undefined,
    });
  }
  return {
    packageExtras: numberMap(extras),
    deliveryFees: numberMap(fees),
    products,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const catalog = extractCatalog(readFileSync(join(root, "dist/app.js"), "utf8"));
  writeFileSync(join(root, "src/catalog.json"), JSON.stringify(catalog, null, 1) + "\n");
  console.log(`Wrote src/catalog.json with ${catalog.products.length} products`);
}

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const versionFile = resolve(root, "VERSION");
const version = readFileSync(versionFile, "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`VERSION không hợp lệ: ${version}`);
}

function updateJson(path, key, value) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  data[key] = value;
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

updateJson(resolve(here, "../package.json"), "version", version);
updateJson(resolve(here, "../src-tauri/tauri.conf.json"), "version", version);

const cargoPath = resolve(here, "../src-tauri/Cargo.toml");
let cargo = readFileSync(cargoPath, "utf8");
cargo = cargo.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`);
writeFileSync(cargoPath, cargo);

const manifestPath = resolve(root, "ai-assistant-extension/manifest.json");
let extensionVersion = "0.0.0";
try {
  extensionVersion = JSON.parse(readFileSync(manifestPath, "utf8")).version || extensionVersion;
} catch {
  // Extension có thể không có trong bản build tối giản.
}
writeFileSync(
  resolve(here, "../src/version.ts"),
  `// Tệp sinh tự động bởi scripts/sync-version.mjs — không sửa tay.\nexport const APP_VERSION = ${JSON.stringify(version)};\nexport const EXTENSION_VERSION = ${JSON.stringify(extensionVersion)};\n`,
);
console.log(`Version synced: app=${version}, extension=${extensionVersion}`);

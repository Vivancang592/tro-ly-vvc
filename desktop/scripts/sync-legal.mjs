import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, "../../EULA.md");
const mdTarget = resolve(here, "../public/eula.md");
const txtTarget = resolve(here, "../public/eula.txt");
const rootTxt = resolve(here, "../../EULA.txt");

function markdownToText(markdown) {
  return markdown
    .replace(/^---+\s*$/gm, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim() + "\n";
}

const sourceText = readFileSync(source, "utf8");
mkdirSync(dirname(mdTarget), { recursive: true });
copyFileSync(source, mdTarget);
const plain = markdownToText(sourceText);
writeFileSync(rootTxt, plain);
writeFileSync(txtTarget, plain);
console.log("Synced EULA.md and generated EULA.txt (plain text)");

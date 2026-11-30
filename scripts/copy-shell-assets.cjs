/**
 * Copies the shell's non-TS runtime assets next to the emitted JS in dist/
 * (tsc only emits .ts): the sandboxed preload and the plain-HTML UI files.
 */
const { copyFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");

const base = join(__dirname, "..");
const { readdirSync } = require("node:fs");
const copies = [
  ["electron/preload.cjs", "dist/electron/preload.cjs"],
  ["src/ui/index.html", "dist/src/ui/index.html"],
  ["src/ui/styles.css", "dist/src/ui/styles.css"],
  ["src/ui/app.js", "dist/src/ui/app.js"],
  ["src/ui/assets/logo.png", "dist/src/ui/assets/logo.png"],
  ["src/ui/assets/logo.svg", "dist/src/ui/assets/logo.svg"],
  ["src/ui/assets/icon.ico", "dist/src/ui/assets/icon.ico"],
  ["node_modules/motion/dist/motion.js", "dist/src/ui/vendor/motion.js"],
];
for (const file of readdirSync(join(base, "src/ui/fonts"))) {
  copies.push([`src/ui/fonts/${file}`, `dist/src/ui/fonts/${file}`]);
}

for (const [from, to] of copies) {
  mkdirSync(join(base, to, ".."), { recursive: true });
  copyFileSync(join(base, from), join(base, to));
}
console.log("shell assets copied: " + copies.length);

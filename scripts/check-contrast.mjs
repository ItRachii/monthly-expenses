// Checks the theme tokens in src/app/globals.css against WCAG contrast.
// Run: node scripts/check-contrast.mjs. Exits 1 if any check fails.
//
// Text tokens need 4.5:1 on the page and the card in both themes, and on the
// tinted status pills (Personal, a group, Not added). Button text is white on
// primary and on both ends of the brand gradient. Bars need 3:1.
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8").replace(/\r/g, "");

function block(selector) {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`No ${selector} block in globals.css`);
  const open = css.indexOf("{", start);
  const body = css.slice(open, css.indexOf("}", open));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const channels = (v) =>
  v.startsWith("#") ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : v.split(/\s+/).map(Number);
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** A colour at some opacity over a background, as the browser paints it. */
const over = (fg, bg, alpha) => fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)));

const WHITE = [255, 255, 255];
const themes = [
  ["dark", ':root,\n[data-theme="dark"]'],
  ["light", '[data-theme="light"]'],
];
let failed = 0;

for (const [name, selector] of themes) {
  const tokens = block(selector);
  const c = (key) => channels(tokens[`c-${key}`] ?? tokens[key]);
  const check = (label, value, min) => {
    const ok = value >= min;
    if (!ok) failed++;
    console.log(`  ${ok ? "ok  " : "FAIL"} ${label.padEnd(40)} ${value.toFixed(2)}  (min ${min})`);
  };

  console.log(`\n${name}`);
  for (const bg of ["background", "surface"]) {
    for (const fg of ["ink", "muted", "primary-light", "positive", "negative", "warning"]) {
      check(`${fg} on ${bg}`, ratio(c(fg), c(bg)), 4.5);
    }
  }
  // StatusPill (statements/SpendRow.tsx): text over its own tint on the card.
  for (const [tint, text, alpha] of [
    ["positive", "positive", 0.1],
    ["primary", "primary-light", 0.15],
    ["warning", "warning", 0.1],
    ["negative", "negative", 0.1],
  ]) {
    check(`${text} on ${tint}/${alpha * 100} pill`, ratio(c(text), over(c(tint), c("surface"), alpha)), 4.5);
  }
  check("white on primary", ratio(WHITE, c("primary")), 4.5);
  check("white on gradient start", ratio(WHITE, c("g-from")), 4.5);
  check("white on gradient end", ratio(WHITE, c("g-to")), 4.5);
  check("primary bar on surface", ratio(c("primary"), c("surface")), 3);
}

process.exit(failed ? 1 : 0);

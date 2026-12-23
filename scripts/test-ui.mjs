// Install jsdom under .qa as described in VERIFICATION.md. This runs without a native window.
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "vite";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
const { JSDOM } = createRequire(
  new URL("../.qa/package.json", import.meta.url),
)("jsdom");
const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: "https://sift.invalid/",
  pretendToBeVisual: true,
});
const w = dom.window;
const reduced = process.argv.includes("--reduced");
Object.defineProperty(globalThis, "localStorage", {
  value: w.localStorage,
  configurable: true,
});
Object.assign(globalThis, {
  window: w,
  document: w.document,
  HTMLElement: w.HTMLElement,
  Node: w.Node,
  isTauri: true,
  matchMedia: () => ({
    matches: reduced,
    addEventListener() {},
    removeEventListener() {},
  }),
  requestAnimationFrame: (fn) =>
    w.requestAnimationFrame(() => fn(performance.now())),
  cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
});
w.HTMLElement.prototype.scrollTo = () => {};
w.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
w.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
const drive = (root, free, kind = "Ổ nội bộ", fs = "NTFS") => ({
  name: root + ":",
  root: root + ":\\",
  total: 1000 * 1024 ** 3,
  free: free * 1024 ** 3,
  kind,
  system: root === "C",
  fs,
});
const drives = [
  drive("C", 860),
  drive("D", 450),
  drive("E", 555),
  drive("G", 800, "Ổ rời"),
  drive("H", 900, "Ổ rời", "exFAT"),
];
const single = process.argv.includes("--single");
if (single) drives.splice(1);
let profile = null;
const calls = [];
mockWindows("main");
mockIPC(async (cmd, data) => {
  calls.push(cmd);
  switch (cmd) {
    case "profile":
      return profile;
    case "drives":
      return drives;
    case "configure":
      profile = { drive: data.drive, serial: null };
      return profile;
    case "history":
    case "vault_entries":
      return [];
    case "progress":
      return { state: "idle" };
    case "plugin:window|set_theme":
      return;
    default:
      throw Error("Unexpected command " + cmd);
  }
});
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: "custom",
});
const one = (s) => document.querySelector(s);
const all = (s) => Array.from(document.querySelectorAll(s));
const ready = async (selector) => {
  for (let i = 0; i < 150; i++) {
    if (one(selector)) return one(selector);
    await wait(20);
  }
  throw Error("Missing " + selector + " in " + document.body.textContent);
};
const click = async (selector) => {
  (await ready(selector)).click();
  await wait(65);
};
const lang = async (language) => {
  const field = one(".language select");
  field.value = language;
  field.dispatchEvent(new w.Event("change", { bubbles: true }));
  await wait(50);
  assert.equal(document.documentElement.lang, language);
};
try {
  await server.ssrLoadModule("/src/main.tsx");
  if (!reduced) {
    assert.equal((await ready(".intro svg")).getAttribute("width"), "116");
    assert.equal(one(".dial"), null);
    one(".intro").dispatchEvent(new w.Event("animationend", { bubbles: true }));
  }
  await ready(".access-facts");
  assert.deepEqual(calls, ["profile"]);
  assert.match(one("h1").textContent, /Cho phép/);
  await lang("en");
  assert.match(one("h1").textContent, /Allow Sift/);
  assert.equal(calls.includes("drives"), false);
  await click(".setup-foot .primary");
  assert.equal(all(".drive-overview").length, drives.length);
  await click(".setup-foot .primary");
  assert.equal(all(".drive-choice").length, single ? 1 : 4);
  assert.match(
    one('.drive-choice[aria-checked="true"]').textContent,
    single ? /Scan only/ : /^E:/,
  );
  await click(".setup-foot .primary");
  await ready(".device");
  assert.equal(profile.drive, single ? "" : "E:\\");
  assert.equal(all(".device").length, single ? 1 : 4);
  assert.equal(
    all(".device").some((d) => d.textContent.includes("E:")),
    false,
  );
  assert.equal(one("h1").textContent, "Overview");
  const gauge = () => Number.parseInt(one(".dial b").textContent);
  const bar = () => Number(one(".bar i").style.transform.slice(7, -1));
  const initial = gauge();
  const expected = Math.round(
    100 *
      (1 -
        drives.reduce((s, d) => s + d.free, 0) /
          drives.reduce((s, d) => s + d.total, 0)),
  );
  if (!reduced) {
    assert.ok(initial < expected / 4);
    await wait(580);
    assert.ok(gauge() > initial && gauge() < expected);
    assert.ok(bar() > 0.1 && bar() < 0.9);
    console.log("Midpoint", gauge(), "%", bar().toFixed(2));
    await wait(900);
  }
  assert.equal(gauge(), expected);
  assert.equal(bar(), 1);
  await click(".device");
  await click("aside nav:last-child button");
  await click(".mode-switch button:last-child");
  assert.equal(one(".api-host h3").textContent, "Add provider");
  assert.equal(one("#api-preset"), null);
  assert.ok(!one(".api-host").textContent.includes("FreeLLMAPI"));
  await lang("vi");
  assert.equal(one("h1").textContent, "Cài đặt");
  assert.equal(one(".api-host h3").textContent, "Thêm nhà cung cấp");
  assert.equal(localStorage.getItem("sift-language"), "vi");
  await click(".mode-switch button:nth-child(2)");
  assert.equal(one("#sift-key"), null);
  await click("aside nav:first-of-type button");
  assert.equal(
    one('.device[aria-checked="true"] .drive-name b').textContent.includes(
      "C:",
    ),
    true,
  );
  if (!reduced) assert.ok(gauge() < expected / 3);
  await click("aside nav:last-child button:last-child");
  assert.equal(all("dialog h3").length, 5);
  console.log("Passed setup, scope, language, providers, help and motion", {
    single,
    reduced,
    initial,
    expected,
  });
} finally {
  await server.close();
  w.close();
}

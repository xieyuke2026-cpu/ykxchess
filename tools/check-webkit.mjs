// WebKit check: simulate service worker fetch handler offline.
// Catches respondWith(undefined) -> "WebKit encountered an internal error".
import { readFileSync } from "fs";
import vm from "vm";
for (const path of process.argv.slice(2)) {
  const src = readFileSync(path, "utf8");
  let fetchHandler;
  const sandbox = {
    self: { addEventListener: (t, fn) => { if (t === "fetch") fetchHandler = fn; },
            skipWaiting() {}, clients: { claim() {} } },
    caches: { open: async () => ({ addAll: async () => {}, put: async () => {} }),
              keys: async () => [], delete: async () => true,
              match: async () => undefined },
    fetch: async () => { throw new Error("offline"); },
    URL, Response, console
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  let responded;
  fetchHandler({ request: { method: "GET", url: "https://x.pages.dev/" },
                 respondWith: (p) => { responded = p; } });
  const res = await responded;
  if (!res || typeof res.status !== "number") {
    console.error("FAIL", path, "respondWith resolved to", res);
    process.exit(1);
  }
  console.log("OK", path, "offline status", res.status);
}

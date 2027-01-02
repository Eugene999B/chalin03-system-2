// Temporary production maintenance switch. Set to false only when authorized to reopen.
export const MAINTENANCE_ENABLED = false;
const NOTICE = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta name=\"theme-color\" content=\"#101d28\"><title>System update | Chalin03</title><style>\n*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#101d28;color:#f7f9fb;font-family:system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif}main{width:min(100%,540px);padding:clamp(28px,6vw,52px);background:#172936;border:1px solid #304553;border-radius:20px;box-shadow:0 24px 80px #0004}.brand{display:flex;align-items:center;gap:12px;letter-spacing:.07em;font-size:13px;font-weight:800;color:#f0c66d}.mark{display:grid;place-items:center;width:42px;height:42px;border:1px solid #d7af5e;border-radius:11px;font-size:20px}.line{height:3px;width:50px;border-radius:3px;background:#e0b858;margin:32px 0 23px}h1{font-size:clamp(29px,6vw,44px);line-height:1.12;letter-spacing:-.04em;margin:0 0 18px}p{line-height:1.65;color:#c4d0d7;font-size:16px;margin:0 0 16px}.status{display:flex;align-items:center;gap:10px;border-top:1px solid #304553;padding-top:20px;margin-top:28px;font-size:14px;color:#f0c66d;font-weight:600}.dot{width:9px;height:9px;border-radius:50%;background:#f0c66d;box-shadow:0 0 0 5px #f0c66d20}a{display:inline-block;margin-top:25px;color:#f7f9fb;font-size:14px;text-decoration:underline;text-underline-offset:4px}footer{margin-top:18px;color:#91a6b1;font-size:12px}</style></head><body><main><div class=\"brand\"><span class=\"mark\" aria-hidden=\"true\">C</span>CHALIN03 COMPANY LIMITED</div><div class=\"line\"></div><h1>System update in progress</h1><p>Our website and staff portal are temporarily unavailable while we carry out an important system update.</p><p>All system operations are paused. Please check back once the update is complete. Thank you for your patience.</p><div class=\"status\" role=\"status\"><span class=\"dot\" aria-hidden=\"true\"></span>Temporarily unavailable</div><a href=\"/\">Check availability</a><footer>Chalin03 Company Limited</footer></main></body></html>";
const MESSAGE = "Chalin03 is temporarily unavailable while a system update is in progress. Please try again when the update is complete.";
const WORKER = `self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.mode === "navigate") event.respondWith(fetch(event.request, {cache:"no-store"}));
});`;
export function maintenanceResponse(request) {
  const url = new URL(request.url);
  const read = request.method === "GET" || request.method === "HEAD";
  const headers = {"Cache-Control":"no-store, max-age=0, must-revalidate","Retry-After":"900","X-Chalin03-Maintenance":"active","X-Content-Type-Options":"nosniff"};
  if (read && url.pathname === "/sw.js") {
    headers["Content-Type"] = "application/javascript; charset=utf-8";
    headers["Service-Worker-Allowed"] = "/";
    return new Response(request.method === "HEAD" ? null : WORKER, {status:200,headers});
  }
  const api = /^\/api(?:\/|$)/i.test(url.pathname);
  const nav = request.headers.get("sec-fetch-mode") === "navigate" || url.searchParams.has("__chalin03_sw_release");
  const html = read && !api && (nav || (request.headers.get("accept") || "").includes("text/html") || url.pathname === "/");
  headers["Content-Type"] = html ? "text/html; charset=utf-8" : "application/json; charset=utf-8";
  if (html) headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'";
  const payload = html ? NOTICE : JSON.stringify({success:false,code:"SYSTEM_UPDATING",message:MESSAGE});
  // A navigation needs an OK notice for existing service workers' verified-shell recovery.
  // API requests and non-browser requests remain true HTTP 503 responses.
  return new Response(request.method === "HEAD" ? null : payload, {status:html && nav ? 200 : 503,headers});
}

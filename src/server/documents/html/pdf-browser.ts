import "server-only";

/**
 * HTML design → PDF with headless Chromium (docs/22 §12.5): the exact print of the page, A4, backgrounds on.
 * On Vercel: @sparticuz/chromium (bundled binary, see next.config.ts). Locally: the installed Chrome or Edge,
 * or CHROME_PATH. Nothing is stored; the bytes go straight to the response or the ZIP.
 */
import { existsSync } from "node:fs";
import type { Browser } from "puppeteer-core";

const LOCAL_BROWSERS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

async function launch(): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;
  const local = process.env.CHROME_PATH || (process.env.VERCEL ? null : LOCAL_BROWSERS.find((p) => existsSync(p)));
  if (local) {
    return puppeteer.launch({ executablePath: local, headless: true, args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"] });
  }
  const chromium = (await import("@sparticuz/chromium")).default;
  chromium.setGraphicsMode = false;
  return puppeteer.launch({
    args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
    executablePath: await chromium.executablePath(),
    headless: "shell",
    defaultViewport: { width: 794, height: 1123, deviceScaleFactor: 1 },
  });
}

/** Runs `fn` with one browser (several documents share it, e.g. the batch ZIP) and always closes it. */
export async function withPdfBrowser<T>(fn: (toPdf: (html: string) => Promise<Uint8Array>) => Promise<T>): Promise<T> {
  const browser = await launch();
  try {
    const toPdf = async (html: string) => {
      const page = await browser.newPage();
      try {
        await page.setJavaScriptEnabled(false);
        await page.setContent(html, { waitUntil: "load", timeout: 20_000 });
        const bytes = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
        return new Uint8Array(bytes);
      } finally {
        await page.close().catch(() => undefined);
      }
    };
    return await fn(toPdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export const htmlToPdf = (html: string) => withPdfBrowser((toPdf) => toPdf(html));

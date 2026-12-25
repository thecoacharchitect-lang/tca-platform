/** Draws post images with no person involved: the dashboard's own drawing code, run in Cloudflare Browser Rendering. */
import puppeteer from "@cloudflare/puppeteer";
import { GENERATED } from "./assets.generated";
import type { Draw } from "./generate";

export function browserDraw(binding: unknown): Draw {
  return async (post, brand, name, layout, look) => {
    const browser = await puppeteer.launch(binding as any);
    try {
      const page = await browser.newPage();
      await page.setContent("<!DOCTYPE html><meta charset=utf-8><p></p>");
      await page.addScriptTag({ content: GENERATED["creative.js"].body });
      const images = (await page.evaluate(
        // Runs inside the headless browser.
        (p: any, o: any) => (globalThis as any).TCACreative.make(p, o),
        post as any,
        { brand, name, layout, ...look } as any,
      )) as string[];
      return images.map((b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    } finally {
      await browser.close();
    }
  };
}

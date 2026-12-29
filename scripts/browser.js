import { chromium } from "playwright-core";

// Use an installed browser. The studio needs H.264 and AAC playback support.
export async function launchBrowser() {
  if (process.env.VC_CHROME)
    return chromium.launch({ executablePath: process.env.VC_CHROME });
  try {
    return await chromium.launch({ channel: "chrome" });
  } catch (error) {
    if (!/not found|doesn't exist/i.test(error.message)) throw error;
    return chromium.launch();
  }
}

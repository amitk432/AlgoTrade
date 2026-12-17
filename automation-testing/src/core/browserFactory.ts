import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type LaunchOptions,
} from "@playwright/test";
import { resolveBrowserProfile, type BrowserProfile } from "../../config/browser_config";

export async function launchBrowser(overrides: Partial<BrowserProfile> = {}): Promise<Browser> {
  const profile = { ...resolveBrowserProfile(), ...overrides };
  const launchOpts: LaunchOptions = { headless: profile.headless };
  if (profile.browser === "chrome") {
    return chromium.launch({
      ...launchOpts,
      channel: "chrome",
      args: ["--use-gl=angle", "--use-angle=swiftshader-webgl", "--enable-webgl", "--ignore-gpu-blocklist"],
    });
  }
  if (profile.browser === "firefox") return firefox.launch(launchOpts);
  if (profile.browser === "webkit") return webkit.launch(launchOpts);
  return chromium.launch({
    ...launchOpts,
    args: ["--use-gl=angle", "--use-angle=swiftshader-webgl", "--enable-webgl", "--ignore-gpu-blocklist"],
  });
}

export async function createIsolatedContext(
  browser: Browser,
  baseURL: string,
  profileOverrides: Partial<BrowserProfile> = {},
): Promise<BrowserContext> {
  const profile = { ...resolveBrowserProfile(), ...profileOverrides };
  return browser.newContext({
    baseURL,
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    reducedMotion: profile.reducedMotion,
    serviceWorkers: "block",
    acceptDownloads: true,
  });
}

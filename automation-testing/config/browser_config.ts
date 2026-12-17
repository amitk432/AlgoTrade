import { devices, type PlaywrightTestProject } from "@playwright/test";

export type SupportedBrowser =
  | "chromium"
  | "chrome"
  | "firefox"
  | "webkit"
  | "mobile-chromium"
  | "mobile-webkit";

export interface BrowserProfile {
  name: SupportedBrowser;
  browser: "chromium" | "chrome" | "firefox" | "webkit";
  viewport: { width: number; height: number };
  headless: boolean;
  deviceScaleFactor: number;
  isMobile: boolean;
  reducedMotion: "reduce" | "no-preference";
  useDevicePreset?: Partial<PlaywrightTestProject["use"]>;
}

export const VIEWPORTS = {
  mobileSmall: { width: 360, height: 800 },
  mobile375: { width: 375, height: 667 },
  mobile: { width: 390, height: 844 },
  mobileLarge: { width: 430, height: 932 },
  tablet: { width: 768, height: 1024 },
  laptop1024: { width: 1024, height: 768 },
  laptop: { width: 1280, height: 800 },
  desktop1440: { width: 1440, height: 900 },
  desktop1920: { width: 1920, height: 1080 },
} as const;

export function resolveBrowserProfile(): BrowserProfile {
  const raw = (process.env.BROWSER ?? "chromium").toLowerCase();
  const headless = process.env.HEADLESS !== "false";

  if (raw === "chrome") {
    return {
      name: "chrome",
      browser: "chrome",
      viewport: VIEWPORTS.desktop1440,
      headless,
      deviceScaleFactor: 1,
      isMobile: false,
      reducedMotion: "reduce",
    };
  }
  if (raw === "firefox") {
    return {
      name: "firefox",
      browser: "firefox",
      viewport: VIEWPORTS.desktop1440,
      headless,
      deviceScaleFactor: 1,
      isMobile: false,
      reducedMotion: "reduce",
      useDevicePreset: { ...devices["Desktop Firefox"] },
    };
  }
  if (raw === "webkit") {
    return {
      name: "webkit",
      browser: "webkit",
      viewport: VIEWPORTS.desktop1440,
      headless,
      deviceScaleFactor: 1,
      isMobile: false,
      reducedMotion: "reduce",
      useDevicePreset: { ...devices["Desktop Safari"] },
    };
  }
  if (raw === "mobile-chromium") {
    return {
      name: "mobile-chromium",
      browser: "chromium",
      viewport: VIEWPORTS.mobile,
      headless,
      deviceScaleFactor: 2,
      isMobile: true,
      reducedMotion: "reduce",
      useDevicePreset: {
        ...devices["Pixel 7"],
        channel: process.env.QA_CHROMIUM_CHANNEL,
      },
    };
  }
  if (raw === "mobile-webkit") {
    return {
      name: "mobile-webkit",
      browser: "webkit",
      viewport: VIEWPORTS.mobile,
      headless,
      deviceScaleFactor: 3,
      isMobile: true,
      reducedMotion: "reduce",
      useDevicePreset: { ...devices["iPhone 13"] },
    };
  }
  return {
    name: "chromium",
    browser: "chromium",
    viewport: VIEWPORTS.desktop1440,
    headless,
    deviceScaleFactor: 1,
    isMobile: false,
    reducedMotion: "reduce",
    useDevicePreset: {
      ...devices["Desktop Chrome"],
      channel: process.env.QA_CHROMIUM_CHANNEL,
    },
  };
}

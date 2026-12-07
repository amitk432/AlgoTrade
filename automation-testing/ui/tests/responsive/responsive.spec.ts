import { expect, test } from "../../pages/local-test";
import { BasePage } from "../../pages/BasePage";

const VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 800 },
  { name: "mobile-375", width: 375, height: 667 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-430", width: 430, height: 932 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1024", width: 1024, height: 768 },
  { name: "desktop-1280", width: 1280, height: 720 },
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "desktop-1920", width: 1920, height: 1080 },
];

for (const vp of VIEWPORTS) {
  test(`@responsive Layout has zero horizontal overflow at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const bp = new BasePage(page);
    await bp.goto("/");
    await bp.assertNoHorizontalOverflow();
    await expect(page.locator("main")).toBeVisible();
  });
}

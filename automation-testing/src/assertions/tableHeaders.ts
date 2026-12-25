import { expect, type Page } from "@playwright/test";

/** Every visible table header uses the one theme from Design.md, "Tables", and lines up with the cells under it. */
export async function expectTableHeaderTheme(page: Page) {
  // Retried: for one frame after a resize, cells still report the padding of the previous layout.
  await expect(async () => {
    const headers = await page.locator("thead th:visible").evaluateAll((cells) => cells.map((cell) => {
      const th = cell as HTMLTableCellElement;
      const css = getComputedStyle(th);
      const below = th.closest("table")!.querySelector<HTMLTableRowElement>("tbody tr");
      const td = below && below.cells.length === (th.parentElement as HTMLTableRowElement).cells.length ? getComputedStyle(below.cells[th.cellIndex]) : css;
      return {
        name: th.innerText.trim() || th.getAttribute("aria-label"),
        style: [css.fontSize, css.fontWeight, css.textTransform, css.paddingTop, css.borderBottomWidth].join(" "),
        fits: th.scrollWidth <= th.clientWidth + 1,
        aligned: !th.innerText.trim() || css.textAlign === td.textAlign && css.paddingLeft === td.paddingLeft && css.paddingRight === td.paddingRight,
      };
    }));
    expect(headers.length).toBeGreaterThan(0);
    expect(headers.filter((h) => h.style !== "13px 500 none 8px 0px" || !h.aligned || !h.fits || !h.name)).toEqual([]);
  }).toPass({ timeout: 5_000 });
}

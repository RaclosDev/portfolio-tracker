import { describe, expect, it } from "vitest";
import { preventIOSFocusZoom } from "./iosNoFocusZoom.ts";

const IPHONE = {
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15",
  platform: "iPhone",
  maxTouchPoints: 5,
};
const IPAD = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
  platform: "MacIntel",
  maxTouchPoints: 5,
};
const MAC = { ...IPAD, maxTouchPoints: 0 };
const ANDROID = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0",
  platform: "Linux armv8l",
  maxTouchPoints: 5,
};

function pageWith(content: string) {
  const meta = { content } as HTMLMetaElement;
  return { meta, page: { querySelector: () => meta } as unknown as Document };
}

describe("preventIOSFocusZoom", () => {
  it("fija la escala en el iPhone para que escribir no amplíe la página", () => {
    const { meta, page } = pageWith("width=device-width, initial-scale=1");
    preventIOSFocusZoom(page, IPHONE);
    expect(meta.content).toBe(
      "width=device-width, initial-scale=1, maximum-scale=1",
    );
  });

  it("también en el iPad, que se presenta como un Mac táctil", () => {
    const { meta, page } = pageWith("width=device-width");
    preventIOSFocusZoom(page, IPAD);
    expect(meta.content).toContain("maximum-scale=1");
  });

  it("no toca Android ni el ordenador, donde no amplía y bloquearía el pellizco", () => {
    for (const device of [ANDROID, MAC]) {
      const { meta, page } = pageWith("width=device-width, initial-scale=1");
      preventIOSFocusZoom(page, device);
      expect(meta.content).toBe("width=device-width, initial-scale=1");
    }
  });

  it("no lo añade dos veces", () => {
    const { meta, page } = pageWith("width=device-width, maximum-scale=1");
    preventIOSFocusZoom(page, IPHONE);
    expect(meta.content).toBe("width=device-width, maximum-scale=1");
  });
});

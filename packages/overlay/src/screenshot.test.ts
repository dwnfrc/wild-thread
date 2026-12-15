import { afterEach, describe, expect, test, vi } from "vitest";
import { captureFromScreen } from "./screenshot";

type Drawn = { args: number[]; width: number; height: number };

/** happy-dom draws nothing: the canvas records what is drawn on it, and encodes to a small WebP. */
function fakeCanvas() {
  const drawn: Drawn[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: (_image: unknown, ...args: number[]) => drawn.push({ args, width: this.width, height: this.height }),
      beginPath: () => {},
      roundRect: () => {},
      stroke: () => {},
      strokeStyle: "",
      lineWidth: 0,
    } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
    callback(new Blob(["webp"], { type: "image/webp" })),
  );
  return drawn;
}

/** The grabbed image, as wide as the window times the screen's pixels per page pixel. */
function fakeImage(ratio: number) {
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = window.innerWidth * ratio;
      decode = async () => {};
    },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function placeAt(rect: { left: number; top: number; width: number; height: number }) {
  const element = document.createElement("a");
  document.body.append(element);
  vi.spyOn(element, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList);
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({}),
  });
  return { kind: "element" as const, element };
}

const style = { ink: "#24418a", ringWidth: 2, radius: 4 };

describe("拡張機能のスクリーンショット（ADR-011）", () => {
  test("撮るあいだだけ wild-thread を隠し、まわり24px を切り抜いて、ページの2倍の画素にする", async () => {
    const drawn = fakeCanvas();
    fakeImage(1);
    const host = document.createElement("wild-thread-root");
    document.body.append(host);
    let hiddenWhileGrabbed = "";
    const blob = await captureFromScreen(
      placeAt({ left: 100, top: 200, width: 50, height: 20 }),
      host,
      style,
      async () => {
        hiddenWhileGrabbed = host.style.visibility;
        return "data:image/png;base64,AAAA";
      },
    );
    expect(hiddenWhileGrabbed).toBe("hidden");
    expect(host.style.visibility).toBe("");
    expect(blob?.type).toBe("image/webp");
    // The screen's pixels (ratio 1) from 76,176, 98×68 page pixels, stretched onto a canvas twice that size.
    expect(drawn[0]).toEqual({ args: [76, 176, 98, 68, 0, 0, 196, 136], width: 196, height: 136 });
  });

  test("画面の端で切れる。画素の密度が2の画面は、そのままの画素で切り抜く", async () => {
    const drawn = fakeCanvas();
    fakeImage(2);
    const host = document.createElement("wild-thread-root");
    await captureFromScreen(placeAt({ left: 10, top: 5, width: 30, height: 10 }), host, style, async () => "data:,");
    // 24px around reaches past the window's top-left corner: the area starts at 0,0.
    expect(drawn[0]?.args).toEqual([0, 0, 128, 78, 0, 0, 128, 78]);
  });

  test("箇所が画面の外にあれば撮らない", async () => {
    fakeCanvas();
    fakeImage(1);
    const host = document.createElement("wild-thread-root");
    const grab = vi.fn(async () => "data:,");
    const place = placeAt({ left: window.innerWidth + 100, top: 10, width: 20, height: 10 });
    expect(await captureFromScreen(place, host, style, grab)).toBeNull();
    expect(grab).not.toHaveBeenCalled();
  });
});

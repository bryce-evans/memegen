import { useEffect } from "react";
import { useSkin } from "./skin.tsx";

const SIZE = 64;

/** Rasterize CSS backgrounds without flattening radial gradients or losing their stop positions. */
async function backgroundImage(background: string, width: number, height: number): Promise<HTMLImageElement> {
  const box = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
  box.setAttribute(
    "style",
    `width:${width}px;height:${height}px;background-image:${background};background-size:100% 100%;background-repeat:no-repeat`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(box)}</foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await image.decode();
  return image;
}

/** Keep the first letter's original ink, framed by the wordmark's shared cloud artwork. */
async function drawPaintedLetter(mark: HTMLElement, glyph: HTMLElement, text: string, font: string): Promise<string> {
  const style = getComputedStyle(mark);
  const baselineMarker = document.createElement("span");
  baselineMarker.style.cssText = "display:inline-block;width:0;height:0";
  mark.append(baselineMarker);
  const bounds = mark.getBoundingClientRect();
  const letterBounds = glyph.getBoundingClientRect();
  const baseline = baselineMarker.getBoundingClientRect().top - bounds.top;
  const x = letterBounds.left - bounds.left;

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const padding = parseFloat(style.fontSize) * 0.2;
  const left = x - metrics.actualBoundingBoxLeft - padding;
  const top = baseline - metrics.actualBoundingBoxAscent - padding;
  const width = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight + padding * 2;
  const height = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent + padding * 2;
  const scale = SIZE / Math.max(width, height);
  const [ink, clouds] = await Promise.all([
    backgroundImage([
      style.getPropertyValue("--painted-grain"),
      style.getPropertyValue("--painted-wordmark-cool-light"),
      style.getPropertyValue("--painted-wordmark-gradient"),
    ].join(","), bounds.width, bounds.height),
    backgroundImage(style.getPropertyValue("--painted-brand-paint"), bounds.width, bounds.height),
  ]);

  ctx.translate((SIZE - width * scale) / 2 - left * scale, (SIZE - height * scale) / 2 - top * scale);
  ctx.scale(scale, scale);
  ctx.fillText(text, x, baseline);
  ctx.globalCompositeOperation = "source-in";
  ctx.drawImage(ink, 0, 0);
  ctx.globalCompositeOperation = "destination-over";
  ctx.resetTransform();
  ctx.drawImage(clouds, 2, 2, SIZE - 4, SIZE - 4);
  return canvas.toDataURL("image/png");
}

/** Canvas keeps the same locally available/web font as the wordmark, unlike a standalone SVG favicon. */
async function drawWordmarkLetter(wordmark: string): Promise<string> {
  const letter = [...wordmark][0] ?? "";
  const mark = document.createElement("span");
  mark.className = "ui-wordmark";
  mark.setAttribute("aria-hidden", "true");
  mark.style.cssText = `position:fixed;left:-9999px;top:0;pointer-events:none;white-space:nowrap;font-size:${SIZE}px`;
  const glyph = document.createElement("span");
  glyph.className = "ui-wordmark-letter";
  glyph.textContent = letter;
  mark.append(glyph, document.createTextNode(wordmark.slice(letter.length)));
  document.body.append(mark);
  try {
    const style = getComputedStyle(glyph);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    await document.fonts.load(font, wordmark);
    const text =
      style.textTransform === "uppercase" ? letter.toUpperCase() : style.textTransform === "lowercase" ? letter.toLowerCase() : letter;
    if (document.documentElement.dataset.skin === "painted") {
      return await drawPaintedLetter(mark, glyph, text, font);
    }

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas is not available");
    const root = getComputedStyle(document.documentElement);
    ctx.fillStyle = root.getPropertyValue("--ui-color-bg").trim();
    ctx.beginPath();
    ctx.roundRect(0, 0, SIZE, SIZE, SIZE * 0.22);
    ctx.fill();
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${SIZE * 0.78}px ${style.fontFamily}`;
    ctx.textAlign = "center";
    const metrics = ctx.measureText(text);
    const height = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
    ctx.fillStyle = style.color;
    ctx.fillText(text, SIZE / 2, (SIZE - height) / 2 + metrics.actualBoundingBoxAscent);
    return canvas.toDataURL("image/png");
  } finally {
    mark.remove();
  }
}

/** Keep the tab icon in sync with the skin, using the first letter of the full wordmark. */
export function useSkinFavicon(wordmark: string): void {
  const { skin, dark } = useSkin();
  useEffect(() => {
    let cancelled = false;
    void drawWordmarkLetter(wordmark).then(
      (href) => {
        if (cancelled) return;
        let link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
        if (!link) {
          link = document.createElement("link");
          link.rel = "icon";
          document.head.append(link);
        }
        link.type = "image/png";
        link.href = href;
        link.dataset.skin = skin;
      },
      () => undefined, // keep the previous icon
    );
    return () => {
      cancelled = true;
    };
  }, [skin, dark, wordmark]);
}

import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { formatCargoLabelPng } from "./cargo-label-image";

async function sourceLabel(scale: number) {
  const bars = Array.from({ length: 60 }, (_, i) =>
    `<rect x="${90 + i * 7}" y="765" width="${i % 3 + 2}" height="85"/>`).join("");
  const svg = Buffer.from(`<svg width="${600 * scale}" height="${960 * scale}" viewBox="0 0 600 960">
    <rect width="600" height="960" fill="white"/><g fill="black">
    <rect x="148" y="0" width="2" height="740"/><rect x="257" y="0" width="2" height="740"/>
    <rect x="448" y="0" width="2" height="740"/><rect x="0" y="739" width="600" height="2"/>
    ${bars}<text x="185" y="879" font-size="24">1022134267711000</text></g></svg>`);
  return sharp(svg).png().toBuffer();
}

describe("cargo label formatting", () => {
  it("keeps the dark cross-dock heading beside the destination text", async () => {
    const page = await sharp(Buffer.from(`<svg width="600" height="960">
      <rect width="600" height="960" fill="white"/><g fill="black">
      <rect x="148" y="0" width="2" height="740"/><rect x="543" y="139" width="57" height="600"/>
      <rect x="0" y="739" width="600" height="2"/>
      ${Array.from({ length: 60 }, (_, i) => `<rect x="${90 + i * 7}" y="765" width="3" height="85"/>`).join("")}
      <text x="185" y="879" font-size="24">1022134267711000</text></g></svg>`)).png().toBuffer();
    const output = await formatCargoLabelPng(page, await sharp(page).resize(1200, 1920).png().toBuffer());
    const pixel = await sharp(output).extract({ left: 310, top: 200, width: 1, height: 1 }).greyscale().raw().toBuffer();
    expect(pixel[0]).toBeLessThan(128);
  });

  it("keeps both ends of a barcode that spans beyond the usual position", async () => {
    const bars = Array.from({ length: 70 }, (_, i) =>
      `<rect x="${35 + i * 8}" y="765" width="3" height="85"/>`).join("");
    const page = await sharp(Buffer.from(`<svg width="1200" height="1920" viewBox="0 0 600 960">
      <rect width="600" height="960" fill="white"/><g fill="black">
      <rect x="148" y="0" width="2" height="740"/><rect x="0" y="739" width="600" height="2"/>
      ${bars}<text x="185" y="879" font-size="24">1022134267711000</text></g></svg>`)).png().toBuffer();
    const output = await formatCargoLabelPng(await sourceLabel(1), page);
    const row = await sharp(output).extract({ left: 0, top: 1215, width: 349, height: 1 }).greyscale().raw().toBuffer();
    const starts = [...row].filter((value, x) => value < 128 && (x === 0 || row[x - 1] >= 128));
    expect(starts).toHaveLength(70);
    expect(row[0]).toBe(255);
    expect(row[348]).toBe(255);
  });

  it.each(["portrait", "landscape"])("formats a %s Ozon page with a crisp barcode", async (orientation) => {
    const orient = async (buffer: Buffer) => orientation === "landscape" ? sharp(buffer).rotate(270).png().toBuffer() : buffer;
    const output = await formatCargoLabelPng(await orient(await sourceLabel(1)), await orient(await sourceLabel(2)));
    expect(await sharp(output).metadata()).toMatchObject({ width: 349, height: 1280 });
    const barcode = await sharp(output).extract({ left: 0, top: 1190, width: 349, height: 58 })
      .greyscale().raw().toBuffer();
    expect([...new Set(barcode)]).toEqual(expect.arrayContaining([0, 255]));
    expect([...new Set(barcode)].every((value) => value === 0 || value === 255)).toBe(true);
  });
});

import sharp from "sharp";

const CARGO_LABEL_SIZE = { width: 349, height: 1280 };

type CargoLabelParts = {
  supplyCode: Buffer;
  supplyCaption: Buffer;
  headerIcon: Buffer;
  headerText: Buffer;
  handoffPoint: Buffer;
  cargoId: Buffer;
  supplier: Buffer;
  barcode: Buffer;
};

async function composeLongCargoLabel(parts: CargoLabelParts) {
  const dividers = Buffer.from(
    `<svg width="${CARGO_LABEL_SIZE.width}" height="${CARGO_LABEL_SIZE.height}"><path d="M200 0V590M0 590H349M105 590V1180M241 590V1180M0 1180H349" fill="none" stroke="#111" stroke-width="2"/></svg>`,
  );
  const formatted = await sharp({
    create: { ...CARGO_LABEL_SIZE, channels: 3, background: "#fff" },
  })
    .composite([
      { input: parts.supplyCode, left: 80, top: 0 },
      { input: parts.supplyCaption, left: 158, top: 0 },
      { input: parts.headerIcon, left: 200, top: 0 },
      { input: parts.headerText, left: 200, top: 150 },
      { input: parts.handoffPoint, left: 16, top: 590 },
      { input: parts.cargoId, left: 105, top: 590 },
      { input: parts.supplier, left: 295, top: 590 },
      { input: parts.barcode, left: 0, top: 1190 },
      { input: dividers, left: 0, top: 0 },
    ])
    .png({ compressionLevel: 9 })
    .withMetadata({ density: 300 })
    .toBuffer();

  if (formatted.byteLength > 20 * 1024 * 1024) throw new Error("PNG-этикетка превышает допустимый размер.");
  return formatted;
}


async function orientSource(png: Buffer) {
  const metadata = await sharp(png).metadata();
  if (!metadata.width || !metadata.height) throw new Error("Не удалось прочитать изображение этикетки.");
  return metadata.width > metadata.height ? sharp(png).rotate(90).png().toBuffer() : png;
}

async function applyBarcode(png: Buffer, source: Buffer) {
  const oriented = await orientSource(source);
  const metadata = await sharp(oriented).metadata();
  if (!metadata.width || !metadata.height || Math.abs(metadata.width / metadata.height - 0.625) > 0.015) {
    throw new Error("Формат исходного штрихкода Ozon изменился.");
  }
  const scale = metadata.width / 600;
  const region = { left: 0, top: Math.round(700 * scale),
    width: metadata.width, height: Math.min(metadata.height - Math.round(700 * scale), Math.round(250 * scale)) };
  const { data, info } = await sharp(oriented).extract(region).threshold(160).greyscale().raw().toBuffer({ resolveWithObject: true });
  let bestStart = -1, bestLength = 0, runStart = -1;
  for (let y = 0; y <= info.height; y += 1) {
    let black = 0, transitions = 0;
    if (y < info.height) for (let x = 0; x < info.width; x += 1) {
      const current = data[y * info.width + x] < 128;
      if (current) black += 1;
      if (x > 0 && current !== (data[y * info.width + x - 1] < 128)) transitions += 1;
    }
    if (transitions >= 20 && black >= info.width * 0.1 && black <= info.width * 0.8) {
      if (runStart < 0) runStart = y;
    } else if (runStart >= 0) {
      if (y - runStart > bestLength) { bestStart = runStart; bestLength = y - runStart; }
      runStart = -1;
    }
  }
  if (bestLength < 20 * scale) throw new Error("В исходной этикетке не найден штрихкод.");
  let barLeft = info.width, barRight = -1;
  for (let x = 0; x < info.width; x += 1) {
    let black = 0;
    for (let y = bestStart; y < bestStart + bestLength; y += 1) {
      if (data[y * info.width + x] < 128) black += 1;
    }
    if (black >= bestLength * 0.8) { barLeft = Math.min(barLeft, x); barRight = x; }
  }
  if (barRight < barLeft) throw new Error("В исходной этикетке не найден штрихкод.");
  const bars = await sharp(oriented).extract({ left: barLeft, top: region.top + bestStart,
    width: barRight - barLeft + 1, height: bestLength }).resize({ width: 329, height: 58, fit: "fill", kernel: "nearest" })
    .threshold(160).png().toBuffer();
  const digitsTop = bestStart + bestLength + Math.max(1, Math.round(scale));
  const digitsHeight = Math.min(info.height - digitsTop, Math.round(60 * scale));
  if (digitsHeight <= 0) throw new Error("В исходной этикетке не найдены цифры штрихкода.");
  const digitsData = await sharp(oriented).extract({ left: region.left, top: region.top + digitsTop,
    width: info.width, height: digitsHeight }).threshold(160).greyscale().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, right = -1, top = digitsHeight, bottom = -1;
  for (let y = 0; y < digitsHeight; y += 1) for (let x = 0; x < info.width; x += 1) {
    if (digitsData.data[y * info.width + x] >= 128) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < left || bottom < top) throw new Error("В исходной этикетке не найдены цифры штрихкода.");
  const width = right - left + 1, height = bottom - top + 1;
  const factor = Math.min(1.5 / scale, 325 / width, 24 / height);
  const digitWidth = Math.max(1, Math.round(width * factor)), digitHeight = Math.max(1, Math.round(height * factor));
  const digits = await sharp(oriented).extract({ left: region.left + left, top: region.top + digitsTop + top, width, height })
    .resize({ width: digitWidth, height: digitHeight, fit: "fill", kernel: "nearest" }).threshold(160).png().toBuffer();
  const white = await sharp({ create: { width: 349, height: 90, channels: 3, background: "#fff" } }).png().toBuffer();
  return sharp(png).composite([
    { input: white, left: 0, top: 1190 },
    { input: bars, left: 10, top: 1190 },
    { input: digits, left: Math.floor((349 - digitWidth) / 2), top: 1248 + Math.floor((32 - digitHeight) / 2) },
  ]).png().withMetadata({ density: 300 }).toBuffer();
}

export async function formatCargoLabelPng(png: Buffer, highResolutionPage: Buffer) {
  const metadata = await sharp(png).metadata();
  if (metadata.width === 349 && metadata.height === 1280) return applyBarcode(png, highResolutionPage);
  const oriented = await orientSource(png);
  const dimensions = await sharp(oriented).metadata();
  if (!dimensions.width || !dimensions.height || dimensions.width < 600 || dimensions.width > 604 ||
      dimensions.height < 960 || dimensions.height > 964) {
    throw new Error("Размер исходной этикетки Ozon изменился.");
  }
  const normalized = await sharp(oriented).extract({ left: 0, top: 0, width: 600, height: 960 }).png().toBuffer();
  const { data: gray, info } = await sharp(normalized).greyscale().raw().toBuffer({ resolveWithObject: true });
  const hasNewDivider = (x: number) => {
    let count = 0;
    for (let y = 300; y < 700; y += 1) if (gray[y * info.width + x] < 128) count += 1;
    return count > 340;
  };
  const newLayout = hasNewDivider(148) || hasNewDivider(149);
  const handoffLeft = newLayout ? 60 : 0, handoffWidth = newLayout ? 85 : 84;
  let handoffTop = 700, handoffBottom = 0;
  for (let y = 0; y < 700; y += 1) for (let x = handoffLeft + 5; x < handoffLeft + handoffWidth - 5; x += 1) {
    if (gray[y * info.width + x] < 230) { handoffTop = Math.min(handoffTop, y); handoffBottom = y; break; }
  }
  handoffTop = Math.max(0, Math.min(handoffTop, 699) - 8);
  handoffBottom = Math.min(700, Math.max(handoffBottom + 9, handoffTop + 1));
  const crop = (left: number, top: number, width: number, height: number) =>
    sharp(normalized).extract({ left, top, width, height }).png().toBuffer();
  const newHeader = async () => {
    const [destination, heading] = await Promise.all([
      sharp(normalized).extract({ left: 461, top: 139, width: 82, height: 600 }).resize({ height: 440, kernel: "nearest" }).png().toBuffer(),
      sharp(normalized).extract({ left: 543, top: 139, width: 57, height: 600 }).resize({ height: 440, kernel: "nearest" }).png().toBuffer(),
    ]);
    return sharp({ create: { width: 139, height: 440, channels: 3, background: "#fff" } })
      .composite([{ input: destination, left: 37, top: 0 }, { input: heading, left: 97, top: 0 }]).png().toBuffer();
  };
  const blankBarcode = await sharp({ create: { width: 349, height: 90, channels: 3, background: "#fff" } }).png().toBuffer();
  const [supplyCode, supplyCaption, headerIcon, headerText, handoffPoint, cargoId, supplier] = await Promise.all([
    newLayout ? crop(350, 0, 58, 405) : crop(350, 0, 70, 405),
    newLayout ? crop(416, 0, 22, 405) : crop(420, 0, 41, 405),
    crop(461, 0, 139, 139),
    newLayout
      ? newHeader()
      : crop(461, 139, 139, 440),
    crop(handoffLeft, handoffTop, handoffWidth, handoffBottom - handoffTop),
    newLayout ? crop(149, 0, 108, 485) : crop(84, 0, 127, 485),
    newLayout
      ? sharp(normalized).extract({ left: 301, top: 0, width: 40, height: 640 }).resize({ height: 580, kernel: "nearest" }).png().toBuffer()
      : crop(262, 0, 71, 590),
  ]);
  const formatted = await composeLongCargoLabel({ supplyCode, supplyCaption, headerIcon, headerText,
    handoffPoint, cargoId, supplier, barcode: blankBarcode });
  return applyBarcode(formatted, highResolutionPage);
}

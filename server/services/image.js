import { ApiError } from "../errors.js";

function signature(buffer) {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer.toString("ascii", 1, 4) === "PNG"
  ) {
    return "png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return "";
}

function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function jpegSize(buffer) {
  let offset = 2;
  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
    if (offset >= buffer.length) return null;
    const marker = buffer[offset];
    offset += 1;
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (marker === 0xda) return null;
    if (offset + 1 >= buffer.length) return null;
    const length = buffer.readUInt16BE(offset);
    // A segment length includes its own two bytes. Zero or one would never advance.
    if (length < 2 || offset + length > buffer.length) return null;
    const startOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (startOfFrame) {
      if (length < 7) return null;
      return {
        height: buffer.readUInt16BE(offset + 3),
        width: buffer.readUInt16BE(offset + 5),
      };
    }
    offset += length;
  }
  return null;
}

function webpSize(buffer) {
  const type = buffer.toString("ascii", 12, 16);
  if (type === "VP8X" && buffer.length >= 30) {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    };
  }
  if (type === "VP8L" && buffer.length >= 25 && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  if (type === "VP8 ") {
    const start = buffer.indexOf(Buffer.from([0x9d, 0x01, 0x2a]));
    if (start >= 0 && start + 7 <= buffer.length) {
      return {
        width: buffer.readUInt16LE(start + 3) & 0x3fff,
        height: buffer.readUInt16LE(start + 5) & 0x3fff,
      };
    }
  }
  return null;
}

const READERS = { png: pngSize, jpeg: jpegSize, webp: webpSize };
const MIME = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
};

export function inspectImage(buffer, mimeType, limits) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new ApiError(
      400,
      "invalid_image",
      "The image could not be read. Choose a PNG, JPG, or WebP screenshot.",
    );
  }
  if (buffer.length > limits.maxImageBytes) {
    throw new ApiError(
      413,
      "image_too_large",
      "Choose a screenshot smaller than 8 MB.",
    );
  }
  const expected = MIME[mimeType];
  if (!expected) {
    throw new ApiError(
      415,
      "unsupported_image_type",
      "Use a PNG, JPG, or WebP screenshot.",
    );
  }
  const kind = signature(buffer);
  if (kind !== expected) {
    throw new ApiError(
      400,
      "invalid_image",
      "The file contents do not match the declared image type.",
    );
  }
  const size = READERS[kind](buffer);
  if (!size?.width || !size?.height) {
    throw new ApiError(
      400,
      "invalid_image",
      "The image dimensions could not be read. Export the screenshot again.",
    );
  }
  if (
    size.width > limits.maxDimension ||
    size.height > limits.maxDimension ||
    size.width * size.height > limits.maxPixels
  ) {
    throw new ApiError(
      413,
      "image_too_large",
      "This screenshot has too many pixels. Crop it or export a smaller image.",
    );
  }
  return { ...size, mimeType };
}

export function decodeImage(value) {
  if (typeof value !== "string" || !value.trim()) return Buffer.alloc(0);
  const payload = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(payload)) return Buffer.alloc(0);
  try {
    return Buffer.from(payload, "base64");
  } catch {
    return Buffer.alloc(0);
  }
}

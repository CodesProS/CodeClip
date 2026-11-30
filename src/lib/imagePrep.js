export const IMAGE_LIMITS = Object.freeze({
  maxSide: 8192,
  maxPixels: 12_000_000,
  maxBytes: 8 * 1024 * 1024,
  maxDecodeSide: 16000,
  maxDecodePixels: 24_000_000,
  maxOriginalBytes: 25 * 1024 * 1024,
});

export function planResize(
  width,
  height,
  limits = IMAGE_LIMITS,
) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return null;
  let scale = 1;
  if (w > limits.maxSide) scale = Math.min(scale, limits.maxSide / w);
  if (h > limits.maxSide) scale = Math.min(scale, limits.maxSide / h);
  if (w * h * scale * scale > limits.maxPixels) {
    scale = Math.min(scale, Math.sqrt(limits.maxPixels / (w * h)));
  }
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scale,
  };
}

function blobOf(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareImage(file, limits = IMAGE_LIMITS) {
  if (!file) throw new Error("Choose an image.");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("Choose a PNG, JPG, or WebP image.");
  }
  if (file.size > limits.maxOriginalBytes) {
    throw new Error("That image is too large to open safely. Crop it to the code first.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (
      bitmap.width > limits.maxDecodeSide ||
      bitmap.height > limits.maxDecodeSide ||
      bitmap.width * bitmap.height > limits.maxDecodePixels
    ) {
      throw new Error("That image is too large to open safely. Crop it to the code first.");
    }
    const plan = planResize(bitmap.width, bitmap.height, limits);
    if (
      plan.scale === 1 &&
      file.size <= limits.maxBytes &&
      file.type !== "image/webp"
    ) {
      return {
        file,
        resized: false,
        width: bitmap.width,
        height: bitmap.height,
      };
    }
    if (plan.scale < 0.45 && file.size > limits.maxBytes) {
      throw new Error(
        "This screenshot would become too small to read. Crop it to the code before extracting.",
      );
    }
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, plan.width, plan.height);
    let quality = 0.92;
    let blob = await blobOf(canvas, "image/jpeg", quality);
    while (blob && blob.size > limits.maxBytes && quality > 0.55) {
      quality = Math.round((quality - 0.08) * 100) / 100;
      blob = await blobOf(canvas, "image/jpeg", quality);
    }
    if (!blob || blob.size > limits.maxBytes) {
      throw new Error("The screenshot is still too large after resizing. Crop it to the code and try again.");
    }
    return {
      file: new File([blob], "capture.jpg", { type: "image/jpeg" }),
      resized: plan.scale !== 1 || file.type !== "image/jpeg" || file.size > limits.maxBytes,
      width: plan.width,
      height: plan.height,
    };
  } finally {
    bitmap.close?.();
  }
}

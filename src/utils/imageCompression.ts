/**
 * Compresses an uploaded image file in-browser using multi-step HTML5 Canvas
 * downscaling and WebP-first encoding (with JPEG/PNG fallback).
 * Preserves sharp visual quality while minimizing storage and mobile data usage.
 */
export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  maxBytes?: number;
  preserveTransparency?: boolean;
}

export interface CompressImageResult {
  dataUrl: string;
  sizeKb: number;
  width: number;
  height: number;
  mimeType: string;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const base64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  return Math.max(1, Math.round((base64Len * 3) / 4));
}

function renderResizedCanvas(
  source: HTMLImageElement,
  targetWidth: number,
  targetHeight: number,
  preserveTransparency: boolean
): HTMLCanvasElement {
  let currentWidth = source.naturalWidth || source.width;
  let currentHeight = source.naturalHeight || source.height;

  // Multi-step progressive halving produces significantly sharper edges and details
  // when shrinking high-resolution mobile photos or brand artwork.
  let workingCanvas = document.createElement('canvas');
  workingCanvas.width = Math.max(1, currentWidth);
  workingCanvas.height = Math.max(1, currentHeight);
  let workingCtx = workingCanvas.getContext('2d');
  if (!workingCtx) {
    throw new Error('Image compression is unavailable in this browser.');
  }
  workingCtx.imageSmoothingEnabled = true;
  workingCtx.imageSmoothingQuality = 'high';
  workingCtx.drawImage(source, 0, 0, workingCanvas.width, workingCanvas.height);

  while (currentWidth * 0.5 > targetWidth * 1.15 && currentHeight * 0.5 > targetHeight * 1.15) {
    const nextWidth = Math.max(targetWidth, Math.round(currentWidth * 0.5));
    const nextHeight = Math.max(targetHeight, Math.round(currentHeight * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextWidth;
    stepCanvas.height = nextHeight;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(workingCanvas, 0, 0, nextWidth, nextHeight);
    workingCanvas = stepCanvas;
    currentWidth = nextWidth;
    currentHeight = nextHeight;
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = Math.max(1, targetWidth);
  finalCanvas.height = Math.max(1, targetHeight);
  const finalCtx = finalCanvas.getContext('2d');
  if (!finalCtx) {
    throw new Error('Image compression is unavailable in this browser.');
  }
  if (!preserveTransparency) {
    finalCtx.fillStyle = '#FFFFFF';
    finalCtx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
  } else {
    finalCtx.clearRect(0, 0, finalCanvas.width, finalCanvas.height);
  }
  finalCtx.imageSmoothingEnabled = true;
  finalCtx.imageSmoothingQuality = 'high';
  finalCtx.drawImage(workingCanvas, 0, 0, finalCanvas.width, finalCanvas.height);

  return finalCanvas;
}

export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {}
): Promise<CompressImageResult> {
  const {
    maxDimension = 1024,
    quality = 0.84,
    maxBytes = 175 * 1024,
    preserveTransparency = false,
  } = options;

  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, WebP, or ICO/SVG).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not read the selected image.'));
      image.src = objectUrl;
    });

    const origW = Math.max(1, img.naturalWidth || img.width || maxDimension);
    const origH = Math.max(1, img.naturalHeight || img.height || maxDimension);

    let width = origW;
    let height = origH;
    if (width > maxDimension || height > maxDimension) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDimension) / width));
        width = maxDimension;
      } else {
        width = Math.max(1, Math.round((width * maxDimension) / height));
        height = maxDimension;
      }
    }

    let canvas = renderResizedCanvas(img, width, height, preserveTransparency);

    // Prefer WebP (smaller size at sharper quality + alpha transparency support)
    const testWebp = canvas.toDataURL('image/webp', quality);
    const supportsWebp = testWebp.startsWith('data:image/webp');
    const targetMime = supportsWebp
      ? 'image/webp'
      : preserveTransparency
        ? 'image/png'
        : 'image/jpeg';

    let bestDataUrl = supportsWebp ? testWebp : canvas.toDataURL(targetMime, quality);
    let bestBytes = estimateDataUrlBytes(bestDataUrl);

    // Adaptive quality loop: preserve crisp detail while fitting within byte budget
    if (bestBytes > maxBytes && targetMime !== 'image/png') {
      const qualitySteps = [
        Math.max(0.55, quality - 0.07),
        Math.max(0.52, quality - 0.14),
        Math.max(0.48, quality - 0.22),
        0.44,
      ];
      for (const q of qualitySteps) {
        const candidate = canvas.toDataURL(targetMime, q);
        const bytes = estimateDataUrlBytes(candidate);
        bestDataUrl = candidate;
        bestBytes = bytes;
        if (bytes <= maxBytes) break;
      }
    }

    // If still above byte budget (e.g. PNG fallback or ultra-detailed artwork), gently scale down once
    if (bestBytes > maxBytes && (width > 128 || height > 128)) {
      const ratio = Math.max(0.55, Math.min(0.85, Math.sqrt(maxBytes / bestBytes)));
      width = Math.max(32, Math.round(width * ratio));
      height = Math.max(32, Math.round(height * ratio));
      canvas = renderResizedCanvas(img, width, height, preserveTransparency);
      bestDataUrl = canvas.toDataURL(targetMime, Math.max(0.72, quality - 0.08));
      bestBytes = estimateDataUrlBytes(bestDataUrl);
    }

    const sizeKb = Math.max(1, Math.round(bestBytes / 1024));
    return {
      dataUrl: bestDataUrl,
      sizeKb,
      width,
      height,
      mimeType: targetMime,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

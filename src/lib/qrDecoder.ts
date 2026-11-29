import jsQR from 'jsqr';
import {
  prepareZXingModule,
  readBarcodes,
  type ReaderOptions,
} from 'zxing-wasm/reader';
import zxingReaderWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

let zxingConfigured = false;

function ensureZXingConfigured(): void {
  if (zxingConfigured) return;
  zxingConfigured = true;
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => {
        if (path.endsWith('.wasm')) {
          return zxingReaderWasmUrl;
        }
        return prefix + path;
      },
    },
  });
}

const IMAGE_READER_OPTIONS: ReaderOptions = {
  formats: ['QRCode'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

const CAMERA_READER_OPTIONS: ReaderOptions = {
  formats: ['QRCode'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => NativeBarcodeDetector;

async function tryNativeBarcodeDetector(source: ImageBitmapSource): Promise<string | null> {
  const ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!ctor) return null;

  try {
    const detector = new ctor({ formats: ['qr_code'] });
    const results = await detector.detect(source);
    const match = results.find((r) => typeof r.rawValue === 'string' && r.rawValue.trim().length > 0);
    return match?.rawValue ?? null;
  } catch {
    return null;
  }
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to load image'));
    };
    img.src = objectUrl;
  });
}

function renderToCanvas(
  img: HTMLImageElement,
  paddingRatio: number
): { canvas: HTMLCanvasElement; imageData: ImageData } | null {
  const pad = Math.round(Math.max(img.width, img.height) * paddingRatio);
  const canvas = document.createElement('canvas');
  canvas.width = img.width + pad * 2;
  canvas.height = img.height + pad * 2;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, pad, pad);

  return {
    canvas,
    imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
  };
}

function tryJsQr(imageData: ImageData): string | null {
  const code = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return code?.data || null;
}

/**
 * Decode a QR code from an uploaded image file.
 * Uses ZXing-C++ WASM (handles dense Version 20–40 Google Authenticator export QRs,
 * perspective tilt, moiré, and uneven lighting), then falls back to padded quiet-zone
 * retry, native BarcodeDetector, and jsQR.
 */
export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  ensureZXingConfigured();

  // Pass 1: Direct ZXing-WASM decode on the raw image Blob
  try {
    const results = await readBarcodes(file, IMAGE_READER_OPTIONS);
    if (results[0]?.text) {
      return results[0].text;
    }
  } catch (err) {
    console.warn('[qrDecoder] ZXing raw blob decode failed, trying fallbacks:', err);
  }

  // Load image into canvases for padded quiet-zone & fallback passes
  const img = await loadImageFromFile(file);
  const padded = renderToCanvas(img, 0.1);

  // Pass 2: ZXing-WASM with explicit white quiet-zone border (helps tightly cropped QRs)
  if (padded) {
    try {
      const results = await readBarcodes(padded.imageData, IMAGE_READER_OPTIONS);
      if (results[0]?.text) {
        return results[0].text;
      }
    } catch {
      // Continue to fallback decoders
    }
  }

  // Pass 3: Native browser BarcodeDetector (Chrome/Edge/Android)
  const nativeRaw = await tryNativeBarcodeDetector(img);
  if (nativeRaw) return nativeRaw;

  if (padded) {
    const nativePadded = await tryNativeBarcodeDetector(padded.canvas);
    if (nativePadded) return nativePadded;
  }

  // Pass 4: jsQR fallback (raw + padded)
  const raw = renderToCanvas(img, 0);
  if (raw) {
    const jsQrRaw = tryJsQr(raw.imageData);
    if (jsQrRaw) return jsQrRaw;
  }
  if (padded) {
    const jsQrPadded = tryJsQr(padded.imageData);
    if (jsQrPadded) return jsQrPadded;
  }

  return null;
}

/**
 * Decode a QR code from a live camera video frame (`ImageData`).
 * Uses ZXing-WASM first (much stronger on dense migration QRs), with jsQR fallback.
 */
export async function decodeQrFromImageData(imageData: ImageData): Promise<string | null> {
  ensureZXingConfigured();

  try {
    const results = await readBarcodes(imageData, CAMERA_READER_OPTIONS);
    if (results[0]?.text) {
      return results[0].text;
    }
  } catch {
    // Fall back to jsQR if WASM fails
  }

  return tryJsQr(imageData);
}

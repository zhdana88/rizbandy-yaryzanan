/**
 * Mobile & WebView-resilient Image Export and Download Helper
 * Supports direct Blob URL / Object URL download (Android/iOS/Desktop),
 * Base64 binary decoding without fetch limitations,
 * Web Share API for saving to Gallery/WhatsApp,
 * and Capacitor Filesystem native storage.
 */

export interface ExportImageOptions {
  canvasOrDataUrl: HTMLCanvasElement | string;
  fileName: string;
  title?: string;
  text?: string;
  action?: 'download' | 'share';
  fallbackWindow?: Window | null;
  saveFileHandle?: Promise<ExportFileHandle>;
}

export interface ExportFileHandle {
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export interface ExportImageResult {
  success: boolean;
  method?: 'download' | 'share' | 'capacitor' | 'window' | 'blob';
  error?: any;
}

interface ImageFormat {
  mimeType: 'image/png' | 'image/jpeg';
  extension: '.png' | '.jpg' | '.jpeg';
  label: 'PNG' | 'JPEG';
}

function getImageFormat(fileName: string): ImageFormat {
  const lowerFileName = fileName.toLowerCase();
  if (lowerFileName.endsWith('.png')) {
    return {mimeType: 'image/png', extension: '.png', label: 'PNG'};
  }
  if (lowerFileName.endsWith('.jpg')) {
    return {mimeType: 'image/jpeg', extension: '.jpg', label: 'JPEG'};
  }
  if (lowerFileName.endsWith('.jpeg')) {
    return {mimeType: 'image/jpeg', extension: '.jpeg', label: 'JPEG'};
  }
  throw new Error('INVALID_IMAGE: export filename must end in .png, .jpg, or .jpeg.');
}

/**
 * Converts DataURL to Blob safely and synchronously using pure Uint8Array
 * bypassing any fetch() limits on large 2x/3x retina images.
 */
export function dataURLToBlob(dataUrl: string): Blob {
  const match = /^data:(image\/(?:png|jpeg));base64,([a-z0-9+/]+=*)$/i.exec(dataUrl);
  if (!match) {
    throw new Error('INVALID_IMAGE: image data URL is malformed or has an unsupported format.');
  }
  const bytes = atob(match[2]);
  const imageBytes = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    imageBytes[index] = bytes.charCodeAt(index);
  }
  return new Blob([imageBytes], {type: match[1].toLowerCase()});
}

/**
 * Direct file download trigger using Object URL / Blob
 */
export function triggerBlobDownload(blob: Blob, fileName: string): boolean {
  try {
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.setAttribute('download', fileName);
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';

    // Must be appended to body for Android Chrome and mobile webviews
    document.body.appendChild(link);
    link.click();

    // Keep the object URL alive while mobile browsers hand the download to storage.
    setTimeout(() => {
      try {
        if (link.parentNode) {
          document.body.removeChild(link);
        }
        URL.revokeObjectURL(blobUrl);
      } catch (_) {}
    }, 60000);

    return true;
  } catch (err) {
    console.error('triggerBlobDownload error:', err);
    return false;
  }
}

function canvasToImageBlob(canvas: HTMLCanvasElement, format: ImageFormat): Promise<Blob> {
  if (canvas.width <= 0 || canvas.height <= 0) {
    return Promise.reject(new Error('INVALID_IMAGE: canvas has invalid dimensions.'));
  }

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(
      () => reject(new Error(`${format.label} encoding timed out.`)),
      15000,
    );
    try {
      canvas.toBlob((blob) => {
        window.clearTimeout(timeout);
        if (!blob) {
          reject(new Error(`INVALID_IMAGE: the browser could not encode the canvas as ${format.label}.`));
          return;
        }
        if (blob.type !== format.mimeType) {
          reject(new Error(`INVALID_IMAGE: the browser returned an image other than ${format.mimeType}.`));
          return;
        }
        validateImageBlob(blob, format, canvas.width, canvas.height).then(() => resolve(blob), reject);
      }, format.mimeType, format.mimeType === 'image/jpeg' ? 0.96 : undefined);
    } catch (error) {
      window.clearTimeout(timeout);
      reject(error);
    }
  });
}

async function validateImageBlob(
  blob: Blob,
  format: ImageFormat,
  expectedWidth?: number,
  expectedHeight?: number,
): Promise<void> {
  if (blob.size <= 1024) {
    throw new Error('INVALID_IMAGE: image blob is empty or truncated.');
  }
  if (blob.type !== format.mimeType) {
    throw new Error(`INVALID_IMAGE: blob MIME type is not ${format.mimeType}.`);
  }

  const headerLength = format.mimeType === 'image/png' ? 24 : 3;
  const header = new Uint8Array(await blob.slice(0, headerLength).arrayBuffer());
  if (format.mimeType === 'image/png') {
    const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (header.length < 24 || pngSignature.some((byte, index) => header[index] !== byte)) {
      throw new Error('INVALID_IMAGE: PNG signature is invalid.');
    }
  } else {
    const trailer = new Uint8Array(await blob.slice(-2).arrayBuffer());
    if (header.length < 3 || header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff
      || trailer[0] !== 0xff || trailer[1] !== 0xd9) {
      throw new Error('INVALID_IMAGE: JPEG signature is invalid.');
    }
  }

  if (format.mimeType === 'image/png') {
    const dimensions = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const width = dimensions.getUint32(16);
    const height = dimensions.getUint32(20);
    if (width <= 0 || height <= 0
      || (expectedWidth !== undefined && width !== expectedWidth)
      || (expectedHeight !== undefined && height !== expectedHeight)) {
      throw new Error('INVALID_IMAGE: PNG dimensions are invalid.');
    }
  }

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(blob);
      if (bitmap.width <= 0 || bitmap.height <= 0
        || (expectedWidth !== undefined && bitmap.width !== expectedWidth)
        || (expectedHeight !== undefined && bitmap.height !== expectedHeight)) {
        throw new Error('INVALID_IMAGE: encoded image could not be decoded.');
      }
      return;
    } catch (error) {
      console.warn(`createImageBitmap could not validate the ${format.label}; falling back to Image decoding.`, error);
    } finally {
      bitmap?.close();
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Image decode timed out.')), 10000);
      image.onload = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      image.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Image decode failed.'));
      };
      image.src = objectUrl;
    });
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0
      || (expectedWidth !== undefined && image.naturalWidth !== expectedWidth)
      || (expectedHeight !== undefined && image.naturalHeight !== expectedHeight)) {
      throw new Error(`INVALID_IMAGE: encoded ${format.label} image could not be decoded.`);
    }
  } catch {
    throw new Error('INVALID_IMAGE: encoded image could not be decoded.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.split(',')[1];
      if (base64) {
        resolve(base64);
      } else {
        reject(new Error('Could not encode the image for native storage.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read the image blob.'));
    reader.readAsDataURL(blob);
  });
}

function openBlobImageFallback(
  blob: Blob,
  fileName: string,
  format: ImageFormat,
  title: string | undefined,
  reservedWindow?: Window | null,
): boolean {
  const targetWindow = reservedWindow && !reservedWindow.closed
    ? reservedWindow
    : window.open('', '_blank');
  if (!targetWindow) return false;

  const objectUrl = URL.createObjectURL(blob);
  targetWindow.document.title = title || fileName;
  targetWindow.document.body.replaceChildren();
  targetWindow.document.body.style.cssText = 'margin:0;padding:24px;background:#0f172a;color:#fff;font:16px sans-serif;text-align:center';

  const message = targetWindow.document.createElement('p');
  message.textContent = 'وێنەکە ڕابگرە بۆ پاشەکەوتکردن یان دوگمەی داگرتن بەکاربهێنە.';
  targetWindow.document.body.appendChild(message);

  const image = targetWindow.document.createElement('img');
  image.src = objectUrl;
  image.alt = title || fileName;
  image.style.cssText = 'display:block;width:100%;height:auto;max-width:900px;margin:0 auto 20px';
  targetWindow.document.body.appendChild(image);

  const downloadLink = targetWindow.document.createElement('a');
  downloadLink.href = objectUrl;
  downloadLink.download = fileName;
  downloadLink.textContent = `داگرتنی وێنە (${format.label})`;
  downloadLink.style.cssText = 'display:inline-block;padding:12px 20px;border-radius:12px;background:#fcd34d;color:#0f172a;font-weight:700;text-decoration:none';
  targetWindow.document.body.appendChild(downloadLink);

  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 300000);
  return true;
}

/**
 * Universal Mobile & Desktop Canvas/Image Export
 */
export async function exportCanvasImageMobile(
  options: ExportImageOptions
): Promise<ExportImageResult> {
  const { canvasOrDataUrl, fileName, title, text, action = 'download' } = options;

  try {
    const format = getImageFormat(fileName);

    const blob = typeof canvasOrDataUrl === 'string'
      ? dataURLToBlob(canvasOrDataUrl)
      : await canvasToImageBlob(canvasOrDataUrl, format);
    if (blob.type !== format.mimeType) {
      throw new Error(`INVALID_IMAGE: data format does not match the ${format.extension} filename.`);
    }
    if (typeof canvasOrDataUrl === 'string') {
      await validateImageBlob(blob, format);
    }

    // 1. Check Capacitor Native runtime (if running in Capacitor Android/iOS App)
    const cap = (window as any).Capacitor;
    if (cap?.isNativePlatform && cap.isNativePlatform()) {
      try {
        if (cap.Plugins?.Filesystem) {
          const base64Data = await blobToBase64(blob);
          const writeRes = await cap.Plugins.Filesystem.writeFile({
            path: fileName,
            data: base64Data,
            directory: 'DOCUMENTS',
            recursive: true,
          });

          if (action === 'share' && cap.Plugins?.Share) {
            await cap.Plugins.Share.share({
              title: title || 'Rizbandy Export',
              text: text || 'وێنەی خشتەی ڕیزبەندی و پێکهاتە',
              url: writeRes.uri,
            });
            return { success: true, method: 'capacitor' };
          }
          return { success: true, method: 'capacitor' };
        }
      } catch (capErr) {
        console.warn('Capacitor native export failed, falling back to Blob/Share', capErr);
      }
    }

    if (options.saveFileHandle) {
      try {
        const fileHandle = await options.saveFileHandle;
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { success: true, method: 'download' };
      } catch (saveError: any) {
        if (saveError?.name === 'AbortError') {
          return { success: false, method: 'download', error: saveError };
        }
        console.warn('File picker save failed; falling back to browser download.', saveError);
      }
    }

    // 2. If explicit 'share' action was requested on Mobile, use Web Share API
    const isMobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    if (action === 'share' && isMobileDevice && navigator.canShare) {
      try {
        const file = new File([blob], fileName, { type: format.mimeType });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: title || 'ڕیزبەندی',
            text: text || 'وێنەی داتاکانی خولەکە',
          });
          return { success: true, method: 'share' };
        }
      } catch (shareErr: any) {
        if (shareErr?.name === 'AbortError') {
          return { success: true, method: 'share' };
        }
        console.warn('WebShare cancelled or failed, falling back to Blob download', shareErr);
      }
    }

    // 3. Primary High-Reliability Blob URL Download
    const supportsDownload = 'download' in document.createElement('a');
    const isInAppBrowser = /FBAN|FBAV|Messenger|Instagram|Line\//i.test(navigator.userAgent);
    const shouldOpenFallback = Boolean(options.fallbackWindow) || !supportsDownload || isInAppBrowser;

    if (shouldOpenFallback) {
      if (!openBlobImageFallback(blob, fileName, format, title, options.fallbackWindow)) {
        return { success: false, method: 'window', error: 'The browser blocked the image preview window.' };
      }
      return { success: true, method: 'window' };
    }

    if (triggerBlobDownload(blob, fileName)) {
      return { success: true, method: 'download' };
    }

    if (openBlobImageFallback(blob, fileName, format, title, options.fallbackWindow)) {
      return { success: true, method: 'window' };
    }
    return { success: false, method: 'download', error: 'The browser blocked both the download and image preview.' };
  } catch (err: any) {
    console.error('Error during image export:', err);

    return { success: false, method: 'download', error: err?.message || err || 'Download error' };
  }
}


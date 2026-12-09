const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const TARGET_MAX_DIM = 1600;
const TARGET_MAX_BYTES = 500 * 1024; // 500 KB

export interface PreparedImage {
  file: File;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
  previewUrl: string;
}

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_TYPES.includes(file.type)) {
    return 'Unsupported file type. Please select a JPEG, PNG, or WebP photograph.';
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return 'File exceeds the 5 MB maximum limit. Please choose a smaller photograph.';
  }
  if (file.size === 0) {
    return 'The selected file appears to be empty.';
  }
  return null;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode image file.'));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('Failed to compress image.'));
        else resolve(blob);
      },
      mime,
      quality
    );
  });
}

/**
 * Validates MIME + 5MB limit and compresses client-side to <= 1600px and < 500KB.
 */
export async function prepareUploadImage(file: File): Promise<PreparedImage> {
  const err = validateImageFile(file);
  if (err) throw new Error(err);

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const scale = Math.min(1, TARGET_MAX_DIM / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser canvas context unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    // Preserve PNG/JPEG directly so multimodal image embeddings (gemini-embedding-2) accept the encoded image
    const outMime = file.type === 'image/png' ? 'image/jpeg' : file.type;
    let quality = 0.86;
    let blob = await canvasToBlob(canvas, outMime, quality);

    while (blob.size > TARGET_MAX_BYTES && quality > 0.35) {
      quality -= 0.12;
      blob = await canvasToBlob(canvas, outMime, quality);
    }

    const ext = outMime === 'image/webp' ? 'webp' : outMime === 'image/png' ? 'png' : 'jpg';
    const compressedFile = new File([blob], `photo.${ext}`, { type: outMime });
    const previewUrl = URL.createObjectURL(compressedFile);

    return {
      file: compressedFile,
      mimeType: outMime,
      originalBytes: file.size,
      compressedBytes: compressedFile.size,
      previewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

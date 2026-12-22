import type { PhotoRecord } from '../types/heritage';

const FULL_MAX_EDGE = 1600;
const FULL_QUALITY = 0.82;
const THUMB_MAX_EDGE = 420;
const THUMB_QUALITY = 0.74;

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取所选图片，请确认图片格式有效'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('图片压缩失败'));
      },
      mime,
      quality
    );
  });
}

async function renderResizedBlob(
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  maxEdge: number,
  quality: number
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas 绘图上下文');

  // Fill soft white backdrop in case of transparent PNG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  // Release GPU memory eagerly on iOS Safari
  canvas.width = 0;
  canvas.height = 0;
  return { blob, width, height };
}

/**
 * Compresses a user-selected image into a dual-tier PhotoRecord:
 * - thumbBlob (~25KB, max 420px) for fast 9-grid rendering
 * - fullBlob (~180-300KB, max 1600px) for crisp lightbox preview
 */
export async function compressPhotoFile(file: File): Promise<PhotoRecord> {
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let srcW = 0;
  let srcH = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      srcW = bitmap.width;
      srcH = bitmap.height;
    } else {
      imgEl = await loadImageElement(file);
      srcW = imgEl.naturalWidth;
      srcH = imgEl.naturalHeight;
    }
  } catch {
    imgEl = await loadImageElement(file);
    srcW = imgEl.naturalWidth;
    srcH = imgEl.naturalHeight;
  }

  const source = bitmap ?? imgEl!;
  try {
    const [full, thumb] = await Promise.all([
      renderResizedBlob(source, srcW, srcH, FULL_MAX_EDGE, FULL_QUALITY),
      renderResizedBlob(source, srcW, srcH, THUMB_MAX_EDGE, THUMB_QUALITY),
    ]);

    const id = `ph_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return {
      id,
      thumbBlob: thumb.blob,
      fullBlob: full.blob,
      width: full.width,
      height: full.height,
      sizeBytes: thumb.blob.size + full.blob.size,
      createdAt: Date.now(),
    };
  } finally {
    if (bitmap) bitmap.close();
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

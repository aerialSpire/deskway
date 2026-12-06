export const MAX_EDGE = 2000;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function imageSize(width, height, maxEdge = MAX_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

export function resizeImage(file, type) { return resize(file, type, MAX_EDGE, false); }
export function preparePng(file, maxEdge = Infinity) { return resize(file, 'image/png', maxEdge, true); }

async function resize(file, type, maxEdge, convert) {
  if (!convert && (type === 'image/gif' || file.type === 'image/gif')) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const { width, height } = bitmap;
      if (Math.max(width, height) <= maxEdge) {
        if (!convert) return file;
        const header = new Uint8Array(await file.slice(0, PNG_SIGNATURE.length).arrayBuffer());
        if (PNG_SIGNATURE.every((byte, i) => header[i] === byte)) return file;
      }
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = imageSize(width, height, maxEdge);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
      return blob?.type === type ? blob : convert ? null : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return convert ? null : file;
  }
}

export async function asPng(file) {
  const png = await preparePng(file);
  return !png || png === file ? png : new File([png], file.name.replace(/\.[^.]+$/, '') + '.png', { type: png.type });
}

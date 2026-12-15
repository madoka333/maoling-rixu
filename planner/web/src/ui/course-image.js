import { tr } from '../i18n/index.js';
export const COURSE_IMAGE_MAX_SOURCE = 8 * 1024 * 1024;
export const COURSE_IMAGE_MAX_PIXELS = 16_000_000;
export const COURSE_IMAGE_MAX_EDGE = 2000;
export const COURSE_IMAGE_MAX_COMPRESSED = 1024 * 1024;
const TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(tr('图片读取失败')));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // decode() 在解码线程完成解码，避免 drawImage 时在主线程同步解码大图。
      if (typeof img.decode === 'function') img.decode().then(() => resolve(img), () => resolve(img));
      else resolve(img);
    };
    img.onerror = () => reject(new Error(tr('无法解码图片，请换一张 JPEG/PNG/WebP')));
    img.src = url;
  });
}
const objectUrls = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
/** 优先用 createImageBitmap 在主线程之外解码（按 EXIF 方向，与 <img> 一致）；不支持时回退到 <img>。 */
async function decodeSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch { /* 旧 WebView 不支持该选项或格式：走 <img> */ }
  }
  const url = objectUrls ? URL.createObjectURL(file) : await dataUrl(file);
  try {
    const img = await loadImage(url);
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => { if (objectUrls) URL.revokeObjectURL(url); } };
  } catch (e) {
    if (objectUrls) URL.revokeObjectURL(url);
    throw e;
  }
}
function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(tr('图片压缩失败'))), 'image/jpeg', quality);
  });
}
function cancelError() {
  const error = new Error(tr('已取消图片准备'));
  error.code = 'CANCELLED';
  return error;
}
function ensureCurrent(isCurrent) { if (isCurrent && !isCurrent()) throw cancelError(); }

export async function readImageHeaderDimensions(file) {
  const buffer = await file.slice(0, 64 * 1024).arrayBuffer();
  const b = new Uint8Array(buffer);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const width = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19];
    const height = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23];
    return { width, height };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
      const length = (b[i + 2] << 8) | b[i + 3];
      if (length < 2) break;
      if (sof.has(marker)) {
        const height = (b[i + 5] << 8) | b[i + 6];
        const width = (b[i + 7] << 8) | b[i + 8];
        return { width, height };
      }
      i += 2 + length;
    }
    return null;
  }
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === 'VP8X') {
      return { width: 1 + b[24] + (b[25] << 8) + (b[26] << 16), height: 1 + b[27] + (b[28] << 8) + (b[29] << 16) };
    }
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    }
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      return {
        width: 1 + (((b[22] & 0x3f) << 8) | b[21]),
        height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6))
      };
    }
  }
  return null;
}

export async function prepareCourseImage(file, { isCurrent } = {}) {
  if (!file) throw new Error(tr('没有选择图片'));
  if (!TYPES.includes(file.type)) throw new Error(tr('只支持 JPEG、PNG 或 WebP 图片'));
  if (file.size > COURSE_IMAGE_MAX_SOURCE) throw new Error(tr('源图片超过 8 MB，请先裁剪或压缩'));
  ensureCurrent(isCurrent);
  const header = await readImageHeaderDimensions(file);
  ensureCurrent(isCurrent);
  if (!header || !header.width || !header.height) throw new Error(tr('无法读取图片尺寸，请换一张图片'));
  if (header.width * header.height > COURSE_IMAGE_MAX_PIXELS) throw new Error(tr('图片超过 1600 万像素，请先裁剪'));
  const decoded = await decodeSource(file);
  const canvas = document.createElement('canvas');
  let width, height;
  try {
    ensureCurrent(isCurrent);
    if (!decoded.width || !decoded.height) throw new Error(tr('图片尺寸无效'));
    if (decoded.width * decoded.height > COURSE_IMAGE_MAX_PIXELS) throw new Error(tr('图片超过 1600 万像素，请先裁剪'));
    const scale = Math.min(1, COURSE_IMAGE_MAX_EDGE / Math.max(decoded.width, decoded.height));
    width = Math.max(1, Math.round(decoded.width * scale));
    height = Math.max(1, Math.round(decoded.height * scale));
    Object.assign(canvas, { width, height });
    // The JPEG is opaque. Avoid allocating a second plane for transparency.
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error(tr('浏览器不支持图片压缩'));
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(decoded.source, 0, 0, width, height);
  } finally {
    decoded.release();
  }
  ensureCurrent(isCurrent);
  let blob = null;
  for (const quality of [0.82, 0.7, 0.55, 0.42]) {
    ensureCurrent(isCurrent);
    blob = await canvasBlob(canvas, quality);
    if (blob.size <= COURSE_IMAGE_MAX_COMPRESSED) break;
  }
  ensureCurrent(isCurrent);
  if (!blob || blob.size > COURSE_IMAGE_MAX_COMPRESSED) throw new Error(tr('压缩后仍超过 1 MB，请裁剪图片'));
  const compressed = await dataUrl(blob);
  ensureCurrent(isCurrent);
  // 预览用短小的 blob: URL：抽屉每次重绘都要重新解析 HTML，内嵌 MB 级 data URL 会拖慢每一次 renderSheet。
  // dataUrl 只用于发送识别请求。
  const previewUrl = objectUrls ? URL.createObjectURL(blob) : compressed;
  return { previewUrl, dataUrl: compressed, width, height, bytes: blob.size };
}

export function releaseCourseImage(image) {
  if (objectUrls && typeof image?.previewUrl === 'string' && image.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(image.previewUrl);
  }
}

// Prepares files in the browser before they are uploaded: resizes, compresses and
// re-encodes them, which also removes metadata such as location or device details.
import { LIMITS } from './config.js';

const megabytes = (size) => `${(size / 1048576).toFixed(1).replace('.', ',')} MB`;
const EXTENSIONS = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm' };

export const isMediaFile = (file) => /^(image|video)\//.test(file.type) || /\.(mov|mkv|avi)$/i.test(file.name);
export const isVideoFile = (file) => file.type.startsWith('video/') || /\.(mov|mkv|avi)$/i.test(file.name);

// Files are named after their content, so nothing from the original name goes public.
async function uploadPath(blob) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const hash = [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `/assets/uploads/${hash}.${EXTENSIONS[blob.type] || 'bin'}`;
}

async function stored(blob) {
  if (blob.size > LIMITS.fileBytes) throw new Error(`Ficou com ${megabytes(blob.size)}, acima do limite de ${megabytes(LIMITS.fileBytes)}. Suba no YouTube e cole o link aqui.`);
  return { path: await uploadPath(blob), blob };
}

async function encodeCanvas(source, width, height, maxWidth, quality, watermark) {
  const scale = Math.min(1, maxWidth / width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (watermark) {
    const size = Math.max(14, Math.round(canvas.width / 48));
    context.font = `600 ${size}px Archivo, Arial, sans-serif`;
    context.textAlign = 'right';
    context.fillStyle = '#ffffffb8';
    context.shadowColor = '#000a';
    context.shadowBlur = size / 4;
    context.fillText(watermark, canvas.width - size, canvas.height - size);
  }
  const encode = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  let blob = await encode('image/webp');
  // Browsers without a WebP encoder answer with PNG, which is far too heavy.
  if (blob?.type !== 'image/webp') blob = await encode('image/jpeg');
  if (!blob) throw new Error('Não consegui ler esta imagem.');
  return { ...(await stored(blob)), width: canvas.width, height: canvas.height };
}

async function decodeImage(blob) {
  try {
    return await createImageBitmap(blob);
  } catch {
    throw new Error('Não consegui abrir esta imagem. Use PNG, JPG ou WebP.');
  }
}

export async function processImage(file, { watermark = '', maxWidth = LIMITS.imageWidth, quality = 0.88 } = {}) {
  const bitmap = await decodeImage(file);
  // Drawing a GIF would keep only its first frame.
  if (file.type === 'image/gif') return { ...(await stored(file)), width: bitmap.width, height: bitmap.height };
  return encodeCanvas(bitmap, bitmap.width, bitmap.height, maxWidth, quality, watermark);
}

export const makeCover = (blob) => decodeImage(blob).then((b) => encodeCanvas(b, b.width, b.height, LIMITS.coverWidth, 0.84));

// Bits per second that keep fast effects clean at each size.
function targetBitrate(height, fps, duration) {
  const base = height > 800 ? 4500000 : height > 600 ? 2800000 : 1700000;
  const wanted = base * (fps > 40 ? 1.35 : 1);
  const fitting = (LIMITS.fileBytes * 8 * 0.9) / duration - 130000;
  if (fitting < base * 0.45) throw new Error('Vídeo longo demais para o site. Suba no YouTube e cole o link aqui.');
  return Math.min(wanted, fitting);
}

export async function processVideo(source, onProgress = () => {}) {
  const lib = await import('./vendor/mediabunny.min.mjs');
  const input = new lib.Input({ source: new lib.BlobSource(source), formats: lib.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    if (!track) throw new Error('Não consegui abrir este vídeo. Use MP4, MOV ou WebM.');
    if (!(await track.canDecode())) throw new Error('Seu navegador não abre este formato de vídeo. Exporte em MP4 (H.264) ou use o YouTube.');
    const [width, height, duration, stats] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight(), input.computeDuration(), track.computePacketStats(200)]);
    const outHeight = Math.min(height, LIMITS.videoHeight) & ~1;
    const outWidth = Math.round((width * outHeight) / height / 2) * 2;
    const bitrate = targetBitrate(outHeight, stats.averagePacketRate, duration);
    const alreadyLight = outHeight === height && stats.averageBitrate <= bitrate * 1.15 && (await track.getCodec()) === 'avc';

    // Encoders may overshoot the requested bitrate, so an oversized result gets another, tighter pass.
    let file;
    let hasAudio;
    for (let rate = bitrate, attempt = 0; attempt < 3; attempt += 1) {
      const output = new lib.Output({ format: new lib.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new lib.BufferTarget() });
      const conversion = await lib.Conversion.init({
        input,
        output,
        tracks: 'primary',
        // A light file is only repackaged, which still drops its metadata.
        video: alreadyLight ? {} : { codec: 'avc', width: outWidth, height: outHeight, fit: 'fill', quality: new lib.Quality({ bitrate: Math.round(rate) }), frameRate: stats.averagePacketRate > 61 ? 60 : undefined, forceTranscode: true },
        tags: {},
        showWarnings: false,
      });
      if (!conversion.isValid || !conversion.utilizedTracks.includes(track)) throw new Error('Seu navegador não consegue converter este vídeo. Use o Chrome ou o Edge, ou o YouTube.');
      conversion.onProgress = onProgress;
      await conversion.execute();
      hasAudio = conversion.utilizedTracks.some((t) => t !== track);
      file = new Blob([output.target.buffer], { type: 'video/mp4' });
      if (file.size <= LIMITS.fileBytes || alreadyLight) break;
      rate *= (LIMITS.fileBytes / file.size) * 0.85;
    }
    const video = await stored(file);
    // The audio of some recordings cannot be converted; the owner should know the clip went mute.
    const lostAudio = !hasAudio && Boolean(await input.getPrimaryAudioTrack());

    const sink = new lib.CanvasSink(track);
    const frame = (await sink.getCanvas((await track.getFirstTimestamp()) + duration * 0.3)) || (await sink.getCanvas(await track.getFirstTimestamp()));
    const poster = await encodeCanvas(frame.canvas, frame.canvas.width, frame.canvas.height, LIMITS.coverWidth, 0.84);
    return { ...video, width: outWidth, height: outHeight, poster, lostAudio };
  } finally {
    input.dispose();
  }
}

// YouTube only has the large thumbnail for some videos; missing ones answer with a 120px image.
export function youtubeCover(id) {
  const url = (name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`;
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth > 200 ? url('maxresdefault') : url('hqdefault'));
    image.onerror = () => resolve(url('hqdefault'));
    image.src = url('maxresdefault');
  });
}

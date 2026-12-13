// The kind of a file by the end of its name, in the words of a file list.
import { t } from '../core/i18n.js';
import { decodeName } from './file-listing.js';

const FAMILIES = {
  image: 'png jpg jpeg gif webp bmp svg ico tif tiff heic avif',
  video: 'mp4 mkv mov avi webm m4v',
  audio: 'mp3 wav flac aac ogg m4a opus',
  archive: 'zip 7z rar tar gz tgz xz bz2 zst',
};
const family = new Map(Object.entries(FAMILIES).flatMap(([name, ends]) => ends.split(' ').map((end) => [end, name])));

export function fileType({ name, kind }) {
  if (kind !== 'file') return t(`files.kind.${kind}`);
  const ext = /[^.][.]([a-z0-9]{1,8})$/i.exec(decodeName(name).value ?? '')?.[1];
  if (!ext) return t('files.kind.file');
  return t(`files.type.${family.get(ext.toLowerCase()) ?? 'file'}`, { ext: ext.toUpperCase() });
}

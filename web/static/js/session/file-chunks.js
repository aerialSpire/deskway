import { DATA_CHUNK } from '../core/proto.js';

export function readFileChunk(file, offset, length = DATA_CHUNK) {
  return file.slice(offset, offset + length).arrayBuffer();
}

import type { StudyDatabase } from '../db';
import { digest } from '../pack';
export async function storeAudio(database: StudyDatabase, file: File) {
  if (!file.size || file.size > 80 * 1024 * 1024 || !file.type.startsWith('audio/'))
    throw new Error('Choose an audio file up to 80 MB.');
  const bytes = await file.arrayBuffer();
  const hash = await digest(bytes);
  // WebKit can reject File objects in IndexedDB even after a successful read.
  await database.listenAudio.put({ hash, bytes, mime:file.type });
  return { videoId: 'L' + hash.slice(0, 10), localHash: hash };
}

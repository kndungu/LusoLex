import type { StudyDatabase } from '../db';
import { digest } from '../pack';
export async function storeAudio(database: StudyDatabase, file: File) {
  if (!file.size || file.size > 80 * 1024 * 1024 || !file.type.startsWith('audio/'))
    throw new Error('Choose an audio file up to 80 MB.');
  const bytes = await file.arrayBuffer();
  const hash = await digest(bytes);
  await database.listenAudio.put({ hash, file });
  return { videoId: 'L' + hash.slice(0, 10), localHash: hash };
}

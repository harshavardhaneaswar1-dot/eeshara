import type { MemoryNote } from '@/state/memory';

const STOP_WORDS = new Set([
  'the','and','for','that','this','with','from','what','when','where','which',
  'who','how','why','are','was','were','you','your','our','their','have','has',
  'had','can','could','would','should','about','into','onto','then','than',
  'there','here','also','just','please','tell','show','give','make','does',
]);

function terms(value: string): string[] {
  return value
    .toLocaleLowerCase()
    .split(/\\s+/)
    .map((part) => part.replace(/^[.,!?;:()[\\]{}"']+|[.,!?;:()[\\]{}"']+$/g, ''))
    .filter((part) => part.length > 1 && !STOP_WORDS.has(part));
}

/** Select only notes that match the current request; never inject the whole vault. */
export function retrieveRelevantMemories(
  notes: MemoryNote[],
  query: string,
  limit = 5,
): string {
  const queryTerms = [...new Set(terms(query))];
  if (queryTerms.length === 0 || notes.length === 0) return '';

  const ranked = notes
    .map((note) => {
      const noteTerms = new Set(terms(note.text));
      const matches = queryTerms.filter((term) => noteTerms.has(term)).length;
      const score = matches / queryTerms.length;
      return { note, score, matches };
    })
    .filter((item) => item.matches > 0)
    .sort((a, b) => b.score - a.score || b.note.createdAt - a.note.createdAt)
    .slice(0, limit);

  return ranked.map(({ note }) => `- ${note.text}`).join('\\n');
}

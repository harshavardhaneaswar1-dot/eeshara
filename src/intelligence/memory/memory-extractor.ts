import { requestChatReply } from '@/api/chat-ai';
import type { ProviderKeys } from '@/state/api-keys';
import type { ChatModelId } from '@/state/model-choice';
import type { ChatSessionMessage } from '@/state/chat-sessions';

const MEMORY_SYSTEM_INSTRUCTION = [
  'You are Eeshara’s long-term memory extraction engine.',
  'Extract only durable information explicitly stated by the USER that will likely help in future conversations.',
  'Good candidates include stable preferences, ongoing projects, confirmed technical decisions, and persistent constraints.',
  'Never convert an assistant suggestion into a user fact.',
  'Ignore one-off requests, temporary states, guesses, and facts that are not useful later.',
  'Do not extract sensitive personal information, health details, precise contact/location details, credentials, or secrets.',
  'If there is no useful durable information, return an empty array.',
  'Return ONLY a valid JSON array of short strings. No Markdown and no explanation.',
].join('\\n');

const SENSITIVE_PATTERN =
  /\\b(password|passcode|secret|api key|credential|medical|diagnosis|health condition|religion|political party|sexual orientation|race|ethnicity|precise address|phone number|email address)\\b/i;

let extractionInFlight = false;

function parseCandidates(raw: string): string[] {
  const cleaned = raw
    .trim()
    .replace(/^\\s*```(?:json)?\\s*/i, '')
    .replace(/\\s*```\\s*$/i, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of parsed) {
    if (typeof item !== 'string') continue;
    const text = item.replace(/\\s+/g, ' ').trim().slice(0, 500);
    const key = text.toLocaleLowerCase();
    if (text.length < 12 || SENSITIVE_PATTERN.test(text) || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
    if (result.length >= 3) break;
  }
  return result;
}

/** Run only when the user has enabled automatic memory in the Memory screen. */
export async function extractMemoryCandidates(args: {
  messages: ChatSessionMessage[];
  keys: ProviderKeys;
  model: ChatModelId;
}): Promise<string[]> {
  if (extractionInFlight) return [];
  const userMessages = args.messages
    .filter((message) => message.role === 'user' && message.text.trim())
    .slice(-10);
  if (userMessages.length < 2) return [];

  extractionInFlight = true;
  try {
    const prompt = userMessages
      .map((message, index) => `[USER MESSAGE ${index + 1}]\\n${message.text.slice(0, 1200)}`)
      .join('\\n\\n');

    const reply = await requestChatReply(
      [{ role: 'user', content: `Review these recent user messages and extract durable memories:\\n\\n${prompt}` }],
      args.keys,
      [],
      {
        model: args.model,
        disableTools: true,
        systemInstruction: MEMORY_SYSTEM_INSTRUCTION,
        maxOutputTokens: 350,
        temperature: 0.1,
      },
    );
    return parseCandidates(reply.text);
  } finally {
    extractionInFlight = false;
  }
}

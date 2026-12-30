#!/usr/bin/env node
/**
 * Builds the in-app Activity snapshot (src/generated/activity.ts) from:
 *   - UPDATES.md       (recent updates)
 *   - WORK_LOG.md      (work history)
 *   - DEVICE_NOTES.md  (messages between phone and desktop agent)
 *
 * Run with `npm run activity`. The EAS Update workflow runs it before
 * publishing, so GitHub edits appear in the app after the next update.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'src', 'generated', 'activity.ts');

const REPO = {
  owner: 'harshavardhaneaswar1-dot',
  name: 'eeshara',
  branch: 'master',
};

const FILES = {
  updates: 'UPDATES.md',
  workLog: 'WORK_LOG.md',
  notes: 'DEVICE_NOTES.md',
  drawbacks: 'DRAWBACKS.md',
  changeRequests: 'CHANGE_REQUESTS.md',
};

function readIfExists(relativePath) {
  try {
    return readFileSync(join(ROOT, relativePath), 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return '';
  }
}

/** Content after the first `## <heading>` line, stopping at the next `## ` heading. */
function sectionBody(markdown, heading) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start === -1) return '';
  const body = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}

function splitHeadingBlocks(text) {
  const blocks = [];
  let current = null;
  for (const line of text.split('\n')) {
    const match = /^###\s+(.*)$/.exec(line);
    if (match) {
      if (current) blocks.push(current);
      current = { heading: match[1].trim(), body: [] };
    } else if (current) {
      current.body.push(line);
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function bulletPoints(bodyLines) {
  return bodyLines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^[-*]\s+/, '').trim())
    .filter((line) => line.length > 0);
}

function parseDateAndTitle(heading) {
  const match = /^(\d{4}-\d{2}-\d{2})\s*[-–—·]\s*(.+)$/.exec(heading);
  if (!match) return { date: '', title: heading };
  return { date: match[1], title: match[2].trim() };
}

function parseUpdates(markdown) {
  return splitHeadingBlocks(sectionBody(markdown, 'Updates')).map((block) => {
    const { date, title } = parseDateAndTitle(block.heading);
    return { date, title, points: bulletPoints(block.body) };
  });
}

function parseWorkLog(markdown) {
  return splitHeadingBlocks(sectionBody(markdown, 'Work log')).map((block) => {
    const { date, title: rawTitle } = parseDateAndTitle(block.heading);
    let title = rawTitle;
    let commit = null;
    const commitMatch = /\(([0-9a-f]{6,40})\)\s*$/i.exec(rawTitle);
    if (commitMatch) {
      commit = commitMatch[1];
      title = rawTitle.slice(0, commitMatch.index).trim();
    }
    return { date, title, commit, points: bulletPoints(block.body) };
  });
}

function parseMessages(markdown) {
  return splitHeadingBlocks(sectionBody(markdown, 'Messages'))
    .map((block) => {
      const parts = block.heading.split(/\s*[·|]\s*/);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(parts[0] ?? '') ? parts[0] : '';
      const who = (parts[1] ?? block.heading).trim();
      const sender = /desktop|agent|\bai\b/i.test(who) ? 'desktop' : 'you';
      const body = block.body
        .join('\n')
        .trim()
        .replace(/\n{3,}/g, '\n\n');
      return { date, sender, body };
    })
    .filter((message) => message.body.length > 0);
}

function parseDrawbacks(markdown) {
  const lines = markdown.split('\n');
  const items = [];
  let group = 'RAG';
  let section = '';
  let current = null;
  let titleOpen = false;

  const finish = () => {
    if (!current) return;
    const details = current.bodyLines.join('\n').trim();
    items.push({
      id: current.id,
      group: current.group,
      section: current.section,
      severity: current.severity,
      status: current.status,
      title: current.title.replace(/\s+/g, ' ').trim(),
      details,
    });
    current = null;
    titleOpen = false;
  };

  for (const line of lines) {
    if (/^FRONT-END DRAWBACKS/i.test(line.trim())) {
      finish();
      group = 'Front-end';
      section = '';
      continue;
    }
    if (/^[=\-]{5,}$/.test(line.trim())) {
      finish();
      continue;
    }
    if (current && /^[A-Z]\.\s+\S/.test(line)) {
      finish();
      section = line.trim();
      continue;
    }
    if (!current && /^[A-Z]\.\s+\S/.test(line)) {
      section = line.trim();
      continue;
    }

    const rag = /^\[([A-Z]+\d+)\]\s+(.*)$/.exec(line);
    if (rag) {
      finish();
      let rest = rag[2];
      let status = 'open';
      const statusMatch = /^\[(COMPLETED|DONE|FIXED)\]\s*/i.exec(rest);
      if (statusMatch) {
        status = 'completed';
        rest = rest.slice(statusMatch[0].length);
      }
      let severity = 'MEDIUM';
      const sevMatch = /^\[(CRITICAL|HIGH|MEDIUM|LOW)\]\s*/i.exec(rest);
      if (sevMatch) {
        severity = sevMatch[1].toUpperCase();
        rest = rest.slice(sevMatch[0].length);
      }
      current = {
        id: rag[1],
        group,
        section,
        severity,
        status,
        title: rest.trim(),
        bodyLines: [],
      };
      titleOpen = true;
      continue;
    }

    const frontEnd = /^\[(CRITICAL|HIGH|MEDIUM|LOW)\]\s+(?:\[(COMPLETED|DONE|FIXED)\]\s*)?(\d+)\.\s+(.*)$/i.exec(line);
    if (frontEnd) {
      finish();
      current = {
        id: frontEnd[3],
        group,
        section,
        severity: frontEnd[1].toUpperCase(),
        status: frontEnd[2] ? 'completed' : 'open',
        title: frontEnd[4].trim(),
        bodyLines: [],
      };
      titleOpen = true;
      continue;
    }

    if (!current) continue;
    const trimmed = line.trim();
    if (titleOpen) {
      if (trimmed === '') {
        titleOpen = false;
        continue;
      }
      if (!/[.!?:)]$/.test(current.title) && !/^(Files?|Fix|Consequences?|Impact|Why|Note|Status)\b/i.test(trimmed)) {
        current.title = `${current.title} ${trimmed}`;
        continue;
      }
      titleOpen = false;
    }
    current.bodyLines.push(line);
  }
  finish();
  return items;
}

const data = {
  updates: parseUpdates(readIfExists(FILES.updates)),
  workLog: parseWorkLog(readIfExists(FILES.workLog)),
  messages: parseMessages(readIfExists(FILES.notes)),
  drawbacks: parseDrawbacks(readIfExists(FILES.drawbacks)),
};

const source = `// AUTO-GENERATED by scripts/build-activity.mjs — do not edit by hand.
// Edit UPDATES.md, WORK_LOG.md or DEVICE_NOTES.md, then run \`npm run activity\`.

export type ActivityUpdate = {
  date: string;
  title: string;
  points: string[];
};

export type WorkLogEntry = {
  date: string;
  title: string;
  commit: string | null;
  points: string[];
};

export type DeviceMessage = {
  date: string;
  sender: 'you' | 'desktop';
  body: string;
};

export type DrawbackItem = {
  id: string;
  group: 'RAG' | 'Front-end';
  section: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'completed' | 'open';
  title: string;
  details: string;
};

export const ACTIVITY_REPO = ${JSON.stringify(REPO, null, 2)} as const;

export const ACTIVITY_FILES = ${JSON.stringify(FILES, null, 2)} as const;

export const ACTIVITY_DATA: {
  updates: ActivityUpdate[];
  workLog: WorkLogEntry[];
  messages: DeviceMessage[];
  drawbacks: DrawbackItem[];
} = ${JSON.stringify(data, null, 2)};
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, source, 'utf8');
console.log(
  `activity snapshot: ${data.updates.length} updates, ${data.workLog.length} work log entries, ${data.messages.length} messages, ${data.drawbacks.length} drawbacks`,
);

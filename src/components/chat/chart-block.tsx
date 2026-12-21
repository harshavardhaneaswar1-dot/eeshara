/**
 * Native chart and mind-map renderers for fenced blocks in assistant replies.
 *
 * Charts: the model emits a small JSON spec; this component draws it with
 * react-native-svg so charts scroll, theme and scale like the rest of the
 * chat — no WebView. Anything that does not parse falls back to the raw code
 * block supplied by the caller.
 *
 * Mind maps: emitted either as an indented outline (Mermaid `mindmap`) or a
 * JSON tree in a ```mindmap / ```chart fence. The root stays centred and each
 * branch grows in a direction the model picks: [left], [right], [up], [down].
 *
 * Spec (all keys optional except the data):
 *   {
 *     "type": "line" | "area" | "bar" | "scatter" | "pie",
 *     "title": "…", "unit": "…",
 *     "data": [{ "label": "Jan", "value": 12 }, …],
 *     "series": [{ "name": "…", "data": [{ "label": "Jan", "value": 12 }] }]
 *   }
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Polygon,
  Rect,
  Text as SvgText,
} from 'react-native-svg';

import { chartSeries, control, fonts, radius, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

type ChartKind = 'line' | 'area' | 'bar' | 'scatter' | 'pie';
type Datum = { label: string; value: number };
type Series = { name: string; color: string; data: Datum[] };
type Chart = { type: ChartKind; title?: string; unit?: string; series: Series[] };
type MindDirection = 'left' | 'right' | 'up' | 'down';
type MindNode = { label: string; children: MindNode[]; direction?: MindDirection };
type MindMap = { title?: string; root: MindNode };

const CHART_LANGUAGES = new Set(['chart', 'graph', 'plot']);
const MIND_MAP_LANGUAGES = new Set(['mindmap', 'mind-map', 'mind_map', 'tree']);
const MIND_DIRECTIONS = new Set<MindDirection>(['left', 'right', 'up', 'down']);

/**
 * Palette cycled across series so multi-line charts stay legible in dark mode.
 * The lead entries follow the active accent; status/series colours stay fixed.
 */
function seriesPalette(c: ThemeColors): string[] {
  return [c.accent, ...chartSeries, c.success, c.warning, c.danger];
}

const SVG_HEIGHT = 200;
/** Height beyond which a chart or mind map scrolls inside its own frame. */
const BLOCK_MAX_HEIGHT = 280;
const PAD_LEFT = 44;
const PAD_RIGHT = 12;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;
/**
 * Guardrails for model-generated trees. A model can emit a very deep or very
 * wide outline; left unchecked it creates a huge SVG (and a quadratic collision
 * pass) that can kill the renderer. Anything beyond these limits falls back to
 * the raw code block instead of taking the chat down.
 */
const MIND_MAX_NODES = 64;
const MIND_MAX_DEPTH = 8;
const MIND_MAX_CHILDREN = 16;
const MIND_MAX_CANVAS = 6000;

export function isChartLanguage(language: string | undefined): boolean {
  return language !== undefined && CHART_LANGUAGES.has(language);
}

export function isMindMapLanguage(language: string | undefined): boolean {
  return language !== undefined && MIND_MAP_LANGUAGES.has(language);
}

function toNumber(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

/** Accept `[{label,value}]`, `[[label,value]]`, `[number]` or `{x,y}` shapes. */
function toData(raw: unknown): Datum[] {
  if (!Array.isArray(raw)) return [];
  const out: Datum[] = [];
  raw.forEach((entry, index) => {
    if (typeof entry === 'number') {
      out.push({ label: String(index + 1), value: entry });
      return;
    }
    if (Array.isArray(entry)) {
      out.push({ label: String(entry[0] ?? index + 1), value: toNumber(entry[1]) });
      return;
    }
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const value = obj.value ?? obj.y ?? obj.count;
      if (value === undefined) return;
      out.push({
        label: String(obj.label ?? obj.name ?? obj.x ?? index + 1),
        value: toNumber(value),
      });
    }
  });
  return out;
}

function parseChart(source: string, paletteColors: readonly string[]): Chart | null {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;

  const spec = json as Record<string, unknown>;
  const rawType = String(spec.type ?? '')
    .toLowerCase()
    .replace(/[\s_-]/g, '');

  // An explicit type we don't draw means this is not a chart — e.g. a mind map
  // the model wrapped in a chart fence. Returning null lets the caller fall
  // through to the mind-map renderer instead of drawing a bogus bar chart.
  let type: ChartKind;
  if (rawType === '') type = 'bar';
  else if (rawType === 'line' || rawType === 'lines') type = 'line';
  else if (rawType === 'area') type = 'area';
  else if (rawType === 'scatter' || rawType === 'point' || rawType === 'points') type = 'scatter';
  else if (rawType === 'pie' || rawType === 'donut' || rawType === 'doughnut') type = 'pie';
  else if (rawType === 'bar' || rawType === 'bars' || rawType === 'column' || rawType === 'columns') {
    type = 'bar';
  } else return null;

  let series: Series[] = [];
  if (Array.isArray(spec.series)) {
    series = (spec.series as unknown[]).flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const obj = entry as Record<string, unknown>;
      const data = toData(obj.data ?? obj.points ?? obj.values);
      if (data.length === 0) return [];
      return [
        {
          name: typeof obj.name === 'string' ? obj.name : '',
          color: typeof obj.color === 'string' ? obj.color : '',
          data,
        },
      ];
    });
  }
  if (series.length === 0) {
    const data = toData(spec.data ?? spec.points ?? spec.values);
    if (data.length === 0) return null;
    series = [{ name: typeof spec.label === 'string' ? spec.label : '', color: '', data }];
  }

  series = series.map((entry, index) => ({
    ...entry,
    color: entry.color || paletteColors[index % paletteColors.length],
  }));

  return {
    type,
    title: typeof spec.title === 'string' ? spec.title : undefined,
    unit: typeof spec.unit === 'string' ? spec.unit : undefined,
    series,
  };
}

/** Strip mermaid shape syntax: `id[Label]`, `root((Label))`, `{Label}` → `Label`. */
function cleanLabel(text: string): string {
  let s = text;
  // Drop a leading node id that is immediately followed by a bracket shape.
  s = s.replace(/^[\w-]+\s*(?=[[({])/, '');
  const shapes: [RegExp, string][] = [
    [/^\(\(([\s\S]*)\)\)$/, '$1'],
    [/^\{\{([\s\S]*)\}\}$/, '$1'],
    [/^\[([\s\S]*)\]$/, '$1'],
    [/^\(([\s\S]*)\)$/, '$1'],
    [/^\{([\s\S]*)\}$/, '$1'],
    [/^>([\s\S]*)\]$/, '$1'],
  ];
  for (const [re, replacement] of shapes) {
    s = s.replace(re, replacement);
  }
  return s.replace(/^["']|["']$/g, '').trim();
}

/** Read a branch direction from JSON keys like `direction`, `side` or `dir`. */
function readMindDirection(value: unknown): MindDirection | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  return MIND_DIRECTIONS.has(normalized as MindDirection)
    ? (normalized as MindDirection)
    : undefined;
}

function fromJsonNode(raw: unknown, depth = 0): MindNode | null {
  if (typeof raw === 'string') return { label: raw, children: [] };
  // The depth check has to cover arrays too: a model can emit deeply nested
  // arrays and recursion would otherwise blow the JS stack during render.
  if (!raw || typeof raw !== 'object' || depth > MIND_MAX_DEPTH) return null;
  if (Array.isArray(raw)) {
    const children = raw
      .slice(0, MIND_MAX_CHILDREN)
      .map((child) => fromJsonNode(child, depth + 1))
      .filter((child): child is MindNode => child !== null);
    return children.length > 0 ? { label: '', children } : null;
  }
  const obj = raw as Record<string, unknown>;
  const label = String(obj.label ?? obj.name ?? obj.title ?? obj.text ?? '').trim();
  const kidsRaw = obj.children ?? obj.nodes ?? obj.branches ?? obj.items;
  const children = Array.isArray(kidsRaw)
    ? kidsRaw
        .slice(0, MIND_MAX_CHILDREN)
        .map((child) => fromJsonNode(child, depth + 1))
        .filter((child): child is MindNode => child !== null)
    : [];
  if (!label && children.length === 0) return null;
  return {
    label,
    children,
    direction: readMindDirection(obj.direction ?? obj.side ?? obj.dir),
  };
}

/** Keeps an outline-parsed tree inside the same node/depth budget as JSON. */
function limitMindTree(node: MindNode): MindNode | null {
  const budget = { count: 0 };
  const visit = (current: MindNode, depth: number): MindNode | null => {
    if (depth > MIND_MAX_DEPTH || budget.count >= MIND_MAX_NODES) return null;
    budget.count += 1;
    const children = current.children
      .slice(0, MIND_MAX_CHILDREN)
      .map((child) => visit(child, depth + 1))
      .filter((child): child is MindNode => child !== null);
    return { ...current, children };
  };
  return visit(node, 0);
}

/**
 * Parse a mind map from either a JSON tree or an indented outline — the two
 * shapes chat models emit (the latter is Mermaid's `mindmap` syntax).
 */
function parseMindMap(source: string): MindMap | null {
  const body = source.trim();
  if (!body) return null;

  if (body.startsWith('{') || body.startsWith('[')) {
    try {
      const json = JSON.parse(body) as unknown;
      const container =
        json && typeof json === 'object' && !Array.isArray(json)
          ? (json as Record<string, unknown>)
          : null;
      const rootRaw =
        container?.root ?? container?.tree ?? container?.mindmap ?? container?.nodes ?? json;
      const root = fromJsonNode(rootRaw);
      const limited = root ? limitMindTree(root) : null;
      if (limited) {
        return {
          title:
            container && typeof container.title === 'string' ? container.title : undefined,
          root: limited,
        };
      }
    } catch {
      // Not JSON — fall through to the indented form below.
    }
  }

  const entries: { indent: number; label: string; direction?: MindDirection }[] = [];
  for (const rawLine of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (entries.length >= MIND_MAX_NODES * 2) break;
    const line = rawLine.replace(/\t/g, '  ');
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    let text = line.trim();
    // A leading [left]/[right]/[up]/[down] places this branch on that side.
    const tag = /^\[(left|right|up|down)\]\s*/i.exec(text);
    const direction = tag ? (tag[1].toLowerCase() as MindDirection) : undefined;
    if (tag) text = text.slice(tag[0].length);
    const label = cleanLabel(text);
    if (!label) continue;
    if (entries.length === 0 && /^mindmap$/i.test(label)) continue; // Mermaid header
    entries.push({ indent, label, direction });
  }
  if (entries.length === 0) return null;

  const root: MindNode = { label: entries[0].label, children: [] };
  const stack = [{ indent: entries[0].indent, node: root }];
  for (const entry of entries.slice(1)) {
    while (stack.length > 1 && entry.indent <= stack[stack.length - 1].indent) stack.pop();
    const node: MindNode = {
      label: entry.label,
      children: [],
      direction: entry.direction,
    };
    stack[stack.length - 1].node.children.push(node);
    stack.push({ indent: entry.indent, node });
  }
  const limited = limitMindTree(root);
  return limited ? { root: limited } : null;
}

function formatTick(value: number): string {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1000) return `${(value / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k`;
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2).replace(/\.?0+$/, '');
}

/** Round a data range out to human-friendly tick values. */
function niceScale(min: number, max: number, tickCount = 4) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const range = max - min;
  const rough = Math.pow(10, Math.floor(Math.log10(range / tickCount)));
  const error = range / tickCount / rough;
  const multiplier = error >= 7.5 ? 10 : error >= 3.5 ? 5 : error >= 1.5 ? 2 : 1;
  const step = rough * multiplier;
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const values: number[] = [];
  for (let v = niceMin; v <= niceMax + step / 2; v += step) {
    values.push(Number(v.toFixed(10)));
  }
  return { min: niceMin, max: niceMax, values };
}

function arcPath(cx: number, cy: number, r: number, start: number, end: number): string {
  const x1 = cx + r * Math.cos(start);
  const y1 = cy + r * Math.sin(start);
  const x2 = cx + r * Math.cos(end);
  const y2 = cy + r * Math.sin(end);
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
}

function Pie({ chart, size }: { chart: Chart; size: number }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const PALETTE = seriesPalette(tc);
  const data = chart.series[0]?.data ?? [];
  const total = data.reduce((sum, datum) => sum + Math.max(0, datum.value), 0);
  if (total <= 0) return null;

  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 4;
  let angle = -Math.PI / 2;

  return (
    <View style={styles.pieWrap}>
      <Svg width={size} height={size}>
        {data.length === 1 ? (
          <Circle cx={cx} cy={cy} r={r} fill={PALETTE[0]} />
        ) : (
          data.map((datum, index) => {
            const sweep = (Math.max(0, datum.value) / total) * Math.PI * 2;
            const path = (
              <Path
                key={index}
                d={arcPath(cx, cy, r, angle, angle + sweep)}
                fill={PALETTE[index % PALETTE.length]}
                stroke={tc.bg}
                strokeWidth={1.5}
              />
            );
            angle += sweep;
            return path;
          })
        )}
      </Svg>
      <View style={styles.pieLegend}>
        {data.map((datum, index) => (
          <View key={index} style={styles.legendRow}>
            <View
              style={[styles.legendDot, { backgroundColor: PALETTE[index % PALETTE.length] }]}
            />
            <Text style={styles.legendLabel} numberOfLines={1}>
              {datum.label}
            </Text>
            <Text style={styles.legendValue}>
              {formatTick(datum.value)}
              {chart.unit ? ` ${chart.unit}` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function ChartBody({ chart, width }: { chart: Chart; width: number }) {
  const tc = useThemedColors();
  const labels = chart.series[0]?.data.map((datum) => datum.label) ?? [];
  const allValues = chart.series.flatMap((entry) => entry.data.map((datum) => datum.value));
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const baseline = chart.type === 'bar' || chart.type === 'area' ? Math.min(0, rawMin) : rawMin;
  const scale = niceScale(baseline, rawMax);

  const plotW = Math.max(0, width - PAD_LEFT - PAD_RIGHT);
  const plotH = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const span = scale.max - scale.min || 1;
  const count = labels.length;
  const band = count > 0 ? plotW / count : plotW;
  const seriesCount = chart.series.length;
  const barWidth = Math.max(2, (band * 0.62) / seriesCount);

  const yFor = (value: number) => PAD_TOP + plotH - ((value - scale.min) / span) * plotH;
  const bandX = (index: number) => PAD_LEFT + band * index + band / 2;
  const pointX = (index: number) =>
    count <= 1 ? PAD_LEFT + plotW / 2 : PAD_LEFT + (index / (count - 1)) * plotW;

  const maxLabels = Math.max(2, Math.floor(plotW / 48));
  const labelStep = Math.max(1, Math.ceil(count / maxLabels));
  const zeroY = yFor(Math.max(scale.min, Math.min(scale.max, 0)));

  return (
    <Svg width={width} height={SVG_HEIGHT}>
      {scale.values.map((value, index) => {
        const y = yFor(value);
        return (
          <G key={`grid-${index}`}>
            <Line
              x1={PAD_LEFT}
              y1={y}
              x2={width - PAD_RIGHT}
              y2={y}
              stroke={tc.hairlineSoft}
              strokeWidth={1}
            />
            <SvgText
              x={PAD_LEFT - 6}
              y={y + 3.5}
              fontSize={10}
              fill={tc.textSecondary}
              textAnchor="end">
              {formatTick(value)}
            </SvgText>
          </G>
        );
      })}

      <Line
        x1={PAD_LEFT}
        y1={zeroY}
        x2={width - PAD_RIGHT}
        y2={zeroY}
        stroke={tc.textSecondary}
        strokeWidth={1}
      />

      {labels.map((label, index) =>
        index % labelStep === 0 ? (
          <SvgText
            key={`label-${index}`}
            x={chart.type === 'bar' ? bandX(index) : pointX(index)}
            y={SVG_HEIGHT - 8}
            fontSize={10}
            fill={tc.textSecondary}
            textAnchor="middle">
            {label.length > 8 ? `${label.slice(0, 7)}…` : label}
          </SvgText>
        ) : null,
      )}

      {chart.type === 'bar' &&
        chart.series.map((entry, seriesIndex) =>
          entry.data.map((datum, index) => {
            const top = yFor(Math.max(scale.min, Math.min(scale.max, datum.value)));
            const x =
              PAD_LEFT +
              band * index +
              band / 2 -
              (barWidth * seriesCount) / 2 +
              barWidth * seriesIndex;
            const height = Math.max(1, Math.abs(zeroY - top));
            return (
              <Rect
                key={`bar-${seriesIndex}-${index}`}
                x={x}
                y={Math.min(zeroY, top)}
                width={barWidth}
                height={height}
                rx={2}
                fill={entry.color}
              />
            );
          }),
        )}

      {(chart.type === 'line' || chart.type === 'area') &&
        chart.series.map((entry, seriesIndex) => {
          const points = entry.data
            .map((datum, index) => `${pointX(index)},${yFor(datum.value)}`)
            .join(' ');
          return (
            <G key={`line-${seriesIndex}`}>
              {chart.type === 'area' && (
                <Polygon
                  points={`${PAD_LEFT},${zeroY} ${points} ${PAD_LEFT + plotW},${zeroY}`}
                  fill={entry.color}
                  opacity={0.16}
                />
              )}
              <Polygon
                points={points}
                fill="none"
                stroke={entry.color}
                strokeWidth={2}
                strokeLinejoin="round"
              />
              {entry.data.map((datum, index) => (
                <Circle
                  key={`dot-${seriesIndex}-${index}`}
                  cx={pointX(index)}
                  cy={yFor(datum.value)}
                  r={count > 24 ? 0 : 3}
                  fill={entry.color}
                />
              ))}
            </G>
          );
        })}

      {chart.type === 'scatter' &&
        chart.series.map((entry, seriesIndex) =>
          entry.data.map((datum, index) => (
            <Circle
              key={`scatter-${seriesIndex}-${index}`}
              cx={pointX(index)}
              cy={yFor(datum.value)}
              r={4}
              fill={entry.color}
              opacity={0.85}
            />
          )),
        )}
    </Svg>
  );
}

/**
 * Keeps a tall chart from taking over the reply: content over the cap scrolls
 * vertically inside the block. Short charts stay compact because the frame
 * hugs its content until the cap is reached, and gestures pass through when
 * there is nothing to scroll.
 */
function ChartFrame({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const scrollable = contentHeight > viewportHeight + 1;

  return (
    <ScrollView
      nestedScrollEnabled
      scrollEnabled={scrollable}
      showsVerticalScrollIndicator={scrollable}
      style={styles.frame}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.height;
        if (next > 0 && Math.abs(next - viewportHeight) > 1) setViewportHeight(next);
      }}
      onContentSizeChange={(_, height) => {
        if (Math.abs(height - contentHeight) > 1) setContentHeight(height);
      }}>
      {children}
    </ScrollView>
  );
}

export function ChartBlock({ source, fallback }: { source: string; fallback: ReactNode }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [width, setWidth] = useState(0);
  const chart = useMemo(() => parseChart(source, seriesPalette(tc)), [source, tc]);

  if (!chart) return <>{fallback}</>;

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - width) > 1) setWidth(next);
  };

  const showLegend = chart.series.length > 1 || chart.type === 'pie';

  return (
    <ChartFrame>
      <View style={styles.root}>
        {chart.title ? <Text style={styles.title}>{chart.title}</Text> : null}
        <View style={styles.plotHost} onLayout={onLayout}>
          {chart.type === 'pie' ? (
            <Pie chart={chart} size={Math.min(width || 160, 180)} />
          ) : width > 0 ? (
            <ChartBody chart={chart} width={width} />
          ) : null}
        </View>
        {showLegend && chart.type !== 'pie' && (
          <View style={styles.legendWrap}>
            {chart.series.map((entry, index) => (
              <View key={index} style={styles.legendRow}>
                <View style={[styles.legendDot, { backgroundColor: entry.color }]} />
                <Text style={styles.legendLabel} numberOfLines={1}>
                  {entry.name || `Series ${index + 1}`}
                </Text>
              </View>
            ))}
          </View>
        )}
        {chart.unit ? <Text style={styles.unit}>Values in {chart.unit}</Text> : null}
      </View>
    </ChartFrame>
  );
}

const MIND_PADDING = 24;
/**
 * Pills are measured from their wrapped label, not hard-coded: short labels
 * get compact pills, long ones widen (capped) instead of cramming text over
 * the neighbours. The spacing steps are per-layout too — they grow with the
 * largest pill actually present, so every map breathes in proportion to its
 * own content while a small map stays compact.
 */
const MIND_NODE_MIN_W = 132;
const MIND_NODE_MAX_W = 224;
const MIND_NODE_MIN_H = 40;
/** Estimated width of one label character relative to its font size. */
const MIND_CHAR_RATIO = 0.65;
const MIND_TEXT_PAD_X = 32;
const MIND_TEXT_PAD_Y = 18;
/** Breathing room enforced between any two pills. */
const MIND_NODE_GAP = 18;
/** Characters that fit on one pill line before the next wraps. */
const MIND_LINE_CHARS = 24;
const MIND_MAX_LINES = 2;
/** Spacing steps fall back to these when the map holds one tiny node. */
const MIND_ROW_STEP_MIN = 68;
const MIND_COL_STEP_MIN = 196;
const MIND_LEVEL_STEP_MIN = 90;
const MIND_ROOT_STEP_MIN = 280;

type PlacedMindNode = {
  node: MindNode;
  /** Centre of the node pill, in map coordinates. */
  x: number;
  y: number;
  depth: number;
  /** Direction of the edge from the parent; null on the root. */
  direction: MindDirection | null;
  /** Index of this node's parent in the placed list; null on the root. */
  parentIndex: number | null;
  /** The label pre-wrapped to the pill's line budget. */
  lines: string[];
  /** Measured pill size for this node's wrapped label. */
  w: number;
  h: number;
};

type MindMapLayout = {
  placed: PlacedMindNode[];
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
};

function isHorizontalDirection(direction: MindDirection): boolean {
  return direction === 'left' || direction === 'right';
}

/**
 * SVG text cannot wrap on its own, so each label is pre-wrapped to at most two
 * pill lines. Only what still overflows the second line is ellipsized — short
 * labels now render whole instead of being sliced at 16 characters.
 */
function wrapMindLabel(label: string): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const candidate = current ? `${current} ${word}` : word;
    if (!current || candidate.length <= MIND_LINE_CHARS) {
      current = candidate;
      continue;
    }
    lines.push(current);
    if (lines.length === MIND_MAX_LINES - 1) {
      const rest = words.slice(index).join(' ');
      lines.push(
        rest.length > MIND_LINE_CHARS ? `${rest.slice(0, MIND_LINE_CHARS - 1)}…` : rest,
      );
      return lines;
    }
    current = word;
  }
  if (current) lines.push(current);
  return lines
    .slice(0, MIND_MAX_LINES)
    .map((line) =>
      line.length > MIND_LINE_CHARS ? `${line.slice(0, MIND_LINE_CHARS - 1)}…` : line,
    );
}

/**
 * Sizes a pill from its wrapped label. The estimate is deliberately generous
 * (the grotesk body font runs wider than a plain sans) so text never pokes
 * past the rounded rect, while the cap keeps an extreme label from dominating
 * the canvas.
 */
function measureMindNode(
  label: string,
  isRoot: boolean,
): { lines: string[]; w: number; h: number } {
  const lines = wrapMindLabel(label);
  const fontSize = isRoot ? 12 : 11;
  const lineHeight = isRoot ? 14 : 13;
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const w = Math.min(
    MIND_NODE_MAX_W,
    Math.max(MIND_NODE_MIN_W, Math.ceil(longest * fontSize * MIND_CHAR_RATIO) + MIND_TEXT_PAD_X),
  );
  const h = Math.max(MIND_NODE_MIN_H, lines.length * lineHeight + MIND_TEXT_PAD_Y);
  return { lines, w, h };
}

/** Per-layout spacing, grown from the largest pill the map actually contains. */
type MindSteps = { row: number; col: number; root: number; level: number };

/** Wraps and sizes every node once, reporting the widest and tallest pill. */
function measureMindTree(
  node: MindNode,
  isRoot: boolean,
  sizes: Map<MindNode, { lines: string[]; w: number; h: number }>,
): { maxW: number; maxH: number } {
  const size = measureMindNode(node.label, isRoot);
  sizes.set(node, size);
  let maxW = size.w;
  let maxH = size.h;
  for (const child of node.children) {
    const branch = measureMindTree(child, false, sizes);
    maxW = Math.max(maxW, branch.maxW);
    maxH = Math.max(maxH, branch.maxH);
  }
  return { maxW, maxH };
}

/** Rows (or columns) a branch needs so its descendants do not overlap. */
function branchSpan(node: MindNode, direction: MindDirection): number {
  const followers = node.children.filter(
    (child) => (child.direction ?? direction) === direction,
  );
  if (followers.length === 0) return 1;
  return followers.reduce((sum, child) => sum + branchSpan(child, direction), 0);
}

/**
 * Untagged children continue their parent's branch; untagged root children
 * alternate sides so the map fans out even without explicit hints.
 */
function childDirection(
  child: MindNode,
  inherited: MindDirection | null,
  index: number,
): MindDirection {
  if (child.direction) return child.direction;
  if (inherited) return inherited;
  return index % 2 === 0 ? 'right' : 'left';
}

function layoutBranch(
  node: MindNode,
  x: number,
  y: number,
  depth: number,
  direction: MindDirection | null,
  parentIndex: number | null,
  out: PlacedMindNode[],
  sizes: Map<MindNode, { lines: string[]; w: number; h: number }>,
  steps: MindSteps,
) {
  const index = out.length;
  const size = sizes.get(node) ?? measureMindNode(node.label, depth === 0);
  out.push({
    node,
    x,
    y,
    depth,
    direction,
    parentIndex,
    lines: size.lines,
    w: size.w,
    h: size.h,
  });
  if (node.children.length === 0) return;

  // Each direction gets its own group, so one parent can fan out all four ways.
  const groups = new Map<MindDirection, MindNode[]>();
  node.children.forEach((child, childIndex) => {
    const childDir = childDirection(child, direction, childIndex);
    const list = groups.get(childDir) ?? [];
    list.push(child);
    groups.set(childDir, list);
  });

  for (const [groupDir, children] of groups) {
    const spans = children.map((child) => branchSpan(child, groupDir));
    const total = spans.reduce((sum, span) => sum + span, 0);

    if (isHorizontalDirection(groupDir)) {
      // The root's first ring gets the longer lead; deeper levels stay tight.
      const step = depth === 0 ? steps.root : steps.col;
      let cursor = y - (total * steps.row) / 2;
      children.forEach((child, childIndex) => {
        const span = spans[childIndex];
        const childY = cursor + (span * steps.row) / 2;
        const childX = x + (groupDir === 'right' ? 1 : -1) * step;
        cursor += span * steps.row;
        layoutBranch(child, childX, childY, depth + 1, groupDir, index, out, sizes, steps);
      });
    } else {
      let cursor = x - (total * steps.col) / 2;
      children.forEach((child, childIndex) => {
        const span = spans[childIndex];
        const childX = cursor + (span * steps.col) / 2;
        const childY = y + (groupDir === 'down' ? 1 : -1) * steps.level;
        cursor += span * steps.col;
        layoutBranch(child, childX, childY, depth + 1, groupDir, index, out, sizes, steps);
      });
    }
  }
}

/**
 * Branches are laid out independently around their own parent, so pills from
 * different parents can land on the same spot (a left branch's downward
 * children stacking onto the root's downward children, for example — the two
 * labels then print over each other). This pass pushes the later pill — and
 * the whole branch it carries — along whichever axis has the smaller
 * penetration, by exactly the overlap plus the gap. Resolving the tightest
 * axis can never re-collide on the other one, so pairs converge instead of
 * oscillating between passes.
 */
function resolveMindCollisions(placed: PlacedMindNode[]) {
  const childrenOf = new Map<number, number[]>();
  placed.forEach((entry, index) => {
    if (entry.parentIndex === null) return;
    const list = childrenOf.get(entry.parentIndex) ?? [];
    list.push(index);
    childrenOf.set(entry.parentIndex, list);
  });

  const shiftBranch = (index: number, dx: number, dy: number) => {
    const entry = placed[index];
    entry.x += dx;
    entry.y += dy;
    for (const childIndex of childrenOf.get(index) ?? []) {
      shiftBranch(childIndex, dx, dy);
    }
  };

  for (let pass = 0; pass < 14; pass += 1) {
    let moved = false;
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const anchor = placed[i];
        const mover = placed[j];
        // Overlap depth on each axis; a pair only collides when both are positive.
        const needX = MIND_NODE_GAP + (anchor.w + mover.w) / 2 - Math.abs(mover.x - anchor.x);
        const needY = MIND_NODE_GAP + (anchor.h + mover.h) / 2 - Math.abs(mover.y - anchor.y);
        if (needX <= 0 || needY <= 0) continue;
        moved = true;
        // The +0.5 lands the pair clearly past the gap so the next pass sees
        // a settled pair instead of nudging it again on float rounding.
        if (needX <= needY) {
          shiftBranch(j, (mover.x >= anchor.x ? 1 : -1) * (needX + 0.5), 0);
        } else {
          shiftBranch(j, 0, (mover.y >= anchor.y ? 1 : -1) * (needY + 0.5));
        }
      }
    }
    if (!moved) break;
  }
}

/** Lay the tree out around a centred root and size the canvas symmetrically. */
function buildMindMapLayout(map: MindMap): MindMapLayout | null {
  // Measure first: pill sizes and the spacing steps both follow the map's own
  // longest labels, so a compact map stays compact and a wordy one breathes.
  const sizes = new Map<MindNode, { lines: string[]; w: number; h: number }>();
  const reach = measureMindTree(map.root, true, sizes);
  const steps: MindSteps = {
    row: Math.max(MIND_ROW_STEP_MIN, reach.maxH + 20),
    col: Math.max(MIND_COL_STEP_MIN, reach.maxW + 28),
    root: Math.max(MIND_ROOT_STEP_MIN, reach.maxW + 72),
    level: Math.max(MIND_LEVEL_STEP_MIN, reach.maxH + 44),
  };

  const placed: PlacedMindNode[] = [];
  layoutBranch(map.root, 0, 0, 0, null, null, placed, sizes, steps);
  // Independent branches may collide — clear every overlap before the canvas
  // is measured so connectors and centring follow the final positions.
  resolveMindCollisions(placed);

  let reachX = 0;
  let reachY = 0;
  for (const entry of placed) {
    // A non-finite coordinate would produce an invalid SVG viewport and can
    // crash the native renderer, so reject it before anything is mounted.
    if (
      !Number.isFinite(entry.x) ||
      !Number.isFinite(entry.y) ||
      !Number.isFinite(entry.w) ||
      !Number.isFinite(entry.h)
    ) {
      return null;
    }
    reachX = Math.max(reachX, Math.abs(entry.x) + entry.w / 2);
    reachY = Math.max(reachY, Math.abs(entry.y) + entry.h / 2);
  }

  const halfWidth = reachX + MIND_PADDING;
  const halfHeight = reachY + MIND_PADDING;
  const width = halfWidth * 2;
  const height = halfHeight * 2;
  if (
    placed.length === 0 ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width > MIND_MAX_CANVAS ||
    height > MIND_MAX_CANVAS
  ) {
    return null;
  }
  return {
    placed,
    width,
    height,
    offsetX: halfWidth,
    offsetY: halfHeight,
  };
}

function connectorPath(
  entry: PlacedMindNode,
  placed: PlacedMindNode[],
  offsetX: number,
  offsetY: number,
): string {
  if (entry.parentIndex === null || !entry.direction) return '';
  const parent = placed[entry.parentIndex];
  const px = parent.x + offsetX;
  const py = parent.y + offsetY;
  const cx = entry.x + offsetX;
  const cy = entry.y + offsetY;

  switch (entry.direction) {
    case 'right': {
      const x1 = px + parent.w / 2;
      const x2 = cx - entry.w / 2;
      const mid = (x1 + x2) / 2;
      return `M ${x1} ${py} C ${mid} ${py}, ${mid} ${cy}, ${x2} ${cy}`;
    }
    case 'left': {
      const x1 = px - parent.w / 2;
      const x2 = cx + entry.w / 2;
      const mid = (x1 + x2) / 2;
      return `M ${x1} ${py} C ${mid} ${py}, ${mid} ${cy}, ${x2} ${cy}`;
    }
    case 'down': {
      const y1 = py + parent.h / 2;
      const y2 = cy - entry.h / 2;
      const mid = (y1 + y2) / 2;
      return `M ${px} ${y1} C ${px} ${mid}, ${cx} ${mid}, ${cx} ${y2}`;
    }
    case 'up': {
      const y1 = py - parent.h / 2;
      const y2 = cy + entry.h / 2;
      const mid = (y1 + y2) / 2;
      return `M ${px} ${y1} C ${px} ${mid}, ${cx} ${mid}, ${cx} ${y2}`;
    }
  }
}

/**
 * The root sits at the centre of the canvas; branches grow left, right, up or
 * down according to the model's direction tags, with untagged children
 * inheriting their parent's side. Wide maps open centred on the root, and tall
 * maps stay inside a capped frame instead of stretching the reply.
 */
function MindMapCanvas({ layout }: { layout: MindMapLayout }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const PALETTE = seriesPalette(tc);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  // Zoom and pan deliberately use plain React Native views here. Worklet-based
  // gestures mounted inside a chat message were a crash source on Android.
  const [scale, setScale] = useState(1);
  // Two nested one-axis ScrollViews: React Native cannot pan both axes in a
  // single ScrollView, and a horizontal-only container left tall branches
  // (up/down) unreachable. Vertical handles up/down, inner horizontal handles
  // left/right; both re-centre on zoom.
  const scrollXRef = useRef<ScrollViewInstance>(null);
  const scrollYRef = useRef<ScrollViewInstance>(null);

  const scaledWidth = Math.max(1, Math.round(layout.width * scale));
  const scaledHeight = Math.max(1, Math.round(layout.height * scale));
  const scaleLabel = Math.round(scale * 100);

  useEffect(() => {
    if (viewportWidth <= 0 || viewportHeight <= 0) return;
    scrollXRef.current?.scrollTo({
      x: Math.max(0, (scaledWidth - viewportWidth) / 2),
      animated: false,
    });
    scrollYRef.current?.scrollTo({
      y: Math.max(0, (scaledHeight - viewportHeight) / 2),
      animated: false,
    });
  }, [viewportWidth, viewportHeight, scaledWidth, scaledHeight]);

  // Never let zoom push the SVG past the same canvas budget used for layout.
  const maxScale = Math.min(2, MIND_MAX_CANVAS / Math.max(layout.width, layout.height));
  const applyScale = useCallback(
    (next: number) => {
      haptics.select();
      setScale(Math.min(maxScale, Math.max(0.5, next)));
    },
    [maxScale],
  );
  const zoomReset = useCallback(() => {
    haptics.select();
    setScale(1);
    scrollXRef.current?.scrollTo({
      x: Math.max(0, (layout.width - viewportWidth) / 2),
      animated: false,
    });
    scrollYRef.current?.scrollTo({
      y: Math.max(0, (layout.height - viewportHeight) / 2),
      animated: false,
    });
  }, [layout.height, layout.width, viewportHeight, viewportWidth]);
  // Screen readers get the same three commands as the visible buttons, with
  // the current zoom announced as a value rather than buried in the label.
  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      switch (event.nativeEvent.actionName) {
        case 'zoom-in':
          applyScale(scale + 0.2);
          break;
        case 'zoom-out':
          applyScale(scale - 0.2);
          break;
        case 'reset-zoom':
          zoomReset();
          break;
      }
    },
    [applyScale, scale, zoomReset],
  );

  return (
    <View
      style={styles.mindFrame}
      accessibilityRole="image"
      accessibilityLabel="Mind map"
      accessibilityValue={{
        min: 50,
        max: Math.round(maxScale * 100),
        now: scaleLabel,
        text: `${scaleLabel}%`,
      }}
      accessibilityActions={[
        { name: 'zoom-in', label: 'Zoom in' },
        { name: 'zoom-out', label: 'Zoom out' },
        { name: 'reset-zoom', label: 'Reset zoom' },
      ]}
      onAccessibilityAction={handleAccessibilityAction}>
      <View style={styles.zoomRow}>
        <Pressable
          onPress={() => applyScale(scale - 0.2)}
          style={styles.zoomBtn}
          accessibilityRole="button"
          accessibilityLabel="Zoom out"
          accessibilityHint="Shrink the mind map">
          <Text style={styles.zoomBtnText}>−</Text>
        </Pressable>
        <Pressable
          onPress={zoomReset}
          style={styles.zoomBtn}
          accessibilityRole="button"
          accessibilityLabel="Reset zoom"
          accessibilityHint="Return to 100 percent"
          accessibilityValue={{
            min: 50,
            max: Math.round(maxScale * 100),
            now: scaleLabel,
            text: `${scaleLabel}%`,
          }}>
          <Text style={styles.zoomBtnText}>{scaleLabel}%</Text>
        </Pressable>
        <Pressable
          onPress={() => applyScale(scale + 0.2)}
          style={styles.zoomBtn}
          accessibilityRole="button"
          accessibilityLabel="Zoom in"
          accessibilityHint="Enlarge the mind map">
          <Text style={styles.zoomBtnText}>+</Text>
        </Pressable>
      </View>
      <ScrollView
        ref={scrollYRef}
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={styles.mindCanvas}
        contentContainerStyle={[
          styles.mindScrollVertical,
          viewportHeight > 0 && scaledHeight <= viewportHeight && styles.mindCenterVertical,
        ]}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          if (width > 0 && Math.abs(width - viewportWidth) > 1) setViewportWidth(width);
          if (height > 0 && Math.abs(height - viewportHeight) > 1) setViewportHeight(height);
        }}>
        <ScrollView
          ref={scrollXRef}
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator
          style={[styles.mindHorizontal, { height: scaledHeight }]}
          contentContainerStyle={[
            styles.mindScrollHorizontal,
            viewportWidth > 0 && scaledWidth <= viewportWidth && styles.mindCenterHorizontal,
          ]}>
          <View style={{ width: scaledWidth, height: scaledHeight }}>
          <Svg
            width={scaledWidth}
            height={scaledHeight}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            style={styles.svg}>
            {layout.placed.map((entry, index) => {
              if (entry.parentIndex === null || !entry.direction) return null;
              return (
                <Path
                  key={`edge-${index}`}
                  d={connectorPath(entry, layout.placed, layout.offsetX, layout.offsetY)}
                  stroke={PALETTE[entry.depth % PALETTE.length]}
                  strokeWidth={2}
                  fill="none"
                  opacity={0.55}
                />
              );
            })}

            {layout.placed.map((entry, index) => {
              const color = PALETTE[entry.depth % PALETTE.length];
              const cx = entry.x + layout.offsetX;
              const cy = entry.y + layout.offsetY;
              const isRoot = entry.depth === 0;
              const lineHeight = isRoot ? 14 : 13;
              const baseline = cy + (isRoot ? 4.5 : 4);
              return (
                <G key={`node-${index}`}>
                  <Rect
                    x={cx - entry.w / 2}
                    y={cy - entry.h / 2}
                    width={entry.w}
                    height={entry.h}
                    rx={entry.h / 2}
                    fill={color}
                    opacity={isRoot ? 1 : 0.15}
                    stroke={color}
                    strokeWidth={isRoot ? 0 : 1.5}
                  />
                  {entry.lines.map((line, lineIndex) => (
                    <SvgText
                      key={lineIndex}
                      x={cx}
                      y={baseline + (lineIndex - (entry.lines.length - 1) / 2) * lineHeight}
                      fontSize={isRoot ? 12 : 11}
                      fontFamily={isRoot ? fonts.bodySemiBold : fonts.body}
                      fill={isRoot ? tc.onAccent : tc.text}
                      textAnchor="middle">
                      {line}
                    </SvgText>
                  ))}
                </G>
              );
            })}
          </Svg>
        </View>
        </ScrollView>
      </ScrollView>
    </View>
  );
}

export function MindMapBlock({ source, fallback }: { source: string; fallback: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  // Parsing and layout both run in useMemo with a try/catch so an unexpected
  // model payload shows the raw code instead of taking down the chat screen.
  const map = useMemo(() => {
    try {
      return parseMindMap(source);
    } catch {
      return null;
    }
  }, [source]);
  const layout = useMemo(() => {
    if (!map) return null;
    try {
      return buildMindMapLayout(map);
    } catch {
      return null;
    }
  }, [map]);
  if (!map || !layout) return <>{fallback}</>;

  return (
    <View style={styles.root}>
      {map.title ? <Text style={styles.title}>{map.title}</Text> : null}
      <MindMapCanvas layout={layout} />
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    backgroundColor: c.surface1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  frame: {
    width: '100%',
    maxHeight: BLOCK_MAX_HEIGHT,
  },
  mindFrame: {
    width: '100%',
    maxHeight: 340,
  },
  mindCanvas: {
    width: '100%',
    height: 240,
    overflow: 'hidden',
  },
  // Outer vertical viewport: grows to fill the 240px frame so short maps can
  // be vertically centred, while tall maps scroll from top to bottom.
  mindScrollVertical: {
    flexGrow: 1,
  },
  mindCenterVertical: {
    justifyContent: 'center',
  },
  // Inner horizontal viewport inside the vertical content. Height is set to
  // the scaled map so the outer vertical view always has real overflow to
  // scroll; ScrollView's default flexShrink would otherwise clip it.
  mindHorizontal: {
    width: '100%',
    flexGrow: 0,
    flexShrink: 0,
  },
  mindScrollHorizontal: {
    flexGrow: 1,
  },
  mindCenterHorizontal: {
    justifyContent: 'center',
  },
  zoomRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  zoomBtn: {
    minWidth: control.md,
    height: control.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomBtnText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: c.text,
  },
  scroll: {
    width: '100%',
  },
  svg: {
    backgroundColor: 'transparent',
  },
  title: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 14,
    color: c.text,
  },
  plotHost: {
    width: '100%',
  },
  pieWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  pieLegend: {
    flex: 1,
    gap: 6,
  },
  legendWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
  },
  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  legendLabel: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: c.textSecondary,
    flexShrink: 1,
  },
  legendValue: {
    marginLeft: 'auto',
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: c.text,
  },
  unit: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: c.textSecondary,
  },
});

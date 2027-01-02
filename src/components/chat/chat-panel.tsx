import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { useKeyboardHandler } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import type {
  ChatReplyFile,
  ChatReplyReminder,
  ChatSource,
  ChatToolTrace,
  ChatToolStatus,
} from '@/api/chat-ai';
import { InlineReplyImages } from '@/components/chat/image-block';
import { ThinkingIndicator } from '@/components/chat/thinking-indicator';
import { PressableScale } from '@/components/pressable-scale';
import { control, fonts, motion, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const STARTER_GROUPS = [
  {
    label: 'Play',
    prompts: ['Play something chill', 'Build me a workout playlist', 'Play my favorites'],
  },
  {
    label: 'Discover',
    prompts: ['What have I been playing lately?', 'Find songs like this one', 'Recommend a new artist'],
  },
  {
    label: 'Ask',
    prompts: ['Summarize this song’s meaning', 'Make me a study playlist', 'What can you do?'],
  },
] as const;

export type ChatPanelAttachment = {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number;
};

export type ChatPanelMessage = {
  id?: string;
  role: 'user' | 'bot';
  text: string;
  kind?: 'notes';
  attachments?: ChatPanelAttachment[];
  images?: { url: string; caption?: string }[];
  sources?: ChatSource[];
  tools?: ChatToolTrace[];
  variants?: string[];
  variantIndex?: number;
  feedback?: 'good' | 'bad';
  interrupted?: boolean;
  files?: ChatReplyFile[];
  reminders?: ChatReplyReminder[];
  /** Fresh assistant reply: reveal it letter by letter on mount. */
  reveal?: boolean;
};

type ChatPanelProps = {
  messages: ChatPanelMessage[];
  onSend: (text: string) => void | Promise<void>;
  /** Controlled composer text. Callers with voice input or reset flows own it. */
  draft?: string;
  onDraftChange?: (text: string) => void;
  loading?: boolean;
  /** Optional attachment button handler; when omitted, no attach button is shown. */
  onAttach?: () => void;
  /** Voice dictation mic button. */
  onMicPress?: () => void;
  micActive?: boolean;
  /** Gemini Live talk button. */
  onLivePress?: () => void;
  onCopyMessage?: (text: string) => void | boolean | Promise<void | boolean>;
  onShareMessage?: (message: ChatPanelMessage) => void;
  onReadAloud?: (message: ChatPanelMessage) => void;
  onRetryLast?: () => void;
  /** Stops the in-flight reply. Shown as a square in the send slot while loading. */
  onStop?: () => void;
  /** Regenerates the last assistant reply as a new variant. */
  onRegenerate?: () => void;
  onEditMessage?: (index: number, text: string) => void;
  onSpeakMessage?: (text: string, key: string) => void;
  speakingKey?: string | null;
  onFeedback?: (index: number, value: 'good' | 'bad') => void;
  onVariantChange?: (index: number, delta: number) => void;
  /** Live text of the in-flight streamed reply, if any tokens have arrived. */
  streamingText?: string | null;
  /** Called once a fresh reply has finished revealing, so callers can clear its flag. */
  onReplyRevealDone?: () => void;
  canRetryLast?: boolean;
  /** Disable send while voice/other flows are busy. */
  disabled?: boolean;
  placeholder?: string;
  /** Model name shown in the thinking card while a reply loads. */
  thinkingModel?: string | null;
  /** Live tool activity rendered under the thinking label. */
  thinkingStatus?: ChatToolStatus | null;
  /** Extra content rendered above the composer (attachments, key banner, voice status). */
  footerTop?: React.ReactNode;
};

function messageKey(message: ChatPanelMessage, index: number) {
  return message.id ?? `${message.role}-${index}-${message.text.slice(0, 24)}`;
}

/**
 * Keyboard-controller reports the IME inset in screen coordinates. With the
 * root provider's preserveEdgeToEdge, Android's height already accounts for the
 * nav bar, so the composer lift is that height directly — adding the safe-area
 * inset would double-count. On both platforms we restore the safe-area gutter
 * once the keyboard closes.
 */
function keyboardPadding(height: number, isIOS: boolean, bottomInset: number) {
  'worklet';
  if (height <= 0) return Math.max(bottomInset, 8);
  return isIOS ? height : Math.max(height, 8);
}

function BubbleImpl({
  message,
  index,
  isLast,
  canRetryLast,
  onCopyMessage,
  onShareMessage,
  onReadAloud,
  onRetryLast,
  onRegenerate,
  onEditMessage,
  onSpeakMessage,
  speaking = false,
  onFeedback,
  onVariantChange,
  reveal = false,
  onRevealDone,
  tc,
  styles,
}: {
  message: ChatPanelMessage;
  index: number;
  isLast: boolean;
  canRetryLast?: boolean;
  onCopyMessage?: (text: string) => void | boolean | Promise<void | boolean>;
  onShareMessage?: (message: ChatPanelMessage) => void;
  onReadAloud?: (message: ChatPanelMessage) => void;
  onRetryLast?: () => void;
  onRegenerate?: () => void;
  onEditMessage?: (index: number, text: string) => void;
  onSpeakMessage?: (text: string, key: string) => void;
  speaking?: boolean;
  onFeedback?: (index: number, value: 'good' | 'bad') => void;
  onVariantChange?: (index: number, delta: number) => void;
  reveal?: boolean;
  onRevealDone?: () => void;
  tc: ThemeColors;
  styles: ReturnType<typeof stylesFactory>;
}) {
  const reduceMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const [localFeedback, setLocalFeedback] = useState<'good' | 'bad' | null>(null);
  const [showSources, setShowSources] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const variants = message.variants ?? [];
  const variantIndex = message.variantIndex ?? 0;
  const hasVariants = variants.length > 1;
  const activeFeedback = message.feedback ?? localFeedback;
  const chooseFeedback = (value: 'good' | 'bad') => {
    if (onFeedback) {
      onFeedback(index, value);
      return;
    }
    setLocalFeedback((previous) => (previous === value ? null : value));
  };
  const handleReadAloud = onReadAloud
    ? () => onReadAloud(message)
    : onSpeakMessage
      ? () => onSpeakMessage(message.text, `${index}`)
      : undefined;
  const hasSourceDetails =
    (message.sources?.length ?? 0) > 0 || (message.tools?.length ?? 0) > 0;
  const showSourceDetails = showSources || showTools;
  const toggleSourceDetails = () => {
    const next = !showSourceDetails;
    setShowSources(next);
    setShowTools(next);
  };
  // Remembers that this bubble once started revealing, so its action pills
  // fade in after the typing finishes rather than popping in.
  const [startedReveal] = useState(() => Boolean(reveal) && !reduceMotion);
  const [revealing, setRevealing] = useState(startedReveal);
  const isRevealing = revealing && !reduceMotion;
  const onRevealDoneRef = useRef(onRevealDone);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onRevealDoneRef.current = onRevealDone;
  }, [onRevealDone]);

  const finishReveal = useCallback(() => {
    setRevealing(false);
    onRevealDoneRef.current?.();
  }, []);

  useEffect(() => {
    if (reveal && reduceMotion) onRevealDoneRef.current?.();
  }, [reveal, reduceMotion]);

  useEffect(
    () => () => {
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
    },
    [],
  );

  const isUser = message.role === 'user';
  const userImages = (message.attachments ?? []).filter((f) =>
    (f.mimeType ?? '').startsWith('image/'),
  );
  const userFiles = (message.attachments ?? []).filter(
    (f) => !(f.mimeType ?? '').startsWith('image/'),
  );
  const showActions = Boolean(message.text) && !isUser;
  const showRetry = Boolean(
    message.text && isLast && canRetryLast && (onRetryLast || onRegenerate),
  );
  const showUserActions = isUser && Boolean(onEditMessage) && Boolean(message.text);

  const handleCopy = () => {
    if (!onCopyMessage) return;
    Promise.resolve(onCopyMessage(message.text))
      .then((result) => {
        if (result === false) return;
        setCopied(true);
        if (copyResetRef.current) clearTimeout(copyResetRef.current);
        copyResetRef.current = setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  const entering = reduceMotion
    ? undefined
    : FadeInDown.duration(motion.base).easing(Easing.out(Easing.cubic));

  return (
    <Animated.View
      entering={entering}
      style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}>
      {isUser ? (
        <View style={styles.userCol}>
        <View style={[styles.bubble, styles.bubbleUser]}>
          <View style={styles.userContent}>
            {userImages.length > 0 && (
              <View style={styles.msgImages}>
                {userImages.map((img, i) => (
                  <Image
                    key={`${img.uri}-${i}`}
                    source={{ uri: img.uri }}
                    style={styles.msgImage}
                    contentFit="cover"
                  />
                ))}
              </View>
            )}
            {userFiles.map((file, i) => (
              <View key={`${file.uri}-${i}`} style={styles.fileChip}>
                <SymbolView
                  name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
                  size={14}
                  tintColor={tc.textSecondary}
                />
                <Text numberOfLines={1} style={styles.fileChipText}>
                  {file.name}
                </Text>
              </View>
            ))}
            {message.text ? (
              <Text selectable style={[styles.msgText, styles.msgTextUser]}>
                {message.text}
              </Text>
            ) : null}
          </View>
        </View>
        {showUserActions && onEditMessage ? (
          <PressableScale
            onPress={() => onEditMessage(index, message.text)}
            haptic={false}
            hitSlop={8}
            style={styles.msgActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Edit message">
            <SymbolView
              name={{ ios: 'pencil', android: 'edit', web: 'edit' }}
              size={16}
              tintColor={tc.textSecondary}
            />
          </PressableScale>
        ) : null}
        </View>
      ) : (
        <View style={styles.replyCard}>
          <View style={styles.replyHead}>
            <View style={styles.replyAvatar}>
              <SymbolView
                name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
                size={14}
                tintColor={tc.accent}
              />
            </View>
            <Text style={styles.replyAuthor}>Eeshara</Text>
          </View>
          <View style={styles.botContent}>
            <InlineReplyImages
              text={message.text}
              images={message.images}
              reveal={isRevealing}
              onRevealDone={finishReveal}
            />
            {message.interrupted && !isRevealing ? (
              <Text style={styles.interruptedLabel}>Stopped — partial reply kept</Text>
            ) : null}
            {!isRevealing && showSources && (message.sources?.length ?? 0) > 0 ? (
              <View style={styles.sourceList}>
                <Text style={styles.sourceListLabel}>SOURCES</Text>
                {message.sources?.map((source, sourceIndex) => {
                  const kindLabel =
                    source.kind === 'document'
                      ? 'INDEXED DOCUMENT'
                      : source.kind === 'conversation'
                        ? 'SAVED CHAT'
                        : 'WEB SOURCE';
                  const card = (
                    <View style={styles.sourceCard}>
                      <Text style={styles.sourceKind}>{kindLabel}</Text>
                      <Text numberOfLines={2} style={styles.sourceTitle}>{source.title}</Text>
                    </View>
                  );
                  return source.url ? (
                    <PressableScale
                      key={source.id ?? source.url ?? sourceIndex}
                      onPress={() => { void Linking.openURL(source.url!).catch(() => undefined); }}
                      haptic={false}
                      accessibilityRole="link"
                      accessibilityLabel={`Open source: ${source.title}`}>
                      {card}
                    </PressableScale>
                  ) : (
                    <View key={source.id ?? source.title ?? sourceIndex}>{card}</View>
                  );
                })}
              </View>
            ) : null}
            {!isRevealing && showTools && (message.tools?.length ?? 0) > 0 ? (
              <View style={styles.sourceList}>
                <Text style={styles.sourceListLabel}>TOOLS USED</Text>
                {message.tools?.map((tool, toolIndex) => (
                  <View key={`${tool.name}-${toolIndex}`} style={styles.toolRow}>
                    <Text style={[styles.toolStatus, tool.ok ? styles.toolOk : styles.toolFail]}>
                      {tool.ok ? '✓' : '✕'}
                    </Text>
                    <Text style={styles.toolLabel}>{tool.label}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            {!isRevealing && (message.files?.length ?? 0) > 0 ? (
              <View style={styles.sourceList}>
                {message.files?.map((file, fileIndex) => (
                  <PressableScale
                    key={`${file.uri}-${fileIndex}`}
                    onPress={() => {
                      void Sharing.shareAsync(file.uri, {
                        mimeType: file.mimeType,
                        dialogTitle: `Share ${file.name}`,
                      }).catch(() => undefined);
                    }}
                    haptic={false}
                    style={styles.sourceCard}
                    accessibilityRole="button"
                    accessibilityLabel={`Share ${file.name}`}>
                    <View style={styles.fileCardRow}>
                      <SymbolView
                        name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
                        size={16}
                        tintColor={tc.accent}
                      />
                      <Text numberOfLines={1} style={styles.sourceTitle}>{file.name}</Text>
                      <Text style={styles.fileShareLabel}>Share</Text>
                    </View>
                  </PressableScale>
                ))}
              </View>
            ) : null}
            {!isRevealing && (message.reminders?.length ?? 0) > 0 ? (
              <View style={styles.sourceList}>
                {message.reminders?.map((reminder) => (
                  <View key={reminder.id} style={styles.sourceCard}>
                    <Text style={styles.sourceKind}>REMINDER</Text>
                    <Text style={styles.sourceTitle}>{reminder.title}</Text>
                    <Text style={styles.sourceKind}>
                      {new Date(reminder.at).toLocaleString()}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            {!message.text && (message.images?.length ?? 0) === 0 ? (
              <Text style={styles.msgText}> </Text>
            ) : null}
            {isRevealing ? (
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={finishReveal}
                accessibilityRole="button"
                accessibilityLabel="Show full reply"
              />
            ) : null}
            {hasVariants && !isRevealing ? (
              <View style={styles.variantRow}>
                <PressableScale
                  onPress={() => onVariantChange?.(index, -1)}
                  disabled={variantIndex <= 0}
                  haptic={false}
                  hitSlop={6}
                  style={[styles.msgActionBtn, variantIndex <= 0 && styles.msgActionBtnDisabled]}
                  accessibilityRole="button"
                  accessibilityLabel="Previous version">
                  <SymbolView
                    name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
                    size={14}
                    tintColor={tc.textSecondary}
                  />
                </PressableScale>
                <Text style={styles.variantLabel}>{variantIndex + 1}/{variants.length}</Text>
                <PressableScale
                  onPress={() => onVariantChange?.(index, 1)}
                  disabled={variantIndex >= variants.length - 1}
                  haptic={false}
                  hitSlop={6}
                  style={[
                    styles.msgActionBtn,
                    variantIndex >= variants.length - 1 && styles.msgActionBtnDisabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Next version">
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                    size={14}
                    tintColor={tc.textSecondary}
                  />
                </PressableScale>
              </View>
            ) : null}
            {showActions && !isRevealing ? (
              <Animated.View
                entering={
                  startedReveal && !reduceMotion ? FadeIn.duration(220) : undefined
                }
                style={styles.msgActions}>
                {onCopyMessage ? (
                  <PressableScale
                    onPress={handleCopy}
                    haptic={false}
                    hitSlop={8}
                    style={[styles.msgActionBtn, copied && styles.msgActionBtnDone]}
                    accessibilityRole="button"
                    accessibilityLabel={copied ? 'Copied' : 'Copy message'}>
                    <SymbolView
                      name={
                        copied
                          ? { ios: 'checkmark', android: 'check', web: 'check' }
                          : { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' }
                      }
                      size={18}
                      tintColor={copied ? tc.accent : tc.textSecondary}
                    />
                  </PressableScale>
                ) : null}
                <PressableScale
                  onPress={() => chooseFeedback('good')}
                  haptic={false}
                  hitSlop={8}
                  style={[
                    styles.msgActionBtn,
                    activeFeedback === 'good' && styles.msgActionBtnDone,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Good response">
                  <SymbolView
                    name={{
                      ios: activeFeedback === 'good' ? 'hand.thumbsup.fill' : 'hand.thumbsup',
                      android: 'thumb_up',
                      web: 'thumb_up',
                    }}
                    size={18}
                    tintColor={activeFeedback === 'good' ? tc.accent : tc.textSecondary}
                  />
                </PressableScale>
                <PressableScale
                  onPress={() => chooseFeedback('bad')}
                  haptic={false}
                  hitSlop={8}
                  style={[
                    styles.msgActionBtn,
                    activeFeedback === 'bad' && styles.msgActionBtnDone,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Poor response">
                  <SymbolView
                    name={{
                      ios: activeFeedback === 'bad' ? 'hand.thumbsdown.fill' : 'hand.thumbsdown',
                      android: 'thumb_down',
                      web: 'thumb_down',
                    }}
                    size={18}
                    tintColor={activeFeedback === 'bad' ? tc.accent : tc.textSecondary}
                  />
                </PressableScale>
                {handleReadAloud ? (
                  <PressableScale
                    onPress={handleReadAloud}
                    haptic={false}
                    hitSlop={8}
                    style={[styles.msgActionBtn, speaking && styles.msgActionBtnDone]}
                    accessibilityRole="button"
                    accessibilityLabel={speaking ? 'Stop reading aloud' : 'Read aloud'}>
                    <SymbolView
                      name={{
                        ios: speaking ? 'stop.fill' : 'speaker.wave.2',
                        android: speaking ? 'stop' : 'volume_up',
                        web: speaking ? 'stop' : 'volume_up',
                      }}
                      size={18}
                      tintColor={speaking ? tc.accent : tc.textSecondary}
                    />
                  </PressableScale>
                ) : null}
                {onShareMessage ? (
                  <PressableScale
                    onPress={() => onShareMessage(message)}
                    haptic={false}
                    hitSlop={8}
                    style={styles.msgActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Share message">
                    <SymbolView
                      name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
                      size={18}
                      tintColor={tc.textSecondary}
                    />
                  </PressableScale>
                ) : null}
                {hasSourceDetails ? (
                  <PressableScale
                    onPress={toggleSourceDetails}
                    haptic={false}
                    hitSlop={8}
                    style={[styles.msgActionBtn, showSourceDetails && styles.msgActionBtnDone]}
                    accessibilityRole="button"
                    accessibilityLabel={
                      showSourceDetails ? 'Hide tools and sources' : 'Show tools and sources'
                    }>
                    <SymbolView
                      name={{ ios: 'wrench.and.screwdriver', android: 'build', web: 'build' }}
                      size={18}
                      tintColor={showSourceDetails ? tc.accent : tc.textSecondary}
                    />
                  </PressableScale>
                ) : null}
                {showRetry && (onRegenerate || onRetryLast) ? (
                  <PressableScale
                    onPress={() => (onRegenerate ?? onRetryLast)?.()}
                    haptic={false}
                    hitSlop={8}
                    style={styles.msgActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel={onRegenerate ? 'Regenerate reply' : 'Retry'}>
                    <SymbolView
                      name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
                      size={18}
                      tintColor={tc.textSecondary}
                    />
                  </PressableScale>
                ) : null}
              </Animated.View>
            ) : null}
          </View>
        </View>
      )}
    </Animated.View>
  );
}

/**
 * Bubbles carry markdown, charts and images. Memoising them keeps a new message
 * from re-serialising every visible reply above it — only the previous "last"
 * bubble changes on append.
 */
const Bubble = memo(BubbleImpl);

export function ChatPanel({
  messages,
  onSend,
  draft: draftProp,
  onDraftChange,
  loading = false,
  onAttach,
  onMicPress,
  micActive = false,
  onLivePress,
  onCopyMessage,
  onShareMessage,
  onReadAloud,
  onRetryLast,
  onStop,
  onRegenerate,
  onEditMessage,
  onSpeakMessage,
  speakingKey = null,
  onFeedback,
  onVariantChange,
  streamingText = null,
  onReplyRevealDone,
  canRetryLast = false,
  disabled = false,
  placeholder = "Tell me what you'd like to hear…",
  thinkingModel = null,
  thinkingStatus = null,
  footerTop,
}: ChatPanelProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [internalDraft, setInternalDraft] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCursor, setFindCursor] = useState(0);
  const draft = draftProp ?? internalDraft;
  const updateDraft = onDraftChange ?? setInternalDraft;
  const listRef = useRef<FlatList<ChatPanelMessage>>(null);
  const atBottomRef = useRef(true);
  const isIOS = Platform.OS === 'ios';
  const bottomInset = insets.bottom;
  const keyboardPad = useSharedValue(Math.max(bottomInset, 8));
  const [showJump, setShowJump] = useState(false);
  const scrollingToEndRef = useRef(false);
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollMetricsRef = useRef({ contentHeight: 0, offsetY: 0, layoutHeight: 0 });
  const revealDoneRef = useRef(onReplyRevealDone);

  useKeyboardHandler(
    {
      onStart: (e) => {
        'worklet';
        keyboardPad.value = withTiming(
          keyboardPadding(e.height, isIOS, bottomInset),
          { duration: e.duration, easing: Easing.out(Easing.quad) },
        );
      },
      onMove: (e) => {
        'worklet';
        keyboardPad.value = keyboardPadding(e.height, isIOS, bottomInset);
      },
      onInteractive: (e) => {
        'worklet';
        keyboardPad.value = keyboardPadding(e.height, isIOS, bottomInset);
      },
      onEnd: (e) => {
        'worklet';
        keyboardPad.value = withTiming(
          keyboardPadding(e.height, isIOS, bottomInset),
          { duration: e.duration, easing: Easing.out(Easing.quad) },
        );
      },
    },
    [bottomInset, isIOS, keyboardPad],
  );

  const composerPadStyle = useAnimatedStyle(() => ({ paddingBottom: keyboardPad.value }));

  useEffect(() => {
    revealDoneRef.current = onReplyRevealDone;
  }, [onReplyRevealDone]);

  const handleReplyRevealDone = useCallback(() => {
    revealDoneRef.current?.();
  }, []);

  useEffect(
    () => () => {
      if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (atBottomRef.current && messages.length > 0) {
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
    }
    if (messages.length === 0) {
      scrollingToEndRef.current = false;
      scrollMetricsRef.current = { contentHeight: 0, offsetY: 0, layoutHeight: 0 };
    }
  }, [messages.length, loading]);

  const findMatches = useMemo(() => {
    const needle = findQuery.trim().toLowerCase();
    if (!needle) return [] as number[];
    const matches: number[] = [];
    messages.forEach((message, index) => {
      if (message.text.toLowerCase().includes(needle)) matches.push(index);
    });
    return matches;
  }, [findQuery, messages]);

  const jumpToMatch = useCallback(
    (direction: number) => {
      if (findMatches.length === 0) return;
      const next = (findCursor + direction + findMatches.length) % findMatches.length;
      setFindCursor(next);
      const target = findMatches[next];
      try {
        listRef.current?.scrollToIndex({ index: target, animated: true, viewPosition: 0.4 });
      } catch {
        // Item may not be measured yet; the fallback keeps the search usable.
        listRef.current?.scrollToEnd({ animated: true });
      }
    },
    [findCursor, findMatches],
  );

  const scrollToBottom = useCallback(() => {
    atBottomRef.current = true;
    scrollingToEndRef.current = true;
    setShowJump(false);
    listRef.current?.scrollToEnd({ animated: true });
    if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    scrollEndTimerRef.current = setTimeout(() => {
      scrollingToEndRef.current = false;
      const { contentHeight, offsetY, layoutHeight } = scrollMetricsRef.current;
      const atBottom = contentHeight - offsetY - layoutHeight < 80;
      atBottomRef.current = atBottom;
      setShowJump(!atBottom && contentHeight > layoutHeight + 24);
    }, 520);
  }, []);

  const handleSend = useCallback(() => {
    const text = draft.trim();
    if (!text || loading || disabled) return;
    updateDraft('');
    void onSend(text);
  }, [draft, loading, disabled, onSend, updateDraft]);

  // Keep the callbacks Bubble receives stable. The assistant screen rebuilds
  // these functions on every streamed token; without refs here, every visible
  // bubble would re-render even though only the tail changed.
  const copyRef = useRef(onCopyMessage);
  const retryRef = useRef(onRetryLast);
  useEffect(() => {
    copyRef.current = onCopyMessage;
    retryRef.current = onRetryLast;
  }, [onCopyMessage, onRetryLast]);
  const handleCopyMessage = useCallback(
    (text: string) => Promise.resolve(copyRef.current?.(text)),
    [],
  );
  const handleRetryLast = useCallback(() => {
    retryRef.current?.();
  }, []);

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<ChatPanelMessage>) => (
      <Bubble
        message={item}
        index={index}
        isLast={index === messages.length - 1}
        canRetryLast={canRetryLast}
        onCopyMessage={onCopyMessage ? handleCopyMessage : undefined}
        onShareMessage={onShareMessage}
        onReadAloud={onReadAloud}
        onRetryLast={onRetryLast ? handleRetryLast : undefined}
        onRegenerate={onRegenerate}
        onEditMessage={onEditMessage}
        onSpeakMessage={onSpeakMessage}
        speaking={
          speakingKey != null &&
          (speakingKey === `${index}` ||
            speakingKey === (item.id ?? `assistant-${item.text.slice(0, 32)}`))
        }
        onFeedback={onFeedback}
        onVariantChange={onVariantChange}
        reveal={item.reveal}
        onRevealDone={handleReplyRevealDone}
        tc={tc}
        styles={styles}
      />
    ),
    [
      tc,
      styles,
      messages.length,
      canRetryLast,
      onCopyMessage,
      onShareMessage,
      onReadAloud,
      onRetryLast,
      handleCopyMessage,
      handleRetryLast,
      handleReplyRevealDone,
      onRegenerate,
      onEditMessage,
      onSpeakMessage,
      speakingKey,
      onFeedback,
      onVariantChange,
    ],
  );

  return (
    <View style={styles.root}>
      <View style={styles.listWrap}>
        {messages.length > 0 ? (
          findOpen ? (
            <View style={styles.findBar}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={15}
                tintColor={tc.textSecondary}
              />
              <TextInput
                autoFocus
                value={findQuery}
                onChangeText={(text) => {
                  setFindQuery(text);
                  setFindCursor(0);
                }}
                placeholder="Find in conversation"
                placeholderTextColor={tc.textSecondary}
                style={styles.findInput}
                accessibilityLabel="Find in conversation"
                onSubmitEditing={() => jumpToMatch(1)}
              />
              <Text style={styles.findCount}>
                {findMatches.length > 0 ? `${findCursor + 1}/${findMatches.length}` : '0'}
              </Text>
              <PressableScale
                onPress={() => jumpToMatch(-1)}
                haptic={false}
                hitSlop={6}
                style={styles.findBtn}
                accessibilityRole="button"
                accessibilityLabel="Previous match">
                <SymbolView
                  name={{ ios: 'chevron.up', android: 'keyboard_arrow_up', web: 'keyboard_arrow_up' }}
                  size={16}
                  tintColor={tc.text}
                />
              </PressableScale>
              <PressableScale
                onPress={() => jumpToMatch(1)}
                haptic={false}
                hitSlop={6}
                style={styles.findBtn}
                accessibilityRole="button"
                accessibilityLabel="Next match">
                <SymbolView
                  name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'keyboard_arrow_down' }}
                  size={16}
                  tintColor={tc.text}
                />
              </PressableScale>
              <PressableScale
                onPress={() => {
                  setFindOpen(false);
                  setFindQuery('');
                  setFindCursor(0);
                }}
                haptic={false}
                hitSlop={6}
                style={styles.findBtn}
                accessibilityRole="button"
                accessibilityLabel="Close find">
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={16}
                  tintColor={tc.text}
                />
              </PressableScale>
            </View>
          ) : (
            <View style={styles.findToggleRow}>
              <PressableScale
                onPress={() => setFindOpen(true)}
                haptic={false}
                hitSlop={6}
                style={styles.findToggle}
                accessibilityRole="button"
                accessibilityLabel="Find in conversation">
                <SymbolView
                  name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                  size={14}
                  tintColor={tc.textSecondary}
                />
                <Text style={styles.msgActionText}>Find</Text>
              </PressableScale>
            </View>
          )
        ) : null}
        <FlatList
          ref={listRef}
          data={messages}
          onScrollToIndexFailed={() => listRef.current?.scrollToEnd({ animated: true })}
          keyExtractor={messageKey}
          renderItem={renderItem}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          onContentSizeChange={(_contentWidth, contentHeight) => {
            const { layoutHeight } = scrollMetricsRef.current;
            if (atBottomRef.current) {
              listRef.current?.scrollToEnd({ animated: false });
              setShowJump(false);
            } else if (contentHeight <= layoutHeight + 24) {
              setShowJump(false);
            }
          }}
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            scrollMetricsRef.current = {
              contentHeight: contentSize.height,
              offsetY: contentOffset.y,
              layoutHeight: layoutMeasurement.height,
            };
            const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
            const atBottom = distance < 80;
            atBottomRef.current = atBottom;
            if (scrollingToEndRef.current) {
              if (atBottom) {
                scrollingToEndRef.current = false;
                if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
                setShowJump(false);
              }
              return;
            }
            const canScroll = contentSize.height > layoutMeasurement.height + 24;
            const next = !atBottom && canScroll;
            setShowJump((previous) => (previous === next ? previous : next));
          }}
          scrollEventThrottle={16}
          ListEmptyComponent={
            loading ? undefined : (
              <View style={styles.emptyWrap}>
                <View style={styles.emptyDisc}>
                  <SymbolView
                    name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
                    size={28}
                    tintColor={tc.accent}
                  />
                </View>
                <Text style={styles.emptyTitle} accessibilityRole="header">
                  What do you want to hear?
                </Text>
                <Text style={styles.emptyBody}>
                  Ask for a song, a mood, a playlist, or anything about your library.
                </Text>
                {STARTER_GROUPS.map((group) => (
                  <View key={group.label} style={styles.starterGroup}>
                    <Text style={styles.starterLabel}>{group.label}</Text>
                    <View style={styles.starterRow}>
                      {group.prompts.map((prompt) => (
                        <PressableScale
                          key={prompt}
                          onPress={() => onSend(prompt)}
                          disabled={disabled}
                          style={styles.starterChip}
                          accessibilityRole="button"
                          accessibilityLabel={prompt}>
                          <Text style={styles.starterText}>{prompt}</Text>
                        </PressableScale>
                      ))}
                    </View>
                  </View>
                ))}
              </View>
            )
          }
          ListFooterComponent={
            loading ? (
              streamingText ? (
                <Bubble
                  message={{ role: 'bot', text: streamingText }}
                  index={messages.length}
                  isLast={false}
                  tc={tc}
                  styles={styles}
                />
              ) : (
                <ThinkingIndicator modelName={thinkingModel} status={thinkingStatus} />
              )
            ) : undefined
          }
        />
        {showJump ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeIn.duration(180)}
            exiting={reduceMotion ? undefined : FadeOut.duration(140)}
            style={styles.jumpWrap}
            pointerEvents="box-none">
            <PressableScale
              onPress={scrollToBottom}
              style={styles.jumpBtn}
              accessibilityRole="button"
              accessibilityLabel="Scroll to latest message">
              <SymbolView
                name={{ ios: 'arrow.down', android: 'arrow_downward', web: 'arrow_downward' }}
                size={18}
                tintColor={tc.accent}
              />
            </PressableScale>
          </Animated.View>
        ) : null}
      </View>

      {footerTop}

      <Animated.View style={[styles.composerWrap, composerPadStyle]}>
        <View style={styles.composerBox}>
          {onAttach ? (
            <PressableScale
              onPress={onAttach}
              haptic={false}
              hitSlop={2}
              style={styles.innerBtn}
              accessibilityRole="button"
              accessibilityLabel="Attach file">
              <SymbolView
                name={{ ios: 'plus', android: 'add', web: 'add' }}
                size={20}
                tintColor={tc.textSecondary}
              />
            </PressableScale>
          ) : null}
          <TextInput
            value={draft}
            onChangeText={updateDraft}
            placeholder={placeholder}
            placeholderTextColor={tc.textSecondary}
            style={styles.input}
            multiline
            enterKeyHint="enter"
            blurOnSubmit={false}
            editable={!disabled}
            accessibilityLabel="Message input"
            accessibilityHint="Return adds a new line; use Send to send"
          />
          {loading && onStop ? (
            <PressableScale
              onPress={onStop}
              haptic={false}
              hitSlop={2}
              style={styles.stopBtn}
              accessibilityRole="button"
              accessibilityLabel="Stop reply">
              <View style={styles.stopSquare} />
            </PressableScale>
          ) : draft.trim().length > 0 ? (
            <PressableScale
              onPress={handleSend}
              haptic={false}
              hitSlop={2}
              disabled={loading || disabled}
              style={[styles.sendBtn, (loading || disabled) && styles.sendBtnOff]}
              accessibilityRole="button"
              accessibilityLabel="Send message">
              <SymbolView
                name={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }}
                size={18}
                tintColor={tc.onAccent}
              />
            </PressableScale>
          ) : (
            <>
              {onMicPress ? (
                <PressableScale
                  onPress={onMicPress}
                  haptic={false}
                  hitSlop={2}
                  style={[styles.innerBtn, micActive && styles.iconBtnActive]}
                  accessibilityRole="button"
                  accessibilityLabel={micActive ? 'Stop voice input' : 'Start voice input'}>
                  <SymbolView
                    name={{ ios: micActive ? 'stop.fill' : 'mic.fill', android: micActive ? 'stop' : 'mic', web: micActive ? 'stop' : 'mic' }}
                    size={18}
                    tintColor={micActive ? tc.onAccent : tc.textSecondary}
                  />
                </PressableScale>
              ) : null}
              {onLivePress && Platform.OS !== 'web' ? (
                <PressableScale
                  onPress={onLivePress}
                  haptic={false}
                  hitSlop={2}
                  style={styles.innerBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Open Gemini Live talk">
                  <SymbolView
                    name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }}
                    size={18}
                    tintColor={tc.accent}
                  />
                </PressableScale>
              ) : null}
            </>
          )}
        </View>
      </Animated.View>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1 },
    listWrap: { flex: 1 },
    list: { flex: 1 },
    findToggleRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.xs2,
    },
    findToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: spacing.sm,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: c.glassWeak,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    findBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginHorizontal: spacing.md,
      marginTop: spacing.xs2,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    findInput: {
      flex: 1,
      minHeight: 36,
      paddingVertical: spacing.xs,
      color: c.text,
      ...type.bodySm,
    },
    findCount: { ...type.caption, color: c.textSecondary },
    findBtn: {
      width: control.sm,
      height: control.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    jumpWrap: {
      position: 'absolute',
      right: spacing.md,
      bottom: spacing.sm,
    },
    jumpBtn: {
      width: 40,
      height: 40,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.accentLine,
      shadowColor: '#000',
      shadowOpacity: 0.22,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 5,
    },
    listContent: {
      flexGrow: 1,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      gap: spacing.md,
    },
    emptyWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.xxl,
    },
    emptyDisc: {
      width: 64,
      height: 64,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentFaint,
      borderWidth: 1,
      borderColor: c.accentLine,
      marginBottom: spacing.xs,
    },
    emptyTitle: {
      ...type.title,
      color: c.text,
      textAlign: 'center',
    },
    emptyBody: {
      ...type.bodySm,
      color: c.textSecondary,
      textAlign: 'center',
      maxWidth: 300,
    },
    starterGroup: {
      alignItems: 'center',
      gap: spacing.xs,
      marginTop: spacing.sm,
    },
    starterLabel: {
      ...type.caption,
      color: c.textSecondary,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
    },
    starterRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    starterChip: {
      minHeight: control.md,
      justifyContent: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      borderRadius: radius.pill,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    starterText: {
      ...type.bodySm,
      color: c.text,
    },
    msgRow: { paddingHorizontal: spacing.md, flexDirection: 'row', justifyContent: 'flex-start' },
    msgRowUser: { justifyContent: 'flex-end' },
    userCol: { alignItems: 'flex-end', gap: spacing.xs2, maxWidth: '86%' },
    msgRowBot: { paddingHorizontal: spacing.md },
    bubble: {
      maxWidth: '86%',
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderWidth: 1,
    },
    bubbleUser: {
      backgroundColor: c.accentFaint,
      borderColor: c.accentBorder,
      borderBottomRightRadius: radius.xs,
    },
    replyCard: {
      flex: 1,
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: c.surface1,
    },
    replyHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs2,
    },
    replyAvatar: {
      width: 28,
      height: 28,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentFaint,
      borderWidth: 1,
      borderColor: c.accentLine,
    },
    replyAuthor: {
      ...type.caption,
      fontFamily: fonts.bodySemiBold,
      color: c.textSecondary,
      letterSpacing: 0.2,
    },
    userContent: { gap: spacing.xs },
    botContent: { gap: spacing.xs2 },
    msgText: { ...type.body, color: c.text },
    msgTextUser: { color: c.text },
    sourceList: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  sourceListLabel: {
    color: c.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  sourceCard: {
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    gap: 2,
  },
  sourceKind: {
    color: c.textSecondary,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  sourceTitle: {
    color: c.text,
    fontSize: 12,
    lineHeight: 16,
  },
  fileCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  fileShareLabel: { ...type.caption, color: c.accent },
  msgActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingTop: spacing.xs,
  },
  msgActionBtn: {
    width: 28,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
    msgActionBtnDone: {
      backgroundColor: c.accentFaint,
      borderColor: c.accentLine,
    },
    msgActionBtnDisabled: { opacity: 0.35 },
    variantRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs2,
      paddingTop: 2,
    },
    variantLabel: { ...type.caption, color: c.textSecondary },
    interruptedLabel: { ...type.caption, color: c.textSecondary, fontStyle: 'italic' },
    toolRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.xs,
      paddingVertical: 2,
    },
    toolStatus: { ...type.caption, fontWeight: '700' },
    toolOk: { color: c.accent },
    toolFail: { color: c.textSecondary },
    toolLabel: { ...type.bodySm, color: c.text, flex: 1 },
    msgActionText: { ...type.caption, color: c.textSecondary },
    msgActionTextDone: { color: c.accent },
    msgImages: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    msgImage: {
      width: 140,
      height: 140,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surface2,
    },
    fileChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: radius.md,
      backgroundColor: c.surface3,
    },
    fileChipText: { ...type.bodySm, color: c.textSecondary, flex: 1 },
    composerWrap: {
      backgroundColor: c.bg,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.hairlineSoft,
    },
    composerBox: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.xs,
      paddingHorizontal: spacing.xs,
      paddingVertical: spacing.xs,
      borderRadius: radius.lg,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    innerBtn: {
      width: 40,
      height: 40,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconBtnActive: {
      backgroundColor: c.accent,
      borderColor: c.accent,
    },
    input: {
      flex: 1,
      minHeight: 40,
      maxHeight: 120,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm,
      color: c.text,
      ...type.bodyLg,
    },
    sendBtn: {
      width: 40,
      height: 40,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accent,
    },
    sendBtnOff: { opacity: 0.45 },
    stopBtn: {
      width: 40,
      height: 40,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface3,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    stopSquare: {
      width: 12,
      height: 12,
      borderRadius: 2,
      backgroundColor: c.text,
    },
  });
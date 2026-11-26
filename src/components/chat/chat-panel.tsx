import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { InlineReplyImages, ReplyImages } from '@/components/chat/image-block';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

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
};

type ChatPanelProps = {
  messages: ChatPanelMessage[];
  onSend: (text: string) => void | Promise<void>;
  loading?: boolean;
  greeting?: string;
  /** Optional attachment button handler; when omitted, no attach button is shown. */
  onAttach?: () => void;
  /** Disable send while voice/other flows are busy. */
  disabled?: boolean;
  placeholder?: string;
  /** Extra content rendered above the composer (attachments, key banner, voice status). */
  footerTop?: React.ReactNode;
};

function messageKey(message: ChatPanelMessage, index: number) {
  return message.id ?? `${message.role}-${index}-${message.text.slice(0, 24)}`;
}

function Bubble({
  message,
  tc,
  styles,
}: {
  message: ChatPanelMessage;
  tc: ThemeColors;
  styles: ReturnType<typeof stylesFactory>;
}) {
  const isUser = message.role === 'user';
  const userImages = (message.attachments ?? []).filter((f) =>
    (f.mimeType ?? '').startsWith('image/'),
  );
  const userFiles = (message.attachments ?? []).filter(
    (f) => !(f.mimeType ?? '').startsWith('image/'),
  );

  return (
    <View style={[styles.msgRow, isUser && styles.msgRowUser]}>
      <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleBot]}>
        {isUser ? (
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
        ) : (
          <View style={styles.botContent}>
            <InlineReplyImages text={message.text} images={message.images ?? []} />
            {message.kind === 'notes' && message.images && message.images.length > 0 ? (
              <ReplyImages images={message.images} />
            ) : null}
            {!message.text && (message.images?.length ?? 0) === 0 ? (
              <Text style={styles.msgText}> </Text>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

export function ChatPanel({
  messages,
  onSend,
  loading = false,
  greeting,
  onAttach,
  disabled = false,
  placeholder = "Tell me what you'd like to hear…",
  footerTop,
}: ChatPanelProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const listRef = useRef<FlatList<ChatPanelMessage>>(null);
  const atBottomRef = useRef(true);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const data = messages.length > 0 ? messages : greeting ? [{ role: 'bot' as const, text: greeting }] : [];

  useEffect(() => {
    if (atBottomRef.current && data.length > 0) {
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
    }
  }, [data.length, loading]);

  const handleSend = useCallback(() => {
    const text = draft.trim();
    if (!text || loading || disabled) return;
    setDraft('');
    void onSend(text);
  }, [draft, loading, disabled, onSend]);

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<ChatPanelMessage>) => (
      <Bubble message={item} tc={tc} styles={styles} />
    ),
    [tc, styles],
  );

  const composerBottomPad = keyboardHeight > 0 ? keyboardHeight : Math.max(insets.bottom, 8);

  return (
    <View style={styles.root}>
      <FlatList
        ref={listRef}
        data={data}
        keyExtractor={messageKey}
        renderItem={renderItem}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (atBottomRef.current) listRef.current?.scrollToEnd({ animated: false });
        }}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          atBottomRef.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 80;
        }}
        scrollEventThrottle={16}
        ListFooterComponent={
          loading ? (
            <View style={styles.loadingRow}>
              <View style={styles.loadingDot} />
              <View style={[styles.loadingDot, styles.loadingDotMid]} />
              <View style={styles.loadingDot} />
              <Text style={styles.loadingText}>Thinking…</Text>
            </View>
          ) : undefined
        }
      />

      {footerTop}

      <View style={[styles.composerWrap, { paddingBottom: composerBottomPad }]}>
        <View style={styles.composerRow}>
          {onAttach ? (
            <PressableScale
              onPress={onAttach}
              haptic={false}
              style={styles.iconBtn}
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
            onChangeText={setDraft}
            placeholder={placeholder}
            placeholderTextColor={tc.textSecondary}
            style={styles.input}
            multiline
            returnKeyType="send"
            blurOnSubmit={false}
            onSubmitEditing={handleSend}
            editable={!disabled}
            accessibilityLabel="Message input"
          />
          <PressableScale
            onPress={handleSend}
            haptic={false}
            disabled={!draft.trim() || loading || disabled}
            style={[styles.sendBtn, (!draft.trim() || loading || disabled) && styles.sendBtnOff]}
            accessibilityRole="button"
            accessibilityLabel="Send message">
            <SymbolView
              name={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }}
              size={18}
              tintColor={tc.accentInk}
            />
          </PressableScale>
        </View>
      </View>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1 },
    list: { flex: 1 },
    listContent: { paddingTop: spacing.md, paddingBottom: spacing.sm, gap: spacing.sm },
    msgRow: { paddingHorizontal: spacing.md, flexDirection: 'row', justifyContent: 'flex-start' },
    msgRowUser: { justifyContent: 'flex-end' },
    bubble: {
      maxWidth: '86%',
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderWidth: 1,
    },
    bubbleUser: { backgroundColor: c.accentFaint, borderColor: c.accent },
    bubbleBot: { backgroundColor: c.surface, borderColor: c.hairlineSoft },
    userContent: { gap: spacing.xs },
    botContent: { gap: spacing.xs },
    msgText: { ...type.body, color: c.text },
    msgTextUser: { color: c.text },
    msgImages: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    msgImage: { width: 140, height: 140, borderRadius: radius.md },
    fileChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: radius.md,
      backgroundColor: c.glassStrong,
    },
    fileChipText: { ...type.bodySm, color: c.textSecondary, flex: 1 },
    loadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    loadingDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.textSecondary },
    loadingDotMid: { opacity: 0.6 },
    loadingText: { ...type.bodySm, color: c.textSecondary, marginLeft: spacing.xs },
    composerWrap: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.hairlineSoft,
      backgroundColor: c.bg,
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.sm,
    },
    composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs },
    iconBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    input: {
      flex: 1,
      minHeight: 40,
      maxHeight: 120,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderRadius: radius.lg,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      color: c.text,
      fontFamily: fonts.body,
      fontSize: 16,
    },
    sendBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accent,
    },
    sendBtnOff: { opacity: 0.45 },
  });
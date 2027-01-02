import type { ComponentProps, ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { radius, spacing, type } from '@/constants/tokens';
import type { ChatSession } from '@/state/chat-sessions';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type SheetIcon = ComponentProps<typeof SymbolView>['name'];

export type AssistantDrawerProps = {
  visible: boolean;
  onClose: () => void;
  onNewChat: () => void;
  onOpenPage: (path: '/memory' | '/persona' | '/api-keys' | '/settings') => void;
  sessions: ChatSession[];
  filteredSessions: ChatSession[];
  pinnedSessions: ChatSession[];
  sessionGroups: { key: string; label: string; sessions: ChatSession[] }[];
  historyQuery: string;
  onHistoryQueryChange: (value: string) => void;
  historyNeedle: string;
  renderSessionRow: (session: ChatSession) => ReactNode;
};

/** One tile in the drawer's action grid. */
function SheetAction({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: SheetIcon;
  onPress: () => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <PressableScale
      onPress={onPress}
      style={styles.sheetAction}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <View style={styles.sheetActionIcon}>
        <SymbolView name={icon} size={16} tintColor={tc.accent} />
      </View>
      <Text style={styles.sheetActionLabel}>{label}</Text>
    </PressableScale>
  );
}

/** Full-height left drawer: shortcuts, chat search, and recent conversations. */
export function AssistantDrawer({
  visible,
  onClose,
  onNewChat,
  onOpenPage,
  sessions,
  filteredSessions,
  pinnedSessions,
  sessionGroups,
  historyQuery,
  onHistoryQueryChange,
  historyNeedle,
  renderSessionRow,
}: AssistantDrawerProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <AnimatedSheet visible={visible} onClose={onClose} side="left" maxHeight="100%">
      <View style={styles.sheetHead}>
        <Text style={styles.sheetTitle} accessibilityRole="header">
          Assistant
        </Text>
        <Text style={styles.sheetCaption}>
          New chat, recent chats, memory, persona, keys and settings
        </Text>
      </View>

      <View style={styles.sheetActions}>
        <SheetAction
          label="New chat"
          icon={{ ios: 'square.and.pencil', android: 'add_comment', web: 'add_comment' }}
          onPress={onNewChat}
        />
        <SheetAction
          label="Memory"
          icon={{ ios: 'brain', android: 'psychology', web: 'psychology' }}
          onPress={() => onOpenPage('/memory')}
        />
        <SheetAction
          label="Persona"
          icon={{ ios: 'person.crop.circle', android: 'person', web: 'person' }}
          onPress={() => onOpenPage('/persona')}
        />
        <SheetAction
          label="API keys"
          icon={{ ios: 'key.fill', android: 'key', web: 'key' }}
          onPress={() => onOpenPage('/api-keys')}
        />
        <SheetAction
          label="Settings"
          icon={{ ios: 'gearshape.fill', android: 'settings', web: 'settings' }}
          onPress={() => onOpenPage('/settings')}
        />
      </View>

      <View style={styles.sheetDivider} />

      <View style={styles.historyHead}>
        <Text style={styles.sheetSection}>Recent conversations</Text>
        {historyNeedle ? (
          <Text style={styles.historyCount}>
            {filteredSessions.length} of {sessions.length}
          </Text>
        ) : null}
      </View>

      {sessions.length > 0 ? (
        <View style={styles.historySearch}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={16}
            tintColor={tc.textSecondary}
          />
          <TextInput
            value={historyQuery}
            onChangeText={onHistoryQueryChange}
            placeholder="Search chats"
            placeholderTextColor={tc.textSecondary}
            style={styles.historyInput}
            accessibilityLabel="Search chat history"
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {historyQuery.length > 0 ? (
            <PressableScale
              onPress={() => onHistoryQueryChange('')}
              hitSlop={8}
              style={styles.historyClear}
              accessibilityRole="button"
              accessibilityLabel="Clear chat search">
              <SymbolView
                name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }}
                size={18}
                tintColor={tc.textSecondary}
              />
            </PressableScale>
          ) : null}
        </View>
      ) : null}

      {sessions.length === 0 ? (
        <Text style={styles.sheetEmpty}>
          Your chats will show up here once you send a message.
        </Text>
      ) : filteredSessions.length === 0 ? (
        <View style={styles.historyEmpty}>
          <Text style={styles.sheetEmpty}>
            No chats match “{historyQuery.trim()}”.
          </Text>
          <PressableScale
            onPress={() => onHistoryQueryChange('')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Clear chat search">
            <Text style={styles.historyEmptyAction}>Clear search</Text>
          </PressableScale>
        </View>
      ) : (
        <ScrollView
          style={styles.sheetList}
          contentContainerStyle={styles.sheetListContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled">
          {pinnedSessions.length > 0 ? (
            <View style={styles.sessionGroup}>
              <Text style={styles.sessionGroupLabel} accessibilityRole="header">
                Pinned
              </Text>
              {pinnedSessions.map(renderSessionRow)}
            </View>
          ) : null}
          {sessionGroups.map((group) => (
            <View key={group.key} style={styles.sessionGroup}>
              <Text style={styles.sessionGroupLabel} accessibilityRole="header">
                {group.label}
              </Text>
              {group.sessions.map(renderSessionRow)}
            </View>
          ))}
        </ScrollView>
      )}
    </AnimatedSheet>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    sheetHead: { gap: 2 },
    sheetTitle: { ...type.title, color: c.text },
    sheetCaption: { ...type.bodySm, color: c.textSecondary },
    sheetActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    sheetAction: {
      flexGrow: 1,
      flexBasis: '48%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    sheetActionIcon: {
      width: 28,
      height: 28,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentFaint,
    },
    sheetActionLabel: { ...type.bodyMedium, color: c.text, flexShrink: 1 },
    sheetDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.hairlineSoft,
    },
    sheetSection: {
      ...type.label,
      color: c.textSecondary,
      textTransform: 'uppercase',
    },
    historyHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    historyCount: {
      ...type.micro,
      color: c.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    historySearch: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    historyInput: {
      ...type.body,
      flex: 1,
      minWidth: 0,
      color: c.text,
      paddingVertical: 8,
      paddingHorizontal: 0,
    },
    historyClear: { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
    historyEmpty: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    historyEmptyAction: { ...type.bodyMedium, color: c.accent },
    sessionGroup: { gap: 2 },
    sessionGroupLabel: {
      ...type.micro,
      color: c.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.sm,
    },
    sheetEmpty: { ...type.bodySm, color: c.textSecondary, paddingVertical: spacing.sm },
    sheetList: { flexGrow: 1 },
    sheetListContent: { gap: 2, paddingBottom: spacing.lg },
  });

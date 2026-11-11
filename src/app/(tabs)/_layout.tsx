import { NativeTabs } from 'expo-router/unstable-native-tabs';

import { usePalette } from '@/theme';

/**
 * Five permanent destinations, owned by the platform's own tab bar.
 *
 * The bar is opaque and never minimizes: the floating mini-player is anchored
 * to a measured offset above it, so a bar that slides away mid-scroll would
 * leave the bubble hovering over content. Scroll surfaces add their own
 * clearance for the bubble (`layout.miniPlayer`); the native host supplies
 * the tab-bar inset itself.
 *
 * All colours come from the active theme palette (web ignores the root
 * `backgroundColor`, a known NativeTabs-on-web limitation).
 */
export default function TabsLayout() {
  const { colors } = usePalette();
  return (
    <NativeTabs
      tintColor={colors.accent}
      iconColor={{ default: colors.textSecondary, selected: colors.accent }}
      labelStyle={{
        default: { color: colors.textSecondary },
        selected: { color: colors.accent },
      }}
      backgroundColor={colors.bg}
      disableTransparentOnScrollEdge
      minimizeBehavior="never"
      labelVisibilityMode="labeled"
      backBehavior="history">
      <NativeTabs.Trigger name="home">
        <NativeTabs.Trigger.Icon sf="music.note.house.fill" md="music_note" />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="search">
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="assistant">
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
        <NativeTabs.Trigger.Label>Chat</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="files">
        <NativeTabs.Trigger.Icon sf="folder.fill" md="folder" />
        <NativeTabs.Trigger.Label>Files</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="library">
        <NativeTabs.Trigger.Icon sf="music.note.list" md="library_music" />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      
      
    </NativeTabs>
  );
}
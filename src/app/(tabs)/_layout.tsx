import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { NativeTabs } from 'expo-router/unstable-native-tabs';

import { usePalette } from '@/theme';

/**
 * Five permanent destinations, owned by the platform's own tab bar.
 *
 * The bar stays visible while browsing, but hides when the keyboard opens so
 * the composer gets full room. Scroll surfaces add their own clearance for the
 * floating mini-player (`layout.miniPlayer`); the native host supplies the
 * tab-bar inset itself.
 *
 * All colours come from the active theme palette (web ignores the root
 * `backgroundColor`, a known NativeTabs-on-web limitation).
 */
export default function TabsLayout() {
  const { colors } = usePalette();
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return (
    <NativeTabs
      hidden={keyboardVisible}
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
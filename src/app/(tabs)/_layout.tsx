import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { NativeTabs } from 'expo-router/native-tabs';

import { usePalette } from '@/theme';
import { RouteErrorFallback } from '@/components/route-error-fallback';

/**
 * Five permanent destinations, owned by the platform's own tab bar.
 *
 * The bar stays visible while browsing, but hides when the keyboard opens so
 * the composer gets full room. Scroll surfaces add their own clearance for the
 * floating mini-player (`layout.miniPlayer`); the native host supplies the
 * tab-bar inset itself.
 *
 * The bar is transparent glass, not a painted slab. On iOS the system draws
 * the material — Liquid Glass on iOS 26+, `systemChromeMaterialDark` below it —
 * so content scrolls behind it and picks up a real blur. Android's native tab
 * bar has no blur, so it gets a translucent `surface1` tint instead of an
 * opaque background. Web keeps the palette's tint where the fallback honours
 * it (NativeTabs-on-web ignores the root background colour).
 */
export default function TabsLayout() {
  const { colors } = usePalette();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const isIOS = Platform.OS === 'ios';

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
      // Transparent on iOS lets the native blur effect render; on Android the
      // semi-transparent surface token is the closest native equivalent.
      backgroundColor={isIOS ? 'transparent' : colors.surface1}
      blurEffect={isIOS ? 'systemChromeMaterialDark' : undefined}
      // Keep the glass at the scroll edge too, instead of snapping to a fully
      // transparent bar at rest. iOS 26 ignores this in favour of Liquid Glass.
      disableTransparentOnScrollEdge
      minimizeBehavior="never"
      // Labels are always visible; the native bar keeps its standard system
      // height on both platforms.
      labelVisibilityMode="labeled"
      backBehavior="history">
      <NativeTabs.Trigger name="home" accessibilityLabel="Home">
        <NativeTabs.Trigger.Icon sf="music.note.house.fill" md="music_note" />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="downloads" accessibilityLabel="Downloader">
        <NativeTabs.Trigger.Icon sf="arrow.down.circle" md="download" />
        <NativeTabs.Trigger.Label>Downloader</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="assistant" accessibilityLabel="Assistant">
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
        <NativeTabs.Trigger.Label>Assistant</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="files" accessibilityLabel="Files">
        <NativeTabs.Trigger.Icon sf="folder.fill" md="folder" />
        <NativeTabs.Trigger.Label>Files</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="library" accessibilityLabel="Library">
        <NativeTabs.Trigger.Icon sf="music.note.list" md="library_music" />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      
      
    </NativeTabs>
  );
}

export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="tabs" />;
}

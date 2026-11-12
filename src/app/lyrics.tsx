/**
 * LYRICS SCREEN - COMMENTED OUT, NOT DELETED.
 *
 * The lyrics experience is moving into the full-screen player
 * (src/app/player.tsx). Until that lands, pushing '/lyrics' is a no-op
 * and this route renders nothing. The original screen is kept as line
 * comments below so it can be lifted into the player instead of rewritten.
 * Delete the comments (or this file) only after the in-player panel ships.
 */

// import { Image } from 'expo-image';
// import { LinearGradient } from 'expo-linear-gradient';
// import { router } from 'expo-router';
// import { SymbolView } from 'expo-symbols';
// import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
// import {
//   ActivityIndicator,
//   Pressable,
//   ScrollView,
//   StyleSheet,
//   Text,
//   View,
//   type LayoutChangeEvent,
// } from 'react-native';
// import Animated, {
//   Easing,
//   useAnimatedStyle,
//   useReducedMotion,
//   useSharedValue,
//   withTiming,
//   type SharedValue,
// } from 'react-native-reanimated';
// import { SafeAreaView } from 'react-native-safe-area-context';

// import {
//   getLyrics,
//   LYRICS_SOURCE_LABELS,
//   type LyricsPayload,
//   type LyricsSource,
// } from '@/api/lyrics';
// import type { TimedLyricLine } from '@/api/lrclib';
// import type { Track } from '@/api/types';
// import { PressableScale } from '@/components/pressable-scale';
// import { ScreenHeader } from '@/components/screen-header';
// import { Button } from '@/components/ui';
// import { fonts, opacity, radius, shadow, spacing, type } from '@/constants/tokens';
// import { usePlayerActions, usePlayerTrack, usePlayerTransport } from '@/state/player';
// import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
// import { haptics } from '@/utils/haptics';
// import { rowArtwork } from '@/utils/thumb-artwork';

// type LyricsState =
//   | { key: string; status: 'ready'; payload: LyricsPayload }
//   | { key: string; status: 'empty' }
//   | { key: string; status: 'error' };

// /** Fine enough to correct a drifting sheet without a slider. */
// const OFFSET_STEP_MS = 500;
// const OFFSET_LIMIT_MS = 3000;
// /** Strong ease-out: motion starts immediately and settles without a bounce. */
// const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
// /** How far down the viewport the current line sits while following. */
// const ACTIVE_LINE_ANCHOR = 0.38;

// function goBack() {
//   if (router.canGoBack()) router.back();
//   else router.replace('/home');
// }

// /**
//  * Full-screen lyrics for whatever is playing.
//  *
//  * The stage is the song's own artwork, blurred and darkened, so every track
//  * has its own colour without shipping a single background asset. Timed lines
//  * sit on top like a lyric video: the current line is bright and slightly
//  * larger, the lines around it fall away in opacity, and only the active line
//  * moves. All of that runs in Reanimated worklets — the 1 Hz playback tick
//  * never triggers a line render.
//  *
//  * DEMAND-ONLY: the lookup runs because the user opened this screen. Nothing
//  * is prefetched or warmed in the background; only the small bounded cache in
//  * `api/lyrics.ts` survives a close.
//  */
// export default function LyricsScreen() {
//   const tc = useThemedColors();
//   const styles = useThemedStyles(stylesFactory);
//   const track = usePlayerTrack();
//   const [result, setResult] = useState<LyricsState | null>(null);
//   const [retryToken, setRetryToken] = useState(0);

//   const trackKey = track ? `${track.source}:${track.id}` : null;
//   // Stable handle for the fetch below so the effect can depend on the string
//   // key only (track identity changes every queue mutation and would refire
//   // the lookup for the same song).
//   const trackRef = useRef(track);
//   useEffect(() => {
//     trackRef.current = track;
//   }, [track]);

//   useEffect(() => {
//     const currentTrack = trackRef.current;
//     if (!currentTrack || !trackKey) return;
//     // Catches leaving the page, switching songs, and unmount — an in-flight
//     // lookup is abandoned rather than resolving into a screen nobody is on.
//     const controller = new AbortController();
//     getLyrics(currentTrack, controller.signal).then(
//       (payload) => {
//         if (controller.signal.aborted) return;
//         setResult(
//           payload.text
//             ? { key: trackKey, status: 'ready', payload }
//             : { key: trackKey, status: 'empty' },
//         );
//       },
//       () => {
//         if (!controller.signal.aborted) setResult({ key: trackKey, status: 'error' });
//       },
//     );
//     return () => controller.abort();
//     // trackKey + retryToken only: the track object is read through the ref
//     // above, which exhaustive-deps does not require.
//   }, [trackKey, retryToken]);

//   const current = result?.key === trackKey ? result : null;
//   // True until this exact track's lookup lands. Never a separate flag.
//   const loading = track !== null && current === null;

//   if (!track) {
//     return (
//       <View style={styles.screen}>
//         <LyricsBackdrop artwork={undefined} />
//         <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
//           <ScreenHeader title="Lyrics" backLabel="Back" />
//           <View style={styles.centered}>
//             <Text style={styles.stateBody}>Nothing is playing right now.</Text>
//             <Button
//               label="Browse home"
//               variant="secondary"
//               onPress={() => router.replace('/home')}
//             />
//           </View>
//         </SafeAreaView>
//       </View>
//     );
//   }

//   return (
//     <View style={styles.screen}>
//       <LyricsBackdrop artwork={track.artwork} />
//       <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
//         {loading ? (
//           <>
//             <LyricsHeader track={track} />
//             <View style={styles.centered}>
//               <ActivityIndicator size="small" color={tc.accent} />
//               <Text style={styles.stateBody}>Loading lyrics…</Text>
//             </View>
//           </>
//         ) : current?.status === 'ready' && current.payload.synced ? (
//           // Keyed by track: a new song remounts the view, which resets the
//           // offset, follow mode and measured line positions without an effect
//           // that sets state after every track change.
//           <SyncedLyrics
//             key={trackKey}
//             track={track}
//             lines={current.payload.synced}
//             source={current.payload.source}
//           />
//         ) : current?.status === 'ready' ? (
//           <>
//             <LyricsHeader track={track} />
//             <ScrollView
//               contentContainerStyle={styles.plainContent}
//               showsVerticalScrollIndicator={false}>
//               {/* No timing for this song: say so, otherwise a reader who
//                   expected the karaoke view reads a still page as a broken one. */}
//               <View style={styles.untimedNote}>
//                 <SymbolView
//                   name={{ ios: 'clock', android: 'schedule', web: 'schedule' }}
//                   size={14}
//                   tintColor={tc.textSecondary}
//                 />
//                 <Text style={styles.untimedText}>
//                   Timed lyrics aren&apos;t available for this song
//                 </Text>
//               </View>
//               <Text style={styles.plainText} selectable accessibilityLiveRegion="polite">
//                 {current.payload.text}
//               </Text>
//               {current.payload.source !== 'none' ? (
//                 <Text style={styles.source}>
//                   Lyrics from {LYRICS_SOURCE_LABELS[current.payload.source]}
//                 </Text>
//               ) : null}
//             </ScrollView>
//           </>
//         ) : current?.status === 'error' ? (
//           <>
//             <LyricsHeader track={track} />
//             <View style={styles.centered}>
//               <Text style={styles.stateTitle} accessibilityRole="header">
//                 Couldn&apos;t load lyrics
//               </Text>
//               <Text style={styles.stateBody}>
//                 The lyrics service didn&apos;t respond. Check your connection and try again.
//               </Text>
//               <Button
//                 label="Try again"
//                 variant="secondary"
//                 onPress={() => setRetryToken((token) => token + 1)}
//               />
//             </View>
//           </>
//         ) : (
//           <>
//             <LyricsHeader track={track} />
//             <View style={styles.centered}>
//               <Text style={styles.stateTitle} accessibilityRole="header">
//                 No lyrics for this track
//               </Text>
//               <Text style={styles.stateBody}>
//                 None of the lyrics sources have this song yet.
//               </Text>
//             </View>
//           </>
//         )}
//       </SafeAreaView>
//     </View>
//   );
// }

// /**
//  * The song's artwork, blurred and darkened, plus top/bottom gradients that
//  * fade the list into the header and the safe area. Static layers only — no
//  * animated blur, which would re-render the effect every frame on Android.
//  */
// function LyricsBackdrop({ artwork }: { artwork?: string }) {
//   const tc = useThemedColors();
//   const styles = useThemedStyles(stylesFactory);

//   return (
//     <View pointerEvents="none" style={StyleSheet.absoluteFill}>
//       {artwork ? (
//         <Image
//           source={{ uri: artwork }}
//           style={StyleSheet.absoluteFill}
//           contentFit="cover"
//           blurRadius={48}
//           transition={250}
//         />
//       ) : (
//         <LinearGradient
//           colors={[tc.ambientViolet, tc.bg]}
//           style={StyleSheet.absoluteFill}
//         />
//       )}
//       <View style={styles.backdropShade} />
//       <LinearGradient colors={[tc.bg, tc.fade.bg]} style={styles.topFade} />
//       <LinearGradient colors={[tc.fade.bg, tc.bg]} style={styles.bottomFade} />
//     </View>
//   );
// }

// /** Compact now-playing header: back, artwork, title/artist, optional action. */
// function LyricsHeader({ track, right }: { track: Track; right?: ReactNode }) {
//   const tc = useThemedColors();
//   const styles = useThemedStyles(stylesFactory);

//   return (
//     <View style={styles.header}>
//       <PressableScale
//         onPress={goBack}
//         hitSlop={8}
//         style={styles.headerButton}
//         accessibilityRole="button"
//         accessibilityLabel="Back">
//         <SymbolView
//           name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
//           size={20}
//           tintColor={tc.text}
//         />
//       </PressableScale>

//       {track.artwork ? (
//         <Image
//           source={{ uri: rowArtwork(track.artwork) }}
//           style={styles.headerArt}
//           contentFit="cover"
//         />
//       ) : (
//         <View style={styles.headerArt} />
//       )}

//       <View style={styles.headerMeta}>
//         <Text numberOfLines={1} style={styles.headerTitle}>
//           {track.title}
//         </Text>
//         <Text numberOfLines={1} style={styles.headerArtist}>
//           {track.artist}
//         </Text>
//       </View>

//       {right}
//     </View>
//   );
// }

// /**
//  * Timed reader. Mounted per track (see the key above), so offset, follow mode
//  * and line positions start fresh with each song.
//  */
// function SyncedLyrics({
//   track,
//   lines,
//   source,
// }: {
//   track: Track;
//   lines: TimedLyricLine[];
//   source: LyricsPayload['source'];
// }) {
//   const tc = useThemedColors();
//   const styles = useThemedStyles(stylesFactory);
//   const { currentTime } = usePlayerTransport();
//   const { seek } = usePlayerActions();
//   const reduceMotion = useReducedMotion();
//   const [offsetMs, setOffsetMs] = useState(0);
//   const [follow, setFollow] = useState(true);
//   const [measured, setMeasured] = useState(false);
//   const [offsetOpen, setOffsetOpen] = useState(false);
//   const [viewportHeight, setViewportHeight] = useState(0);
//   const scrollRef = useRef<ScrollView>(null);
//   const lineOffsets = useRef<number[]>([]);

//   const offsetLabel = `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}s`;
//   const canEarlier = offsetMs > -OFFSET_LIMIT_MS;
//   const canLater = offsetMs < OFFSET_LIMIT_MS;

//   /**
//    * Last line whose timestamp has passed. Binary search because a sheet can
//    * be hundreds of rows and this runs on every 1 Hz transport tick.
//    */
//   const activeIndex = useMemo(() => {
//     if (lines.length === 0) return -1;
//     const time = currentTime + offsetMs / 1000;
//     let low = 0;
//     let high = lines.length - 1;
//     let found = -1;
//     while (low <= high) {
//       const mid = (low + high) >> 1;
//       if (lines[mid].at <= time) {
//         found = mid;
//         low = mid + 1;
//       } else {
//         high = mid - 1;
//       }
//     }
//     return found;
//   }, [lines, currentTime, offsetMs]);

//   // The UI-thread copy of the highlight. Lines animate from this shared value,
//   // so a clock tick re-renders the screen but never a single lyric line.
//   const activeIndexSV = useSharedValue(activeIndex);
//   useEffect(() => {
//     activeIndexSV.set(activeIndex);
//   }, [activeIndex, activeIndexSV]);

//   const scrollToLine = useCallback(
//     (index: number, animated: boolean) => {
//       if (viewportHeight <= 0) return;
//       const y = lineOffsets.current[index];
//       if (y === undefined) return;
//       // Park the active line just above the middle, leaving the next lines
//       // visible — a centre-locked list feels like text scrolling past the
//       // reader instead of a page being followed.
//       scrollRef.current?.scrollTo({
//         y: Math.max(0, y - viewportHeight * ACTIVE_LINE_ANCHOR),
//         animated,
//       });
//     },
//     [viewportHeight],
//   );

//   // Auto-follow while the user hasn't taken over the list. `measured` gates
//   // the first scroll until every row has reported its layout, so the page
//   // doesn't jump to a guessed offset and then jump again.
//   useEffect(() => {
//     if (!follow || !measured || activeIndex < 0) return;
//     scrollToLine(activeIndex, !reduceMotion);
//   }, [activeIndex, follow, measured, reduceMotion, scrollToLine]);

//   const handleLineLayout = useCallback(
//     (index: number, event: LayoutChangeEvent) => {
//       lineOffsets.current[index] = event.nativeEvent.layout.y;
//       if (index === lines.length - 1 && !measured) setMeasured(true);
//     },
//     [lines.length, measured],
//   );

//   const jumpToActive = useCallback(() => {
//     if (activeIndex < 0) return;
//     haptics.light();
//     setFollow(true);
//     scrollToLine(activeIndex, !reduceMotion);
//   }, [activeIndex, reduceMotion, scrollToLine]);

//   const handleLinePress = useCallback(
//     (index: number) => {
//       const line = lines[index];
//       if (!line) return;
//       haptics.light();
//       seek(Math.max(0, line.at + offsetMs / 1000));
//       setFollow(true);
//       // Seek updates the clock on the next tick; scroll now so the tap feels
//       // immediate instead of waiting a second for the highlight to catch up.
//       scrollToLine(index, !reduceMotion);
//     },
//     [lines, offsetMs, reduceMotion, scrollToLine, seek],
//   );

//   const changeOffset = useCallback((delta: number) => {
//     setOffsetMs((value) =>
//       Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, value + delta)),
//     );
//     setFollow(true);
//     haptics.light();
//   }, []);

//   const resetOffset = useCallback(() => {
//     setOffsetMs(0);
//     setFollow(true);
//     haptics.light();
//   }, []);

//   const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
//     const height = event.nativeEvent.layout.height;
//     setViewportHeight((previous) => (Math.abs(previous - height) < 1 ? previous : height));
//   }, []);

//   const offsetPill = (
//     <PressableScale
//       onPress={() => {
//         haptics.light();
//         setOffsetOpen((open) => !open);
//       }}
//       hitSlop={6}
//       style={[styles.offsetPill, (offsetOpen || offsetMs !== 0) && styles.offsetPillActive]}
//       accessibilityRole="button"
//       accessibilityLabel="Adjust lyrics timing"
//       accessibilityState={{ expanded: offsetOpen }}>
//       <SymbolView
//         name={{ ios: 'slider.horizontal.3', android: 'tune', web: 'tune' }}
//         size={16}
//         tintColor={offsetMs !== 0 ? tc.accent : tc.text}
//       />
//       {offsetMs !== 0 ? <Text style={styles.offsetPillText}>{offsetLabel}</Text> : null}
//     </PressableScale>
//   );

//   return (
//     <View style={styles.flex}>
//       <LyricsHeader track={track} right={offsetPill} />

//       {offsetOpen ? (
//         <View style={styles.offsetBar}>
//           <PressableScale
//             onPress={() => changeOffset(-OFFSET_STEP_MS)}
//             disabled={!canEarlier}
//             hitSlop={6}
//             style={[styles.offsetStep, !canEarlier && styles.offsetDisabled]}
//             accessibilityRole="button"
//             accessibilityLabel="Lyrics earlier by half a second"
//             accessibilityState={{ disabled: !canEarlier }}>
//             <SymbolView
//               name={{ ios: 'minus', android: 'remove', web: 'remove' }}
//               size={16}
//               tintColor={tc.text}
//             />
//           </PressableScale>

//           <PressableScale
//             onPress={resetOffset}
//             hitSlop={6}
//             style={styles.offsetValueButton}
//             accessibilityRole="button"
//             accessibilityLabel={`Lyrics offset ${offsetLabel}`}
//             accessibilityHint="Resets the offset to zero">
//             <Text style={styles.offsetValue}>{offsetLabel}</Text>
//           </PressableScale>

//           <PressableScale
//             onPress={() => changeOffset(OFFSET_STEP_MS)}
//             disabled={!canLater}
//             hitSlop={6}
//             style={[styles.offsetStep, !canLater && styles.offsetDisabled]}
//             accessibilityRole="button"
//             accessibilityLabel="Lyrics later by half a second"
//             accessibilityState={{ disabled: !canLater }}>
//             <SymbolView
//               name={{ ios: 'plus', android: 'add', web: 'add' }}
//               size={16}
//               tintColor={tc.text}
//             />
//           </PressableScale>

//           {offsetMs !== 0 ? (
//             <PressableScale
//               onPress={resetOffset}
//               hitSlop={6}
//               style={styles.offsetResetButton}
//               accessibilityRole="button"
//               accessibilityLabel="Reset lyrics timing">
//               <Text style={styles.offsetReset}>Reset</Text>
//             </PressableScale>
//           ) : (
//             <Text style={styles.offsetHint}>Timing</Text>
//           )}
//         </View>
//       ) : null}

//       <ScrollView
//         ref={scrollRef}
//         style={styles.flex}
//         contentContainerStyle={styles.syncedContent}
//         showsVerticalScrollIndicator={false}
//         onLayout={handleViewportLayout}
//         onScrollBeginDrag={() => setFollow(false)}>
//         {lines.map((line, index) => (
//           <LyricLine
//             key={`${line.at}-${index}`}
//             index={index}
//             text={line.text}
//             activeIndex={activeIndexSV}
//             reduced={reduceMotion}
//             styles={styles}
//             onSeek={handleLinePress}
//             onLineLayout={handleLineLayout}
//           />
//         ))}
//         {source !== 'none' ? (
//           <Text style={styles.source}>
//             Synced by {LYRICS_SOURCE_LABELS[source as LyricsSource]}
//           </Text>
//         ) : null}
//       </ScrollView>

//       {!follow && activeIndex >= 0 ? (
//         <View style={styles.followDock} pointerEvents="box-none">
//           <PressableScale
//             onPress={jumpToActive}
//             style={styles.followPill}
//             accessibilityRole="button"
//             accessibilityLabel="Back to the current line">
//             <SymbolView
//               name={{
//                 ios: 'arrow.down.to.line',
//                 android: 'vertical_align_center',
//                 web: 'vertical_align_center',
//               }}
//               size={16}
//               tintColor={tc.accent}
//             />
//             <Text style={styles.followText}>Back to current line</Text>
//           </PressableScale>
//         </View>
//       ) : null}
//     </View>
//   );
// }

// type LyricLineProps = {
//   index: number;
//   text: string;
//   activeIndex: SharedValue<number>;
//   reduced: boolean;
//   styles: ReturnType<typeof stylesFactory>;
//   onSeek: (index: number) => void;
//   onLineLayout: (index: number, event: LayoutChangeEvent) => void;
// };

// /**
//  * One timed line.
//  *
//  * Memoised and driven by a shared active index: when the clock advances, the
//  * parent re-renders but every line's props stay identical, and each line's
//  * opacity/scale is animated on the UI thread instead of through React.
//  */
// const LyricLine = memo(function LyricLine({
//   index,
//   text,
//   activeIndex,
//   reduced,
//   styles,
//   onSeek,
//   onLineLayout,
// }: LyricLineProps) {
//   const animatedStyle = useAnimatedStyle(() => {
//     const distance = Math.abs(index - activeIndex.get());
//     const isActive = distance === 0;
//     // Bright current line, two soft neighbours, then a quiet backdrop. The
//     // song's own words stay readable without competing with the active row.
//     const targetOpacity = isActive ? 1 : distance === 1 ? 0.52 : distance === 2 ? 0.3 : 0.16;
//     const targetScale = reduced ? 1 : isActive ? 1.02 : distance === 1 ? 0.99 : 0.975;
//     const duration = reduced ? 120 : 320;
//     return {
//       opacity: withTiming(targetOpacity, { duration, easing: EASE_OUT }),
//       transform: [{ scale: withTiming(targetScale, { duration, easing: EASE_OUT }) }],
//     };
//   }, [index, activeIndex, reduced]);

//   return (
//     <Pressable
//       onPress={() => onSeek(index)}
//       onLayout={(event) => onLineLayout(index, event)}
//       style={({ pressed }) => [styles.lineRow, pressed && styles.lineRowPressed]}
//       accessibilityRole="button"
//       accessibilityLabel={text || 'Instrumental break'}
//       accessibilityHint="Jumps playback to this line">
//       <Animated.Text
//         maxFontSizeMultiplier={1.3}
//         style={[styles.line, !text && styles.lineGap, animatedStyle]}>
//         {text || '\u266A'}
//       </Animated.Text>
//     </Pressable>
//   );
// });

// const stylesFactory = (c: ThemeColors) =>
//   StyleSheet.create({
//     screen: {
//       flex: 1,
//       backgroundColor: c.bg,
//     },
//     safeArea: {
//       flex: 1,
//       backgroundColor: 'transparent',
//     },
//     flex: {
//       flex: 1,
//     },
//     backdropShade: {
//       position: 'absolute',
//       top: 0,
//       left: 0,
//       right: 0,
//       bottom: 0,
//       backgroundColor: c.bg,
//       opacity: 0.58,
//     },
//     topFade: {
//       position: 'absolute',
//       top: 0,
//       left: 0,
//       right: 0,
//       height: 180,
//     },
//     bottomFade: {
//       position: 'absolute',
//       bottom: 0,
//       left: 0,
//       right: 0,
//       height: 220,
//     },
//     header: {
//       flexDirection: 'row',
//       alignItems: 'center',
//       gap: spacing.sm,
//       paddingHorizontal: spacing.lg,
//       paddingTop: spacing.xs,
//       paddingBottom: spacing.sm,
//     },
//     headerButton: {
//       width: 36,
//       height: 36,
//       alignItems: 'center',
//       justifyContent: 'center',
//       borderRadius: radius.pill,
//     },
//     headerArt: {
//       width: 40,
//       height: 40,
//       borderRadius: radius.sm,
//       backgroundColor: c.glass,
//     },
//     headerMeta: {
//       flex: 1,
//       minWidth: 0,
//       gap: 1,
//     },
//     headerTitle: {
//       ...type.bodySemiBold,
//       color: c.text,
//     },
//     headerArtist: {
//       ...type.caption,
//       color: c.textSecondary,
//     },
//     offsetPill: {
//       flexDirection: 'row',
//       alignItems: 'center',
//       gap: spacing.xs,
//       minWidth: 36,
//       height: 36,
//       paddingHorizontal: spacing.sm,
//       borderRadius: radius.pill,
//       backgroundColor: c.glass,
//       borderWidth: 1,
//       borderColor: c.hairlineSoft,
//     },
//     offsetPillActive: {
//       backgroundColor: c.accentSoft,
//       borderColor: c.accentBorder,
//     },
//     offsetPillText: {
//       ...type.micro,
//       color: c.accent,
//       fontVariant: ['tabular-nums'],
//     },
//     offsetBar: {
//       flexDirection: 'row',
//       alignItems: 'center',
//       alignSelf: 'flex-start',
//       gap: spacing.xs,
//       marginHorizontal: spacing.lg,
//       marginBottom: spacing.sm,
//       padding: spacing.xs,
//       borderRadius: radius.pill,
//       backgroundColor: c.glassStrong,
//       borderWidth: 1,
//       borderColor: c.hairlineSoft,
//       ...shadow.bubble,
//     },
//     offsetStep: {
//       width: 40,
//       height: 36,
//       alignItems: 'center',
//       justifyContent: 'center',
//       borderRadius: radius.pill,
//     },
//     offsetDisabled: {
//       opacity: opacity.disabled,
//     },
//     offsetValueButton: {
//       minWidth: 58,
//       height: 36,
//       alignItems: 'center',
//       justifyContent: 'center',
//       paddingHorizontal: spacing.xs,
//       borderRadius: radius.pill,
//     },
//     offsetValue: {
//       ...type.timecode,
//       color: c.text,
//       fontVariant: ['tabular-nums'],
//     },
//     offsetResetButton: {
//       height: 36,
//       justifyContent: 'center',
//       paddingHorizontal: spacing.sm,
//       borderRadius: radius.pill,
//     },
//     offsetReset: {
//       ...type.caption,
//       color: c.accent,
//     },
//     offsetHint: {
//       ...type.micro,
//       color: c.textSecondary,
//       paddingHorizontal: spacing.sm,
//     },
//     syncedContent: {
//       paddingHorizontal: spacing.xl,
//       paddingTop: spacing.md,
//       paddingBottom: 180,
//     },
//     lineRow: {
//       paddingVertical: 10,
//       borderRadius: radius.sm,
//     },
//     lineRowPressed: {
//       backgroundColor: c.glassWeak,
//     },
//     line: {
//       ...type.lyric,
//       color: c.text,
//       // Scale grows the line to the right instead of pulling its left edge
//       // off the gutter, which is what keeps the page left-aligned.
//       transformOrigin: 'left center',
//     },
//     lineGap: {
//       color: c.textSecondary,
//       fontSize: 18,
//       letterSpacing: 6,
//     },
//     plainContent: {
//       paddingHorizontal: spacing.xl,
//       paddingTop: spacing.sm,
//       paddingBottom: spacing.xxl,
//     },
//     plainText: {
//       ...type.lyricPlain,
//       color: c.text,
//     },
//     centered: {
//       flex: 1,
//       alignItems: 'center',
//       justifyContent: 'center',
//       gap: spacing.md,
//       paddingHorizontal: spacing.xl,
//     },
//     stateTitle: {
//       ...type.heading,
//       color: c.text,
//       textAlign: 'center',
//     },
//     stateBody: {
//       ...type.bodySm,
//       color: c.textSecondary,
//       textAlign: 'center',
//       maxWidth: 320,
//     },
//     source: {
//       ...type.micro,
//       color: c.textSecondary,
//       alignSelf: 'center',
//       marginTop: spacing.xl,
//     },
//     untimedNote: {
//       flexDirection: 'row',
//       alignItems: 'center',
//       gap: spacing.xs,
//       alignSelf: 'flex-start',
//       paddingHorizontal: spacing.sm,
//       paddingVertical: spacing.xs,
//       marginBottom: spacing.lg,
//       borderRadius: radius.pill,
//       backgroundColor: c.glass,
//       borderWidth: 1,
//       borderColor: c.hairlineSoft,
//     },
//     untimedText: {
//       ...type.micro,
//       color: c.textSecondary,
//       flexShrink: 1,
//     },
//     followDock: {
//       position: 'absolute',
//       left: 0,
//       right: 0,
//       bottom: spacing.xl,
//       alignItems: 'center',
//     },
//     followPill: {
//       flexDirection: 'row',
//       alignItems: 'center',
//       gap: spacing.sm,
//       paddingHorizontal: spacing.lg,
//       paddingVertical: spacing.md,
//       borderRadius: radius.pill,
//       backgroundColor: c.glassStrong,
//       borderWidth: 1,
//       borderColor: c.hairlineSoft,
//       ...shadow.bubble,
//     },
//     followText: {
//       ...type.bodySm,
//       fontFamily: fonts.bodyMedium,
//       color: c.text,
//     },
//   });


// Placeholder kept so expo-router still has a valid default export
// for the /lyrics route. Renders nothing.
export default function LyricsScreen() {
  return null;
}

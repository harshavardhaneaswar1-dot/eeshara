import { router, Stack } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, IconButton } from '@/components/ui';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

export default function JamScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [roomCode, setRoomCode] = useState('');
  const [feedback, setFeedback] = useState('');

  const createPreview = () => {
    setFeedback('UI preview: room creation isn't connected to the server yet.');
  };

  const joinPreview = () => {
    const normalized = roomCode.trim().toUpperCase();
    if (normalized.length !== 6) {
      setFeedback('Enter the 6-character room code shared by your friend.');
      return;
    }
    setFeedback('UI preview: joining a live room will be connected to the server next.');
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false, animation: 'slide_from_right' }} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.topBar}>
            <IconButton
              label="Go back"
              onPress={() => router.back()}
              style={styles.backButton}>
              <SymbolView
                name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                size={19}
                tintColor={tc.text}
              />
            </IconButton>
            <View style={styles.topTitleWrap}>
              <Text style={styles.topTitle}>Eeshara Jam</Text>
              <Text style={styles.topSubtitle}>Listen together</Text>
            </View>
            <View style={styles.livePill}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>PREVIEW</Text>
            </View>
          </View>

          <View style={styles.hero}>
            <View style={styles.heroGlow} />
            <View style={styles.orbitOuter} />
            <View style={styles.orbitInner} />
            <View style={styles.heroIcon}>
              <SymbolView
                name={{ ios: 'person.2.wave.2.fill', android: 'groups', web: 'groups' }}
                size={34}
                tintColor={tc.accent}
              />
            </View>
            <Text style={styles.heroEyebrow}>GOOD MUSIC IS BETTER TOGETHER</Text>
            <Text style={styles.heroTitle}>Your songs.{ '\n' }Your people.</Text>
            <Text style={styles.heroDescription}>
              Start a shared listening room and enjoy the same moment, even from different places.
            </Text>
            <View style={styles.featureRow}>
              <View style={styles.featureItem}>
                <SymbolView name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }} size={15} tintColor={tc.accent} />
                <Text style={styles.featureText}>Synced playback</Text>
              </View>
              <View style={styles.featureItem}>
                <SymbolView name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }} size={15} tintColor={tc.accent} />
                <Text style={styles.featureText}>Shared queue</Text>
              </View>
            </View>
          </View>

          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>Start listening together</Text>
            <Text style={styles.sectionHint}>Choose how you want to join</Text>
          </View>

          <View style={styles.createCard}>
            <View style={styles.cardIconPrimary}>
              <SymbolView
                name={{ ios: 'plus', android: 'add', web: 'add' }}
                size={23}
                tintColor={tc.onAccent}
              />
            </View>
            <View style={styles.cardCopy}>
              <Text style={styles.cardTitle}>Create a Jam</Text>
              <Text style={styles.cardDescription}>Host a room and invite your friends with a code.</Text>
            </View>
            <Button
              label="Create"
              size="md"
              onPress={createPreview}
              style={styles.createButton}
            />
          </View>

          <View style={styles.joinCard}>
            <View style={styles.joinHeading}>
              <View style={styles.cardIconSecondary}>
                <SymbolView
                  name={{ ios: 'rectangle.and.person.and.arrow.right', android: 'login', web: 'login' }}
                  size={20}
                  tintColor={tc.accent}
                />
              </View>
              <View style={styles.cardCopy}>
                <Text style={styles.cardTitle}>Join a Jam</Text>
                <Text style={styles.cardDescription}>Have a room code? Enter it below.</Text>
              </View>
            </View>
            <Text style={styles.inputLabel}>ROOM CODE</Text>
            <TextInput
              value={roomCode}
              onChangeText={(value) => {
                setRoomCode(value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase());
                setFeedback('');
              }}
              placeholder="E.G.  A7K2PQ"
              placeholderTextColor={tc.textSecondary}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={6}
              returnKeyType="go"
              onSubmitEditing={joinPreview}
              style={styles.codeInput}
              accessibilityLabel="Six-character Jam room code"
            />
            <Button
              label="Join room"
              variant="secondary"
              fullWidth
              onPress={joinPreview}
              disabled={roomCode.length === 0}
            />
          </View>

          {feedback ? (
            <View style={styles.feedback}>
              <SymbolView
                name={{ ios: 'info.circle.fill', android: 'info', web: 'info' }}
                size={17}
                tintColor={tc.accent}
              />
              <Text style={styles.feedbackText}>{feedback}</Text>
            </View>
          ) : null}

          <View style={styles.bottomNote}>
            <SymbolView
              name={{ ios: 'lock.shield', android: 'shield', web: 'shield' }}
              size={16}
              tintColor={tc.textSecondary}
            />
            <Text style={styles.bottomNoteText}>
              Everyone streams music on their own device. Eeshara only syncs the listening session.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: c.bg },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  topBar: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  backButton: {
    width: control.touch,
    height: control.touch,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  topTitleWrap: { flex: 1, gap: 1 },
  topTitle: { ...type.title, color: c.text },
  topSubtitle: { ...type.caption, color: c.textSecondary },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: c.successSoft,
    borderWidth: 1,
    borderColor: c.successBorder,
  },
  liveDot: { width: 6, height: 6, borderRadius: radius.full, backgroundColor: c.success },
  liveText: { ...type.label, color: c.success, letterSpacing: 1 },
  hero: {
    minHeight: 300,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.accentBorder,
    gap: spacing.md,
  },
  heroGlow: {
    position: 'absolute',
    width: 250,
    height: 250,
    borderRadius: 125,
    top: -120,
    right: -70,
    backgroundColor: c.ambientViolet,
    opacity: 0.75,
  },
  orbitOuter: {
    position: 'absolute',
    width: 205,
    height: 205,
    borderRadius: 103,
    borderWidth: 1,
    borderColor: c.accentLine,
    top: 18,
    right: -68,
  },
  orbitInner: {
    position: 'absolute',
    width: 145,
    height: 145,
    borderRadius: 73,
    borderWidth: 1,
    borderColor: c.accentLine,
    top: 48,
    right: -38,
  },
  heroIcon: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.xl,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
    marginBottom: spacing.xs,
  },
  heroEyebrow: {
    ...type.label,
    color: c.accent,
    textAlign: 'center',
    letterSpacing: 1.5,
  },
  heroTitle: {
    ...type.displayLg,
    color: c.text,
    fontSize: 31,
    lineHeight: 37,
    textAlign: 'center',
  },
  heroDescription: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 310,
    lineHeight: 21,
  },
  featureRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.lg,
    marginTop: spacing.xs,
  },
  featureItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  featureText: { ...type.caption, color: c.text },
  sectionHeading: { gap: spacing.xs },
  sectionTitle: { ...type.sectionTitle, color: c.text },
  sectionHint: { ...type.bodySm, color: c.textSecondary },
  createCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  cardIconPrimary: {
    width: 46,
    height: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  cardCopy: { flex: 1, gap: spacing.xs },
  cardTitle: { ...type.body, color: c.text, fontFamily: type.title.fontFamily },
  cardDescription: { ...type.caption, color: c.textSecondary, lineHeight: 18 },
  createButton: { paddingHorizontal: spacing.md },
  joinCard: {
    padding: spacing.lg,
    gap: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  joinHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  cardIconSecondary: {
    width: 46,
    height: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  inputLabel: { ...type.label, color: c.textSecondary, letterSpacing: 1 },
  codeInput: {
    minHeight: 54,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface3,
    paddingHorizontal: spacing.lg,
    color: c.text,
    fontFamily: type.body.fontFamily,
    fontSize: 17,
    letterSpacing: 3,
  },
  feedback: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  feedbackText: { ...type.bodySm, color: c.text, flex: 1 },
  bottomNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  bottomNoteText: { ...type.caption, color: c.textSecondary, flex: 1, lineHeight: 18 },
});

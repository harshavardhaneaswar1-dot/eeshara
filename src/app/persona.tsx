import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  ScrollView,
  Alert,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';

import { PressableScale } from '@/components/pressable-scale';
import { colors, spacing, radius, type } from '@/constants/tokens';
import { loadPersona, savePersona, Persona } from '@/state/persona';

export default function PersonaPage() {
  const [persona, setPersona] = useState<Persona>({ name: '', description: '' });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function init() {
      const data = await loadPersona();
      setPersona(data);
      setLoading(false);
    }
    init();
  }, []);

  const handleSave = async () => {
    try {
      await savePersona(persona);
      Alert.alert('Saved', 'Persona updated successfully');
    } catch {
      Alert.alert('Error', 'Failed to save persona');
    }
  };

  if (loading) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <View style={styles.centered}>
          <Text style={[type.body, { color: colors.textSecondary }]}>Loading...</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <PressableScale
            onPress={() => router.back()}
            hitSlop={10}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Go back">
            <SymbolView
              name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
              size={22}
              tintColor={colors.text}
            />
          </PressableScale>
          <Text style={styles.title}>AI Persona</Text>
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.field}>
            <Text style={styles.label}>Assistant Name</Text>
            <TextInput
              style={styles.input}
              value={persona.name}
              onChangeText={(text) => setPersona({ ...persona, name: text })}
              placeholder="e.g. Music Maestro"
              placeholderTextColor={colors.textSecondary}
              maxLength={50}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Personality Description</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={persona.description}
              onChangeText={(text) => setPersona({ ...persona, description: text })}
              placeholder="Describe how the AI should behave..."
              placeholderTextColor={colors.textSecondary}
              multiline
              numberOfLines={6}
              textAlignVertical="top"
              maxLength={2000}
            />
          </View>

          <PressableScale
            onPress={handleSave}
            style={styles.saveButton}>
            <Text style={styles.saveButtonText}>Save Persona</Text>
          </PressableScale>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  safe: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...type.display,
    color: colors.text,
  },
  content: {
    padding: spacing.xl,
    gap: spacing.xl,
  },
  field: {
    gap: spacing.sm,
  },
  label: {
    ...type.label,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.text,
    ...type.body,
  },
  textArea: {
    minHeight: 120,
  },
  saveButton: {
    backgroundColor: colors.accent,
    padding: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  saveButtonText: {
    ...type.heading,
    color: colors.accentInk,
    fontSize: 16,
  },
});

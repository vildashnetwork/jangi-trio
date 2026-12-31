import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Markdown from 'react-native-markdown-display';
import {
  RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync,
  useAudioRecorder, useAudioRecorderState,
} from 'expo-audio';
import { api } from '../src/api';
import { useAppTheme } from '../src/theme';

// Minimum read time (in minutes) required to enable step-by-step reading
const STEP_READING_THRESHOLD_MINUTES = 10;

function getReadTimeMinutes(text) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}

function readingSteps(text) {
  return text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean).flatMap((paragraph) => {
    const sentences = paragraph.match(/[^.!?]+(?:[.!?]+|$)/g) || [paragraph];
    const steps = [];
    let current = '';
    for (const sentence of sentences) {
      if (current && current.length + sentence.length > 650) {
        steps.push(current.trim());
        current = '';
      }
      current += sentence;
    }
    if (current.trim()) steps.push(current.trim());
    return steps;
  });
}

function formatReadTime(text) {
  const minutes = getReadTimeMinutes(text);
  if (minutes < 60) return `${minutes} min read`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min read` : `${hours} hr read`;
}

function formatDuration(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function ActionButton({ label, icon, onPress, colors, disabled, busy, secondary, compact }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [
        styles.actionButton,
        compact && styles.actionButtonCompact,
        { backgroundColor: secondary ? colors.surface : colors.accent, borderColor: colors.border },
        pressed && styles.buttonPressed,
        (disabled || busy) && styles.buttonDisabled,
      ]}
    >
      {busy
        ? <ActivityIndicator size="small" color={secondary ? colors.accent : colors.background} />
        : <Ionicons name={icon} size={compact ? 16 : 19} color={secondary ? colors.accent : colors.background} />}
      <Text style={[styles.actionText, compact && styles.actionTextCompact, { color: secondary ? colors.accent : colors.background }]}>{label}</Text>
    </Pressable>
  );
}

export default function Minutes() {
  const { colors } = useAppTheme();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const scrollRef = useRef(null);
  const [records, setRecords] = useState([]);
  const [loadingRecords, setLoadingRecords] = useState(true);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [rawTranscript, setRawTranscript] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [recordingUri, setRecordingUri] = useState(null);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [previewVisible, setPreviewVisible] = useState(false);

  const markdownStyles = useMemo(() => ({
    body: { color: colors.text, fontSize: 15, lineHeight: 24 },
    paragraph: { color: colors.text, marginTop: 0, marginBottom: 10, lineHeight: 24 },
    heading1: { color: colors.text, fontSize: 23, fontWeight: '900', marginTop: 8, marginBottom: 6 },
    heading2: { color: colors.text, fontSize: 20, fontWeight: '900', marginTop: 7, marginBottom: 5 },
    heading3: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 6, marginBottom: 4 },
    strong: { fontWeight: '900' },
    em: { fontStyle: 'italic' },
    bullet_list: { marginTop: 3, marginBottom: 9 },
    ordered_list: { marginTop: 3, marginBottom: 9 },
    list_item: { flexDirection: 'row', marginVertical: 3 },
    bullet_list_icon: { color: colors.accent },
    bullet_list_content: { flex: 1 },
    ordered_list_icon: { color: colors.accent },
    ordered_list_content: { flex: 1 },
    blockquote: { borderLeftColor: colors.accent, borderLeftWidth: 3, paddingLeft: 10, opacity: 0.9 },
    code_inline: { color: colors.accent, backgroundColor: colors.background },
    fence: { color: colors.text, backgroundColor: colors.background, padding: 10, borderRadius: 8 },
    link: { color: colors.accent },
    hr: { backgroundColor: colors.border },
  }), [colors]);

  useEffect(() => {
    let active = true;
    api('/minutes')
      .then((result) => { if (active) setRecords(result); })
      .catch((loadError) => { if (active) setError(loadError.message); })
      .finally(() => { if (active) setLoadingRecords(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (recorder.isRecording) recorder.stop().catch((stopError) => console.error('Unable to stop minutes recording:', stopError));
  }, [recorder]);

  // Determine whether step-by-step reading is enabled for the selected record
  const selectedReadMinutes = useMemo(
    () => (selectedRecord ? getReadTimeMinutes(selectedRecord.content) : 0),
    [selectedRecord],
  );
  const stepReadingEnabled = selectedReadMinutes >= STEP_READING_THRESHOLD_MINUTES;

  // Only compute reading steps when step-by-step mode is enabled
  const steps = useMemo(
    () => (selectedRecord && stepReadingEnabled ? readingSteps(selectedRecord.content) : []),
    [selectedRecord, stepReadingEnabled],
  );
  const currentStep = Math.min(stepIndex, Math.max(steps.length - 1, 0));

  const startNew = () => {
    setSelectedRecord(null);
    setEditingId(null);
    setTitle('');
    setContent('');
    setRawTranscript('');
    setRecordingUri(null);
    setStepIndex(0);
    setPreviewVisible(false);
    setError('');
  };

  const startRecording = async () => {
    setError('');
    setRecordingUri(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error('Microphone permission is required to dictate minutes.');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (recordError) {
      setError(recordError.message || 'The recording could not be started.');
    }
  };

  const stopRecording = async () => {
    setError('');
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error('The recording file could not be found.');
      setRecordingUri(uri);
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch (recordError) {
      setError(recordError.message || 'The recording could not be stopped.');
    }
  };

  const transcribeRecording = async () => {
    if (!recordingUri) {
      setError('Record a dictation before requesting transcription.');
      return;
    }
    setError('');
    setBusyAction('transcribe');
    try {
      const formData = new FormData();
      if (Platform.OS === 'web') {
        const audioResponse = await fetch(recordingUri);
        if (!audioResponse.ok) throw new Error('The recorded audio could not be loaded.');
        const audioBlob = await audioResponse.blob();
        formData.append('audio', audioBlob, 'minutes-dictation.webm');
      } else {
        formData.append('audio', {
          uri: recordingUri,
          name: 'minutes-dictation.m4a',
          type: 'audio/mp4',
        });
      }
      const result = await api('/minutes/transcribe', { method: 'POST', body: formData });
      setRawTranscript(result.transcript);
      setContent(result.refinedText);
      setSelectedRecord(null);
      setEditingId(null);
      setTitle((current) => current.trim() || `Meeting minutes · ${new Date().toLocaleDateString()}`);
      setRecordingUri(null);
      setPreviewVisible(false);
      setError('');
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    } catch (transcriptionError) {
      setError(transcriptionError.message || 'Transcription and refinement failed.');
    } finally {
      setBusyAction('');
    }
  };

  const refineDraft = async () => {
    if (!content.trim()) {
      setError('Add minutes text before asking Groq to polish it.');
      return;
    }
    setError('');
    setBusyAction('refine');
    try {
      const result = await api('/minutes/refine', {
        method: 'POST',
        body: JSON.stringify({ text: content }),
      });
      setContent(result.text);
    } catch (refineError) {
      setError(refineError.message || 'Groq could not refine these minutes.');
    } finally {
      setBusyAction('');
    }
  };

  const saveMinutes = async () => {
    if (title.trim().length < 2 || !content.trim()) {
      setError('Enter a meeting title and minutes before saving.');
      return;
    }
    setError('');
    setBusyAction('save');
    try {
      const payload = {
        title: title.trim(),
        content: content.trim(),
        ...(rawTranscript ? { rawTranscript } : {}),
      };
      const saved = editingId
        ? await api(`/minutes/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: payload.title, content: payload.content }),
        })
        : await api('/minutes', { method: 'POST', body: JSON.stringify(payload) });
      setRecords((current) => [saved, ...current.filter((record) => record._id !== saved._id)]);
      setSelectedRecord(saved);
      setStepIndex(0);
      setError('');
    } catch (saveError) {
      setError(saveError.message || 'Minutes could not be saved.');
    } finally {
      setBusyAction('');
    }
  };

  const openRecord = (record) => {
    setSelectedRecord(record);
    setStepIndex(0);
    setError('');
  };

  const editRecord = (record) => {
    setSelectedRecord(null);
    setEditingId(record._id);
    setTitle(record.title);
    setContent(record.content);
    setRawTranscript(record.rawTranscript || '');
    setRecordingUri(null);
    setPreviewVisible(false);
    setError('');
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const createSummary = async () => {
    if (!selectedRecord) return;
    if (selectedRecord.summary) return;
    setError('');
    setBusyAction('summary');
    try {
      const result = await api(`/minutes/${selectedRecord._id}/summary`, { method: 'POST' });
      const updated = { ...selectedRecord, summary: result.summary };
      setSelectedRecord(updated);
      setRecords((current) => current.map((record) => record._id === updated._id ? updated : record));
    } catch (summaryError) {
      setError(summaryError.message || 'Groq could not summarize these minutes.');
    } finally {
      setBusyAction('');
    }
  };

  const isDark = colors.background === '#0D0610';

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* ── HERO ── */}
        <LinearGradient
          colors={isDark ? ['#1D0B1D', '#321126', '#4A1238'] : ['#321126', '#651D32', '#7C2D48']}
          style={styles.hero}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          <View style={styles.heroOrb} />
          <View style={styles.heroOrb2} />
          <View style={styles.heroTopline}>
            <Pressable
              onPress={() => router.replace('/(tabs)/home')}
              accessibilityRole="button"
              accessibilityLabel="Back to Home"
              style={styles.heroBackBtn}
            >
              <Ionicons name="arrow-back" size={20} color="#FFF4EA" />
            </Pressable>
            <Text style={styles.heroEyebrow}>SHARED MEETING RECORDS</Text>
            <View style={styles.heroBadge}>
              <Ionicons name="sparkles" size={14} color="#E9B44C" />
            </View>
          </View>
          <Text style={styles.heroTitle}>Meeting minutes</Text>
          <Text style={styles.heroSubtitle}>
            Keep each meeting in its own record. Collaborate on clear decisions.
          </Text>
          <View style={styles.heroStats}>
            <View style={styles.heroStatCard}>
              <Text style={styles.heroStatValue}>{records.length}</Text>
              <Text style={styles.heroStatLabel}>saved meetings</Text>
            </View>
            <View style={styles.heroStatCard}>
              <Ionicons name="people-outline" size={16} color="#E9B44C" />
              <Text style={styles.heroStatLabel}>Shared with members</Text>
            </View>
          </View>
        </LinearGradient>

        {selectedRecord ? (
          /* ── READER VIEW ── */
          <View style={styles.section}>
            <View style={[styles.readerCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.readerHeader}>
                <Pressable
                  onPress={startNew}
                  accessibilityRole="button"
                  accessibilityLabel="Back to minutes"
                  style={[styles.iconCircle, { backgroundColor: `${colors.accent}14` }]}
                >
                  <Ionicons name="arrow-back" size={18} color={colors.accent} />
                </Pressable>
                <View style={[styles.kickerIcon, { backgroundColor: `${colors.accent}18` }]}>
                  <Ionicons name="book-outline" size={19} color={colors.accent} />
                </View>
                <View style={styles.readerTitleWrap}>
                  <Text style={[styles.kicker, { color: colors.accent }]}>MEETING MINUTES</Text>
                  <Text style={[styles.sectionTitle, { color: colors.text }]} numberOfLines={2}>
                    {selectedRecord.title}
                  </Text>
                </View>
              </View>
              <View style={styles.readMeta}>
                <View style={styles.readMetaItem}>
                  <Ionicons name="time-outline" size={13} color={colors.muted} />
                  <Text style={[styles.metaText, { color: colors.muted }]}>
                    {formatReadTime(selectedRecord.content)}
                  </Text>
                </View>
                <View style={styles.readMetaItem}>
                  <Ionicons name="calendar-outline" size={13} color={colors.muted} />
                  <Text style={[styles.metaText, { color: colors.muted }]}>
                    {new Date(selectedRecord.updatedAt).toLocaleDateString()}
                  </Text>
                </View>
              </View>

              {stepReadingEnabled && steps.length > 0 ? (
                <>
                  <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${((currentStep + 1) / steps.length) * 100}%`,
                          backgroundColor: colors.accent,
                        },
                      ]}
                    />
                  </View>
                  <View style={styles.stepHeader}>
                    <Text style={[styles.stepCount, { color: colors.muted }]}>
                      STEP {currentStep + 1} OF {steps.length}
                    </Text>
                    <Text style={[styles.stepPercent, { color: colors.accent }]}>
                      {Math.round(((currentStep + 1) / steps.length) * 100)}%
                    </Text>
                  </View>
                  <View style={styles.stepText}>
                    <Markdown style={markdownStyles}>{steps[currentStep]}</Markdown>
                  </View>
                  <View style={styles.readerControls}>
                    <ActionButton
                      label="Previous"
                      icon="arrow-back"
                      colors={colors}
                      secondary
                      disabled={currentStep === 0}
                      onPress={() => setStepIndex((current) => Math.max(0, current - 1))}
                    />
                    <ActionButton
                      label={currentStep === steps.length - 1 ? 'Done' : 'Next step'}
                      icon={currentStep === steps.length - 1 ? 'checkmark' : 'arrow-forward'}
                      colors={colors}
                      onPress={() => {
                        if (currentStep === steps.length - 1) startNew();
                        else setStepIndex((current) => Math.min(steps.length - 1, current + 1));
                      }}
                    />
                  </View>
                </>
              ) : (
                /* Full document view when step-by-step reading is not enabled */
                <>
                  <View style={styles.fullDocumentNote}>
                    <Ionicons name="information-circle-outline" size={15} color={colors.muted} />
                    <Text style={[styles.fullDocumentNoteText, { color: colors.muted }]}>
                      {stepReadingEnabled
                        ? 'This document has no readable steps.'
                        : `Step-by-step reading is available for documents of ${STEP_READING_THRESHOLD_MINUTES} minutes or longer.`}
                    </Text>
                  </View>
                  <View style={styles.stepText}>
                    <Markdown style={markdownStyles}>{selectedRecord.content}</Markdown>
                  </View>
                </>
              )}

              <View style={[styles.readerActions, { borderTopColor: colors.border }]}>
                <ActionButton
                  label={selectedRecord.summary ? 'Summary ready' : 'Make a summary'}
                  icon={selectedRecord.summary ? 'checkmark-circle-outline' : 'sparkles'}
                  colors={colors}
                  secondary
                  busy={busyAction === 'summary'}
                  disabled={Boolean(selectedRecord.summary)}
                  onPress={createSummary}
                />
                <ActionButton
                  label="Edit"
                  icon="create-outline"
                  colors={colors}
                  secondary
                  onPress={() => editRecord(selectedRecord)}
                />
              </View>
              {selectedRecord.summary ? (
                <View style={[styles.summaryBox, { backgroundColor: `${colors.accent}12`, borderColor: `${colors.accent}38` }]}>
                  <View style={styles.summaryHeader}>
                    <Ionicons name="sparkles" size={14} color={colors.accent} />
                    <Text style={[styles.summaryTitle, { color: colors.accent }]}>QUICK SUMMARY</Text>
                  </View>
                  <Markdown style={markdownStyles}>{selectedRecord.summary}</Markdown>
                </View>
              ) : null}
            </View>
          </View>
        ) : (
          /* ── EDITOR VIEW ── */
          <>
            <View style={styles.section}>
              <View style={styles.sectionHeading}>
                <View>
                  <Text style={[styles.kicker, { color: colors.accent }]}>
                    {editingId ? 'EDIT SHARED MINUTES' : 'NEW MEETING'}
                  </Text>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    {editingId ? 'Update meeting record' : 'Create a separate record'}
                  </Text>
                </View>
                {editingId ? (
                  <Pressable
                    onPress={startNew}
                    accessibilityRole="button"
                    accessibilityLabel="Create new minutes"
                    style={[styles.iconCircle, { backgroundColor: `${colors.accent}14` }]}
                  >
                    <Ionicons name="add-circle-outline" size={24} color={colors.accent} />
                  </Pressable>
                ) : null}
              </View>

              <View style={[styles.editorCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                {/* Title */}
                <View style={styles.fieldGroup}>
                  <Text style={[styles.inputLabel, { color: colors.muted }]}>MEETING TITLE</Text>
                  <TextInput
                    value={title}
                    onChangeText={setTitle}
                    placeholder="e.g. Monthly Jangi meeting"
                    placeholderTextColor={colors.muted}
                    accessibilityLabel="Meeting title"
                    style={[styles.titleInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                    maxLength={160}
                  />
                </View>

                {/* Voice panel */}
                <View style={[styles.voicePanel, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <View style={styles.voiceHeader}>
                    <View style={[styles.micBadge, { backgroundColor: recorderState.isRecording ? '#B52E47' : colors.accent }]}>
                      <Ionicons name={recorderState.isRecording ? 'radio' : 'mic'} size={21} color="#FFFFFF" />
                    </View>
                    <View style={styles.voiceCopy}>
                      <Text style={[styles.voiceTitle, { color: colors.text }]}>
                        {recorderState.isRecording ? 'Listening to your dictation' : 'Speak your minutes'}
                      </Text>
                      <Text style={[styles.voiceHint, { color: colors.muted }]}>
                        {recorderState.isRecording
                          ? formatDuration(recorderState.durationMillis)
                          : 'Record a voice note, then transcribe and polish it with Groq.'}
                      </Text>
                    </View>
                    {recorderState.isRecording ? (
                      <Pressable
                        onPress={stopRecording}
                        accessibilityRole="button"
                        accessibilityLabel="Stop recording"
                        style={styles.stopButton}
                      >
                        <Ionicons name="stop" size={19} color="#FFFFFF" />
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={startRecording}
                        accessibilityRole="button"
                        accessibilityLabel="Start dictation recording"
                        style={[styles.recordButton, { borderColor: colors.border, backgroundColor: `${colors.accent}14` }]}
                      >
                        <Ionicons name="mic" size={19} color={colors.accent} />
                      </Pressable>
                    )}
                  </View>
                  {recordingUri && !recorderState.isRecording ? (
                    <ActionButton
                      label="Transcribe & polish"
                      icon="sparkles"
                      colors={colors}
                      busy={busyAction === 'transcribe'}
                      disabled={busyAction !== ''}
                      onPress={transcribeRecording}
                    />
                  ) : null}
                  <View style={styles.privacyRow}>
                    <Ionicons name="shield-checkmark-outline" size={13} color={colors.muted} />
                    <Text style={[styles.privacyNote, { color: colors.muted }]}>
                      Audio is sent securely to Groq for transcription and is not saved with your minutes.
                    </Text>
                  </View>
                </View>

                {/* Content heading */}
                <View style={styles.contentHeading}>
                  <Text style={[styles.inputLabel, { color: colors.muted }]}>MINUTES · MARKDOWN</Text>
                  {content.trim() ? (
                    <View style={styles.readMetaItem}>
                      <Ionicons name="time-outline" size={12} color={colors.muted} />
                      <Text style={[styles.metaText, { color: colors.muted }]}>{formatReadTime(content)}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.markdownHint, { color: colors.muted }]}>
                  Format with # headings, **bold**, - bullets, or numbered lists.
                </Text>
                <Pressable
                  onPress={() => setPreviewVisible((visible) => !visible)}
                  accessibilityRole="button"
                  accessibilityLabel={previewVisible ? 'Edit Markdown source' : 'Preview formatted minutes'}
                  style={[styles.previewToggle, { borderColor: colors.border, backgroundColor: colors.background }]}
                >
                  <Ionicons name={previewVisible ? 'create-outline' : 'eye-outline'} size={17} color={colors.accent} />
                  <Text style={[styles.previewToggleText, { color: colors.accent }]}>
                    {previewVisible ? 'Edit Markdown' : 'Preview formatting'}
                  </Text>
                </Pressable>
                {previewVisible ? (
                  <View style={[styles.markdownPreview, { borderColor: colors.border, backgroundColor: colors.background }]}>
                    {content.trim()
                      ? <Markdown style={markdownStyles}>{content}</Markdown>
                      : <Text style={[styles.metaText, { color: colors.muted }]}>
                          Your formatted minutes preview will appear here.
                        </Text>}
                  </View>
                ) : (
                  <TextInput
                    value={content}
                    onChangeText={setContent}
                    placeholder={'## Discussion\n- Add topics discussed\n\n## Decisions\n- Add decisions made\n\n## Action items\n- [ ] Owner — task'}
                    placeholderTextColor={colors.muted}
                    accessibilityLabel="Meeting minutes in Markdown"
                    multiline
                    textAlignVertical="top"
                    maxLength={100000}
                    style={[styles.minutesInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                  />
                )}

                {/* Actions */}
                <View style={styles.editorActions}>
                  <ActionButton
                    label="Polish with Groq"
                    icon="sparkles"
                    colors={colors}
                    secondary
                    busy={busyAction === 'refine'}
                    disabled={busyAction !== '' || !content.trim()}
                    onPress={refineDraft}
                  />
                  <ActionButton
                    label={editingId ? 'Save changes' : 'Save minutes'}
                    icon="save-outline"
                    colors={colors}
                    busy={busyAction === 'save'}
                    disabled={busyAction !== ''}
                    onPress={saveMinutes}
                  />
                </View>

                {(busyAction === 'transcribe' || busyAction === 'refine') ? (
                  <View style={[styles.processingBanner, { backgroundColor: `${colors.accent}14`, borderColor: `${colors.accent}30` }]}>
                    <ActivityIndicator size="small" color={colors.accent} />
                    <Text style={[styles.processingNote, { color: colors.accent }]}>
                      {busyAction === 'transcribe'
                        ? 'Groq is transcribing and refining your dictation…'
                        : 'Groq is polishing the draft…'}
                    </Text>
                  </View>
                ) : null}

                {error ? (
                  <View style={[styles.errorBanner, { backgroundColor: `${colors.danger}12`, borderColor: `${colors.danger}30` }]}>
                    <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
                    <Text style={[styles.errorText, { color: colors.danger }]} accessibilityLiveRegion="polite">
                      {error}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            {/* Archive */}
            <View style={styles.section}>
              <View style={styles.sectionHeading}>
                <View>
                  <Text style={[styles.kicker, { color: colors.accent }]}>SHARED ARCHIVE</Text>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>All meeting minutes</Text>
                </View>
                {loadingRecords ? <ActivityIndicator color={colors.accent} /> : null}
              </View>
              {!loadingRecords && records.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={[styles.emptyIcon, { backgroundColor: `${colors.accent}14` }]}>
                    <Ionicons name="documents-outline" size={24} color={colors.accent} />
                  </View>
                  <Text style={[styles.emptyText, { color: colors.muted }]}>
                    Each meeting you save will have its own shared record.
                  </Text>
                </View>
              ) : records.map((record) => (
                <Pressable
                  key={record._id}
                  onPress={() => openRecord(record)}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.recordCard,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <View style={[styles.recordIcon, { backgroundColor: `${colors.accent}18` }]}>
                    <Ionicons name="document-text-outline" size={20} color={colors.accent} />
                  </View>
                  <View style={styles.recordCopy}>
                    <Text style={[styles.recordTitle, { color: colors.text }]} numberOfLines={1}>
                      {record.title}
                    </Text>
                    <View style={styles.recordMetaRow}>
                      <Text style={[styles.metaText, { color: colors.muted }]}>
                        {formatReadTime(record.content)}
                      </Text>
                      <View style={[styles.metaDot, { backgroundColor: colors.muted }]} />
                      <Text style={[styles.metaText, { color: colors.muted }]}>
                        {new Date(record.updatedAt).toLocaleDateString()}
                      </Text>
                      {record.summary ? (
                        <>
                          <View style={[styles.metaDot, { backgroundColor: colors.muted }]} />
                          <Ionicons name="sparkles" size={11} color={colors.accent} />
                        </>
                      ) : null}
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
            </View>
          </>
        )}
        {selectedRecord && error ? (
          <View style={[styles.errorBanner, styles.readError, { backgroundColor: `${colors.danger}12`, borderColor: `${colors.danger}30` }]}>
            <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
            <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 48 },

  /* Hero */
  hero: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 28,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
    overflow: 'hidden',
    position: 'relative',
  },
  heroOrb: {
    position: 'absolute',
    top: -60,
    right: -50,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(233,180,76,0.10)',
  },
  heroOrb2: {
    position: 'absolute',
    bottom: -80,
    left: -40,
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(255,244,234,0.06)',
  },
  heroTopline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
  },
  heroBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroEyebrow: {
    color: '#E9B44C',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  heroBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(233,180,76,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    color: '#FFF4EA',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  heroSubtitle: {
    color: '#E1C9D0',
    fontSize: 14,
    lineHeight: 21,
    marginTop: 7,
    maxWidth: '90%',
  },
  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 22,
  },
  heroStatCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255,255,255,0.10)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
  },
  heroStatValue: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  heroStatLabel: {
    color: '#E1C9D0',
    fontSize: 12,
    fontWeight: '700',
  },

  /* Sections */
  section: { paddingHorizontal: 18, marginTop: 26 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  kicker: { fontSize: 10, fontWeight: '900', letterSpacing: 1.35 },
  sectionTitle: { fontSize: 20, fontWeight: '900', marginTop: 4 },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Editor */
  editorCard: {
    borderWidth: 1,
    borderRadius: 24,
    padding: 16,
    gap: 14,
  },
  fieldGroup: { gap: 8 },
  inputLabel: { fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  titleInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    fontWeight: '600',
  },

  /* Voice */
  voicePanel: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 14,
    gap: 12,
  },
  voiceHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  micBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceCopy: { flex: 1, gap: 3 },
  voiceTitle: { fontSize: 14, fontWeight: '800' },
  voiceHint: { fontSize: 12, lineHeight: 17 },
  recordButton: {
    width: 42,
    height: 42,
    borderWidth: 1,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#B52E47',
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  privacyNote: { fontSize: 11, lineHeight: 16, flex: 1 },

  /* Content */
  contentHeading: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  minutesInput: {
    minHeight: 190,
    maxHeight: 420,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    fontSize: 15,
    lineHeight: 23,
  },
  markdownHint: { fontSize: 11, lineHeight: 16 },
  previewToggle: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 12,
  },
  previewToggleText: { fontSize: 12, fontWeight: '800' },
  markdownPreview: {
    minHeight: 190,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  editorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },

  /* Action buttons */
  actionButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    borderRadius: 13,
    borderWidth: 1,
  },
  actionButtonCompact: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  actionText: { fontSize: 12, fontWeight: '800' },
  actionTextCompact: { fontSize: 11 },
  buttonPressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  buttonDisabled: { opacity: 0.52 },

  /* Processing / error */
  processingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  processingNote: { fontSize: 12, fontWeight: '700', flex: 1 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: { fontSize: 13, lineHeight: 19, flex: 1 },

  /* Archive */
  emptyCard: {
    minHeight: 84,
    borderWidth: 1,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: { fontSize: 13, flex: 1, lineHeight: 19 },
  recordCard: {
    minHeight: 78,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 10,
  },
  recordIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordCopy: { flex: 1, gap: 6 },
  recordTitle: { fontSize: 14, fontWeight: '800' },
  recordMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { fontSize: 11 },
  metaDot: { width: 3, height: 3, borderRadius: 2, opacity: 0.6 },

  /* Reader */
  readerCard: {
    padding: 18,
    borderRadius: 24,
    borderWidth: 1,
    gap: 14,
  },
  readerHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  kickerIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readerTitleWrap: { flex: 1 },
  readMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  readMetaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
  stepHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stepCount: { fontSize: 10, fontWeight: '900', letterSpacing: 1.1 },
  stepPercent: { fontSize: 11, fontWeight: '900' },
  stepText: { minHeight: 140 },
  fullDocumentNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    paddingVertical: 4,
  },
  fullDocumentNoteText: {
    fontSize: 11,
    lineHeight: 16,
    flex: 1,
  },
  readerControls: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  readerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  summaryBox: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 15,
    gap: 7,
  },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  summaryTitle: { fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  readError: { marginHorizontal: 18, marginBottom: 20 },
});
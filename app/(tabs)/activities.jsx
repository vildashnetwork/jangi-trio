import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { api } from '../../src/api';
import { Card, ScreenState } from '../../src/components';
import { palette } from '../../src/theme';

export default function Activities() {
  const [meetings, setMeetings] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [meetingData, announcementData] = await Promise.all([api('/meetings'), api('/announcements')]);
      setMeetings(meetingData); setAnnouncements(announcementData);
    } catch (err) { setError(err.message); } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <Text style={styles.title}>Activities</Text>
        <Text style={styles.section}>Announcements</Text>
        {announcements.length ? announcements.map((item) => (
          <Card key={item._id}><Text style={styles.itemTitle}>{item.title}</Text><Text style={styles.text}>{item.body}</Text></Card>
        )) : <Text style={styles.text}>No announcements</Text>}
        <Text style={styles.section}>Meetings</Text>
        {meetings.length ? meetings.map((item) => (
          <Card key={item._id}>
            <Text style={styles.itemTitle}>{item.title}</Text>
            <Text style={styles.text}>{new Date(item.scheduledAt).toLocaleString()}</Text>
            {item.location ? <Text style={styles.text}>{item.location}</Text> : null}
          </Card>
        )) : <Text style={styles.text}>No upcoming meetings</Text>}
      </ScrollView>
    </ScreenState>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.cream },
  content: { padding: 20, gap: 12, paddingBottom: 100 },
  title: { color: palette.ink, fontSize: 32, fontWeight: '800', marginTop: 38 },
  section: { color: palette.ink, fontSize: 18, fontWeight: '800', marginTop: 12 },
  itemTitle: { color: palette.ink, fontWeight: '800', marginBottom: 5 },
  text: { color: palette.muted, lineHeight: 20 },
});

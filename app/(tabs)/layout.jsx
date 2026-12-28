import React from 'react';
import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { palette } from '../../src/theme';

const labels = { home: 'Home', jangi: 'Jangi', savings: 'Savings', activities: 'Activities', profile: 'Profile' };

export default function TabLayout() {
  return (
    <Tabs screenOptions={({ route }) => ({
      headerShown: false,
      tabBarActiveTintColor: palette.burgundy,
      tabBarInactiveTintColor: palette.muted,
      tabBarStyle: { height: 72, paddingTop: 8, paddingBottom: 10, backgroundColor: palette.surface, borderTopColor: palette.border },
      tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
      tabBarIcon: () => <Text style={{ color: palette.burgundy, fontSize: 16 }}>{labels[route.name]?.[0]}</Text>,
    })}>
      <Tabs.Screen name="home" options={{ title: 'Home' }} />
      <Tabs.Screen name="jangi" options={{ title: 'Jangi' }} />
      <Tabs.Screen name="savings" options={{ title: 'Savings' }} />
      <Tabs.Screen name="activities" options={{ title: 'Activities' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}

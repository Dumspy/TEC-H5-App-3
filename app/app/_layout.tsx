import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { ConnectionProvider } from '@/src/state/connection-context';

export default function RootLayout() {
  return (
    <ConnectionProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="session" options={{ gestureEnabled: false }} />
      </Stack>
      <StatusBar style="dark" />
    </ConnectionProvider>
  );
}

import { StatusBar } from 'expo-status-bar'
import { useEffect, type ReactNode } from 'react'
import { Linking, Platform, SafeAreaView, StatusBar as NativeStatusBar, StyleSheet, Text } from 'react-native'

// Catches async and event-handler errors that a React error boundary cannot see.
type ErrorHandler = (error: unknown, isFatal?: boolean) => void
const { ErrorUtils: errorUtils, HermesInternal: hermes } = globalThis as unknown as {
  ErrorUtils?: { getGlobalHandler?: () => ErrorHandler; setGlobalHandler?: (handler: ErrorHandler) => void }
  HermesInternal?: { enablePromiseRejectionTracker?: (options: object) => void }
}
const defaultHandler = errorUtils?.getGlobalHandler?.()
errorUtils?.setGlobalHandler?.((error: unknown, isFatal?: boolean) => {
  console.error('Uncaught error:', error)
  defaultHandler?.(error, isFatal) // keeps the red box in dev
})
if (!__DEV__) {
  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id: number, error: unknown) => console.error('Unhandled rejection:', error),
  })
}
// Add future providers here, outermost first: safe area > error boundary > theme > session.
export function AppProviders({ children }: { children: ReactNode }) {
  return <SafeAreaView style={styles.container}>{children}</SafeAreaView>
}

export default function App() {
  useEffect(() => {
    const handleDeepLink = (event: { url: string }) => {
      console.log("Deep link received:", event.url);
    };
    Linking.getInitialURL()
      .then((url) => url && handleDeepLink({ url }))
      .catch((error) => console.warn("Initial URL failed:", error));
    const subscription = Linking.addEventListener("url", handleDeepLink);
    return () => {
      subscription.remove();
    };
  }, []);

  return (
    <AppProviders>
      <Text>Chordially mobile foundation</Text>
      <StatusBar style='auto' />
    </AppProviders>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: Platform.OS === 'android' ? NativeStatusBar.currentHeight : 0,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
})

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { api } from './api';

let registeredToken = null;

// Show order updates even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/**
 * Asks permission (once), gets this device's Expo push token and registers it
 * with the backend. Silently does nothing on simulators or if permission is refused.
 */
export async function registerForPushNotifications() {
  try {
    if (!Device.isDevice) return null;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('orders', {
        name: 'Order updates',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }

    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return null;

    const configured = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const projectId = configured && !configured.startsWith('REPLACE') ? configured : undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api.savePushToken(token, Platform.OS);
    registeredToken = token;
    return token;
  } catch (e) {
    console.warn('Push registration failed', e?.message);
    return null;
  }
}

/** Stops notifications to this device for the signed-out account. */
export async function unregisterPushNotifications() {
  if (!registeredToken) return;
  try {
    await api.removePushToken(registeredToken);
  } catch {
    // Best effort: the backend also drops tokens Expo reports as dead.
  }
  registeredToken = null;
}

/** Calls onOpen(orderId) when the user taps an order notification. */
export function onNotificationOpened(onOpen) {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const orderId = response.notification.request.content.data?.orderId;
    if (orderId) onOpen(orderId);
  });
  return () => sub.remove();
}

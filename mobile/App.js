import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { SessionProvider, useSession } from './src/context/SessionContext';
import { CartProvider } from './src/context/CartContext';
import { onNotificationOpened } from './src/lib/notifications';
import PrimaryButton from './src/components/PrimaryButton';
import LoginScreen from './src/screens/LoginScreen';
import CatalogScreen from './src/screens/CatalogScreen';
import CartScreen from './src/screens/CartScreen';
import CheckoutScreen from './src/screens/CheckoutScreen';
import OrdersScreen from './src/screens/OrdersScreen';
import OrderTrackingScreen from './src/screens/OrderTrackingScreen';
import DeleteAccountScreen from './src/screens/DeleteAccountScreen';
import RiderHomeScreen from './src/screens/RiderHomeScreen';
import RiderOrderScreen from './src/screens/RiderOrderScreen';
import { colors, font, spacing } from './src/theme';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

const screenOptions = {
  headerStyle: { backgroundColor: colors.primary },
  headerTintColor: '#fff',
  headerTitleStyle: { fontWeight: '700' },
};

function Centered({ children }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: spacing.xl }}>
      {children}
    </View>
  );
}

function RootNavigator() {
  const { session, profile, role, retry, signOut } = useSession();

  // Tapping an order notification opens that order.
  useEffect(() => onNotificationOpened((orderId) => {
    if (!navigationRef.isReady()) return;
    navigationRef.navigate(role === 'rider' ? 'RiderOrder' : 'OrderTracking', { orderId });
  }), [role]);

  if (role === 'loading') {
    return <Centered><ActivityIndicator size="large" color={colors.primary} /></Centered>;
  }

  if (role === 'error') {
    return (
      <Centered>
        <Text style={{ fontSize: font.large, color: colors.text, textAlign: 'center', marginBottom: spacing.lg }}>
          Cannot reach Osona Delivery. Check your mobile data and try again.
        </Text>
        <PrimaryButton title="Try again" onPress={retry} style={{ alignSelf: 'stretch' }} />
        <Pressable onPress={signOut} style={{ marginTop: spacing.lg }}>
          <Text style={{ color: colors.danger }}>Sign out</Text>
        </Pressable>
      </Centered>
    );
  }

  if (role === 'rider') {
    return (
      <Stack.Navigator screenOptions={screenOptions}>
        <Stack.Screen name="RiderHome" component={RiderHomeScreen} options={{ title: 'My deliveries' }} />
        <Stack.Screen name="RiderOrder" component={RiderOrderScreen} options={{ title: 'Order' }} />
      </Stack.Navigator>
    );
  }

  if (!session || !profile) {
    return (
      <Stack.Navigator screenOptions={screenOptions}>
        <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
      </Stack.Navigator>
    );
  }

  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen
        name="Catalog"
        component={CatalogScreen}
        options={({ navigation }) => ({
          title: 'Woermann Brock · Osona',
          headerRight: () => (
            <Pressable onPress={() => navigation.navigate('Orders')} hitSlop={10}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>My orders</Text>
            </Pressable>
          ),
        })}
      />
      <Stack.Screen name="Cart" component={CartScreen} options={{ title: 'Your cart' }} />
      <Stack.Screen name="Checkout" component={CheckoutScreen} options={{ title: 'Checkout' }} />
      <Stack.Screen name="Orders" component={OrdersScreen} options={{ title: 'My orders' }} />
      <Stack.Screen name="OrderTracking" component={OrderTrackingScreen} options={{ title: 'Order' }} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} options={{ title: 'Delete my account' }} />
    </Stack.Navigator>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <CartProvider>
        <NavigationContainer ref={navigationRef}>
          <StatusBar style="light" />
          <RootNavigator />
        </NavigationContainer>
      </CartProvider>
    </SessionProvider>
  );
}

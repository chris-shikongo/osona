import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { api } from '../lib/api';
import { registerForPushNotifications, unregisterPushNotifications } from '../lib/notifications';

const SessionContext = createContext(null);

/**
 * role:
 *   'loading'  – working out who is signed in
 *   'guest'    – not signed in
 *   'rider'    – phone number registered as a rider by the store manager
 *   'customer' – everyone else (profile may still need to be completed)
 *   'error'    – could not reach the server to check the role
 */
export function SessionProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);   // row from public.users + zone
  const [rider, setRider] = useState(null);
  const [role, setRole] = useState('loading');

  const loadProfile = useCallback(async (userId) => {
    const { data, error } = await supabase
      .from('users')
      .select('id, phone, name, address, village_zone, latitude, longitude, zone:delivery_zones(code, name, delivery_fee)')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw error;
    setProfile(data ?? null);
    return data;
  }, []);

  const resolveRole = useCallback(async (nextSession) => {
    setSession(nextSession);
    if (!nextSession) {
      setProfile(null);
      setRider(null);
      setRole('guest');
      return;
    }
    setRole('loading');
    try {
      try {
        const { rider: r } = await api.riderMe();
        setRider(r);
        setProfile(null);
        setRole('rider');
        registerForPushNotifications();
        return;
      } catch (e) {
        if (e.code !== 'NOT_RIDER') throw e;
      }
      setRider(null);
      const p = await loadProfile(nextSession.user.id);
      setRole('customer');
      if (p) registerForPushNotifications();
    } catch (e) {
      console.warn('Role check failed', e?.message);
      setRole('error');
    }
  }, [loadProfile]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => resolveRole(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      // Token refreshes keep the same user; only re-check on sign-in/out.
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') resolveRole(next);
      else setSession(next);
    });
    return () => sub.subscription.unsubscribe();
  }, [resolveRole]);

  const value = useMemo(
    () => ({
      session,
      profile,
      rider,
      role,
      loading: role === 'loading',
      setRider,
      retry: () => resolveRole(session),
      refreshProfile: async () => {
        const p = await loadProfile(session?.user.id);
        if (p) registerForPushNotifications();
      },
      signOut: async () => {
        await unregisterPushNotifications();
        await supabase.auth.signOut();
      },
      // After DELETE /api/me: the login no longer exists, so only clear this device.
      endDeletedSession: () => supabase.auth.signOut({ scope: 'local' }),
    }),
    [session, profile, rider, role, loadProfile, resolveRole],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

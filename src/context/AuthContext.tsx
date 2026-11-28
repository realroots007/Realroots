import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import {
  clearStoredSupabaseConfig,
  getDemoProfileByEmail,
  isValidSupabaseUrl,
  resolveSupabaseConfig,
  saveStoredSupabaseConfig,
} from '../config';
import { getSupabaseClient, resetSupabaseClient } from '../lib/supabase';
import { Farm, PrivacyConsent, Profile } from '../types/database';

export type ConnectionMode = 'connected' | 'preview' | 'needs_setup';

interface AuthContextValue {
  mode: ConnectionMode;
  session: Session | null;
  profile: Profile | null;
  farm: Farm | null;
  consent: PrivacyConsent | null;
  profileError: string | null;
  hasAcceptedConsent: boolean;
  loading: boolean;
  effectiveRole: 'guest' | 'shopper' | 'farmer' | 'support';
  enterPreviewMode: () => void;
  openConnectScreen: () => void;
  saveSupabaseCredentials: (url: string, anonKey: string) => Promise<{ error: string | null }>;
  disconnectSupabase: () => void;
  signIn: (email: string, password: string) => Promise<{ error: string | null; role?: Profile['role'] }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
    role: 'shopper' | 'farmer'
  ) => Promise<{ error: string | null; needsConfirmation?: boolean }>;
  signOut: () => Promise<void>;
  refreshProfileAndFarm: () => Promise<Profile | null>;
  acceptPrivacyConsent: () => Promise<{ error: string | null }>;
  withdrawPrivacyConsent: () => Promise<{ error: string | null }>;
  createFarm: (name: string, location: string) => Promise<{ error: string | null }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ConnectionMode>(() =>
    resolveSupabaseConfig() ? 'connected' : 'needs_setup'
  );
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [farm, setFarm] = useState<Farm | null>(null);
  const [consent, setConsent] = useState<PrivacyConsent | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(resolveSupabaseConfig()));

  const loadUserData = useCallback(async (activeSession: Session | null): Promise<Profile | null> => {
    const sb = getSupabaseClient();
    if (!sb || !activeSession?.user) {
      setProfile(null);
      setFarm(null);
      setConsent(null);
      setProfileError(null);
      return null;
    }

    const { data: profRows, error: profErr } = await sb
      .from('profiles')
      .select('*')
      .eq('auth_user_id', activeSession.user.id);

    let profList = (profRows ?? []) as Profile[];
    if (!profErr && profList.length === 0) {
      const { data: byIdRows } = await sb
        .from('profiles')
        .select('*')
        .eq('id', activeSession.user.id);
      profList = (byIdRows ?? []) as Profile[];
    }

    const demoProf = getDemoProfileByEmail(activeSession.user.email ?? '');
    const metaRole =
      activeSession.user.user_metadata?.role === 'farmer' ? 'farmer' : 'shopper';
    const desiredRole: Profile['role'] = demoProf?.role ?? metaRole;
    const rawMetaName = activeSession.user.user_metadata?.full_name;
    const desiredName =
      demoProf?.fullName ??
      (typeof rawMetaName === 'string' && rawMetaName.trim()
        ? rawMetaName.trim()
        : activeSession.user.email?.split('@')[0] || 'Real Roots User');

    // Attempt automatic client-side linking/creation when Supabase policies permit it
    if (!profErr && profList.length === 0) {
      try {
        if (demoProf) {
          const { data: linkedDemo } = await sb
            .from('profiles')
            .update({
              auth_user_id: activeSession.user.id,
              role: demoProf.role,
              full_name: demoProf.fullName,
            })
            .eq('id', demoProf.profileId)
            .select('*');
          if (linkedDemo && linkedDemo.length > 0) {
            profList = linkedDemo as Profile[];
          }

          if (profList.length === 0) {
            const { data: insertedDemo } = await sb
              .from('profiles')
              .insert({
                id: demoProf.profileId,
                auth_user_id: activeSession.user.id,
                full_name: demoProf.fullName,
                role: demoProf.role,
              })
              .select('*');
            if (insertedDemo && insertedDemo.length > 0) {
              profList = insertedDemo as Profile[];
            }
          }
        }

        if (profList.length === 0) {
          const personalId = `p_${activeSession.user.id.replace(/-/g, '').slice(0, 8)}`;
          const { data: insertedPersonal } = await sb
            .from('profiles')
            .insert({
              id: personalId,
              auth_user_id: activeSession.user.id,
              full_name: desiredName,
              role: desiredRole,
            })
            .select('*');
          if (insertedPersonal && insertedPersonal.length > 0) {
            profList = insertedPersonal as Profile[];
          }
        }
      } catch {
        // Strict RLS prevents browser writes to profiles; UI will guide the user cleanly.
      }
    } else if (!profErr && profList.length > 0) {
      const currentProf = profList.find((p) => p.role !== 'shopper') ?? profList[0];
      const expectedRole = demoProf ? demoProf.role : metaRole === 'farmer' ? 'farmer' : null;
      if (currentProf && expectedRole && currentProf.role !== expectedRole) {
        try {
          const { data: promotedRows } = await sb
            .from('profiles')
            .update({ role: expectedRole })
            .eq('id', currentProf.id)
            .select('*');
          if (promotedRows && promotedRows.length > 0) {
            profList = promotedRows as Profile[];
          }
        } catch {
          // Strict RLS prevents browser role updates; UI will guide the user cleanly.
        }
      }
    }

    if (profErr) {
      setProfileError(profErr.message || 'Could not load profile from Supabase.');
    } else {
      setProfileError(null);
    }

    const prof =
      profList.find((p) => p.role !== 'shopper') ?? profList[0] ?? null;
    setProfile(prof);

    if (prof) {
      if (prof.role === 'farmer') {
        const { data: farmRows } = await sb
          .from('farms')
          .select('*')
          .eq('owner_profile_id', prof.id)
          .limit(1);
        setFarm((farmRows?.[0] as Farm | undefined) ?? null);
      } else {
        setFarm(null);
      }

      const { data: consentRows, error: consentErr } = await sb
        .from('privacy_consents')
        .select('*')
        .eq('profile_id', prof.id)
        .eq('consent_type', 'privacy_notice')
        .order('consented_at', { ascending: false })
        .limit(1);

      let latest = (consentRows?.[0] as PrivacyConsent | undefined) ?? null;
      if (consentErr) {
        const { data: fallbackConsents } = await sb
          .from('privacy_consents')
          .select('*')
          .eq('profile_id', prof.id)
          .limit(1);
        latest = (fallbackConsents?.[0] as PrivacyConsent | undefined) ?? null;
      }
      setConsent(latest);
    } else {
      setFarm(null);
      setConsent(null);
    }

    return prof;
  }, []);

  useEffect(() => {
    if (mode !== 'connected') {
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setMode('needs_setup');
      setLoading(false);
      return;
    }

    let mounted = true;
    setLoading(true);

    sb.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        setSession(data.session ?? null);
        await loadUserData(data.session ?? null);
        if (mounted) setLoading(false);
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const { data: sub } = sb.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession ?? null);
      loadUserData(nextSession ?? null);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [mode, loadUserData]);

  const enterPreviewMode = useCallback(() => {
    setMode('preview');
    setSession(null);
    setProfile(null);
    setFarm(null);
    setConsent(null);
    setLoading(false);
  }, []);

  const openConnectScreen = useCallback(() => {
    setMode('needs_setup');
  }, []);

  const saveSupabaseCredentials = useCallback(async (url: string, anonKey: string) => {
    const trimmedUrl = url.trim().replace(/\/$/, '');
    const trimmedKey = anonKey.trim();
    if (!isValidSupabaseUrl(trimmedUrl)) {
      return {
        error: 'Please enter a valid Supabase Project URL (e.g. https://your-project-id.supabase.co).',
      };
    }
    if (!trimmedKey || trimmedKey.length < 20) {
      return { error: 'Please enter your Supabase anon public key.' };
    }

    saveStoredSupabaseConfig(trimmedUrl, trimmedKey);
    resetSupabaseClient();
    const sb = getSupabaseClient();
    if (!sb) {
      clearStoredSupabaseConfig();
      return { error: 'Could not initialise Supabase with these credentials. Check the URL and anon key.' };
    }

    // Verify public catalogue readability
    const { error } = await sb.from('products').select('id').limit(1);
    if (error) {
      return {
        error:
          'Connected, but the database tables were not found or could not be reached. Please run real_roots_supabase_setup.sql in your Supabase SQL editor first.',
      };
    }

    setMode('connected');
    return { error: null };
  }, []);

  const disconnectSupabase = useCallback(() => {
    clearStoredSupabaseConfig();
    resetSupabaseClient();
    setSession(null);
    setProfile(null);
    setFarm(null);
    setConsent(null);
    setMode('needs_setup');
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const sb = getSupabaseClient();
      if (!sb) return { error: 'not_signed_in' };
      const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return { error: error.message };
      setSession(data.session ?? null);
      const prof = await loadUserData(data.session ?? null);
      return { error: null, role: prof?.role };
    },
    [loadUserData]
  );

  const signUp = useCallback(
    async (email: string, password: string, fullName: string, role: 'shopper' | 'farmer') => {
      const sb = getSupabaseClient();
      if (!sb) return { error: 'not_signed_in' };
      const { data, error } = await sb.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: fullName.trim() || email.split('@')[0],
            role,
          },
        },
      });
      if (error) return { error: error.message };
      if (data.session) {
        setSession(data.session);
        await loadUserData(data.session);
        return { error: null, needsConfirmation: false };
      }
      return { error: null, needsConfirmation: true };
    },
    [loadUserData]
  );

  const signOut = useCallback(async () => {
    const sb = getSupabaseClient();
    try {
      if (sb) {
        await sb.auth.signOut({ scope: 'local' });
      }
    } catch {
      // Fall through to clear local storage and React state
    } finally {
      try {
        for (const storage of [window.localStorage, window.sessionStorage]) {
          for (let i = storage.length - 1; i >= 0; i--) {
            const k = storage.key(i);
            if (k && /^sb-.*-auth-token/.test(k)) {
              storage.removeItem(k);
            }
          }
        }
      } catch {
        // Ignore storage access errors
      }
      setSession(null);
      setProfile(null);
      setFarm(null);
      setConsent(null);
    }
  }, []);

  const refreshProfileAndFarm = useCallback(async (): Promise<Profile | null> => {
    const sb = getSupabaseClient();
    const activeSession = sb ? (await sb.auth.getSession()).data.session : session;
    setSession(activeSession ?? null);
    return loadUserData(activeSession ?? null);
  }, [session, loadUserData]);

  const acceptPrivacyConsent = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb || !profile) return { error: 'not_signed_in' };
    const consentId = `consent_${(typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 8) : Math.random().toString(36).slice(2, 10))}`;
    const { data, error } = await sb
      .from('privacy_consents')
      .insert({
        id: consentId,
        profile_id: profile.id,
        consent_type: 'privacy_notice',
        consent_status: 'accepted',
        version: 'v0.1',
      })
      .select('*')
      .single();
    if (error) return { error: error.message };
    setConsent(data as PrivacyConsent);
    return { error: null };
  }, [profile]);

  const withdrawPrivacyConsent = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb || !profile || !consent) return { error: 'not_signed_in' };
    const { data, error } = await sb
      .from('privacy_consents')
      .update({
        consent_status: 'withdrawn',
        withdrawn_at: new Date().toISOString(),
      })
      .eq('id', consent.id)
      .select('*')
      .single();
    if (error) return { error: error.message };
    setConsent(data as PrivacyConsent);
    return { error: null };
  }, [profile, consent]);

  const createFarm = useCallback(
    async (name: string, location: string) => {
      const sb = getSupabaseClient();
      if (!sb || !profile) return { error: 'not_signed_in' };
      const farmId = `farm_${(typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 8) : Math.random().toString(36).slice(2, 10))}`;
      const { data, error } = await sb
        .from('farms')
        .insert({
          id: farmId,
          owner_profile_id: profile.id,
          name: name.trim(),
          location: location.trim() || 'Delhi',
          verification_status: 'pending',
        })
        .select('*')
        .single();
      if (error) return { error: error.message };
      setFarm(data as Farm);
      return { error: null };
    },
    [profile]
  );

  const hasAcceptedConsent = Boolean(
    consent && consent.consent_status === 'accepted' && !consent.withdrawn_at
  );

  const effectiveRole: 'guest' | 'shopper' | 'farmer' | 'support' =
    !profile || mode !== 'connected'
      ? 'guest'
      : profile.role === 'admin' || profile.role === 'support'
      ? 'support'
      : profile.role === 'farmer'
      ? 'farmer'
      : 'shopper';

  return (
    <AuthContext.Provider
      value={{
        mode,
        session,
        profile,
        farm,
        consent,
        profileError,
        hasAcceptedConsent,
        loading,
        effectiveRole,
        enterPreviewMode,
        openConnectScreen,
        saveSupabaseCredentials,
        disconnectSupabase,
        signIn,
        signUp,
        signOut,
        refreshProfileAndFarm,
        acceptPrivacyConsent,
        withdrawPrivacyConsent,
        createFarm,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

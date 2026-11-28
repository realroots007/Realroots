import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Copy, Database, Eye, EyeOff, KeyRound, LogIn, LogOut, RefreshCw, UserPlus } from 'lucide-react';
import {
  DEMO_ACCOUNTS,
  DEMO_DEFAULT_PASSWORD,
  DEMO_PROFILES,
  DemoProfileAccount,
  DemoRole,
  buildDemoSetupSql,
  getDemoPassword,
  getDemoProfileByEmail,
  getSharedDemoPassword,
  getSupabaseDashboardSqlUrl,
  resolveSupabaseConfig,
  saveAllDemoPasswords,
  saveDemoPassword,
  saveSharedDemoPassword,
} from '../config';
import { useAuth } from '../context/AuthContext';
import { ErrorBanner } from '../components/SharedUI';

export function AuthPage() {
  const {
    mode,
    session,
    profile,
    profileError,
    loading,
    effectiveRole,
    signIn,
    signUp,
    signOut,
    refreshProfileAndFarm,
    openConnectScreen,
  } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialTab = searchParams.get('mode') === 'signup' ? 'signup' : 'signin';
  const initialRole = searchParams.get('role') === 'farmer' ? 'farmer' : 'shopper';
  const demoParam = searchParams.get('demo');
  const initialDemo: DemoRole | null =
    demoParam === 'farmer' || demoParam === 'support' || demoParam === 'shopper'
      ? demoParam
      : null;

  const [tab, setTab] = useState<'signin' | 'signup'>(initialTab);
  const [email, setEmail] = useState(() => (initialDemo ? DEMO_ACCOUNTS[initialDemo] : ''));
  const [password, setPassword] = useState(() => (initialDemo ? getDemoPassword(initialDemo) : ''));
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'shopper' | 'farmer'>(initialRole);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedDemoEmail, setSelectedDemoEmail] = useState<string | null>(() =>
    initialDemo ? DEMO_ACCOUNTS[initialDemo] : null
  );
  const [demoFilter, setDemoFilter] = useState<'all' | 'shopper' | 'farmer' | 'support'>('all');

  // Local helper so users can save custom Supabase Auth passwords or copy the 11-account SQL setup
  const [demoSetupOpen, setDemoSetupOpen] = useState(false);
  const [sqlPanelOpen, setSqlPanelOpen] = useState(false);
  const [sqlDemoPass, setSqlDemoPass] = useState(() => getSharedDemoPassword());
  const [syncExistingPasswords, setSyncExistingPasswords] = useState(true);
  const [sharedDemoPass, setSharedDemoPass] = useState(() => getSharedDemoPassword());
  const [shopperDemoPass, setShopperDemoPass] = useState(() => getDemoPassword('shopper'));
  const [farmerDemoPass, setFarmerDemoPass] = useState(() => getDemoPassword('farmer'));
  const [supportDemoPass, setSupportDemoPass] = useState(() => getDemoPassword('support'));
  const [copiedSql, setCopiedSql] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);

  const effectiveSqlPassword = sqlDemoPass.trim() ? sqlDemoPass : getSharedDemoPassword();
  const dynamicSetupSql = buildDemoSetupSql(effectiveSqlPassword, syncExistingPasswords);

  useEffect(() => {
    const modeParam = searchParams.get('mode');
    const roleParam = searchParams.get('role');
    const dParam = searchParams.get('demo');

    if (modeParam === 'signup') {
      setTab('signup');
      if (roleParam === 'farmer') setRole('farmer');
    } else if (dParam === 'farmer' || dParam === 'support' || dParam === 'shopper') {
      setTab('signin');
      const targetEmail = DEMO_ACCOUNTS[dParam];
      setSelectedDemoEmail(targetEmail);
      setEmail(targetEmail);
      setPassword(getDemoPassword(targetEmail));
    }
  }, [searchParams]);

  if (mode !== 'connected') {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-4 text-center">
          <h1 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
            Connect Supabase to sign in
          </h1>
          <p className="text-base text-[#3d1a06]">
            You are currently in read-only preview mode. Connect your Supabase project to sign in or create an account.
          </p>
          <button
            type="button"
            onClick={openConnectScreen}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium cursor-pointer"
          >
            Connect Supabase
          </button>
        </div>
      </div>
    );
  }

  const copyDemoSql = async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(dynamicSetupSql);
      copied = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = dynamicSetupSql;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    }
  };

  const handleSelectProfile = (account: DemoProfileAccount) => {
    setError(null);
    setNotice(null);
    setSelectedDemoEmail(account.email);
    setEmail(account.email);
    setPassword(getDemoPassword(account.email));
  };

  const handleSelectDemo = (demoRole: DemoRole) => {
    const account = DEMO_PROFILES.find((p) => p.email === DEMO_ACCOUNTS[demoRole]);
    if (account) {
      handleSelectProfile(account);
      return;
    }
    setError(null);
    setNotice(null);
    setSelectedDemoEmail(DEMO_ACCOUNTS[demoRole]);
    setEmail(DEMO_ACCOUNTS[demoRole]);
    setPassword(getDemoPassword(DEMO_ACCOUNTS[demoRole]));
  };

  const handleApplySharedPassword = () => {
    const nextPw = sqlDemoPass.trim() ? sqlDemoPass : DEMO_DEFAULT_PASSWORD;
    setSqlDemoPass(nextPw);
    setSharedDemoPass(nextPw);
    saveSharedDemoPassword(nextPw);
    saveAllDemoPasswords({
      shopper: '',
      farmer: '',
      support: '',
      [DEMO_ACCOUNTS.shopper]: '',
      [DEMO_ACCOUNTS.farmer]: '',
      [DEMO_ACCOUNTS.support]: '',
    });
    setShopperDemoPass(nextPw);
    setFarmerDemoPass(nextPw);
    setSupportDemoPass(nextPw);
    if (selectedDemoEmail) {
      setPassword(getDemoPassword(selectedDemoEmail));
    }
    setNotice(`Saved "${nextPw}" as the prefill & Setup SQL password for all 11 demo profiles.`);
  };

  const handleSaveDemoPasswords = (e: React.FormEvent) => {
    e.preventDefault();
    const nextShared = sharedDemoPass.trim() ? sharedDemoPass : DEMO_DEFAULT_PASSWORD;
    saveSharedDemoPassword(nextShared);
    setSqlDemoPass(nextShared);
    saveAllDemoPasswords({
      shopper: shopperDemoPass === nextShared ? '' : shopperDemoPass,
      farmer: farmerDemoPass === nextShared ? '' : farmerDemoPass,
      support: supportDemoPass === nextShared ? '' : supportDemoPass,
      [DEMO_ACCOUNTS.shopper]: shopperDemoPass === nextShared ? '' : shopperDemoPass,
      [DEMO_ACCOUNTS.farmer]: farmerDemoPass === nextShared ? '' : farmerDemoPass,
      [DEMO_ACCOUNTS.support]: supportDemoPass === nextShared ? '' : supportDemoPass,
    });
    if (selectedDemoEmail) {
      setPassword(getDemoPassword(selectedDemoEmail));
    }
    setDemoSetupOpen(false);
    setNotice('Demo passwords saved in this browser.');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);

    if (tab === 'signin') {
      const demoProfile = getDemoProfileByEmail(email);
      const res = await signIn(email, password);
      setSubmitting(false);
      if (res.error) {
        if (demoProfile && res.error.toLowerCase().includes('invalid login credentials')) {
          const targetPw = password.trim() || effectiveSqlPassword;
          if (password.trim() && password !== effectiveSqlPassword) {
            setSqlDemoPass(targetPw);
            setSharedDemoPass(targetPw);
            saveSharedDemoPassword(targetPw);
          }
          setSqlPanelOpen(true);
          setError(
            `${demoProfile.email} has not been added to your Supabase project yet (or uses a different password). You can switch to "Create account" above to make your own account right away, or open "Setup SQL (11 accounts)" to create all 11 demo accounts with password ${targetPw}.`
          );
        } else {
          setError(res.error);
        }
        return;
      }

      if (demoProfile && password) {
        saveDemoPassword(demoProfile.email, password);
      }

      const targetRole = res.role;

      if (
        demoProfile &&
        ((demoProfile.role === 'farmer' && targetRole !== 'farmer') ||
          ((demoProfile.role === 'support' || demoProfile.role === 'admin') &&
            targetRole !== 'support' &&
            targetRole !== 'admin'))
      ) {
        return;
      }

      if (targetRole === 'farmer') {
        navigate('/farm');
      } else if (targetRole === 'support' || targetRole === 'admin') {
        navigate('/desk');
      } else {
        navigate('/shop');
      }
    } else {
      const res = await signUp(email, password, fullName, role);
      setSubmitting(false);
      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.needsConfirmation) {
        setNotice('Account created! Please check your email inbox to confirm your address, then sign in.');
        return;
      }
      setNotice('Account created and signed in!');
      if (role === 'farmer') {
        navigate('/farm');
      } else {
        navigate('/shop');
      }
    }
  };

  const filteredProfiles = DEMO_PROFILES.filter((p) => {
    if (demoFilter === 'all') return true;
    if (demoFilter === 'support') return p.role === 'support' || p.role === 'admin';
    return p.role === demoFilter;
  });

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 sm:p-8 space-y-6">
        <div className="flex rounded-xl bg-[#fcf6ec] p-1 border border-[#a89074]/40">
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              setError(null);
              setNotice(null);
            }}
            className={`flex-1 min-h-[44px] rounded-lg text-sm font-semibold cursor-pointer ${
              tab === 'signin' ? 'bg-[#1e341d] text-[#f7e7d0]' : 'text-[#3d1a06]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('signup');
              setError(null);
              setNotice(null);
            }}
            className={`flex-1 min-h-[44px] rounded-lg text-sm font-semibold cursor-pointer ${
              tab === 'signup' ? 'bg-[#1e341d] text-[#f7e7d0]' : 'text-[#3d1a06]'
            }`}
          >
            Create account
          </button>
        </div>

        <h1 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
          {tab === 'signin' ? 'Welcome back to Real Roots' : 'Join Real Roots'}
        </h1>

        {(session || profile) && (
          <div className="rounded-xl bg-[#e3ecd9] border border-[#1e341d]/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-[#1e341d]">
                <div className="font-semibold">
                  Currently signed in as {profile?.full_name || session?.user?.email || 'User'}
                </div>
                <div className="text-xs text-[#3d1a06]/85 capitalize">
                  Role: {effectiveRole} · Select another account below to switch, or sign out.
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  setSelectedDemoEmail(null);
                  setError(null);
                  setNotice('Signed out. Choose an account below to sign in.');
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </button>
            </div>

            {(() => {
              if (loading) return null;
              const signedEmail = session?.user?.email?.trim().toLowerCase() || '';
              const demoProf = getDemoProfileByEmail(signedEmail);
              if (!demoProf) return null;

              const roleMismatch =
                (demoProf.role === 'farmer' && effectiveRole !== 'farmer') ||
                ((demoProf.role === 'support' || demoProf.role === 'admin') &&
                  effectiveRole !== 'support');
              if (!roleMismatch) return null;

              const sqlEditorUrl = getSupabaseDashboardSqlUrl();
              const statusLabel = profile ? profile.role : 'not linked yet';

              return (
                <div className="rounded-xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 text-xs sm:text-sm text-[#3d1a06] space-y-3">
                  <div className="space-y-1">
                    <p className="font-semibold text-[#a8431f]">
                      One-time Supabase setup needed for {signedEmail}
                    </p>
                    <p className="text-xs text-[#3d1a06]/90">
                      Your account is signed in, but your Supabase security rules won&rsquo;t let the app assign the &ldquo;{demoProf.role}&rdquo; role automatically (currently: {statusLabel}).
                    </p>
                  </div>

                  {profileError && (
                    <p className="rounded-lg bg-[#fcf6ec] border border-[#a8431f]/30 px-2.5 py-1.5 text-xs text-[#a8431f]">
                      Database message: {profileError}
                    </p>
                  )}

                  {demoProf.role === 'farmer' && (
                    <div className="rounded-lg bg-[#fcf6ec] border border-[#1e341d]/25 p-3 space-y-2">
                      <p className="text-xs font-semibold text-[#1e341d]">
                        Fastest option (no code steps):
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          await signOut();
                          setSelectedDemoEmail(null);
                          setEmail('');
                          setPassword('');
                          setTab('signup');
                          setRole('farmer');
                          setError(null);
                          setNotice('Enter your name, any email, and a password below to create your own Farmer account.');
                        }}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#1e341d] text-[#f7e7d0] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Create my own Farmer account instead</span>
                      </button>
                    </div>
                  )}

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#3d1a06]">
                      Or unlock this demo account in 3 clicks:
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-xs">
                      <li>Click <strong>1. Copy setup script</strong> below.</li>
                      <li>Click <strong>2. Open Supabase</strong>, paste into the blank box, and click the green <strong>Run</strong> button.</li>
                      <li>Come back here and click <strong>3. Refresh &amp; continue</strong>.</li>
                    </ol>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={copyDemoSql}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#fcf6ec] border border-[#a89074] text-[#1e341d] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSql ? 'Copied! Now paste in Supabase' : '1. Copy setup script'}</span>
                    </button>
                    {sqlEditorUrl && (
                      <a
                        href={sqlEditorUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#fcf6ec] border border-[#a89074] text-[#1e341d] text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <Database className="w-3.5 h-3.5" />
                        <span>2. Open Supabase</span>
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={checkingRole}
                      onClick={async () => {
                        setCheckingRole(true);
                        setError(null);
                        const updated = await refreshProfileAndFarm();
                        setCheckingRole(false);
                        const expectedRole = demoProf.role;
                        const matchesFarmer =
                          expectedRole === 'farmer' && updated?.role === 'farmer';
                        const matchesSupport =
                          (expectedRole === 'support' || expectedRole === 'admin') &&
                          (updated?.role === 'support' || updated?.role === 'admin');
                        if (matchesFarmer) {
                          navigate('/farm');
                        } else if (matchesSupport) {
                          navigate('/desk');
                        } else {
                          let projectHint = '';
                          try {
                            const cfg = resolveSupabaseConfig();
                            if (cfg?.url) {
                              projectHint = ` Connected project: ${new URL(cfg.url).host}.`;
                            }
                          } catch {
                            projectHint = '';
                          }
                          if (!updated) {
                            setError(
                              `Could not find a linked profile for ${signedEmail} yet.${projectHint} Make sure you pasted the script in Supabase and clicked the green Run button, then click Refresh & continue.`
                            );
                          } else {
                            setError(
                              `Still seeing role "${updated.role}" (expected "${expectedRole}") for ${signedEmail}.${projectHint} Make sure you clicked Run on that project in Supabase, then click Refresh & continue.`
                            );
                          }
                        }
                      }}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#1e341d] text-[#f7e7d0] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingRole ? 'animate-spin' : ''}`} />
                      <span>{checkingRole ? 'Checking...' : '3. Refresh & continue'}</span>
                    </button>
                  </div>

                  <details className="pt-1">
                    <summary className="cursor-pointer text-[11px] font-medium text-[#3d1a06]/80 underline">
                      View technical script (optional)
                    </summary>
                    <pre className="mt-2 p-2.5 rounded-lg bg-[#fcf6ec] border border-[#a89074]/50 text-[11px] font-mono overflow-x-auto select-all max-h-40 overflow-y-auto">
                      {dynamicSetupSql}
                    </pre>
                  </details>
                </div>
              );
            })()}
          </div>
        )}

        {tab === 'signin' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#3d1a06]/80">
                Use demo account (prefills email &amp; password)
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSqlPanelOpen((v) => !v)}
                  className="text-xs font-semibold text-[#1e341d] underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{sqlPanelOpen ? 'Hide setup SQL' : 'Setup SQL (11 accounts)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const currentShared = getSharedDemoPassword();
                    setSharedDemoPass(currentShared);
                    setShopperDemoPass(getDemoPassword('shopper'));
                    setFarmerDemoPass(getDemoPassword('farmer'));
                    setSupportDemoPass(getDemoPassword('support'));
                    setDemoSetupOpen((v) => !v);
                  }}
                  className="text-xs font-semibold text-[#1e341d] underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{demoSetupOpen ? 'Close' : 'Custom passwords'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { role: 'shopper', label: 'Shopper demo', email: DEMO_ACCOUNTS.shopper },
                  { role: 'farmer', label: 'Farmer demo', email: DEMO_ACCOUNTS.farmer },
                  { role: 'support', label: 'Support demo', email: DEMO_ACCOUNTS.support },
                ] as const
              ).map((item) => {
                const isSelected = selectedDemoEmail === item.email;
                return (
                  <button
                    key={item.role}
                    type="button"
                    onClick={() => handleSelectDemo(item.role)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-sm font-medium cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#e3ecd9] border-[#1e341d] text-[#1e341d] font-semibold'
                        : 'bg-[#fcf6ec] border-[#a89074] text-[#1e341d] hover:bg-[#e3ecd9]/60'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className="block text-[10px] font-normal text-[#1e341d]/80">
                      Email + password ready
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#1e341d]">
                  All Supabase profiles ({DEMO_PROFILES.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All (11)' },
                      { id: 'shopper', label: 'Shoppers (5)' },
                      { id: 'farmer', label: 'Farmers (4)' },
                      { id: 'support', label: 'Support & Admin (2)' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDemoFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                        demoFilter === f.id
                          ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                          : 'bg-[#f7e7d0] text-[#3d1a06] border-[#a89074]/50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-0.5">
                {filteredProfiles.map((account) => {
                  const isSelected = selectedDemoEmail === account.email;
                  return (
                    <button
                      key={account.profileId}
                      type="button"
                      onClick={() => handleSelectProfile(account)}
                      className={`text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#e3ecd9] border-[#1e341d] text-[#1e341d]'
                          : 'bg-[#f7e7d0]/60 border-[#a89074]/50 text-[#3d1a06] hover:bg-[#e3ecd9]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#1e341d] truncate">
                          {account.fullName}
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#fcf6ec] border border-[#a89074]/40 text-[#3d1a06]">
                          {account.role}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#3d1a06]/80 truncate mt-0.5">
                        {account.subtitle}
                      </div>
                      <div className="text-[11px] font-mono text-[#1e341d]/90 truncate mt-0.5">
                        {account.email}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {sqlPanelOpen && (
              <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/60 p-4 space-y-3 text-xs text-[#3d1a06]">
                <p className="font-semibold text-[#1e341d]">
                  Create &amp; link all 11 Supabase Auth demo accounts
                </p>
                <p>
                  Run this once in <strong>Supabase Dashboard &rarr; SQL Editor</strong>. It creates confirmed Auth accounts for all 11 seeded rows in <code className="font-mono">public.profiles</code> (with password{' '}
                  <code className="font-mono font-semibold">{effectiveSqlPassword}</code>) and links each profile cleanly without losing existing orders.
                </p>
                <div className="flex flex-col sm:flex-row sm:items-end gap-2 pt-1">
                  <div className="flex-1">
                    <label htmlFor="sql-demo-pw" className="block text-[11px] font-medium text-[#3d1a06] mb-1">
                      Password for Setup SQL &amp; all 11 demo cards
                    </label>
                    <input
                      id="sql-demo-pw"
                      type="text"
                      value={sqlDemoPass}
                      onChange={(e) => setSqlDemoPass(e.target.value)}
                      placeholder={DEMO_DEFAULT_PASSWORD}
                      className="w-full min-h-[38px] px-3 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-xs font-mono text-[#1e341d]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleApplySharedPassword}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#e3ecd9] border border-[#1e341d]/30 text-[#1e341d] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Apply to all 11 cards
                  </button>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-[#3d1a06] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncExistingPasswords}
                    onChange={(e) => setSyncExistingPasswords(e.target.checked)}
                    className="w-4 h-4 accent-[#1e341d]"
                  />
                  <span>Also update passwords on already-created <code className="font-mono">.demo</code> accounts to match</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={copyDemoSql}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1e341d] text-[#f7e7d0] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSql ? 'Copied! Now paste in Supabase' : '1. Copy setup script'}</span>
                  </button>
                  {getSupabaseDashboardSqlUrl() && (
                    <a
                      href={getSupabaseDashboardSqlUrl()!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-[#1e341d] font-medium inline-flex items-center gap-1.5"
                    >
                      <Database className="w-3.5 h-3.5" />
                      <span>2. Open Supabase &rarr; Run</span>
                    </a>
                  )}
                </div>
                <details>
                  <summary className="cursor-pointer text-[11px] font-medium text-[#3d1a06]/80 underline">
                    View technical script (optional)
                  </summary>
                  <pre className="mt-2 p-2.5 rounded-lg bg-[#f7e7d0] border border-[#a89074]/50 text-[11px] font-mono overflow-x-auto select-all max-h-48 overflow-y-auto">
                    {dynamicSetupSql}
                  </pre>
                </details>
              </div>
            )}

            {demoSetupOpen && (
              <form
                onSubmit={handleSaveDemoPasswords}
                className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/60 p-4 space-y-3 text-sm"
              >
                <p className="text-xs text-[#3d1a06]/85">
                  All 11 demo profiles default to <code className="font-mono font-semibold">{DEMO_DEFAULT_PASSWORD}</code>. Set a shared password for all 11 cards or override the 3 primary accounts below.
                </p>
                <div className="grid grid-cols-1 gap-2.5">
                  <div>
                    <label htmlFor="dp-shared" className="block text-xs font-semibold text-[#1e341d] mb-1">
                      Shared password (all 11 demo profiles)
                    </label>
                    <input
                      id="dp-shared"
                      type="text"
                      value={sharedDemoPass}
                      onChange={(e) => {
                        const prev = sharedDemoPass;
                        const next = e.target.value;
                        setSharedDemoPass(next);
                        if (!shopperDemoPass || shopperDemoPass === prev) setShopperDemoPass(next);
                        if (!farmerDemoPass || farmerDemoPass === prev) setFarmerDemoPass(next);
                        if (!supportDemoPass || supportDemoPass === prev) setSupportDemoPass(next);
                      }}
                      placeholder={DEMO_DEFAULT_PASSWORD}
                      className="w-full min-h-[40px] px-3 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="dp-shopper" className="block text-xs font-medium mb-1">
                      Shopper ({DEMO_ACCOUNTS.shopper})
                    </label>
                    <input
                      id="dp-shopper"
                      type="password"
                      value={shopperDemoPass}
                      onChange={(e) => setShopperDemoPass(e.target.value)}
                      placeholder="Password set in Supabase Auth"
                      className="w-full min-h-[40px] px-3 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="dp-farmer" className="block text-xs font-medium mb-1">
                      Farmer ({DEMO_ACCOUNTS.farmer})
                    </label>
                    <input
                      id="dp-farmer"
                      type="password"
                      value={farmerDemoPass}
                      onChange={(e) => setFarmerDemoPass(e.target.value)}
                      placeholder="Password set in Supabase Auth"
                      className="w-full min-h-[40px] px-3 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="dp-support" className="block text-xs font-medium mb-1">
                      Support ({DEMO_ACCOUNTS.support})
                    </label>
                    <input
                      id="dp-support"
                      type="password"
                      value={supportDemoPass}
                      onChange={(e) => setSupportDemoPass(e.target.value)}
                      placeholder="Password set in Supabase Auth"
                      className="w-full min-h-[40px] px-3 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-1.5 rounded-lg bg-[#1e341d] text-[#f7e7d0] text-xs font-semibold cursor-pointer"
                >
                  Save demo passwords
                </button>
              </form>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {tab === 'signup' && (
            <>
              <div>
                <label htmlFor="auth-name" className="block text-sm font-medium text-[#3d1a06] mb-1.5">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Your name"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06]"
                />
              </div>

              <div>
                <span className="block text-sm font-medium text-[#3d1a06] mb-1.5">
                  I am joining as a
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRole('shopper')}
                    className={`min-h-[44px] px-4 py-2 rounded-xl border text-sm font-semibold cursor-pointer ${
                      role === 'shopper'
                        ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                        : 'bg-[#fcf6ec] text-[#3d1a06] border-[#a89074]'
                    }`}
                  >
                    Shopper
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('farmer')}
                    className={`min-h-[44px] px-4 py-2 rounded-xl border text-sm font-semibold cursor-pointer ${
                      role === 'farmer'
                        ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                        : 'bg-[#fcf6ec] text-[#3d1a06] border-[#a89074]'
                    }`}
                  >
                    Farmer
                  </button>
                </div>
              </div>
            </>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium text-[#3d1a06] mb-1.5">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06]"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-sm font-medium text-[#3d1a06] mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06]"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#3d1a06]/75 hover:text-[#1e341d] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && <ErrorBanner error={error} />}
          {notice && (
            <div className="rounded-xl bg-[#e3ecd9] border border-[#a89074]/40 p-3.5 text-sm text-[#1e341d]">
              {notice}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {tab === 'signin' ? <LogIn className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
            <span>
              {submitting
                ? 'Please wait...'
                : tab === 'signin'
                ? 'Sign in'
                : 'Create account'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}

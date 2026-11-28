import React, { useState } from 'react';
import { Database, Eye } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Logo } from './Logo';

export function ConnectSupabaseScreen() {
  const { saveSupabaseCredentials, enterPreviewMode } = useAuth();
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const res = await saveSupabaseCredentials(url, anonKey);
    setSaving(false);
    if (res.error) {
      setError(res.error);
    }
  };

  return (
    <div className="min-h-screen bg-[#fcf6ec] text-[#3d1a06] flex flex-col justify-center px-4 py-10">
      <div className="max-w-lg w-full mx-auto bg-[#f7e7d0] border border-[#a89074]/40 rounded-2xl p-6 sm:p-8">
        <div className="flex items-center gap-4 mb-6">
          <div className="bg-[#1e341d] p-3 rounded-xl">
            <Logo variant="icon" className="h-10 w-auto text-[#f7e7d0]" />
          </div>
          <div>
            <h1 className="font-serif-brand text-2xl font-bold text-[#1e341d]">Connect Supabase</h1>
            <p className="text-sm text-[#3d1a06]/80">
              Link your Supabase project to enable live data, sign-in, orders, and AI workflows.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="sb-url" className="block text-sm font-medium text-[#3d1a06] mb-1.5">
              Supabase Project URL
            </label>
            <input
              id="sb-url"
              type="url"
              required
              placeholder="https://your-project.supabase.co"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06] text-base"
            />
          </div>

          <div>
            <label htmlFor="sb-anon" className="block text-sm font-medium text-[#3d1a06] mb-1.5">
              Supabase Anon Public Key
            </label>
            <textarea
              id="sb-anon"
              required
              rows={3}
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              value={anonKey}
              onChange={(e) => setAnonKey(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06] text-sm font-mono"
            />
            <p className="mt-1.5 text-xs text-[#3d1a06]/75">
              The anon key is public by design and stored in your browser. Never paste a service-role or AI secret key here.
            </p>
          </div>

          {error && (
            <div role="alert" className="p-3.5 rounded-xl bg-[#f6dcc8] border border-[#a8431f]/40 text-sm text-[#3d1a06]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60 cursor-pointer"
          >
            <Database className="w-4 h-4" />
            <span>{saving ? 'Connecting...' : 'Save and connect'}</span>
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[#a89074]/40">
          <p className="text-sm text-[#3d1a06]/85 mb-3">
            Just exploring? You can browse the sample batches, Carrot Expectation Guide, Impact metrics, and Trust pages in read-only preview mode.
          </p>
          <button
            type="button"
            onClick={enterPreviewMode}
            className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#fcf6ec] text-[#1e341d] border border-[#a89074] font-medium flex items-center justify-center gap-2 hover:bg-[#e3ecd9]/50 cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            <span>Continue in Preview mode (read-only)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

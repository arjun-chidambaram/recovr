import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-ref') &&
    !supabaseAnonKey.includes('your-supabase')
);

export const INITIAL_AUTH_URL =
  typeof window !== 'undefined'
    ? {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      }
    : { pathname: '', search: '', hash: '' };

const isDedicatedAuthCallback =
  typeof window !== 'undefined' && window.location.pathname === '/auth/callback';

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Let AuthCallbackPage explicitly own /auth/callback exchange and error surfacing
      // without silently stripping ?code= before React mounts.
      detectSessionInUrl: !isDedicatedAuthCallback,
      flowType: 'pkce',
    },
  }
);

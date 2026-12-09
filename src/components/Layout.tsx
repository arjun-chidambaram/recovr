import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Compass,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  PlusCircle,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { NOTIFICATIONS_UPDATED_EVENT, fetchUnreadNotificationCount } from '../lib/queries';
import { isSupabaseConfigured } from '../lib/supabase';

export function BrandLogo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 group focus-visible:rounded-lg">
      <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6D4AE0] to-[#8B5CF6] text-white shadow-md">
        <SearchCheck className="h-5 w-5" aria-hidden="true" />
      </div>
      <div>
        <span className="font-display text-xl font-extrabold tracking-tight text-slate-900">
          Recovr
        </span>
        <span className="block text-[11px] font-medium leading-tight text-[#5B35D5]">
          The Lost &amp; Found Detective
        </span>
      </div>
    </Link>
  );
}

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex items-center gap-1.5 rounded-btn px-3 py-2 text-sm font-medium transition-colors ${
    isActive ? 'bg-[#EDE7FF] text-[#4C1D95]' : 'text-slate-700 hover:bg-[#F8F5FF]'
  }`;

const mobileNavLinkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2.5 rounded-btn px-3.5 py-2.5 text-sm font-medium transition-colors ${
    isActive ? 'bg-[#EDE7FF] text-[#4C1D95]' : 'text-slate-700 hover:bg-[#F8F5FF]'
  }`;

export function TopNav() {
  const { user, fullName, isAdmin, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const mobileToggleRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!user || !isSupabaseConfigured) {
      setUnreadCount(0);
      return;
    }
    let active = true;
    const syncCount = (force = false) => {
      fetchUnreadNotificationCount(user.id, force)
        .then((count) => {
          if (active) setUnreadCount(count);
        })
        .catch(() => {
          if (active) setUnreadCount(0);
        });
    };

    syncCount(false);
    const onUpdated = () => syncCount(true);
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    };
  }, [user, location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const drawer = drawerRef.current;
    const focusables = drawer
      ? Array.from(
          drawer.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        )
      : [];
    focusables[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileOpen(false);
        mobileToggleRef.current?.focus();
        return;
      }
      if (e.key === 'Tab' && focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const handleSignOut = async () => {
    setMobileOpen(false);
    await signOut();
    navigate('/');
  };

  const navItems = (
    <>
      <NavLink to="/explore" className={mobileOpen ? mobileNavLinkClass : navLinkClass}>
        <Compass className="h-4 w-4" aria-hidden="true" />
        <span>Explore</span>
      </NavLink>
      <NavLink to="/report/lost" className={mobileOpen ? mobileNavLinkClass : navLinkClass}>
        <PlusCircle className="h-4 w-4" aria-hidden="true" />
        <span>Report Lost</span>
      </NavLink>
      <NavLink to="/report/found" className={mobileOpen ? mobileNavLinkClass : navLinkClass}>
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        <span>Report Found</span>
      </NavLink>
      {user && (
        <>
          <NavLink to="/dashboard" className={mobileOpen ? mobileNavLinkClass : navLinkClass}>
            <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
            <span>Dashboard</span>
            {unreadCount > 0 && (
              <span
                aria-label={`${unreadCount} unread notifications`}
                className="ml-0.5 rounded-full bg-[#6D4AE0] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
              >
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </NavLink>
          <NavLink to="/matches" className={mobileOpen ? mobileNavLinkClass : navLinkClass}>
            <Bell className="h-4 w-4" aria-hidden="true" />
            <span>Matches</span>
          </NavLink>
          {isAdmin && (
            <NavLink to="/admin" className={mobileOpen ? mobileNavLinkClass : navLinkClass}>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Admin</span>
            </NavLink>
          )}
        </>
      )}
    </>
  );

  return (
    <header className="sticky top-0 z-30 border-b border-[#ECE6FB] bg-white/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <BrandLogo />

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1.5">
          {navItems}
        </nav>

        <div className="flex items-center gap-2">
          {user ? (
            <div className="hidden md:flex items-center gap-2">
              <span className="rounded-full border border-[#ECE6FB] bg-[#F8F5FF] px-3 py-1 text-xs font-semibold text-[#4C1D95]">
                {fullName} {isAdmin ? '• Admin' : ''}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                className="recovr-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          ) : (
            <Link
              to="/auth"
              className="recovr-btn-primary hidden md:inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
          )}

          <button
            ref={mobileToggleRef}
            type="button"
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex items-center justify-center rounded-btn border border-[#ECE6FB] bg-white p-2 text-slate-700 hover:bg-[#F8F5FF] md:hidden"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div
          id="mobile-nav"
          ref={drawerRef}
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
          className="border-t border-[#ECE6FB] bg-white px-4 pb-4 pt-3 md:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col space-y-1">
            {navItems}
          </nav>
          <div className="mt-3 border-t border-[#ECE6FB] pt-3">
            {user ? (
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-[#ECE6FB] bg-[#F8F5FF] px-3 py-1 text-xs font-semibold text-[#4C1D95]">
                  {fullName} {isAdmin ? '• Admin' : ''}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="recovr-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </div>
            ) : (
              <Link
                to="/auth"
                className="recovr-btn-primary flex w-full items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-semibold"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Sign in</span>
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

export function PageShell({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    document.title = title
      ? `${title} | Recovr — The Lost & Found Detective`
      : 'Recovr — The Lost & Found Detective';
  }, [title]);

  return (
    <div className="min-h-screen flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-btn focus:bg-[#5B35D5] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <TopNav />
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 focus:outline-none">
        {children}
      </main>
      <footer className="border-t border-[#ECE6FB] bg-white/70 py-5 text-center text-xs text-slate-600">
        <span className="font-semibold text-slate-800">Recovr</span> — The Lost &amp; Found Detective •
        Privacy-first campus recovery powered by Gemini Vision &amp; deterministic verification
      </footer>
    </div>
  );
}

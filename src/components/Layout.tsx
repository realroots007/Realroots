import React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  ClipboardList,
  Database,
  Headphones,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  PlusCircle,
  Shield,
  ShoppingBag,
  ShoppingBasket,
  Sprout,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useBasket } from '../context/BasketContext';
import { Logo } from './Logo';

export function Layout({ children }: { children: React.ReactNode }) {
  const { mode, session, profile, effectiveRole, signOut, openConnectScreen } = useAuth();
  const { totalCount } = useBasket();
  const location = useLocation();
  const navigate = useNavigate();

  const isFarmTabActive = (tab: string) => {
    if (!location.pathname.startsWith('/farm')) return false;
    const params = new URLSearchParams(location.search);
    const current = params.get('tab') || 'overview';
    return current === tab;
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/auth');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#fcf6ec] text-[#3d1a06]">
      {mode === 'preview' && (
        <div className="bg-[#f6dcc8] border-b border-[#a89074]/50 px-4 py-2 text-sm text-[#3d1a06]">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              Preview data. Connect Supabase to go live. (Read-only mode: no sign-in, no ordering.)
            </span>
            <button
              type="button"
              onClick={openConnectScreen}
              className="min-h-[36px] px-3.5 py-1 rounded-lg bg-[#1e341d] text-[#f7e7d0] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Connect Supabase</span>
            </button>
          </div>
        </div>
      )}

      {/* Desktop + Mobile Top Header */}
      <header className="sticky top-0 z-30 bg-[#1e341d] text-[#f7e7d0] border-b border-[#a89074]/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <Link to="/" className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <Logo variant="icon" className="h-10 w-auto text-[#f7e7d0]" />
            <span className="font-serif-brand text-xl font-bold tracking-tight text-[#f7e7d0]">
              Real Roots
            </span>
          </Link>

          {/* Desktop Navigation */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {effectiveRole === 'guest' && (
              <>
                <NavLink to="/" end className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Home
                </NavLink>
                <NavLink to="/shop" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Shop
                </NavLink>
                <NavLink to="/impact" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Impact
                </NavLink>
                <NavLink to="/trust" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Trust and privacy
                </NavLink>
              </>
            )}

            {effectiveRole === 'shopper' && (
              <>
                <NavLink to="/" end className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Home
                </NavLink>
                <NavLink to="/shop" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Shop
                </NavLink>
                <NavLink to="/basket" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Basket{totalCount > 0 ? ` (${totalCount})` : ''}
                </NavLink>
                <NavLink to="/orders" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Orders
                </NavLink>
                <NavLink to="/support" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Support
                </NavLink>
              </>
            )}

            {effectiveRole === 'farmer' && (
              <>
                <Link to="/farm?tab=overview" className={`whitespace-nowrap hover:underline ${isFarmTabActive('overview') ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Overview
                </Link>
                <Link to="/farm?tab=new" className={`whitespace-nowrap hover:underline ${isFarmTabActive('new') ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  New batch
                </Link>
                <Link to="/farm?tab=review" className={`whitespace-nowrap hover:underline ${isFarmTabActive('review') ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Review guide
                </Link>
                <Link to="/farm?tab=orders" className={`whitespace-nowrap hover:underline ${isFarmTabActive('orders') ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Farm orders
                </Link>
              </>
            )}

            {effectiveRole === 'support' && (
              <>
                <NavLink to="/desk" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Support desk
                </NavLink>
                <NavLink to="/shop" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Shop
                </NavLink>
                <NavLink to="/impact" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Impact
                </NavLink>
                <NavLink to="/trust" className={({ isActive }) => `whitespace-nowrap hover:underline ${isActive ? 'underline underline-offset-4' : 'text-[#f7e7d0]/90'}`}>
                  Trust and privacy
                </NavLink>
              </>
            )}
          </nav>

          {/* Right Action */}
          <div className="flex items-center gap-3 shrink-0">
            {mode === 'connected' && (profile || session) ? (
              <div className="flex items-center gap-2 sm:gap-3">
                <span className="hidden lg:inline text-xs text-[#f7e7d0]/85 whitespace-nowrap">
                  {profile?.full_name || session?.user?.email || 'Account'}
                  {profile?.role ? ` · ${profile.role}` : ''}
                </span>
                <Link
                  to="/auth"
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#f7e7d0] text-[#1e341d] hover:opacity-95 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Switch account</span>
                  <span className="sm:hidden">Switch</span>
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#fcf6ec]/10 hover:bg-[#fcf6ec]/20 text-[#f7e7d0] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign out</span>
                </button>
              </div>
            ) : mode === 'connected' ? (
              <Link
                to="/auth"
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#f7e7d0] text-[#1e341d] text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign in</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={openConnectScreen}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#f7e7d0] text-[#1e341d] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Database className="w-4 h-4" />
                <span>Go live</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 pb-24 md:pb-12">
        {children}
      </main>

      {/* Forest Footer */}
      <footer className="bg-[#1e341d] text-[#f7e7d0] border-t border-[#a89074]/30 pb-20 md:pb-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 md:grid-cols-3 gap-8 items-start">
          <div className="flex items-center gap-4">
            <Logo variant="primary" className="h-24 w-auto text-[#f7e7d0] shrink-0" />
            <div>
              <p className="font-serif-brand text-xl font-bold text-[#f7e7d0]">
                Real Food. A Brighter Future.
              </p>
              <p className="text-xs text-[#f7e7d0]/80 mt-1">
                LOCAL FARMS + REAL FOOD + STRONGER COMMUNITIES
              </p>
            </div>
          </div>

          <div className="space-y-2 text-sm">
            <div className="font-semibold text-[#f7e7d0]">Explore</div>
            <ul className="space-y-1.5 text-[#f7e7d0]/90">
              <li>
                <Link to="/impact" className="hover:underline">
                  Impact and pilot metrics
                </Link>
              </li>
              <li>
                <Link to="/trust" className="hover:underline">
                  Trust and privacy
                </Link>
              </li>
              <li>
                <Link to="/shop" className="hover:underline">
                  This week&apos;s batches
                </Link>
              </li>
            </ul>
          </div>

          <div className="text-sm text-[#f7e7d0]/85 space-y-2">
            <div className="font-semibold text-[#f7e7d0]">Project team</div>
            <p>
              Team: Rashmi Ram, Rashmi A S, Mrunal Gandhi, Manisha Basu, Sristika B, Deepika Badkar
            </p>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (max 5 items) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#fcf6ec]/95 backdrop-blur-md border-t border-[#a89074]/40 h-16 px-1 flex items-center justify-around"
      >
        {effectiveRole === 'guest' && (
          <>
            <MobileTab to="/" icon={<Home className="w-5 h-5" />} label="Home" end />
            <MobileTab to="/shop" icon={<ShoppingBag className="w-5 h-5" />} label="Shop" />
            <MobileTab to="/impact" icon={<TrendingUp className="w-5 h-5" />} label="Impact" />
            <MobileTab to="/trust" icon={<Shield className="w-5 h-5" />} label="Trust" />
            {mode === 'connected' ? (
              <MobileTab to="/auth" icon={<LogIn className="w-5 h-5" />} label="Sign in" />
            ) : (
              <button
                type="button"
                onClick={openConnectScreen}
                className="min-h-[44px] min-w-[44px] flex flex-col items-center justify-center text-[11px] font-medium text-[#1e341d]"
              >
                <Database className="w-5 h-5" />
                <span className="mt-0.5">Connect</span>
              </button>
            )}
          </>
        )}

        {effectiveRole === 'shopper' && (
          <>
            <MobileTab to="/" icon={<Home className="w-5 h-5" />} label="Home" end />
            <MobileTab to="/shop" icon={<ShoppingBag className="w-5 h-5" />} label="Shop" />
            <MobileTab
              to="/basket"
              icon={<ShoppingBasket className="w-5 h-5" />}
              label={totalCount > 0 ? `Basket (${totalCount})` : 'Basket'}
            />
            <MobileTab to="/orders" icon={<ClipboardList className="w-5 h-5" />} label="Orders" />
            <MobileTab to="/support" icon={<Headphones className="w-5 h-5" />} label="Support" />
          </>
        )}

        {effectiveRole === 'farmer' && (
          <>
            <MobileFarmTab to="/farm?tab=overview" active={isFarmTabActive('overview')} icon={<LayoutDashboard className="w-5 h-5" />} label="Overview" />
            <MobileFarmTab to="/farm?tab=new" active={isFarmTabActive('new')} icon={<PlusCircle className="w-5 h-5" />} label="New batch" />
            <MobileFarmTab to="/farm?tab=review" active={isFarmTabActive('review')} icon={<Sprout className="w-5 h-5" />} label="Review" />
            <MobileFarmTab to="/farm?tab=orders" active={isFarmTabActive('orders')} icon={<ClipboardList className="w-5 h-5" />} label="Orders" />
            <MobileTab to="/auth" icon={<ArrowLeftRight className="w-5 h-5" />} label="Switch" />
          </>
        )}

        {effectiveRole === 'support' && (
          <>
            <MobileTab to="/desk" icon={<Headphones className="w-5 h-5" />} label="Desk" />
            <MobileTab to="/shop" icon={<ShoppingBag className="w-5 h-5" />} label="Shop" />
            <MobileTab to="/impact" icon={<TrendingUp className="w-5 h-5" />} label="Impact" />
            <MobileTab to="/trust" icon={<Shield className="w-5 h-5" />} label="Trust" />
            <MobileTab to="/auth" icon={<ArrowLeftRight className="w-5 h-5" />} label="Switch" />
          </>
        )}
      </nav>
    </div>
  );
}

function MobileTab({
  to,
  icon,
  label,
  end,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `min-h-[44px] min-w-[44px] px-2 flex flex-col items-center justify-center text-[11px] font-medium whitespace-nowrap ${
          isActive ? 'text-[#1e341d] font-bold' : 'text-[#3d1a06]/75'
        }`
      }
    >
      {icon}
      <span className="mt-0.5">{label}</span>
    </NavLink>
  );
}

function MobileFarmTab({
  to,
  active,
  icon,
  label,
}: {
  to: string;
  active: boolean;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <Link
      to={to}
      className={`min-h-[48px] min-w-[48px] px-2 flex flex-col items-center justify-center text-[11px] font-medium whitespace-nowrap ${
        active ? 'text-[#1e341d] font-bold' : 'text-[#3d1a06]/75'
      }`}
    >
      {icon}
      <span className="mt-0.5">{label}</span>
    </Link>
  );
}

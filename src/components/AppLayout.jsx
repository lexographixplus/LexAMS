import { useState, useEffect, useRef } from 'react';
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { PRO_TRIAL_DAYS, isTrialingSubscription, trialDaysLabel, trialDaysRemaining } from '../../shared/trial.js';
import useDocumentTitle from '../lib/useDocumentTitle';
import CommandPalette from './CommandPalette';
import '../shell.css';
import {
  LayoutDashboard, CalendarRange, Users, Award, FileBarChart,
  ClipboardCheck, GraduationCap, Settings, UsersRound, Mail,
  CreditCard, LogOut, Menu, ShieldCheck, X, Search, Plus,
  CalendarPlus, UserPlus, ChevronDown,
} from 'lucide-react';

// Grouped by the job people come to do, not listed flat. Order inside a group
// follows the life of an activity.
const navGroups = [
  { label: 'Run', items: [
    { to: '/app', icon: LayoutDashboard, label: 'Dashboard', end: true },
    { to: '/app/activities', icon: CalendarRange, label: 'Activities' },
    { to: '/app/participants', icon: Users, label: 'Participants' },
  ] },
  { label: 'Engage', items: [
    { to: '/app/surveys', icon: ClipboardCheck, label: 'Surveys' },
    { to: '/app/assessments', icon: GraduationCap, label: 'Assessments' },
    { to: '/app/certificates', icon: Award, label: 'Certificates' },
    { to: '/app/communications', icon: Mail, label: 'Communications', proOnly: true },
  ] },
  { label: 'Insights', items: [
    { to: '/app/reports', icon: FileBarChart, label: 'Reports' },
  ] },
  { label: 'Admin', items: [
    { to: '/app/team', icon: UsersRound, label: 'Team', proOnly: true },
    { to: '/app/settings', icon: Settings, label: 'Settings' },
    { to: '/app/billing', icon: CreditCard, label: 'Billing & plan' },
  ] },
];

const pageTitles = {
  '/app': 'Dashboard',
  '/app/activities': 'Activities',
  '/app/participants': 'Participants',
  '/app/surveys': 'Surveys',
  '/app/assessments': 'Assessments',
  '/app/certificates': 'Certificates',
  '/app/communications': 'Communications',
  '/app/reports': 'Reports',
  '/app/team': 'Team',
  '/app/settings': 'Settings',
  '/app/billing': 'Billing & plan',
  '/app/account': 'My account',
  '/app/admin/billing': 'Billing administration',
};

const newActions = [
  { label: 'New activity', icon: CalendarPlus, to: '/app/activities' },
  { label: 'Add participant', icon: UserPlus, to: '/app/participants' },
  { label: 'New survey', icon: ClipboardCheck, to: '/app/surveys' },
  { label: 'New assessment', icon: GraduationCap, to: '/app/assessments' },
  { label: 'Issue certificates', icon: Award, to: '/app/certificates' },
];

function NewMenu() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = event => { if (ref.current && !ref.current.contains(event.target)) setOpen(false); };
    const onKey = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="lx-new" ref={ref}>
      <button type="button" className="lx-btn lx-btn-primary lx-new-trigger" aria-label="Create new" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <Plus size={16} aria-hidden="true" /> <span className="lx-new-label">New</span> <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="lx-new-menu" role="menu" aria-label="Create">
          {newActions.map(action => (
            <button key={action.label} type="button" role="menuitem" onClick={() => { setOpen(false); navigate(action.to); }}>
              <action.icon size={16} aria-hidden="true" /> {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PlanCard({ billing, isPro }) {
  const subscription = billing?.subscription;
  const isTrialing = isTrialingSubscription(subscription);
  const trialDays = subscription?.trial_days_remaining
    ?? trialDaysRemaining(subscription?.trial_ends_at || subscription?.current_period_end);

  if (isTrialing) {
    const left = Math.max(0, Math.min(PRO_TRIAL_DAYS, Number(trialDays) || 0));
    const used = Math.round(((PRO_TRIAL_DAYS - left) / PRO_TRIAL_DAYS) * 100);
    return (
      <div className="lx-plan-card">
        <div className="lx-plan-card-head"><span>Pro trial</span><strong>{trialDaysLabel(trialDays)}</strong></div>
        <p>Every Pro feature is on. The workspace moves to Free when the trial ends unless you upgrade.</p>
        <div className="lx-plan-meter" role="img" aria-label={`${used}% of the trial used`}><i style={{ width: `${used}%` }} /></div>
        <NavLink to="/app/billing" className="lx-plan-link">View plan</NavLink>
      </div>
    );
  }
  if (isPro) {
    return (
      <div className="lx-plan-card">
        <div className="lx-plan-card-head"><span>Pro plan</span></div>
        <p>All features are unlocked for this workspace.</p>
        <NavLink to="/app/billing" className="lx-plan-link">Billing &amp; plan</NavLink>
      </div>
    );
  }
  return (
    <div className="lx-plan-card">
      <div className="lx-plan-card-head"><span>Free plan</span></div>
      <p>Communications, team roles and awards come with Pro.</p>
      <NavLink to="/app/billing" className="lx-plan-link lx-plan-link-accent">Upgrade to Pro</NavLink>
    </div>
  );
}

export default function AppLayout() {
  const { user, profile, billing, signOut, isPro } = useAuth();
  const { error: dataError, refetch } = useData();
  const orgName = profile?.org_name || 'Your workspace';
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => { setSidebarOpen(false); setSearchOpen(false); }, [location.pathname]);

  useEffect(() => {
    const onKey = event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const userName = profile?.full_name || user?.user_metadata?.full_name || 'Admin User';
  const role = profile?.role || 'Institution Administrator';
  const groups = navGroups
    .map(group => ({ ...group, items: group.items.filter(item => !item.proOnly || isPro) }))
    .filter(group => group.items.length);
  if (profile?.platform_admin) {
    groups[groups.length - 1].items.push({ to: '/app/admin/billing', icon: ShieldCheck, label: 'Billing admin' });
  }
  const initials = userName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();

  const isActivityDetail = location.pathname.startsWith('/app/activities/');
  // Null for any address the shell does not recognise, so the not-found screen
  // rendered inside it keeps the title it set for itself.
  const knownTitle = pageTitles[location.pathname] || (isActivityDetail ? 'Activity' : null);
  useDocumentTitle(knownTitle);

  // The trail lists a page's ancestors only; the dashboard is the root and has none.
  const crumbs = [];
  if (isActivityDetail) crumbs.push({ label: 'Activities', to: '/app/activities' });

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  const sidebarContent = (
    <>
      <div className="lx-side-brand">
        <div>
          <div className="lx-side-wordmark">LexAMS</div>
          <div className="lx-side-byline">by LexoGraphix Plus</div>
        </div>
        <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Close navigation menu" className="lx-side-close"><X size={20} /></button>
      </div>

      <div className="lx-side-workspace" title={orgName}>{orgName}</div>

      <nav aria-label="Workspace sections" className="lx-side-nav">
        {groups.map(group => (
          <div key={group.label} className="lx-side-group">
            <div className="lx-side-group-label" aria-hidden="true">{group.label}</div>
            {group.items.map(item => (
              <NavLink key={item.to} to={item.to} end={item.end} className="lx-side-link">
                <item.icon size={18} aria-hidden="true" />{item.label}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="lx-side-foot">
        <PlanCard billing={billing} isPro={isPro} />
        <button type="button" onClick={signOut} className="lx-side-signout"><LogOut size={14} aria-hidden="true" /> Sign out</button>
      </div>
    </>
  );

  return (
    <>
      <a className="lx-skip-link" href="#main-content">Skip to main content</a>
      <div className="lx-app lx-shell">
        <aside className="lx-sidebar lx-sidebar-desktop">{sidebarContent}</aside>
        {sidebarOpen && <>
          <div className="lx-sidebar-overlay" onClick={() => setSidebarOpen(false)} />
          <aside className="lx-sidebar lx-sidebar-mobile">{sidebarContent}</aside>
        </>}

        <div className="lx-panel">
          <header className="lx-topbar">
            <div className="lx-topbar-start">
              <button type="button" className="lx-hamburger" aria-label="Open navigation menu" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(true)}><Menu size={22} /></button>
              <button type="button" className="lx-search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search activities, people and certificates">
                <Search size={18} aria-hidden="true" />
                <span className="lx-search-placeholder">Search activities, people, certificates…</span>
                <kbd aria-hidden="true">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
              </button>
            </div>
            <div className="lx-topbar-end">
              <NewMenu />
              <NavLink to="/app/account" className="lx-user" aria-label="Open My account" title="My account">
                <span className="lx-avatar" aria-hidden="true">{initials}</span>
                <span className="lx-user-text">
                  <span className="lx-user-name">{userName}</span>
                  <span className="lx-user-role">{role}</span>
                </span>
              </NavLink>
            </div>
          </header>

          <div className="lx-scroll">
            <main id="main-content" tabIndex={-1} className="lx-main">
              {crumbs.length > 0 && (
                <nav aria-label="Breadcrumb" className="lx-crumbs lx-main-crumbs">
                  <ol>
                    {crumbs.map((crumb, index) => (
                      <li key={crumb.label} className={index === crumbs.length - 1 ? 'lx-crumb-parent' : undefined}>
                        <NavLink to={crumb.to}>{crumb.label}</NavLink>
                      </li>
                    ))}
                  </ol>
                </nav>
              )}
              {dataError && (
                <div role="alert" className="lx-shell-alert">
                  <span><strong>Workspace data could not be loaded.</strong> {dataError}</span>
                  <button type="button" onClick={refetch}>Try again</button>
                </div>
              )}
              <Outlet />
            </main>
          </div>
        </div>
      </div>
      {searchOpen && <CommandPalette onClose={() => setSearchOpen(false)} groups={groups} />}
    </>
  );
}

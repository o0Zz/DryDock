import {
  Anchor,
  Globe,
  Layers,
  LayoutDashboard,
  Menu,
  Boxes,
  ShieldCheck,
  Settings as SettingsIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import FilterBar from "./components/FilterBar";
import JobsIndicator from "./components/JobsIndicator";
import UserMenu from "./components/UserMenu";
import { RESOURCE_PATHS } from "./components/ResourceTabs";
import { useT } from "./i18n";
import ContainerDetail from "./pages/ContainerDetail";
import Dashboard from "./pages/Dashboard";
import Fail2banJail from "./pages/Fail2banJail";
import Images from "./pages/Images";
import Login from "./pages/Login";
import NewProject from "./pages/NewProject";
import Networks from "./pages/Networks";
import ProjectDetail from "./pages/ProjectDetail";
import Stacks from "./pages/Stacks";
import Proxy from "./pages/Proxy";
import Security from "./pages/Security";
import Account from "./pages/Account";
import ChangeDefaultPassword from "./pages/ChangeDefaultPassword";
import Settings from "./pages/Settings";
import VolumeFiles from "./pages/VolumeFiles";
import Volumes from "./pages/Volumes";

export default function App() {
  const { user, loading } = useAuth();
  const t = useT();
  // Phone layout: the sidebar is a drawer, closed again after each navigation.
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);

  if (loading) {
    return <div className="login-screen muted">{t("Loading…")}</div>;
  }

  if (!user) {
    return <Login />;
  }

  if (user.must_change_password) {
    return <ChangeDefaultPassword />;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <button
            type="button"
            className="secondary small icon-only menu-toggle"
            aria-label={t("Menu")}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Menu size={18} />
          </button>
          <Anchor size={22} />
          DryDock <span className="version">v{__APP_VERSION__}</span>
        </div>
        <FilterBar />
        <div className="topbar-user">
          <JobsIndicator />
          <UserMenu />
        </div>
      </header>
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={menuOpen ? "sidebar open" : "sidebar"}>
        {/* Grouped by DryDock's three jobs: run, expose, secure. */}
        <nav>
          <NavLink to="/" end>
            <LayoutDashboard size={18} /> {t("Dashboard")}
          </NavLink>
          <div className="nav-group">{t("Run")}</div>
          {/* A container page belongs to its stack. */}
          <NavLink
            to="/projects"
            className={({ isActive }) =>
              isActive || location.pathname.startsWith("/containers") ? "active" : undefined
            }
          >
            <Boxes size={18} /> {t("Stacks")}
          </NavLink>
          {/* Images, Volumes and Networks are the tabs of one page. */}
          <NavLink
            to="/images"
            className={() =>
              RESOURCE_PATHS.some((path) => location.pathname.startsWith(path))
                ? "active"
                : undefined
            }
          >
            <Layers size={18} /> {t("Resources")}
          </NavLink>
          <div className="nav-group">{t("Expose")}</div>
          <NavLink to="/proxy">
            <Globe size={18} /> {t("Proxy")}
          </NavLink>
          <div className="nav-group">{t("Secure")}</div>
          <NavLink to="/security">
            <ShieldCheck size={18} /> {t("Security")}
          </NavLink>
          <div className="nav-separator" />
          <NavLink to="/settings">
            <SettingsIcon size={18} /> {t("Settings")}
          </NavLink>
        </nav>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/projects" element={<Stacks />} />
          <Route path="/projects/new" element={<NewProject />} />
          <Route path="/projects/:id" element={<ProjectDetail />} />
          <Route path="/containers" element={<Navigate to="/projects?view=containers" replace />} />
          <Route path="/containers/:id" element={<ContainerDetail />} />
          <Route path="/volumes" element={<Volumes />} />
          {user.is_admin && <Route path="/volumes/:name" element={<VolumeFiles />} />}
          <Route path="/networks" element={<Networks />} />
          <Route path="/proxy" element={<Proxy />} />
          {user.is_admin && <Route path="/security/jails/new" element={<Fail2banJail />} />}
          {user.is_admin && <Route path="/security/jails/:name" element={<Fail2banJail />} />}
          <Route path="/images" element={<Images />} />
          <Route path="/scans" element={<Navigate to="/images" replace />} />
          <Route path="/security" element={<Security />} />
          <Route path="/host" element={<Navigate to="/security" replace />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/account" element={<Account />} />
          <Route path="/logs" element={<Navigate to="/settings?tab=logs" replace />} />
          <Route path="/users" element={<Navigate to="/settings?tab=users" replace />} />
        </Routes>
      </main>
    </div>
  );
}

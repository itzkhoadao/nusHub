import { useEffect,useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import MobileNav from "./MobileNav";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import {
  currentUserKey,
  getCurrentUserProfile,
} from "../../utils/currentUserApi";
import { getAuthToken } from "../../utils/authStorage";

type AppShellProps = {
  children: ReactNode;
  contextualPlaceholder?: string;
  onSearchChange?: (value: string) => void;
  onSearchClear?: () => void;
  onSearchSubmit?: (value: string) => void;
  searchValue?: string;
  user?: unknown;
  sidebar?: ReactNode;
  sidebarSize?: "default" | "compact";
};

export default function AppShell({
  children,
  contextualPlaceholder = "Search NUSHub",
  onSearchChange,
  onSearchClear,
  onSearchSubmit,
  searchValue = "",
  user,
  sidebar,
  sidebarSize = "default",
}: AppShellProps) {
  const navigate = useNavigate();
  const [online,setOnline]=useState(navigator.onLine);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener("online",update);window.addEventListener("offline",update);return()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);};},[]);
  const currentUserQuery = useQuery({
    queryKey: currentUserKey,
    queryFn: getCurrentUserProfile,
    enabled: Boolean(getAuthToken()),
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    staleTime: 30 * 1000,
  });
  const shellUser = currentUserQuery.data || user;

  return (
    <div className="app-page flex">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] app-button-primary">Skip to content</a>
      <Sidebar onCreatePost={() => navigate("/create-post")} />

      <div className="min-w-0 flex-1 pb-24 lg:pb-0">
        <Topbar
          contextualPlaceholder={contextualPlaceholder}
          onSearchChange={onSearchChange}
          onSearchClear={onSearchClear}
          onSearchSubmit={onSearchSubmit}
          searchValue={searchValue}
          user={shellUser}
        />
        <main id="main-content" tabIndex={-1} className="app-container py-6 lg:py-8">
          {!online&&<p role="status" className="mb-4 rounded border border-amber-500 p-3">You are offline. Reconnect to refresh content or save changes.</p>}
          {sidebar ? (
            <div
              className={`grid gap-6 ${
                sidebarSize === "compact"
                  ? "xl:grid-cols-[minmax(0,1fr)_17rem]"
                  : "xl:grid-cols-[minmax(0,1fr)_22rem]"
              }`}
            >
              <div className="min-w-0">{children}</div>
              <aside className="hidden xl:block">{sidebar}</aside>
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      <MobileNav />
    </div>
  );
}

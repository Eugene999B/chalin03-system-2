import { useEffect, useId, useRef, useState } from "react";
import { Link,useLocation } from "react-router";
import InstallAppButton from "./InstallAppButton";
import SidebarAccountIcon from "./SidebarAccountIcon";

export default function SidebarAccountMenu({
  displayName,
  userInitials,
  role,
  currentStoreCode,
  onNavigate,
  onLogout,
}) {
  const [open, setOpen] = useState(false);
  const location=useLocation();
  const returnState={returnTo:location.pathname+location.search};
  const panelRef = useRef(null);
  const triggerRef=useRef(null);
  const actionsId=useId();

  useEffect(() => {
    if(!open)return;
    function closeOutside(event) {
      if (panelRef.current && !panelRef.current.contains(event.target)) setOpen(false);
    }
    function closeEscape(event) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  function navigateToSetting(){
    setOpen(false);
    onNavigate?.();
  }

  return (
    <div className={`compact-account-shell ${open?"is-open":""}`} ref={panelRef}>
      <button
        type="button"
        ref={triggerRef}
        className={`compact-account-trigger ${open ? "open" : ""}`}
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={actionsId}
        aria-label={`Account options for ${displayName}`}
      >
        <span className="premium-avatar" aria-hidden="true">{userInitials}</span>
        <span className="compact-account-copy">
          <strong>{displayName}</strong>
          <small>{String(role || "Staff").toUpperCase()} · {currentStoreCode}</small>
        </span>
        <span className="compact-account-chevron"><SidebarAccountIcon name={open?"down":"up"}/></span>
      </button>

      {/* Mount once so the browser's installation event is captured even
          before the account panel is opened. */}
      <section id={actionsId} className="compact-account-menu" aria-label="Account actions" hidden={!open}>
        <div className="compact-account-heading">Account</div>
        <div className="compact-account-actions">
          <Link className="compact-account-action" to="/account-security" state={returnState} onClick={navigateToSetting}>
            <span className="compact-account-icon"><SidebarAccountIcon name="shield"/></span>
            <span className="compact-account-action-copy"><strong>Account security</strong><small>Authenticator &amp; recovery</small></span>
            <span className="compact-account-action-arrow"><SidebarAccountIcon name="right"/></span>
          </Link>
          <Link className="compact-account-action" to="/account-security#passkeys" state={returnState} onClick={navigateToSetting}>
            <span className="compact-account-icon"><SidebarAccountIcon name="devices"/></span>
            <span className="compact-account-action-copy"><strong>Passkeys &amp; devices</strong><small>Manage trusted sign-in devices</small></span>
            <span className="compact-account-action-arrow"><SidebarAccountIcon name="right"/></span>
          </Link>
          <InstallAppButton />
        </div>
        <button
          type="button"
          className="compact-account-action logout"
          onClick={() => {
            setOpen(false);
            onLogout();
          }}
        >
          <span className="compact-account-icon"><SidebarAccountIcon name="logout"/></span>
          <span className="compact-account-action-copy"><strong>Logout</strong><small>End your secure session</small></span>
          <span className="compact-account-action-arrow"><SidebarAccountIcon name="right"/></span>
        </button>
      </section>
    </div>
  );
}

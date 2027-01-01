import { useEffect, useState } from "react";
import SidebarAccountIcon from "./SidebarAccountIcon";

const INSTALL_STORAGE_KEY = "chalin03_app_installed";

function isStandaloneApp() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function isIosDevice() {
  const userAgent = window.navigator.userAgent.toLowerCase();

  const normalIos =
    userAgent.includes("iphone") ||
    userAgent.includes("ipad") ||
    userAgent.includes("ipod");

  const ipadDesktopMode =
    window.navigator.platform === "MacIntel" &&
    window.navigator.maxTouchPoints > 1;

  return normalIos || ipadDesktopMode;
}

function getStoredInstalledStatus() {
  return localStorage.getItem(INSTALL_STORAGE_KEY) === "yes";
}

function saveInstalledStatus() {
  localStorage.setItem(INSTALL_STORAGE_KEY, "yes");
}

export default function InstallAppButton() {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const alreadyInstalled = isStandaloneApp() || getStoredInstalledStatus();

    if (alreadyInstalled) {
      setIsInstalled(true);
      saveInstalledStatus();
    }

    function handleBeforeInstallPrompt(event) {
      event.preventDefault();
      setInstallPrompt(event);
      setMessage("");
      setIsInstalled(false);
    }

    function handleInstalled() {
      saveInstalledStatus();
      setIsInstalled(true);
      setInstallPrompt(null);
      setMessage(
        "✅ Chalin 03 app has been installed successfully. The same app can be used for all stores your account can access."
      );
    }

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt
      );
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  async function handleInstallClick() {
    setMessage("");

    if (isInstalled || getStoredInstalledStatus() || isStandaloneApp()) {
      setIsInstalled(true);
      saveInstalledStatus();
      setMessage(
        "✅ Chalin 03 app is already installed on this device. Open it from your desktop, Start menu, taskbar, or phone Home Screen."
      );
      return;
    }

    if (installPrompt) {
      installPrompt.prompt();

      const result = await installPrompt.userChoice;

      if (result.outcome === "accepted") {
        saveInstalledStatus();
        setIsInstalled(true);
        setMessage(
          "✅ Chalin 03 app has been installed successfully. Login and choose the correct store before working."
        );
      } else {
        setMessage("Installation was cancelled.");
      }

      setInstallPrompt(null);
      return;
    }

    if (isIosDevice()) {
      setMessage(
        "On iPhone/iPad: open Chalin 03 in Safari, tap Share, then choose Add to Home Screen. After adding it, open the app from your Home Screen and select the correct store when logging in."
      );
      return;
    }

    setMessage(
      "Use Chrome/Edge address-bar install icon, or browser menu → Install app. The installed app is for the full Chalin 03 system, not only one store."
    );
  }

  return (
    <div className="compact-account-install">
      <button
        type="button"
        className="compact-account-action install-app-button"
        onClick={handleInstallClick}
        disabled={isInstalled}
      >
        <span className="compact-account-icon"><SidebarAccountIcon name={isInstalled?"installed":"install"}/></span>
        <span className="compact-account-action-copy">
          <strong>{isInstalled ? "App installed" : "Install app"}</strong>
          <small>{isInstalled?"Available on this device":"Add Chalin 03 to your home screen"}</small>
        </span>
        {!isInstalled&&<span className="compact-account-action-arrow"><SidebarAccountIcon name="right"/></span>}
      </button>
      {message&&<p className="compact-account-install-note" role="status">{message}</p>}
    </div>
  );
}

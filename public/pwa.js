/* Digital Intelligency Academy — installation PWA intégrée à l'interface. */
(() => {
  const isLocalhost = ["localhost", "127.0.0.1"].includes(location.hostname);
  if ("serviceWorker" in navigator && (location.protocol === "https:" || isLocalhost)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(error => {
        console.warn("PWA: enregistrement du service worker impossible", error);
      });
    });
  }

  let installPrompt = null;
  let helpDialog = null;

  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent || "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  function createHelpDialog() {
    if (helpDialog) return helpDialog;

    const style = document.createElement("style");
    style.id = "dia-pwa-install-styles";
    style.textContent = `
      .dia-install-help{position:fixed;z-index:10050;inset:0;background:rgba(14,9,29,.68);display:grid;place-items:center;padding:18px;font:14px/1.6 system-ui,sans-serif}
      .dia-install-help[hidden]{display:none}
      .dia-install-help-card{max-width:440px;width:100%;background:#fff;color:#241c35;border-radius:18px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.28)}
      .dia-install-help-card h2{margin:0 0 10px;font-size:21px;color:#17102f}
      .dia-install-help-card p{margin:10px 0;color:#5d5869}
      .dia-install-help-card .dia-install-note{background:#f5f1fb;border-radius:10px;padding:11px 13px;font-size:12px}
      .dia-install-help-actions{display:flex;justify-content:flex-end;margin-top:18px}
      .dia-install-help-actions button{border:0;border-radius:10px;padding:11px 17px;background:#17102f;color:white;font-weight:700;cursor:pointer}
    `;
    document.head.appendChild(style);

    helpDialog = document.createElement("div");
    helpDialog.className = "dia-install-help";
    helpDialog.hidden = true;
    helpDialog.innerHTML = `
      <section class="dia-install-help-card" role="dialog" aria-modal="true" aria-labelledby="dia-install-title">
        <h2 id="dia-install-title">Installer Digital Intelligency Academy</h2>
        <div class="dia-install-instructions"></div>
        <div class="dia-install-help-actions"><button type="button">Compris</button></div>
      </section>`;
    document.body.appendChild(helpDialog);

    const instructions = helpDialog.querySelector(".dia-install-instructions");
    if (isIOS()) {
      instructions.innerHTML = `
        <p><b>Sur iPhone ou iPad :</b> ouvrez cette plateforme dans Safari, touchez le bouton <b>Partager</b>, puis choisissez <b>Sur l'écran d'accueil</b>. Confirmez avec <b>Ajouter</b>.</p>
        <p class="dia-install-note">L'installation sur iPhone se fait depuis le menu Partager de Safari. Revenez ensuite sur l'écran d'accueil pour ouvrir l'application.</p>`;
    } else if (/android/i.test(navigator.userAgent || "")) {
      instructions.innerHTML = `
        <p><b>Sur Android :</b> ouvrez cette plateforme dans Google Chrome. Touchez le menu <b>⋮</b>, puis <b>Installer l'application</b> ou <b>Ajouter à l'écran d'accueil</b>.</p>
        <p class="dia-install-note">Si l'option n'apparaît pas, vérifiez que vous utilisez l'adresse HTTPS de la plateforme et réessayez avec Chrome.</p>`;
    } else {
      instructions.innerHTML = `
        <p>Ouvrez cette plateforme dans un navigateur compatible, par exemple Chrome ou Edge. Dans le menu du navigateur, choisissez <b>Installer l'application</b> ou <b>Installer ce site comme application</b>.</p>
        <p class="dia-install-note">L'installation nécessite que la plateforme soit publiée en HTTPS et que le navigateur prenne en charge les applications web.</p>`;
    }

    helpDialog.querySelector("button").addEventListener("click", () => { helpDialog.hidden = true; });
    helpDialog.addEventListener("click", event => { if (event.target === helpDialog) helpDialog.hidden = true; });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && helpDialog && !helpDialog.hidden) helpDialog.hidden = true;
    });
    return helpDialog;
  }

  function setInstalledState() {
    document.querySelectorAll("[data-install-app]").forEach(button => {
      button.textContent = "✓ Application installée";
      button.disabled = true;
      button.setAttribute("aria-label", "Digital Intelligency Academy est déjà installée");
      button.classList.add("is-installed");
    });
  }

  async function handleInstallClick() {
    if (isStandalone()) {
      setInstalledState();
      return;
    }
    if (installPrompt) {
      const promptEvent = installPrompt;
      installPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === "accepted") setInstalledState();
      } catch (error) {
        console.warn("PWA: affichage de la demande d'installation impossible", error);
        createHelpDialog().hidden = false;
      }
      return;
    }
    createHelpDialog().hidden = false;
  }

  function bindInstallButtons() {
    document.querySelectorAll("[data-install-app]").forEach(button => {
      button.addEventListener("click", handleInstallClick);
    });
    if (isStandalone()) setInstalledState();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindInstallButtons, { once: true });
  } else {
    bindInstallButtons();
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
    document.querySelectorAll("[data-install-app]").forEach(button => {
      button.title = "Installer Digital Intelligency Academy sur cet appareil";
    });
  });

  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    setInstalledState();
  });
})();

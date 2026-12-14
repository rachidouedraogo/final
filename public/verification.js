(() => {
  const root = document.querySelector("#verificationContent");
  const code = new URLSearchParams(location.search).get("code") || "";
  const safe = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  if (!code) {
    root.innerHTML = "<h1>Code absent</h1><p class=\"muted\">Ajoutez le code figurant sur le certificat pour vérifier son authenticité.</p>";
    return;
  }
  fetch("/api/verification/" + encodeURIComponent(code), { cache: "no-store" })
    .then(async (response) => ({ ok: response.ok, data: await response.json() }))
    .then(({ ok, data }) => {
      if (!ok || !data.valide) {
        root.innerHTML = `<div class="verification-symbol" style="background:#fff0ef;color:#b44d4b">×</div><h1>Certificat non vérifié</h1><p class="muted">${safe(data.message || "Ce code n'est associé à aucun certificat valide.")}</p><div class="verification-details">Code recherché : <b>${safe(code)}</b></div>`;
        return;
      }
      root.innerHTML = `<div class="verification-symbol">✓</div><h1>Certificat authentique</h1><p class="muted">Ce certificat est enregistré dans la base de données de Digital Intelligency Academy et son statut est valide.</p><div class="verification-details"><div>Code : <b>${safe(data.code)}</b></div><div>Apprenant : <b>${safe(data.apprenant)}</b></div><div>Formation : <b>${safe(data.formation)}</b></div><div>Date de délivrance : <b>${new Date(data.date).toLocaleDateString("fr-FR")}</b></div><div>Organisme émetteur : <b>${safe(data.organisme)}</b></div><div>Statut : <b>Valide</b></div></div>`;
    })
    .catch(() => { root.innerHTML = "<h1>Vérification impossible</h1><p class=\"muted\">Le service de vérification est momentanément indisponible.</p>"; });
})();

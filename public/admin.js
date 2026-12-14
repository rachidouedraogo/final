(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => new Intl.NumberFormat("fr-FR").format(Number(n) || 0) + " FCFA";
  const date = (v) => v ? new Date(v).toLocaleDateString("fr-FR") : "—";
  const safeExternal = (value) => { try { const u = new URL(String(value)); return u.protocol === "https:" ? u.href : ""; } catch { return ""; } };
  const state = { user: null, courses: [], banners: [], users: [], orders: [], certificates: [], trainers: [], promotions: [], plans: [], planCourses: [], subscriptions: [], affiliates: [], settings: {}, toastTimer: null };

  async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options, headers });
    let data = {};
    try { data = await response.json(); } catch { data = {}; }
    if (!response.ok) throw new Error(data.erreur || "Une erreur est survenue.");
    return data;
  }
  function toast(message) {
    const el = $("#adminToast");
    el.textContent = message; el.classList.add("show");
    clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => el.classList.remove("show"), 3300);
  }
  function showLogin() { $("#adminShell").hidden = true; $("#adminLoginWrap").hidden = false; }
  function showAdmin(user) {
    state.user = user;
    $("#adminLoginWrap").hidden = true;
    $("#adminShell").hidden = false;
    $("#adminIdentity").textContent = user.fullName || user.username;
    loadDashboard().catch((e) => toast(e.message));
  }

  const pageTitles = { banners: "Bannières de l’accueil", dashboard: "Tableau de bord", courses: "Gestion des formations", learners: "Apprenants", orders: "Commandes et paiements", plans: "Forfaits d'abonnement", subscriptions: "Abonnements", affiliates: "Affiliation et bonus", certificates: "Certificats délivrés", trainers: "Candidatures formateurs", promotions: "Codes promotionnels", settings: "Paramètres" };
  function showPage(name) {
    $$(".admin-page").forEach((el) => el.classList.toggle("active", el.id === "admin-page-" + name));
    $$(".admin-nav").forEach((el) => el.classList.toggle("active", el.dataset.adminPage === name));
    $("#adminPageTitle").textContent = pageTitles[name] || "Administration";
    const loaders = { banners: loadBanners, dashboard: loadDashboard, courses: loadCourses, learners: loadUsers, orders: loadOrders, plans: loadPlans, subscriptions: loadSubscriptions, affiliates: loadAffiliates, certificates: loadCertificates, trainers: loadTrainers, promotions: loadPromotions, settings: loadSettings };
    if (loaders[name]) loaders[name]().catch((e) => toast(e.message));
  }
  document.addEventListener("click", (event) => {
    const nav = event.target.closest("[data-admin-page], [data-admin-go]");
    if (nav) { event.preventDefault(); showPage(nav.dataset.adminPage || nav.dataset.adminGo); }
    const copyLink = event.target.closest("[data-copy-link]");
    if (copyLink) { copyText(copyLink.dataset.copyLink); return; }
    const editBanner = event.target.closest("[data-edit-banner]");
    if (editBanner) openBannerEditor(state.banners.find((b) => b.id === editBanner.dataset.editBanner));
    const toggleBanner = event.target.closest("[data-toggle-banner]");
    if (toggleBanner) toggleBannerStatus(toggleBanner.dataset.toggleBanner, toggleBanner.dataset.active !== "true");
    const deleteBanner = event.target.closest("[data-delete-banner]");
    if (deleteBanner) deleteBannerById(deleteBanner.dataset.deleteBanner);
    const edit = event.target.closest("[data-edit-course]");
    if (edit) openCourseEditor(state.courses.find((c) => c.id === edit.dataset.editCourse));
    const remove = event.target.closest("[data-delete-course]");
    if (remove) deleteCourse(remove.dataset.deleteCourse);
    const editPlan = event.target.closest("[data-edit-plan]");
    if (editPlan) openPlanEditor(state.plans.find((p) => p.id === editPlan.dataset.editPlan));
    const togglePlan = event.target.closest("[data-toggle-plan]");
    if (togglePlan) togglePlanStatus(togglePlan.dataset.togglePlan, togglePlan.dataset.active !== "true");
    const subscriptionAction = event.target.closest("[data-subscription-action]");
    if (subscriptionAction) updateSubscription(subscriptionAction.dataset.id, subscriptionAction.dataset.subscriptionAction);
    const affiliatePaid = event.target.closest("[data-affiliate-paid]");
    if (affiliatePaid) updateAffiliate(affiliatePaid.dataset.affiliatePaid, affiliatePaid.dataset.status === "verse" ? "a_verser" : "verse");
    const certificateStatus = event.target.closest("[data-certificate-status]");
    if (certificateStatus) updateCertificate(certificateStatus.dataset.certificateStatus, certificateStatus.dataset.status === "valide" ? "revoque" : "valide");
    const deletePromo = event.target.closest("[data-delete-promo]");
    if (deletePromo) removePromotion(deletePromo.dataset.deletePromo);
    const togglePromo = event.target.closest("[data-toggle-promo]");
    if (togglePromo) togglePromotion(togglePromo.dataset.togglePromo, togglePromo.dataset.active !== "true");
    const approveTrainer = event.target.closest("[data-trainer-status]");
    if (approveTrainer) reviewTrainer(approveTrainer.dataset.userId, approveTrainer.dataset.trainerStatus);
    const removeMethod = event.target.closest("[data-remove-payment]");
    if (removeMethod) { removePaymentMethod(Number(removeMethod.dataset.removePayment)); }
  });

  async function loadDashboard() {
    const d = await api("/api/admin/dashboard");
    const stats = [
      ["Apprenants inscrits", d.learners, "Comptes non administrateurs"],
      ["Formations publiées", d.courses, "Catalogue pédagogique"],
      ["Commandes", d.orders, `${d.pending} en attente`],
      ["Abonnements actifs", d.subscriptions || 0, `${d.pendingSubscriptions || 0} demandes à valider`],
      ["Certificats délivrés", d.certificates, "Réussites enregistrées"],
      ["Chiffre d'affaires confirmé", money(d.revenue), "Commandes et abonnements validés"],
    ];
    $("#adminStats").innerHTML = stats.map(([label, value, sub]) => `<div class="admin-stat"><small>${esc(label)}</small><strong>${esc(value)}</strong><span>${esc(sub)}</span></div>`).join("");
    $("#dashboardOrders").innerHTML = d.recentOrders.length ? table([
      ["Commande", "Apprenant", "Formation", "Montant", "Statut", "Date"],
    ], d.recentOrders.map((o) => [esc(o.numero || o.id), esc(o.client?.nom || "—"), esc(o.lignes?.[0]?.nom || "—"), money(o.total), statusTag(o.statut), date(o.date)])) : `<div class="empty-state">Aucune commande enregistrée.</div>`;
  }
  function statusTag(status) {
    const cls = ["confirmee", "livree"].includes(status) ? "ok" : status === "annulee" ? "no" : "";
    return `<span class="status-chip ${cls}">${esc(status || "en_attente")}</span>`;
  }
  function table(headers, rows) {
    if (!rows.length) return `<div class="empty-state">Aucune donnée pour le moment.</div>`;
    return `<div class="admin-table-wrap"><table class="admin-table"><thead><tr>${headers[0].map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  async function loadCourses() {
    state.courses = await api("/api/admin/formations");
    $("#adminCoursesList").innerHTML = state.courses.length ? state.courses.map((c) => `<article class="admin-course-item"><div><h3>${esc(c.titre)}</h3><p>${esc(c.categorie || "Sans catégorie")} · ${money(c.prix)} · ${(c.modules || []).length} modules · ${c.published === false ? "Non publiée" : "Publiée"}</p><small class="admin-course-share-url">${esc(window.location.origin + "/formation/" + encodeURIComponent(c.id))}</small></div><div><button data-copy-link="${esc(window.location.origin + "/formation/" + encodeURIComponent(c.id))}">Copier le lien</button><button data-edit-course="${esc(c.id)}">Modifier</button><button class="danger" data-delete-course="${esc(c.id)}">Supprimer</button></div></article>`).join("") : `<div class="empty-state">Aucune formation dans le catalogue. Ajoutez votre première formation.</div>`;
  }
  function openCourseEditor(course = null) {
    $("#courseEditor").hidden = false;
    $("#courseEditorTitle").textContent = course ? "Modifier la formation" : "Créer une formation";
    $("#courseId").value = course?.id || "";
    $("#courseTitle").value = course?.titre || "";
    $("#courseCategory").value = course?.categorie || "";
    $("#courseLevel").value = course?.niveau || "Débutant";
    $("#courseType").value = course?.type || "video";
    $("#coursePrice").value = course?.prix ?? 0;
    $("#courseDuration").value = course?.duree || "";
    $("#courseImage").value = course?.image || "";
    $("#courseVideoUrl").value = course?.videoUrl || course?.apercu || "";
    $("#courseResourceUrl").value = course?.resourceUrl || "";
    $("#courseDescription").value = course?.description || "";
    $("#courseModules").value = (course?.modules || []).join("\n");
    $("#courseQuiz").value = JSON.stringify(course?.quizQuestions || [], null, 2);
    $("#courseCertificateThreshold").value = course?.certificateThreshold ?? 70;
    $("#courseCertificationEnabled").checked = course?.certificationEnabled !== false;
    $("#courseCertificateRequireQuiz").checked = course?.certificateRequireQuiz === true;
    $("#courseSubscriptionOnly").checked = course?.subscriptionOnly === true;
    $("#coursePublished").checked = course?.published !== false;
    $("#courseImageFile").value = "";
    $("#courseVideoFile").value = "";
    $("#courseResourceFile").value = "";
    $("#courseFormMessage").textContent = "";
    $("#courseEditor").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("#newCourseButton").addEventListener("click", () => openCourseEditor());
  $("#cancelCourseEdit").addEventListener("click", () => { $("#courseEditor").hidden = true; });

  $("#courseForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#courseFormMessage"), submit = $("#courseForm button[type=submit]");
    message.textContent = ""; submit.disabled = true;
    try {
      let image = $("#courseImage").value.trim();
      let videoUrl = $("#courseVideoUrl").value.trim();
      let resourceUrl = $("#courseResourceUrl").value.trim();
      const file = $("#courseImageFile").files[0];
      if (file) {
        const formData = new FormData(); formData.append("file", file);
        const uploaded = await api("/api/admin/media", { method: "POST", body: formData });
        image = uploaded.url;
      }
      const videoFile = $("#courseVideoFile").files[0];
      if (videoFile) {
        if (videoFile.type !== "video/mp4") throw new Error("Le fichier vidéo doit être au format MP4.");
        if (videoFile.size > 50 * 1024 * 1024) throw new Error("La vidéo ne doit pas dépasser 50 Mo.");
        const formData = new FormData(); formData.append("file", videoFile);
        const uploaded = await api("/api/admin/media", { method: "POST", body: formData });
        videoUrl = uploaded.url;
      }
      let quizQuestions = [];
      const quizRaw = $("#courseQuiz").value.trim();
      if (quizRaw) {
        try { quizQuestions = JSON.parse(quizRaw); } catch { throw new Error("Le JSON de l'évaluation est invalide."); }
        if (!Array.isArray(quizQuestions)) throw new Error("L'évaluation doit être une liste JSON de questions.");
      }
      const resourceFile = $("#courseResourceFile").files[0];
      if (resourceFile) {
        if (resourceFile.type !== "application/pdf") throw new Error("Le support doit être au format PDF.");
        if (resourceFile.size > 50 * 1024 * 1024) throw new Error("Le support PDF ne doit pas dépasser 50 Mo.");
        const formData = new FormData(); formData.append("file", resourceFile);
        const uploaded = await api("/api/admin/media", { method: "POST", body: formData });
        resourceUrl = uploaded.url;
      }
      const payload = {
        titre: $("#courseTitle").value,
        categorie: $("#courseCategory").value,
        niveau: $("#courseLevel").value,
        type: $("#courseType").value,
        prix: Number($("#coursePrice").value),
        duree: $("#courseDuration").value,
        image,
        videoUrl,
        resourceUrl,
        description: $("#courseDescription").value,
        modules: $("#courseModules").value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
        quizQuestions,
        certificationEnabled: $("#courseCertificationEnabled").checked,
        certificateRequireQuiz: $("#courseCertificateRequireQuiz").checked,
        certificateThreshold: Number($("#courseCertificateThreshold").value) || 70,
        subscriptionOnly: $("#courseSubscriptionOnly").checked,
        published: $("#coursePublished").checked,
      };
      const id = $("#courseId").value;
      await api(id ? `/api/admin/formations/${encodeURIComponent(id)}` : "/api/admin/formations", { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
      message.textContent = "Formation enregistrée.";
      await loadCourses();
      $("#courseEditor").hidden = true;
      toast("Formation enregistrée avec succès.");
    } catch (error) { message.textContent = error.message; }
    finally { submit.disabled = false; }
  });

  async function deleteCourse(id) {
    const course = state.courses.find((c) => c.id === id);
    if (!window.confirm(`Supprimer la formation « ${course?.titre || id} » du catalogue ?`)) return;
    try { await api(`/api/admin/formations/${encodeURIComponent(id)}`, { method: "DELETE" }); await loadCourses(); toast("Formation supprimée."); }
    catch (error) { toast(error.message); }
  }

  async function copyText(value) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else { const input = document.createElement("textarea"); input.value = value; document.body.appendChild(input); input.select(); document.execCommand("copy"); input.remove(); }
      toast("Lien copié dans le presse-papiers.");
    } catch { toast("Copiez le lien manuellement : " + value); }
  }
  function safeBannerImage(value) {
    const v = String(value || "");
    return v.startsWith("/media/") || /^https:\/\//i.test(v) ? v : "";
  }
  async function loadBanners() {
    const [banners] = await Promise.all([api("/api/admin/bannieres"), state.courses.length ? Promise.resolve() : loadCourses()]);
    state.banners = banners;
    const select = $("#bannerTargetCourse");
    const selected = select.value;
    select.innerHTML = `<option value="">Choisir une formation</option>` + state.courses.filter((c) => c.published !== false).map((c) => `<option value="${esc(c.id)}">${esc(c.titre)}</option>`).join("");
    if (selected) select.value = selected;
    updateBannerTargetFields();
    renderBanners();
  }
  function renderBanners() {
    $("#adminBannersList").innerHTML = state.banners.length ? state.banners.map((b) => {
      const image = safeBannerImage(b.imageUrl);
      const target = b.targetType === "formation" ? (state.courses.find((c) => c.id === b.targetCourseId)?.titre || "Formation") : b.targetType === "external" ? b.externalUrl : "Sans redirection";
      return `<article class="admin-banner-item"><img src="${esc(image)}" alt="${esc(b.titre)}"><div class="admin-banner-info"><b>${esc(b.titre)}</b><small>${esc(b.sousTitre || "")}</small><small>Destination : ${esc(target)} · Ordre : ${Number(b.position) || 0}</small><span class="status-chip ${b.active ? "ok" : ""}">${b.active ? "Visible" : "Masquée"}</span></div><div class="admin-banner-actions"><button data-edit-banner="${esc(b.id)}">Modifier</button><button data-toggle-banner="${esc(b.id)}" data-active="${b.active ? "true" : "false"}">${b.active ? "Masquer" : "Afficher"}</button><button class="danger" data-delete-banner="${esc(b.id)}">Supprimer</button></div></article>`;
    }).join("") : `<div class="empty-state">Aucune affiche pour le moment. Importez votre première image depuis la galerie.</div>`;
  }
  function openBannerEditor(banner = null) {
    $("#bannerId").value = banner?.id || "";
    $("#bannerEditorTitle").textContent = banner ? "Modifier l'affiche" : "Ajouter une affiche";
    $("#bannerTitle").value = banner?.titre || "";
    $("#bannerSubtitle").value = banner?.sousTitre || "";
    $("#bannerImageUrl").value = banner?.imageUrl || "";
    $("#bannerImageFile").value = "";
    $("#bannerTargetType").value = banner?.targetType || "none";
    $("#bannerTargetCourse").value = banner?.targetCourseId || "";
    $("#bannerExternalUrl").value = banner?.externalUrl || "";
    $("#bannerButtonLabel").value = banner?.bouton || "Découvrir";
    $("#bannerPosition").value = banner?.position ?? 0;
    $("#bannerActive").checked = banner ? banner.active === true : true;
    $("#bannerFormMessage").textContent = "";
    const preview = $("#bannerImagePreview"), placeholder = $("#bannerImagePlaceholder");
    preview.hidden = !banner?.imageUrl; preview.src = banner?.imageUrl || ""; placeholder.hidden = Boolean(banner?.imageUrl);
    updateBannerTargetFields();
    $("#bannerEditor").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function updateBannerTargetFields() {
    const type = $("#bannerTargetType").value;
    $("#bannerCourseTargetWrap").hidden = type !== "formation";
    $("#bannerExternalTargetWrap").hidden = type !== "external";
  }
  async function toggleBannerStatus(id, active) {
    try { await api(`/api/admin/bannieres/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ active }) }); await loadBanners(); toast(active ? "Affiche publiée sur l'accueil." : "Affiche masquée."); }
    catch (error) { toast(error.message); }
  }
  async function deleteBannerById(id) {
    if (!window.confirm("Supprimer définitivement cette affiche du carrousel ?")) return;
    try { await api(`/api/admin/bannieres/${encodeURIComponent(id)}`, { method: "DELETE" }); await loadBanners(); toast("Affiche supprimée."); }
    catch (error) { toast(error.message); }
  }
  $("#bannerTargetType").addEventListener("change", updateBannerTargetFields);
  $("#bannerImageFile").addEventListener("change", () => {
    const file = $("#bannerImageFile").files[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) { $("#bannerFormMessage").textContent = "Choisissez une image JPG, PNG, WEBP ou GIF de 5 Mo maximum."; $("#bannerImageFile").value = ""; return; }
    const preview = $("#bannerImagePreview");
    preview.src = URL.createObjectURL(file); preview.hidden = false; $("#bannerImagePlaceholder").hidden = true;
    $("#bannerFormMessage").textContent = "Image prête à être envoyée.";
  });
  $("#cancelBannerEdit").addEventListener("click", () => openBannerEditor());
  $("#bannerForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#bannerFormMessage"), button = $("#saveBannerButton");
    button.disabled = true; message.textContent = "Enregistrement en cours…";
    try {
      let imageUrl = $("#bannerImageUrl").value;
      const file = $("#bannerImageFile").files[0];
      if (file) {
        const formData = new FormData(); formData.append("file", file);
        const uploaded = await api("/api/admin/media", { method: "POST", body: formData });
        imageUrl = uploaded.url;
      }
      const payload = {
        titre: $("#bannerTitle").value,
        sousTitre: $("#bannerSubtitle").value,
        imageUrl,
        targetType: $("#bannerTargetType").value,
        targetCourseId: $("#bannerTargetCourse").value,
        externalUrl: $("#bannerExternalUrl").value,
        bouton: $("#bannerButtonLabel").value,
        position: Number($("#bannerPosition").value) || 0,
        active: $("#bannerActive").checked,
      };
      const id = $("#bannerId").value;
      await api(id ? `/api/admin/bannieres/${encodeURIComponent(id)}` : "/api/admin/bannieres", { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
      message.textContent = "Affiche enregistrée.";
      await loadBanners(); openBannerEditor(); toast("Affiche mise à jour.");
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  });

  async function loadUsers() {
    state.users = await api("/api/admin/utilisateurs");
    $("#learnersTable").innerHTML = table([["Nom", "Identifiant", "E-mail", "Téléphone", "Code affilié", "Rôle", "Inscription"]], state.users.map((u) => [
      `<b>${esc(u.fullName || "—")}</b>`, "@" + esc(u.username || "—"), esc(u.email || "—"), esc(u.phone || "—"), esc(u.referralCode || "—"), esc(u.role || "learner"), date(u.createdAt),
    ]));
  }
  async function loadOrders() {
    state.orders = await api("/api/admin/commandes");
    const rows = state.orders.map((o) => [
      `<b>${esc(o.numero || o.id)}</b><small>${date(o.date)}</small>`,
      `<b>${esc(o.client?.nom || "—")}</b><small>${esc(o.client?.email || "")}</small>`,
      esc(o.lignes?.map((l) => l.nom).join(", ") || "—"),
      money(o.total),
      esc(o.moyenPaiement || "—"),
      `<select data-order-status="${esc(o.id)}"><option value="en_attente" ${o.statut === "en_attente" ? "selected" : ""}>En attente</option><option value="confirmee" ${o.statut === "confirmee" ? "selected" : ""}>Confirmée</option><option value="livree" ${o.statut === "livree" ? "selected" : ""}>Livrée</option><option value="annulee" ${o.statut === "annulee" ? "selected" : ""}>Annulée</option></select>`,
      `<button data-save-order="${esc(o.id)}">Mettre à jour</button>`,
    ]);
    $("#ordersTable").innerHTML = table([["Commande", "Client", "Formation", "Montant", "Paiement", "Statut", "Action"]], rows);
    $$('[data-save-order]').forEach((button) => button.addEventListener("click", async () => {
      const id = button.dataset.saveOrder;
      const status = $(`[data-order-status="${CSS.escape(id)}"]`).value;
      try { await api(`/api/admin/commandes/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ statut: status }) }); toast(status === "confirmee" || status === "livree" ? "Paiement validé : accès à la formation activé." : "Statut mis à jour."); await loadOrders(); }
      catch (error) { toast(error.message); }
    }));
  }

  async function loadCertificates() {
    state.certificates = await api("/api/admin/certificats");
    if (!state.courses.length) state.courses = await api("/api/admin/formations");
    $("#certificateCourse").innerHTML = `<option value="">Choisir une formation</option>` + state.courses.map((c) => `<option value="${esc(c.id)}">${esc(c.titre)}</option>`).join("");
    $("#certificatesTable").innerHTML = table([["Code", "Apprenant", "Formation", "Date", "Statut", "Action"]], state.certificates.map((c) => [
      `<b>${esc(c.code)}</b>`, esc(c.learnerName), esc(c.formationTitle), date(c.issuedAt), statusTag(c.status),
      `<button data-certificate-status="${esc(c.code)}" data-status="${esc(c.status)}">${c.status === "valide" ? "Révoquer" : "Rétablir"}</button>`,
    ]));
  }
  async function updateCertificate(code, status) {
    try { await api(`/api/admin/certificats/${encodeURIComponent(code)}`, { method: "PATCH", body: JSON.stringify({ status }) }); await loadCertificates(); toast(status === "revoque" ? "Certificat révoqué." : "Certificat rétabli."); }
    catch (error) { toast(error.message); }
  }
  $("#manualCertificateForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#manualCertificateMessage");
    try {
      const result = await api("/api/admin/certificats/attribuer", { method: "POST", body: JSON.stringify({ username: $("#certificateLearner").value, formationId: $("#certificateCourse").value }) });
      message.textContent = `Certificat attribué : ${result.code}`; event.target.reset(); await loadCertificates();
    } catch (error) { message.textContent = error.message; }
  });
  async function loadTrainers() {
    state.trainers = await api("/api/admin/demandes-formateurs");
    $("#trainersTable").innerHTML = table([["Candidat", "Expertise", "Portfolio", "Statut", "Décision"]], state.trainers.map((t) => [
      `<b>${esc(t.fullName)}</b><small>${esc(t.email)}</small>`, esc(t.expertise), safeExternal(t.portfolio) ? `<a href="${esc(safeExternal(t.portfolio))}" target="_blank" rel="noopener">Ouvrir</a>` : "—", statusTag(t.status),
      `<button data-user-id="${esc(t.userId)}" data-trainer-status="acceptee">Accepter</button><button class="danger" data-user-id="${esc(t.userId)}" data-trainer-status="refusee">Refuser</button>`,
    ]));
  }
  async function reviewTrainer(userId, status) {
    try { await api(`/api/admin/demandes-formateurs/${encodeURIComponent(userId)}`, { method: "PUT", body: JSON.stringify({ status }) }); await loadTrainers(); await loadUsers(); toast("Candidature mise à jour."); }
    catch (error) { toast(error.message); }
  }
  async function loadPromotions() {
    state.promotions = await api("/api/admin/promotions");
    $("#promotionsTable").innerHTML = table([["Code", "Type", "Valeur", "Cible", "Utilisations", "Expiration", "État", "Actions"]], state.promotions.map((p) => [
      `<b>${esc(p.code)}</b>`, esc(p.type), p.type === "montant" ? money(p.valeur) : esc(p.valeur) + " %", esc(p.scope || "tous"), `${Number(p.usageCount || 0)} / ${Number(p.maxUses || 0) || "∞"}`, date(p.expiresAt), statusTag(p.actif ? "actif" : "inactif"),
      `<button data-toggle-promo="${esc(p.id)}" data-active="${p.actif === true}">${p.actif ? "Désactiver" : "Activer"}</button><button class="danger" data-delete-promo="${esc(p.id)}">Supprimer</button>`,
    ]));
  }
  async function togglePromotion(id, active) {
    try { await api(`/api/admin/promotions/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ actif: active }) }); await loadPromotions(); }
    catch (error) { toast(error.message); }
  }
  async function removePromotion(id) {
    if (!window.confirm("Supprimer ce code promotionnel ?")) return;
    try { await api(`/api/admin/promotions/${encodeURIComponent(id)}`, { method: "DELETE" }); await loadPromotions(); }
    catch (error) { toast(error.message); }
  }
  $("#promotionForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#promotionMessage");
    try {
      await api("/api/admin/promotions", { method: "POST", body: JSON.stringify({ code: $("#promotionCode").value, type: $("#promotionType").value, valeur: Number($("#promotionValue").value), scope: $("#promotionScope").value, maxUses: Number($("#promotionMaxUses").value) || 0, expiresAt: $("#promotionExpiry").value || null }) });
      event.target.reset(); message.textContent = "Code promotionnel créé."; await loadPromotions();
    } catch (error) { message.textContent = error.message; }
  });

  async function loadPlans() {
    const data = await api("/api/admin/plans");
    state.plans = data.plans || [];
    state.planCourses = data.courses || [];
    renderPlanChoices();
    $("#plansTable").innerHTML = table([["Forfait", "Tarif mensuel", "Tarif annuel", "Formations incluses", "État", "Actions"]], state.plans.map((p) => [
      `<b>${esc(p.nom)}</b><small>${esc(p.description || "")}</small>`, money(p.prixMensuel), money(p.prixAnnuel), esc((p.formationIds || []).map((id) => state.planCourses.find((c) => c.id === id)?.titre || id).join(", ")), statusTag(p.actif ? "actif" : "inactif"),
      `<button data-edit-plan="${esc(p.id)}">Modifier</button><button data-toggle-plan="${esc(p.id)}" data-active="${p.actif === true}">${p.actif ? "Désactiver" : "Activer"}</button>`,
    ]));
  }
  function renderPlanChoices(selected = []) {
    $("#planCoursesChoices").innerHTML = state.planCourses.length ? state.planCourses.map((c) => `<label class="choice-item"><input type="checkbox" value="${esc(c.id)}" ${selected.includes(c.id) ? "checked" : ""}><span>${esc(c.titre)}${c.published === false ? " · non publiée" : ""}</span></label>`).join("") : `<p class="muted">Créez d'abord des formations dans le catalogue.</p>`;
  }
  function openPlanEditor(plan = null) {
    $("#planId").value = plan?.id || "";
    $("#planName").value = plan?.nom || "";
    $("#planDescription").value = plan?.description || "";
    $("#planMonthlyPrice").value = plan?.prixMensuel ?? "";
    $("#planYearlyPrice").value = plan?.prixAnnuel ?? "";
    $("#planActive").checked = plan?.actif !== false;
    $("#planMessage").textContent = "";
    renderPlanChoices(plan?.formationIds || []);
    $("#planForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  $("#cancelPlanEdit").addEventListener("click", () => openPlanEditor());
  $("#planForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#planMessage");
    const formationIds = $$("#planCoursesChoices input:checked").map((x) => x.value);
    const payload = { nom: $("#planName").value, description: $("#planDescription").value, prixMensuel: Number($("#planMonthlyPrice").value), prixAnnuel: Number($("#planYearlyPrice").value), formationIds, actif: $("#planActive").checked };
    const id = $("#planId").value;
    try {
      await api(id ? `/api/admin/plans/${encodeURIComponent(id)}` : "/api/admin/plans", { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
      message.textContent = "Forfait enregistré."; openPlanEditor(); await loadPlans(); toast("Forfait enregistré.");
    } catch (error) { message.textContent = error.message; }
  });
  async function togglePlanStatus(id, active) {
    const plan = state.plans.find((p) => p.id === id); if (!plan) return;
    try { await api(`/api/admin/plans/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ ...plan, actif: active }) }); await loadPlans(); toast(active ? "Forfait activé." : "Forfait désactivé."); }
    catch (error) { toast(error.message); }
  }
  async function loadSubscriptions() {
    state.subscriptions = await api("/api/admin/abonnements");
    $("#subscriptionsTable").innerHTML = table([["Référence", "Apprenant", "Forfait", "Cycle", "Montant", "Paiement", "Formations", "Période", "État", "Action"]], state.subscriptions.map((sub) => {
      const now = new Date();
      const displayStatus = sub.status === "actif" && sub.startsAt && new Date(sub.startsAt) > now ? "programmé" : sub.status === "actif" && new Date(sub.expiresAt) <= now ? "expiré" : sub.status;
      return [
      `<b>${esc(sub.numero || sub.id)}</b><small>${date(sub.createdAt)}</small>`, `<b>${esc(sub.client?.nom || "—")}</b><small>${esc(sub.client?.email || "")}</small>`, esc(sub.planName), esc(sub.cycle), money(sub.total), `<b>${esc(sub.moyenPaiement || "—")}</b><small>${esc(sub.paiement?.nom || "")} ${esc(sub.paiement?.numero || "")}</small>`, esc((sub.formationIds || []).length), `${date(sub.startsAt)} → ${date(sub.expiresAt)}`, statusTag(displayStatus),
      sub.status === "en_attente" ? `<button data-subscription-action="activer" data-id="${esc(sub.id)}">Confirmer</button><button class="danger" data-subscription-action="refuser" data-id="${esc(sub.id)}">Refuser</button>` : sub.status === "actif" ? `<button class="danger" data-subscription-action="revoquer" data-id="${esc(sub.id)}">Révoquer</button>` : "—",
      ];
    }));
  }
  async function updateSubscription(id, action) {
    const label = action === "activer" ? "confirmer le paiement et activer cet abonnement" : action === "revoquer" ? "révoquer cet abonnement" : "refuser cette demande";
    if (!window.confirm(`Voulez-vous vraiment ${label} ?`)) return;
    try { await api(`/api/admin/abonnements/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ action }) }); await loadSubscriptions(); toast("Abonnement mis à jour."); }
    catch (error) { toast(error.message); }
  }
  async function loadAffiliates() {
    state.affiliates = await api("/api/admin/affiliations");
    const total = state.affiliates.reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
    const unpaid = state.affiliates.filter((x) => x.status === "a_verser").reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
    $("#affiliatesTable").innerHTML = `<div class="admin-stats"><div class="admin-stat"><small>Bonus générés</small><strong>${money(total)}</strong></div><div class="admin-stat"><small>À verser</small><strong>${money(unpaid)}</strong></div><div class="admin-stat"><small>Parrainages validés</small><strong>${state.affiliates.length}</strong></div></div>` + table([["Parrain", "Filleul", "Référence", "Bonus", "Date", "Statut", "Action"]], state.affiliates.map((x) => [
      esc(x.referrerName), esc(x.referredName), esc(x.subscriptionId || "—"), money(x.amount), date(x.createdAt), statusTag(x.status),
      `<button data-affiliate-paid="${esc(x.id)}" data-status="${esc(x.status)}">${x.status === "verse" ? "Remettre en attente" : "Marquer versé"}</button>`,
    ]));
  }
  async function updateAffiliate(id, status) {
    try { await api(`/api/admin/affiliations/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ status }) }); await loadAffiliates(); toast("Bonus mis à jour."); }
    catch (error) { toast(error.message); }
  }

  async function loadSettings() {
    state.settings = await api("/api/admin/parametres");
    $("#settingsName").value = state.settings.nomSite || "";
    $("#settingsTagline").value = state.settings.accroche || "";
    $("#settingsWhatsapp").value = state.settings.whatsappNumero || "";
    $("#settingsAffiliateBonus").value = state.settings.bonusAffiliationFCFA ?? 1000;
    renderPaymentMethods();
  }
  function renderPaymentMethods() {
    const list = state.settings.moyensPaiement || [];
    $("#paymentMethodsAdmin").innerHTML = list.map((m, i) => `<div class="payment-method-row"><input data-pay-id value="${esc(m.id || "")}" maxlength="40" placeholder="Identifiant"><input data-pay-name value="${esc(m.nom || "")}" maxlength="60" placeholder="Nom"><input data-pay-number value="${esc(m.numero || "")}" maxlength="50" placeholder="Numéro"><label><input data-pay-active type="checkbox" ${m.actif ? "checked" : ""}> Actif</label><button type="button" data-remove-payment="${i}">Retirer</button></div>`).join("");
  }
  function removePaymentMethod(index) {
    state.settings.moyensPaiement.splice(index, 1);
    renderPaymentMethods();
  }
  $("#addPaymentMethod").addEventListener("click", () => {
    state.settings.moyensPaiement ||= [];
    state.settings.moyensPaiement.push({ id: "paiement-" + (state.settings.moyensPaiement.length + 1), nom: "Nouveau moyen", numero: "", actif: false });
    renderPaymentMethods();
  });
  $("#settingsForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#settingsMessage");
    const methods = $$(".payment-method-row").map((row) => ({ id: $("[data-pay-id]", row).value, nom: $("[data-pay-name]", row).value, numero: $("[data-pay-number]", row).value, actif: $("[data-pay-active]", row).checked }));
    try {
      state.settings = await api("/api/admin/parametres", { method: "PUT", body: JSON.stringify({ nomSite: $("#settingsName").value, accroche: $("#settingsTagline").value, whatsappNumero: $("#settingsWhatsapp").value, bonusAffiliationFCFA: Number($("#settingsAffiliateBonus").value) || 0, moyensPaiement: methods }) });
      message.textContent = "Paramètres enregistrés."; toast("Paramètres mis à jour.");
    } catch (error) { message.textContent = error.message; }
  });

  $("#adminLoginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#adminLoginMessage"), button = $("#adminLoginForm button");
    message.textContent = ""; button.disabled = true;
    try {
      const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ username: $("#adminUsername").value, password: $("#adminPassword").value }) });
      if (result.utilisateur.role !== "admin") {
        await api("/api/auth/logout", { method: "POST" });
        throw new Error("Ce compte n'a pas les droits administrateur.");
      }
      showAdmin(result.utilisateur);
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  });
  $("#adminLogout").addEventListener("click", async () => {
    try { await api("/api/auth/logout", { method: "POST" }); } catch { /* session déjà expirée */ }
    state.user = null; showLogin();
  });

  async function bootstrap() {
    try {
      const session = await api("/api/session");
      if (session.utilisateur.role !== "admin") { showLogin(); $("#adminLoginMessage").textContent = "Cet espace est réservé à l'administrateur."; return; }
      showAdmin(session.utilisateur);
    } catch { showLogin(); }
  }
  bootstrap();
})();

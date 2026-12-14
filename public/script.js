(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = {
    user: null,
    settings: {},
    courses: [],
    banners: [],
    bannerIndex: 0,
    bannerTimer: null,
    pendingCourseId: (() => { const match = window.location.pathname.match(/^\/formation\/([^/]+)\/?$/); let fromPath = ""; try { fromPath = match ? decodeURIComponent(match[1]) : ""; } catch { fromPath = ""; } return fromPath || new URLSearchParams(window.location.search).get("formation") || ""; })(),
    myCourses: [],
    certificates: [],
    dashboard: {},
    orders: [],
    subscriptions: { active: [], historique: [] },
    subscriptionPlans: [],
    affiliation: null,
    selectedCourse: null,
    selectedLesson: 0,
    selectedQuizCourse: "",
    toastTimer: null,
    pendingUser: null,
  };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const formatMoney = (value) => new Intl.NumberFormat("fr-FR").format(Number(value) || 0) + " FCFA";
  const formatDate = (value) => value ? new Date(value).toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" }) : "—";
  const initials = (name) => String(name || "DI").trim().split(/\s+/).slice(0, 2).map((x) => x[0] || "").join("").toUpperCase();
  const safeImage = (value) => {
    const v = String(value || "").trim();
    if (v.startsWith("/media/")) return v;
    if (v.startsWith("images/")) return "/" + v;
    try { const url = new URL(v); return url.protocol === "https:" ? url.href : ""; } catch { return ""; }
  };
  const safeDocument = (value) => {
    const v = String(value || "").trim();
    if (v.startsWith("/media/")) return v;
    try { const url = new URL(v); return url.protocol === "https:" ? url.href : ""; } catch { return ""; }
  };
  const safeVideo = (value) => {
    const v = String(value || "").trim();
    if (v.startsWith("/media/")) return v;
    try {
      const url = new URL(v);
      if (url.protocol !== "https:") return "";
      if (["www.youtube.com", "youtube.com", "player.vimeo.com"].includes(url.hostname)) return url.href;
      return "";
    } catch { return ""; }
  };

  async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options, headers });
    let data = {};
    try { data = await response.json(); } catch { data = {}; }
    if (response.status === 401 && !url.startsWith("/api/auth/")) {
      showAuth();
      throw new Error(data.erreur || "Votre session a expiré. Reconnectez-vous.");
    }
    if (!response.ok) throw new Error(data.erreur || "Une erreur est survenue.");
    return data;
  }

  function showToast(message) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("show"), 3600);
  }

  function setAuthTab(tab) {
    const isLogin = tab === "login";
    $$("[data-auth-tab]").forEach((b) => b.classList.toggle("active", b.dataset.authTab === tab));
    $("#loginForm").hidden = !isLogin;
    $("#registerForm").hidden = isLogin;
    $("#authTitle").textContent = isLogin ? "Bienvenue de retour" : "Créer votre compte";
    $("#authSubtitle").textContent = isLogin ? "Connectez-vous pour accéder à votre espace de formation." : "Complétez ces informations et acceptez le contrat pour commencer.";
    $("#loginMessage").textContent = "";
    $("#registerMessage").textContent = "";
  }

  function showAuth() {
    state.user = null;
    state.pendingUser = null;
    if (!state.pendingCourseId) {
      const match = window.location.pathname.match(/^\/formation\/([^/]+)\/?$/);
      if (match) { try { state.pendingCourseId = decodeURIComponent(match[1]); } catch { state.pendingCourseId = ""; } }
    }
    $("#deepLinkNotice").hidden = !state.pendingCourseId;
    $("#appShell").hidden = true;
    $("#authGate").hidden = false;
    $("#contractRenewal").hidden = true;
    setAuthTab("login");
  }

  function showApp(user) {
    state.user = user;
    if (user.role !== "admin" && user.contractAcceptedVersion !== "2026-12-14") {
      state.pendingUser = user;
      $("#appShell").hidden = true;
      $("#authGate").hidden = false;
      $("#contractRenewal").hidden = false;
      $("#contractRenewCheck").checked = false;
      $("#contractRenewMessage").textContent = "";
      return;
    }
    state.pendingUser = null;
    $("#contractRenewal").hidden = true;
    $("#authGate").hidden = true;
    $("#appShell").hidden = false;
    $("#welcomeName").textContent = (user.fullName || "apprenant").split(" ")[0];
    $("#userMetaName").textContent = user.fullName || user.username;
    $("#userMetaRole").textContent = user.role === "admin" ? "Administrateur" : user.role === "trainer" ? "Formateur" : "Apprenant";
    $("#userAvatar").textContent = initials(user.fullName || user.username);
    $("#profileAvatar").textContent = initials(user.fullName || user.username);
    $("#adminShortcut").hidden = user.role !== "admin";
    $("#todayLabel").textContent = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).toUpperCase();
    $("#authYear").textContent = new Date().getFullYear();
    $("#footerYear").textContent = new Date().getFullYear();
    fillProfile(user);
    refreshAll().catch((error) => showToast(error.message));
  }

  async function refreshAll() {
    const [settings, courses, myCourses, dashboard, certificates, orders, subscriptions, plans, affiliation, banners] = await Promise.all([
      api("/api/parametres"),
      api("/api/formations"),
      api("/api/mes-formations"),
      api("/api/dashboard"),
      api("/api/certificats"),
      api("/api/commandes/miennes"),
      api("/api/abonnements/mienne"),
      api("/api/abonnements/plans"),
      api("/api/affiliation"),
      api("/api/bannieres"),
    ]);
    state.settings = settings;
    state.courses = courses;
    state.myCourses = myCourses;
    state.dashboard = dashboard;
    state.certificates = certificates;
    state.orders = orders;
    state.subscriptions = subscriptions;
    state.subscriptionPlans = plans;
    state.affiliation = affiliation;
    state.banners = Array.isArray(banners) ? banners : [];
    renderHome();
    renderHomeBanners();
    renderCatalog();
    renderMyCourses();
    renderCertificates();
    renderQuizCourseSelect();
    renderAnalytics();
    renderOrders();
    renderSubscriptions();
    renderAffiliation();
    if (state.pendingCourseId) {
      const courseId = state.pendingCourseId;
      state.pendingCourseId = "";
      const linkedCourse = state.courses.find((course) => course.id === courseId && course.published !== false);
      if (linkedCourse) await openCourseDetail(linkedCourse.id);
      else { showPage("catalog"); showToast("Le lien reçu ne correspond pas à une formation publiée."); }
    }
  }

  function courseShareUrl(id) {
    return `${window.location.origin}/formation/${encodeURIComponent(id)}`;
  }
  async function copyShareLink(link) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
      else { const input = document.createElement("textarea"); input.value = link; document.body.appendChild(input); input.select(); document.execCommand("copy"); input.remove(); }
      showToast("Lien copié. Vous pouvez le partager à l'extérieur de la plateforme.");
    } catch { showToast("Copiez ce lien : " + link); }
  }
  async function shareCourse(courseId) {
    const course = state.courses.find((x) => x.id === courseId);
    if (!course) return;
    const url = courseShareUrl(course.id);
    if (navigator.share) {
      try { await navigator.share({ title: course.titre, text: `Découvrez cette formation sur Digital Intelligency Academy : ${course.titre}`, url }); return; }
      catch (error) { if (error?.name === "AbortError") return; }
    }
    await copyShareLink(url);
  }
  function renderCourseShare(course) {
    const url = courseShareUrl(course.id);
    $("#courseShareBlock").innerHTML = `<div class="course-share-title">Partager cette formation</div><div class="course-share-row"><input id="detailCourseShareUrl" readonly value="${escapeHtml(url)}" aria-label="Lien de partage de la formation"><button type="button" class="outline-btn" data-copy-course-link="${escapeHtml(course.id)}">Copier</button></div><p class="tiny">Toute personne qui ouvre ce lien sera dirigée vers cette formation. Une connexion ou création de compte sera demandée avant l'accès à la plateforme.</p>`;
  }
  function setBannerSlide(index) {
    if (!state.banners.length) return;
    state.bannerIndex = (index + state.banners.length) % state.banners.length;
    $$(".home-banner-slide").forEach((slide, i) => slide.classList.toggle("active", i === state.bannerIndex));
    $$(".banner-dot").forEach((dot, i) => { dot.classList.toggle("active", i === state.bannerIndex); dot.setAttribute("aria-current", i === state.bannerIndex ? "true" : "false"); });
  }
  function renderHomeBanners() {
    const root = $("#homeBannerCarousel");
    if (!root) return;
    if (state.bannerTimer) { clearInterval(state.bannerTimer); state.bannerTimer = null; }
    const banners = state.banners || [];
    root.hidden = !banners.length;
    if (!banners.length) { $("#homeBannerViewport").innerHTML = ""; $("#homeBannerDots").innerHTML = ""; return; }
    state.bannerIndex = Math.min(state.bannerIndex, banners.length - 1);
    $("#homeBannerViewport").innerHTML = banners.map((banner, index) => {
      const image = safeImage(banner.imageUrl);
      const targetable = banner.targetType === "formation" && banner.targetCourseId || banner.targetType === "external" && banner.externalUrl;
      const action = targetable ? `<span class="home-banner-cta">${escapeHtml(banner.bouton || "Découvrir")} <b>→</b></span>` : "";
      const attr = banner.targetType === "formation" ? `data-banner-course="${escapeHtml(banner.targetCourseId)}"` : banner.targetType === "external" ? `data-banner-external="${escapeHtml(banner.externalUrl)}"` : "";
      return `<article class="home-banner-slide ${index === state.bannerIndex ? "active" : ""} ${targetable ? "is-clickable" : ""}" ${attr}><img src="${escapeHtml(image)}" alt="${escapeHtml(banner.titre)}" loading="${index === 0 ? "eager" : "lazy"}"><div class="home-banner-overlay"><span class="home-banner-kicker">DIGITAL INTELLIGENCY ACADEMY</span><h2>${escapeHtml(banner.titre)}</h2>${banner.sousTitre ? `<p>${escapeHtml(banner.sousTitre)}</p>` : ""}${action}</div></article>`;
    }).join("");
    $("#homeBannerDots").innerHTML = banners.length > 1 ? banners.map((_, i) => `<button type="button" class="banner-dot ${i === state.bannerIndex ? "active" : ""}" data-banner-dot="${i}" aria-label="Afficher l'affiche ${i + 1}" aria-current="${i === state.bannerIndex ? "true" : "false"}"></button>`).join("") : "";
    $("[data-banner-prev]").hidden = banners.length < 2;
    $("[data-banner-next]").hidden = banners.length < 2;
    if (banners.length > 1 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      state.bannerTimer = setInterval(() => setBannerSlide(state.bannerIndex + 1), 5500);
    }
  }

  function coverMarkup(course, detail = false) {
    const image = safeImage(course.image);
    const tag = escapeHtml((course.categorie || "FORMATION").toUpperCase());
    const title = escapeHtml((course.titre || "FORMATION").toUpperCase());
    const symbol = course.type === "pdf" ? "▤" : course.type === "ebook" ? "▣" : "✦";
    return `<div class="course-cover ${detail ? "detail-cover" : ""} ${image ? "has-image" : ""}" ${image ? `style="background-image:linear-gradient(90deg,#17102fbd,#17102f20),url('${escapeHtml(image)}')"` : ""}><span class="cover-tag">${tag}</span><b class="cover-title">${title}</b><div class="cover-symbol">${symbol}</div></div>`;
  }

  function courseCard(course, enrolled = false) {
    const description = escapeHtml(course.description || "Programme de formation pratique.");
    const bundled = state.subscriptionPlans.some((plan) => (plan.formationIds || []).includes(course.id));
    const price = course.subscriptionOnly ? "Réservé aux abonnés" : bundled ? "Disponible par abonnement" : Number(course.prix) > 0 ? formatMoney(course.prix) : "Gratuit";
    const meta = `${escapeHtml(course.niveau || "Tous niveaux")} · ${escapeHtml(course.modules?.length || 0)} modules`;
    const progress = Math.max(0, Math.min(100, Number(course.progress) || 0));
    return `<article class="course-card">
      ${coverMarkup(course)}
      <div class="course-body"><div class="course-meta"><span>${escapeHtml(course.categorie || "Formation")}</span><span>${escapeHtml(course.duree || "À votre rythme")}</span></div>
      <h3>${escapeHtml(course.titre)}</h3><p class="muted">${description}</p>
      ${enrolled ? `<div class="progress-line"><span style="width:${progress}%"></span></div><div class="progress-meta"><small>Progression</small><b>${progress}%</b></div><button class="dark-btn full" data-open-lesson="${escapeHtml(course.id)}">Continuer le cours →</button><button class="course-share-inline" type="button" data-share-course="${escapeHtml(course.id)}">↗ Partager le lien de la formation</button>` : `<div class="course-footer"><b>${price}</b><button class="small-btn" data-open-course="${escapeHtml(course.id)}">Voir la formation →</button></div><button class="course-share-inline" type="button" data-share-course="${escapeHtml(course.id)}">↗ Partager le lien de la formation</button>`}
      </div></article>`;
  }

  function renderHome() {
    const d = state.dashboard || {};
    $("#statCourses").textContent = d.formationsSuivies || 0;
    $("#statCertificates").textContent = d.certificatsObtenus || 0;
    $("#statModules").textContent = d.modulesTermines || 0;
    $("#statProgress").textContent = (d.progressionMoyenne || 0) + "%";
    const current = state.myCourses.slice(0, 3);
    $("#homeCourses").innerHTML = current.length ? current.map((c) => courseCard(c, true)).join("") : `<div class="empty-state"><b>Votre parcours commence ici.</b>Vous n'êtes inscrit à aucune formation pour le moment.<br><button class="text-btn" data-go="catalog">Explorer le catalogue →</button></div>`;
    const enrolledIds = new Set(state.myCourses.map((c) => c.id));
    const recommended = state.courses.filter((c) => !enrolledIds.has(c.id) && c.published !== false).slice(0, 3);
    $("#homeRecommended").innerHTML = recommended.length ? recommended.map((c) => courseCard(c)).join("") : `<div class="empty-state">Toutes les formations disponibles sont déjà dans votre parcours.</div>`;
  }

  function renderCatalog() {
    const categories = [...new Set(state.courses.map((c) => c.categorie).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
    const select = $("#category");
    const current = select.value || "all";
    select.innerHTML = `<option value="all">Toutes les catégories</option>` + categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    select.value = categories.includes(current) ? current : "all";
    $("#categoryFilters").innerHTML = `<button class="filter active" data-filter="all">Toutes</button>` + categories.map((c) => `<button class="filter" data-filter="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
    filterCatalog();
  }

  function filterCatalog() {
    const query = $("#searchCourses").value.toLocaleLowerCase("fr").trim();
    const category = $("#category").value;
    const rows = state.courses.filter((c) => (category === "all" || c.categorie === category) && `${c.titre} ${c.description} ${c.categorie}`.toLocaleLowerCase("fr").includes(query));
    $("#catalogGrid").innerHTML = rows.length ? rows.map((c) => courseCard(c)).join("") : `<div class="empty-state"><b>Aucun résultat.</b>Essayez une autre recherche ou une autre catégorie.</div>`;
    $$("[data-filter]").forEach((b) => b.classList.toggle("active", b.dataset.filter === category));
  }

  async function openCourseDetail(id) {
    const course = state.courses.find((c) => c.id === id) || await api(`/api/formations/${encodeURIComponent(id)}`);
    state.selectedCourse = course;
    $("#detailCover").outerHTML = coverMarkup(course, true).replace('class="course-cover detail-cover', 'id="detailCover" class="course-cover detail-cover');
    $("#detailTitle").textContent = course.titre;
    $("#detailDescription").textContent = course.description || "Programme de formation pratique et progressif.";
    $("#detailObjectives").innerHTML = (course.modules || []).slice(0, 5).map((m) => `<li>${escapeHtml(m)}</li>`).join("") || "<li>Programme détaillé à venir.</li>";
    $("#detailModules").innerHTML = (course.modules || []).map((m, i) => `<div class="module-row"><span>${String(i + 1).padStart(2, "0")} · ${escapeHtml(m)}</span><small>Module ${i + 1}</small></div>`).join("") || `<div class="empty-state">Le programme détaillé sera publié prochainement.</div>`;
    $("#detailPrice").textContent = Number(course.prix) > 0 ? formatMoney(course.prix) : "Gratuit";
    $("#detailMeta").textContent = `${course.niveau || "Tous niveaux"} · ${course.duree || "À votre rythme"} · ${(course.modules || []).length} modules`;
    $("#detailFormat").textContent = `Format : ${({ video: "vidéo", pdf: "PDF", ebook: "E-book", mixte: "mixte" })[course.type] || course.type || "formation"}. Accès personnel après inscription.`;
    renderDetailAction(course);
    renderCourseShare(course);
    history.replaceState({ diaCourse: course.id }, "", `/formation/${encodeURIComponent(course.id)}`);
    showPage("detail");
  }

  function renderDetailAction(course) {
    const enrolled = state.myCourses.some((x) => x.id === course.id);
    const plans = state.subscriptionPlans.filter((plan) => (plan.formationIds || []).includes(course.id));
    if (enrolled) {
      $("#detailAction").innerHTML = `<span class="status-chip ok">Inscription confirmée</span><button class="dark-btn" data-open-lesson="${escapeHtml(course.id)}">Continuer la formation →</button>${course.quizAvailable ? `<button class="outline-btn full" data-open-quiz="${escapeHtml(course.id)}">Passer l'évaluation</button>` : ""}`;
      return;
    }
    if (course.subscriptionOnly) {
      $("#detailAction").innerHTML = plans.length ? `<p class="status-chip">Formation réservée aux abonnés</p><p class="tiny">Cette formation est comprise dans : ${plans.map((p) => escapeHtml(p.nom)).join(", ")}.</p><button class="gold-btn full" data-go="subscription">Voir les forfaits et souscrire →</button>` : `<p class="status-chip">Formation réservée aux abonnés</p><p class="tiny">Aucun forfait ne comprend actuellement cette formation. Contactez l'administration.</p>`;
      return;
    }
    if (Number(course.prix) <= 0) {
      $("#detailAction").innerHTML = `${plans.length ? `<div class="subscription-access-note"><p class="tiny">Cette formation est également comprise dans ${plans.map((p) => escapeHtml(p.nom)).join(", ")}.</p><button class="outline-btn full" data-go="subscription">Voir les abonnements →</button></div>` : ""}<button class="gold-btn" id="joinFreeButton">S'inscrire gratuitement →</button><p class="tiny">L'inscription gratuite est immédiate et liée à votre compte personnel.</p>`;
      $("#joinFreeButton").addEventListener("click", async () => {
        const button = $("#joinFreeButton"); button.disabled = true;
        try {
          await api(`/api/inscriptions/${encodeURIComponent(course.id)}`, { method: "POST" });
          await refreshAll();
          showToast("Votre inscription est confirmée.");
          openLesson(course.id);
        } catch (error) { showToast(error.message); button.disabled = false; }
      });
      return;
    }
    const methods = (state.settings.moyensPaiement || []).filter((m) => m.actif);
    $("#detailAction").innerHTML = `${plans.length ? `<div class="subscription-access-note"><p class="tiny">Vous pouvez aussi accéder à cette formation avec l'un de ces forfaits : ${plans.map((p) => escapeHtml(p.nom)).join(", ")}.</p><button class="outline-btn full" data-go="subscription">Voir les abonnements →</button></div>` : ""}<form id="courseOrderForm"><label>Moyen de paiement<select id="orderPaymentMethod" required>${methods.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.nom)}${m.numero ? " · " + escapeHtml(m.numero) : ""}</option>`).join("")}</select></label><label>Code promotionnel (facultatif)<input id="orderPromoCode" maxlength="30" placeholder="Ex. : BIENVENUE10"></label><button class="gold-btn" type="submit" ${methods.length ? "" : "disabled"}>Créer ma commande →</button><p class="tiny">L'accès sera ouvert après vérification du paiement par l'administration.</p></form><p id="orderFeedback" class="feedback" role="status"></p>`;
    if (!methods.length) $("#detailAction").innerHTML = `<p class="muted">Aucun moyen de paiement n'est actuellement configuré. Contactez l'administration.</p>`;
    $("#courseOrderForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = $("#courseOrderForm button[type=submit]"); button.disabled = true;
      try {
        const result = await api("/api/commandes", { method: "POST", body: JSON.stringify({ formationId: course.id, moyenPaiement: $("#orderPaymentMethod").value, codePromo: $("#orderPromoCode").value }) });
        const order = result.commande;
        const pay = result.paiement;
        $("#orderFeedback").innerHTML = `Commande <b>${escapeHtml(order.numero)}</b> créée. Montant à régler : <b>${formatMoney(order.total)}</b>. ${pay ? `Effectuez le règlement via <b>${escapeHtml(pay.nom)}</b> au numéro <b>${escapeHtml(pay.numero)}</b>, puis transmettez la référence à l'équipe.` : "Suivez les instructions communiquées par l'équipe."} <br><span class="status-chip">En attente de confirmation</span>`;
        await loadOrders();
        showToast("Commande enregistrée. L'accès sera activé après validation.");
      } catch (error) { $("#orderFeedback").textContent = error.message; button.disabled = false; }
    });
  }

  function renderMyCourses() {
    $("#myCoursesGrid").innerHTML = state.myCourses.length ? state.myCourses.map((c) => courseCard(c, true)).join("") : `<div class="empty-state"><b>Vous n'avez pas encore de formation.</b>Après votre inscription, vos formations apparaîtront dans cet espace.<br><button class="text-btn" data-go="catalog">Parcourir le catalogue →</button></div>`;
  }

  function openLesson(id) {
    const course = state.myCourses.find((x) => x.id === id);
    if (!course) { showToast("Cette formation n'est pas encore accessible sur votre compte."); return; }
    state.selectedCourse = course;
    state.selectedLesson = 0;
    $("#lessonCourseTitle").textContent = course.titre;
    $("#lessonCourseDescription").textContent = course.description || "Poursuivez votre apprentissage module par module.";
    renderLesson();
    showPage("lesson");
  }

  function renderLesson() {
    const course = state.selectedCourse;
    if (!course) return;
    const modules = course.modules || [];
    const completed = course.completedModules || [];
    const percent = modules.length ? Math.round(completed.length / modules.length * 100) : 0;
    $("#lessonProgressBar").style.width = percent + "%";
    $("#lessonProgressText").textContent = percent + "%";
    $("#lessonModuleList").innerHTML = modules.map((m, i) => `<button class="lesson-item ${i === state.selectedLesson ? "selected" : ""} ${completed.includes(i) ? "done" : ""}" data-lesson-index="${i}"><span>${completed.includes(i) ? "✓" : "◷"}</span><span>${escapeHtml(m)}</span><small>${completed.includes(i) ? "Terminé" : "Module " + (i + 1)}</small></button>`).join("") || `<p class="muted">Aucun module n'est encore publié.</p>`;
    const selectedModule = modules[state.selectedLesson];
    $("#lessonTitle").textContent = selectedModule || "Programme indisponible";
    $("#lessonText").textContent = selectedModule ? `Module ${state.selectedLesson + 1} sur ${modules.length}. Prenez connaissance du contenu, réalisez les activités associées puis validez ce module.` : "Le contenu de ce cours sera bientôt disponible.";
    $("#lessonContent").textContent = course.description || "Consultez les supports et ressources du module fournis par le formateur.";
    const video = safeVideo(course.videoUrl || course.apercu);
    const documentUrl = safeDocument(course.resourceUrl);
    const media = $("#lessonMedia");
    const mediaBlocks = [];
    if (video && (video.startsWith("/media/") || video.includes("youtube.com/embed/") || video.includes("player.vimeo.com"))) {
      mediaBlocks.push(video.startsWith("/media/") ? `<video class="lesson-media-image" controls preload="metadata" src="${escapeHtml(video)}"></video>` : `<iframe src="${escapeHtml(video)}" title="Vidéo de formation" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`);
    }
    if (documentUrl) mediaBlocks.push(`<iframe class="document-frame" src="${escapeHtml(documentUrl)}#toolbar=1&navpanes=0" title="Support PDF de la formation" loading="lazy"></iframe><a class="text-btn document-open" href="${escapeHtml(documentUrl)}" target="_blank" rel="noopener">Ouvrir le support PDF dans un nouvel onglet ↗</a>`);
    if (!mediaBlocks.length) mediaBlocks.push(`<div class="play">▶</div><span class="video-caption">${escapeHtml(course.type === "pdf" || course.type === "ebook" ? "SUPPORT PÉDAGOGIQUE" : "VOTRE APPRENTISSAGE, À VOTRE RYTHME")}</span>`);
    media.innerHTML = mediaBlocks.join("");
    const completeButton = $("#completeModuleButton");
    completeButton.disabled = !selectedModule || completed.includes(state.selectedLesson);
    completeButton.textContent = completed.includes(state.selectedLesson) ? "Module déjà terminé ✓" : "Marquer ce module comme terminé →";
    $("#lessonFeedback").textContent = "";
    $("#goToQuizWrap").hidden = !(modules.length > 0 && completed.length >= modules.length && course.quizAvailable && !course.quizPassed);
    if (modules.length > 0 && completed.length >= modules.length && !course.quizAvailable) {
      $("#lessonFeedback").textContent = "Tous les modules sont terminés. Votre certificat est en cours de vérification.";
    } else if (course.quizPassed) {
      $("#lessonFeedback").textContent = "Évaluation finale réussie. Votre certificat est disponible si tous les modules sont terminés.";
    }
  }

  async function completeCurrentModule() {
    const course = state.selectedCourse;
    if (!course) return;
    const button = $("#completeModuleButton"); button.disabled = true;
    try {
      const result = await api(`/api/progression/${encodeURIComponent(course.id)}`, { method: "PUT", body: JSON.stringify({ moduleIndex: state.selectedLesson }) });
      await refreshAll();
      state.selectedCourse = state.myCourses.find((x) => x.id === course.id) || course;
      renderLesson();
      if (result.certificate) showToast(`Félicitations ! Votre certificat ${result.certificate.code} est prêt.`);
      else showToast("Progression enregistrée.");
    } catch (error) { showToast(error.message); button.disabled = false; }
  }

  function renderCertificates() {
    $("#certificatesList").innerHTML = state.certificates.length ? state.certificates.map((c, i) => `
      <article class="certificate-card" data-certificate-card="${i}">
        <div class="certificate"><div class="cert-inner"><div class="cert-logo">✦ DIGITAL INTELLIGENCY ACADEMY</div><h2>CERTIFICAT DE RÉUSSITE</h2><p>Ce certificat est décerné à</p><h1>${escapeHtml(c.learnerName)}</h1><p>pour avoir satisfait aux critères de réussite de la formation</p><h2>${escapeHtml(c.formationTitle)}</h2><div class="cert-bottom"><span>Délivré le ${formatDate(c.issuedAt)}</span><span>Code : ${escapeHtml(c.code)}</span></div></div></div>
        <p><b>${escapeHtml(c.formationTitle)}</b><br><span class="cert-code">${escapeHtml(c.code)}</span> · ${formatDate(c.issuedAt)}</p><button class="certificate-print" data-print-certificate="${i}">Imprimer / Enregistrer en PDF</button> <a class="certificate-verify-link" href="/verification.html?code=${encodeURIComponent(c.code)}" target="_blank" rel="noopener">Vérifier le certificat ↗</a>
      </article>`).join("") : `<div class="empty-state"><b>Aucun certificat pour le moment.</b>Terminez les modules de votre formation et réussissez l'évaluation finale lorsqu'elle est prévue. Votre certificat apparaîtra ici.</div>`;
  }

  function renderQuizCourseSelect() {
    const select = $("#quizCourseSelect");
    const eligible = state.myCourses;
    select.innerHTML = `<option value="">Sélectionnez une formation</option>` + eligible.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.titre)}${c.quizAvailable ? " · Évaluation disponible" : " · Évaluation à venir"}</option>`).join("");
  }

  async function loadQuiz(id = $("#quizCourseSelect").value) {
    if (!id) return showToast("Sélectionnez une formation.");
    const course = state.myCourses.find((x) => x.id === id);
    if (!course) return showToast("Vous devez être inscrit à cette formation.");
    state.selectedQuizCourse = id;
    $("#quizCourseSelect").value = id;
    const workspace = $("#quizWorkspace");
    workspace.innerHTML = `<div class="empty-state">Chargement de l'évaluation...</div>`;
    try {
      const data = await api(`/api/formations/${encodeURIComponent(id)}/quiz`);
      if (!data.questions.length) {
        workspace.innerHTML = `<div class="empty-state"><b>Évaluation non disponible.</b>Le formateur n'a pas encore publié de questionnaire pour ce parcours.</div>`;
        return;
      }
      workspace.innerHTML = `<form id="quizForm" class="quiz-card"><div class="quiz-top"><span>${data.questions.length} QUESTION(S)</span><span>SEUIL DE RÉUSSITE : ${Number(data.threshold) || 70} %</span></div><div class="progress-line"><span style="width:100%"></span></div><h2>${escapeHtml(data.titre)}</h2>${data.questions.map((q, i) => `<div class="quiz-question"><h3>${i + 1}. ${escapeHtml(q.question)}</h3>${q.options.map((option, j) => `<label class="answer"><input type="radio" name="question-${i}" value="${j}" required> ${escapeHtml(option)}</label>`).join("")}</div>`).join("")}<button type="submit" class="gold-btn">Soumettre mes réponses →</button><div id="quizResult" class="quiz-result" hidden></div></form>`;
      $("#quizForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const answers = data.questions.map((_q, i) => {
          const checked = $(`input[name="question-${i}"]:checked`);
          return checked ? Number(checked.value) : -1;
        });
        const btn = $("#quizForm button[type=submit]"); btn.disabled = true;
        try {
          const result = await api(`/api/formations/${encodeURIComponent(id)}/quiz/submit`, { method: "POST", body: JSON.stringify({ answers }) });
          const resultEl = $("#quizResult");
          resultEl.hidden = false;
          resultEl.innerHTML = `<b>${result.passed ? "Évaluation réussie !" : "Évaluation non validée"}</b><br>Votre score : ${result.score} %. ${escapeHtml(result.message)}${result.certificate ? `<br>Certificat : <b>${escapeHtml(result.certificate.code)}</b>` : ""}`;
          await refreshAll();
          if (result.passed && result.certificate) showToast("Félicitations, votre certificat est disponible.");
        } catch (error) { $("#quizResult").hidden = false; $("#quizResult").textContent = error.message; }
        finally { btn.disabled = false; }
      });
    } catch (error) { workspace.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`; }
  }

  async function loadOrders() {
    state.orders = await api("/api/commandes/miennes");
    renderOrders();
  }
  function renderOrders() {
    if (!state.orders.length) { $("#myOrders").innerHTML = ""; return; }
    $("#myOrders").innerHTML = `<div class="section-heading"><div><div class="eyebrow">SUIVI DE PAIEMENT</div><h2>Mes commandes</h2></div></div>` + state.orders.map((order) => `<div class="order-row"><div><b>${escapeHtml(order.numero || order.id)}</b><small>${escapeHtml(order.lignes?.[0]?.nom || "Formation")} · ${formatDate(order.date)}</small></div><div><b>${formatMoney(order.total)}</b><small>${escapeHtml(order.moyenPaiement || "")}</small></div><span class="status-chip ${["confirmee", "livree"].includes(order.statut) ? "ok" : order.statut === "annulee" ? "no" : ""}">${escapeHtml(order.statut || "en_attente")}</span></div>`).join("");
  }

  function renderSubscriptions() {
    const active = state.subscriptions?.active || [];
    $("#mySubscriptionCurrent").innerHTML = active.length ? active.map((sub) => `<article class="active-subscription-card"><div><span class="status-chip ok">Abonnement actif</span><h2>${escapeHtml(sub.planName || "Forfait premium")}</h2><p class="muted">Facturation ${sub.cycle === "annuel" ? "annuelle" : "mensuelle"} · Expire le ${formatDate(sub.expiresAt)}</p><p>${(sub.formationIds || []).length} formation(s) comprises dans ce forfait.</p></div><div class="active-subscription-date"><small>Prochaine échéance</small><b>${formatDate(sub.expiresAt)}</b></div></article>`).join("") : `<div class="empty-state"><b>Aucun abonnement actif.</b>Choisissez un forfait ci-dessous pour accéder aux formations qui y sont incluses.</div>`;
    const methods = (state.settings.moyensPaiement || []).filter((m) => m.actif);
    $("#availablePlans").innerHTML = state.subscriptionPlans.length ? state.subscriptionPlans.map((plan) => `<article class="subscription-plan-card"><div class="subscription-plan-head"><span class="pill gold-pill">ACCÈS FORMATION</span><h2>${escapeHtml(plan.nom)}</h2><p>${escapeHtml(plan.description || "Accédez à une sélection de formations premium.")}</p></div><div class="subscription-plan-includes"><b>Formations comprises</b><ul>${(plan.formations || []).map((course) => `<li>${escapeHtml(course.titre)}</li>`).join("")}</ul></div><div class="subscription-plan-purchase"><label>Durée de l'abonnement<select data-cycle><option value="mensuel">Mensuel · ${formatMoney(plan.prixMensuel)}</option><option value="annuel">Annuel · ${formatMoney(plan.prixAnnuel)}</option></select></label><label>Moyen de paiement<select data-payment ${methods.length ? "required" : "disabled"}>${methods.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.nom)}${m.numero ? " · " + escapeHtml(m.numero) : ""}</option>`).join("")}</select></label><label>Code promotionnel (facultatif)<input data-promo maxlength="30" placeholder="Ex. : DIA20"></label><button class="gold-btn full" data-subscribe-plan="${escapeHtml(plan.id)}" ${methods.length ? "" : "disabled"}>Choisir ce forfait →</button><p class="feedback" data-plan-feedback="${escapeHtml(plan.id)}" role="status"></p>${methods.length ? "" : "<small class=muted>Aucun moyen de paiement n'est configuré pour le moment.</small>"}</div></article>`).join("") : `<div class="empty-state">Aucun forfait n'est actuellement disponible. L'administration publiera prochainement des formules mensuelles et annuelles.</div>`;
    const history = state.subscriptions?.historique || [];
    $("#mySubscriptionHistory").innerHTML = history.length ? `<div class="section-heading"><div><div class="eyebrow">HISTORIQUE</div><h2>Mes demandes d'abonnement</h2></div></div>` + history.map((sub) => `<div class="order-row"><div><b>${escapeHtml(sub.numero || sub.id)}</b><small>${escapeHtml(sub.planName)} · ${sub.cycle === "annuel" ? "Annuel" : "Mensuel"} · ${formatDate(sub.createdAt)}</small></div><div><b>${formatMoney(sub.total)}</b><small>${escapeHtml(sub.moyenPaiement || "")}${sub.paiement?.numero ? ` · ${escapeHtml(sub.paiement.nom || "Paiement")} : ${escapeHtml(sub.paiement.numero)}` : ""}</small></div><span class="status-chip ${sub.status === "actif" && new Date(sub.expiresAt) > new Date() && (!sub.startsAt || new Date(sub.startsAt) <= new Date()) ? "ok" : sub.status === "actif" || sub.status === "refuse" || sub.status === "revoque" ? "no" : ""}">${escapeHtml(sub.status === "actif" && sub.startsAt && new Date(sub.startsAt) > new Date() ? "programmé" : sub.status === "actif" && new Date(sub.expiresAt) <= new Date() ? "expiré" : sub.status || "en_attente")}</span></div>`).join("") : "";
  }

  function renderAffiliation() {
    const data = state.affiliation;
    if (!data) return;
    const code = data.code || "";
    const link = `${window.location.origin}/?ref=${encodeURIComponent(code)}`;
    $("#referralCodeDisplay").textContent = code || "Non disponible";
    $("#referralLinkInput").value = link;
    $("#referralCount").textContent = data.referrals || 0;
    $("#referralTotal").textContent = formatMoney(data.total || 0);
    $("#referralUnpaid").textContent = formatMoney(data.unpaid || 0);
    $("#referralPeopleTable").innerHTML = (data.parrains || []).length ? `<div class="mini-table">${data.parrains.map((p) => `<div class="mini-table-row"><b>${escapeHtml(p.nom)}</b><span>Compte créé le ${formatDate(p.date)}</span></div>`).join("")}</div>` : `<div class="empty-state">Vous n'avez pas encore invité de membre. Partagez votre lien pour commencer.</div>`;
    $("#referralBonusesTable").innerHTML = (data.bonuses || []).length ? (data.bonuses || []).map((b) => `<div class="order-row"><div><b>${escapeHtml(b.id)}</b><small>${formatDate(b.createdAt)} · Première souscription validée</small></div><div><b>${formatMoney(b.amount)}</b></div><span class="status-chip ${b.status === "verse" ? "ok" : ""}">${b.status === "verse" ? "Versé" : "À recevoir"}</span></div>`).join("") : `<div class="empty-state">Vos bonus d'affiliation apparaîtront ici après la validation d'une première souscription par un filleul.</div>`;
  }

  function renderAnalytics() {
    const d = state.dashboard || {};
    $("#analyticsCourses").textContent = d.formationsSuivies || 0;
    $("#analyticsCertificates").textContent = d.certificatsObtenus || 0;
    $("#analyticsModules").textContent = d.modulesTermines || 0;
    $("#analyticsProgress").textContent = (d.progressionMoyenne || 0) + "%";
    $("#analyticsBars").innerHTML = state.myCourses.length ? state.myCourses.map((c) => `<div class="analytics-bar-row"><span>${escapeHtml(c.titre)}</span><div class="progress-line"><span style="width:${Math.max(0, Math.min(100, c.progress || 0))}%"></span></div><b>${c.progress || 0}%</b></div>`).join("") : `<div class="empty-state">Vos statistiques apparaîtront après votre première inscription.</div>`;
  }

  function fillProfile(user) {
    $("#profileName").value = user.fullName || "";
    $("#profileUsername").value = user.username || "";
    $("#profileEmail").value = user.email || "";
    $("#profilePhone").value = user.phone || "";
    $("#profileBio").value = user.bio || "";
    $("#profileDisplayName").textContent = user.fullName || user.username;
    $("#profileIdentity").textContent = "@" + user.username + " · " + (user.role === "trainer" ? "Formateur" : "Apprenant");
  }

  function showPage(name) {
    if (name !== "detail" && /^\/formation\//.test(window.location.pathname)) history.replaceState({}, "", "/");
    const labels = { home: "Accueil", catalog: "Catalogue", detail: "Détail de la formation", lesson: "Lecteur de cours", mycourses: "Mes formations", certificates: "Certificats", quiz: "Évaluations", subscription: "Mon abonnement", affiliation: "Affiliation et bonus", studio: "Studio formateur", analytics: "Mes statistiques", profile: "Mon profil" };
    $$(".page").forEach((page) => page.classList.toggle("active", page.id === "page-" + name));
    $$(".nav-link[data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === name));
    $("#crumb").textContent = labels[name] || "Accueil";
    $("#sidebar").classList.remove("open");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Navigation générale.
  document.addEventListener("click", (event) => {
    const pageButton = event.target.closest("[data-page], [data-go]");
    if (pageButton) {
      event.preventDefault();
      showPage(pageButton.dataset.page || pageButton.dataset.go);
      return;
    }
    const shareButton = event.target.closest("[data-share-course]");
    if (shareButton) { event.preventDefault(); shareCourse(shareButton.dataset.shareCourse); return; }
    const copyCourseButton = event.target.closest("[data-copy-course-link]");
    if (copyCourseButton) { event.preventDefault(); copyShareLink(courseShareUrl(copyCourseButton.dataset.copyCourseLink)); return; }
    const bannerDot = event.target.closest("[data-banner-dot]");
    if (bannerDot) { setBannerSlide(Number(bannerDot.dataset.bannerDot)); return; }
    if (event.target.closest("[data-banner-prev]")) { setBannerSlide(state.bannerIndex - 1); return; }
    if (event.target.closest("[data-banner-next]")) { setBannerSlide(state.bannerIndex + 1); return; }
    const bannerCourse = event.target.closest("[data-banner-course]");
    if (bannerCourse) { openCourseDetail(bannerCourse.dataset.bannerCourse).catch((error) => showToast(error.message)); return; }
    const bannerExternal = event.target.closest("[data-banner-external]");
    if (bannerExternal) { try { const url = new URL(bannerExternal.dataset.bannerExternal); if (url.protocol === "https:") window.open(url.href, "_blank", "noopener,noreferrer"); } catch { showToast("Lien externe invalide."); } return; }
    const subscribeButton = event.target.closest("[data-subscribe-plan]");
    if (subscribeButton) {
      const card = subscribeButton.closest(".subscription-plan-card");
      const planId = subscribeButton.dataset.subscribePlan;
      const feedback = $(`[data-plan-feedback="${CSS.escape(planId)}"]`);
      const payload = { planId, cycle: $("[data-cycle]", card).value, moyenPaiement: $("[data-payment]", card).value, codePromo: $("[data-promo]", card).value };
      subscribeButton.disabled = true;
      api("/api/abonnements", { method: "POST", body: JSON.stringify(payload) }).then(async (result) => {
        const sub = result.abonnement, pay = result.paiement;
        await refreshAll();
        const currentFeedback = $(`[data-plan-feedback="${CSS.escape(planId)}"]`);
        if (currentFeedback) currentFeedback.innerHTML = `Demande <b>${escapeHtml(sub.numero)}</b> créée. Montant à régler : <b>${formatMoney(sub.total)}</b>. ${pay ? `Effectuez le règlement via <b>${escapeHtml(pay.nom)}</b> au numéro <b>${escapeHtml(pay.numero)}</b>, puis transmettez la référence à l'équipe.` : "Suivez les instructions de paiement fournies par l'équipe."} <br><span class="status-chip">En attente de confirmation</span>`;
        showToast("Demande d'abonnement enregistrée. L'accès sera activé après validation du paiement.");
      }).catch((error) => { feedback.textContent = error.message; }).finally(() => { subscribeButton.disabled = false; });
      return;
    }
    const courseButton = event.target.closest("[data-open-course]");
    if (courseButton) return openCourseDetail(courseButton.dataset.openCourse).catch((error) => showToast(error.message));
    const lessonButton = event.target.closest("[data-open-lesson]");
    if (lessonButton) return openLesson(lessonButton.dataset.openLesson);
    const quizButton = event.target.closest("[data-open-quiz]");
    if (quizButton) { showPage("quiz"); return loadQuiz(quizButton.dataset.openQuiz); }
    const moduleButton = event.target.closest("[data-lesson-index]");
    if (moduleButton) { state.selectedLesson = Number(moduleButton.dataset.lessonIndex); return renderLesson(); }
    const printButton = event.target.closest("[data-print-certificate]");
    if (printButton) {
      const card = $(`[data-certificate-card="${printButton.dataset.printCertificate}"]`);
      $$(".certificate-card").forEach((x) => x.classList.remove("is-printing"));
      card?.classList.add("is-printing");
      document.body.classList.add("print-certificate-mode");
      window.print();
      setTimeout(() => { document.body.classList.remove("print-certificate-mode"); card?.classList.remove("is-printing"); }, 500);
    }
  });

  $$("[data-auth-tab]").forEach((button) => button.addEventListener("click", () => setAuthTab(button.dataset.authTab)));
  $("#menuToggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
  $("#copyReferralLink").addEventListener("click", async () => {
    const input = $("#referralLinkInput"), feedback = $("#referralCopyMessage");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(input.value);
      else { input.select(); document.execCommand("copy"); }
      feedback.textContent = "Lien copié. Vous pouvez le partager.";
    } catch { input.select(); feedback.textContent = "Sélectionnez le lien puis copiez-le."; }
  });
  $("#homeBannerCarousel").addEventListener("mouseenter", () => { if (state.bannerTimer) { clearInterval(state.bannerTimer); state.bannerTimer = null; } });
  $("#homeBannerCarousel").addEventListener("mouseleave", () => { if (state.banners.length > 1 && !state.bannerTimer && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) state.bannerTimer = setInterval(() => setBannerSlide(state.bannerIndex + 1), 5500); });
  $("#searchCourses").addEventListener("input", filterCatalog);
  $("#category").addEventListener("change", filterCatalog);
  $("#categoryFilters").addEventListener("click", (event) => {
    const filter = event.target.closest("[data-filter]");
    if (filter) { $("#category").value = filter.dataset.filter; filterCatalog(); }
  });
  $("#completeModuleButton").addEventListener("click", completeCurrentModule);
  $("#loadQuizButton").addEventListener("click", () => loadQuiz());
  $("#goToQuizButton").addEventListener("click", () => { showPage("quiz"); if (state.selectedCourse) loadQuiz(state.selectedCourse.id); });
  $("#trainerRequestForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const feedback = $("#trainerFeedback");
    try {
      const result = await api("/api/formateur/demande", { method: "POST", body: JSON.stringify({ expertise: $("#trainerExpertise").value, portfolio: $("#trainerPortfolio").value }) });
      feedback.textContent = result.message;
      event.target.reset();
    } catch (error) { feedback.textContent = error.message; }
  });
  $("#profileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const feedback = $("#profileFeedback");
    try {
      const result = await api("/api/profil", { method: "PUT", body: JSON.stringify({ fullName: $("#profileName").value, phone: $("#profilePhone").value, bio: $("#profileBio").value }) });
      state.user = result.utilisateur;
      fillProfile(result.utilisateur);
      $("#userMetaName").textContent = result.utilisateur.fullName;
      $("#welcomeName").textContent = result.utilisateur.fullName.split(" ")[0];
      $("#userAvatar").textContent = initials(result.utilisateur.fullName);
      feedback.textContent = "Profil mis à jour.";
    } catch (error) { feedback.textContent = error.message; }
  });
  $("#logoutButton").addEventListener("click", async () => {
    try { await api("/api/auth/logout", { method: "POST" }); } catch { /* Le cookie sera supprimé côté client à la prochaine connexion. */ }
    showAuth();
  });

  // Connexion : le nom d'utilisateur et le mot de passe sont obligatoires.
  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#loginMessage"), button = $("#loginSubmit");
    message.textContent = ""; button.disabled = true;
    try {
      const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ username: $("#loginUsername").value, password: $("#loginPassword").value }) });
      showApp(result.utilisateur);
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  });

  $("#registerForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#registerMessage"), button = $("#registerSubmit");
    message.textContent = "";
    const password = $("#registerPassword").value;
    if (password !== $("#registerPasswordConfirm").value) { message.textContent = "Les deux mots de passe ne correspondent pas."; return; }
    if (!$("#acceptContract").checked) { message.textContent = "Vous devez accepter le contrat pour créer votre compte."; return; }
    button.disabled = true;
    try {
      const result = await api("/api/auth/register", { method: "POST", body: JSON.stringify({
        fullName: $("#registerName").value,
        username: $("#registerUsername").value,
        email: $("#registerEmail").value,
        phone: $("#registerPhone").value,
        password,
        acceptContract: $("#acceptContract").checked,
        referralCode: $("#registerReferralCode").value,
      }) });
      event.target.reset();
      showApp(result.utilisateur);
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  });

  $("#contractRenewForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#contractRenewMessage");
    if (!$("#contractRenewCheck").checked) { message.textContent = "Vous devez accepter le contrat pour continuer."; return; }
    try {
      const result = await api("/api/contract/accept", { method: "POST", body: JSON.stringify({ accept: true }) });
      showApp(result.utilisateur);
      showToast("Contrat accepté. Votre espace est maintenant accessible.");
    } catch (error) { message.textContent = error.message; }
  });

  async function bootstrap() {
    $("#authYear").textContent = new Date().getFullYear();
    $("#footerYear").textContent = new Date().getFullYear();
    $("#deepLinkNotice").hidden = !state.pendingCourseId;
    const referralCode = (new URLSearchParams(window.location.search).get("ref") || "").trim().toUpperCase();
    if (referralCode) {
      $("#registerReferralCode").value = referralCode;
      $("#registerReferralInfo").hidden = false;
    }
    try {
      const result = await api("/api/session");
      showApp(result.utilisateur);
    } catch {
      showAuth();
      if (referralCode) setAuthTab("register");
    }
  }

  bootstrap();
})();

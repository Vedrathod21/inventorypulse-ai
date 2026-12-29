(() => {
  const BACKUP_KEY = "inventorypulse_register_backup_v1";
  const THEME_KEY = "inventorypulse_theme_v1";

  const state = {
    authEnabled: false,
    authToken: null,
    user: null,
    authStatus: null,
    users: [],
    migrations: null,
    view: "overview",
    snapshot: null,
    systems: [],
    analytics: null,
    pulses: [],
    connectors: [],
    frameworks: [],
    activeFrameworkId: "eu_ai_act",
    decisions: [],
    vendors: [],
    incidents: [],
    auditLog: [],
    policies: [],
    violations: [],
    scheduler: null,
    alerts: [],
    maturity: null,
    graph: null,
    dbStatus: null,
    filterTab: "all",
    search: "",
    nlActive: false,
    nlResultIds: null,
    nlAppliedFilters: [],
    sourceFilter: "",
    riskFilter: "",
    sortBy: "risk_score",
    sortDir: "desc",
    selectedIds: new Set(),
    activeSystemId: null,
    activeAssessment: null,
    activeSystemHistory: [],
    exportHistory: [],
    questionnaires: [],
    orgSettings: null,
    editingVendorId: null,
  };

  const VIEW_LABELS = {
    overview: "Overview",
    register: "AI System Register",
    discovery: "Discovery & Connectors",
    governance: "Governance & Compliance",
    vendors: "Vendors & Incidents",
    policies: "Policies & Monitoring",
    intelligence: "Intelligence & Graph",
    audit: "Audit & Exports",
    access: "Access Control",
  };

  function hasRole(...roles) {
    return Boolean(state.user && roles.includes(state.user.role));
  }

  const SOURCE_LABELS = {
    code_scan: "Code Scan",
    saas_scan: "SaaS Scan",
    api_telemetry: "API Telemetry",
    manual: "Manual",
    network: "Network",
    vendor_questionnaire: "Vendor Questionnaire",
    shadow_detector: "Shadow Detector",
    continuous_pulse: "Continuous Pulse",
  };

  const RISK_LABELS = {
    unacceptable: "Unacceptable",
    high: "High",
    limited: "Limited",
    minimal: "Minimal",
    unknown: "Unknown",
  };

  const STATUS_LABELS = {
    shadow: "Shadow",
    discovered: "Discovered",
    registered: "Registered",
    under_review: "Under review",
    approved: "Approved",
    restricted: "Restricted",
    retired: "Retired",
  };

  const DECISION_LABELS = {
    approve: "Approved",
    request_changes: "Changes requested",
    exception_granted: "Exception granted",
    reject: "Rejected & restricted",
  };

  const RISK_ORDER = { unacceptable: 5, high: 4, unknown: 3, limited: 2, minimal: 1 };

  let toastTimer = null;

  function applyTheme(theme) {
    const resolved = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", resolved);
    const label = document.getElementById("theme-toggle-label");
    if (label) {
      label.textContent = resolved === "dark" ? "Light Realm" : "Midnight Realm";
    }
    try {
      localStorage.setItem(THEME_KEY, resolved);
    } catch {
      // Ignore storage error
    }
  }

  function showToast(message, isError = false) {
    const node = document.getElementById("toast");
    node.textContent = message;
    node.className = "toast show" + (isError ? " error" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.classList.remove("show");
    }, 3200);
  }

  function formatShortDate(iso) {
    if (!iso) return "Never";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function formatDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function parseCsvList(value) {
    return String(value || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(props)) {
      if (key === "className") {
        node.className = val;
      } else if (key === "text") {
        node.textContent = val;
      } else if (key.startsWith("on") && typeof val === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (val !== undefined && val !== null) {
        node.setAttribute(key, String(val));
      }
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  function authHeaders(extra = {}) {
    const h = { ...extra };
    if (state.authToken) {
      h.Authorization = `Bearer ${state.authToken}`;
    }
    return h;
  }

  function clearAuthError() {
    const node = document.getElementById("auth-error");
    node.textContent = "";
    node.classList.add("view-hidden");
  }

  function showAuthError(msg) {
    const node = document.getElementById("auth-error");
    node.textContent = msg;
    node.classList.remove("view-hidden");
  }

  function showAuthGate(status) {
    state.authStatus = status;
    document.getElementById("app-shell").classList.add("view-hidden");
    document.getElementById("auth-screen").classList.remove("view-hidden");
    clearAuthError();

    const setupForm = document.getElementById("auth-setup-form");
    const loginForm = document.getElementById("auth-login-form");
    const emailField = document.getElementById("login-email-field");
    const loginLead = document.getElementById("login-lead");
    const passLabel = document.getElementById("login-password-label");

    if (status?.requires_setup) {
      setupForm.classList.remove("view-hidden");
      loginForm.classList.add("view-hidden");
      document.getElementById("setup-name").focus();
    } else {
      setupForm.classList.add("view-hidden");
      loginForm.classList.remove("view-hidden");
      if (status?.auth_mode === "env_override") {
        emailField.classList.add("view-hidden");
        document.getElementById("login-email").required = false;
        loginLead.textContent = "Workspace admin sign-in is configured via environment passcode.";
        passLabel.textContent = "Admin passcode *";
      } else {
        emailField.classList.remove("view-hidden");
        document.getElementById("login-email").required = true;
        loginLead.textContent = "Sign in with your InventoryPulse AI account to access governance workflows and audit records.";
        passLabel.textContent = "Password *";
      }
      document.getElementById(status?.auth_mode === "env_override" ? "login-password" : "login-email").focus();
    }
  }

  function enterWorkspace(token, user, authEnabled = true) {
    state.authEnabled = authEnabled;
    state.authToken = token;
    state.user = user;
    document.getElementById("auth-screen").classList.add("view-hidden");
    document.getElementById("app-shell").classList.remove("view-hidden");
    applyRoleVisibility();
  }

  function applyRoleVisibility() {
    const canMutate = !state.authEnabled || hasRole("admin", "governor");
    const canAudit = !state.authEnabled || hasRole("admin", "governor", "auditor");
    const isAdmin = !state.authEnabled || hasRole("admin");

    document.getElementById("nav-access-btn").classList.toggle("view-hidden", !(state.authEnabled && isAdmin));
    document.getElementById("btn-logout").classList.toggle("view-hidden", !state.authEnabled);
    document.getElementById("btn-top-pulse").classList.toggle("view-hidden", !canMutate);
    document.getElementById("btn-top-register").classList.toggle("view-hidden", !canMutate);
    document.getElementById("btn-open-vendor-drawer").classList.toggle("view-hidden", !canMutate);
    document.getElementById("btn-open-incident-drawer").classList.toggle("view-hidden", !canMutate);
    document.getElementById("btn-run-custom-pulse").disabled = !canMutate;
    document.getElementById("btn-dl-csv").classList.toggle("view-hidden", !canAudit);
    document.getElementById("btn-reg-csv").classList.toggle("view-hidden", !canAudit);
    document.getElementById("btn-dl-json").classList.toggle("view-hidden", !canAudit);
    document.getElementById("btn-delete-system").classList.toggle("view-hidden", !isAdmin);
    document.getElementById("btn-detail-audit").classList.toggle("view-hidden", !canAudit);
    const runSchedBtn = document.getElementById("btn-run-scheduler-now");
    if (runSchedBtn) runSchedBtn.classList.toggle("view-hidden", !canMutate);
    const saveSchedBtn = document.getElementById("btn-save-scheduler");
    if (saveSchedBtn) saveSchedBtn.disabled = !canMutate;
    const createPolBtn = document.getElementById("btn-create-policy");
    if (createPolBtn) createPolBtn.disabled = !canMutate;

    const userBox = document.getElementById("sidebar-user");
    if (state.authEnabled && state.user) {
      userBox.classList.remove("view-hidden");
      document.getElementById("sidebar-user-name").textContent = state.user.display_name || state.user.email;
      document.getElementById("sidebar-user-meta").textContent = `${state.user.role} · ${state.user.email}`;
    } else {
      userBox.classList.add("view-hidden");
    }
  }

  async function api(path, options = {}) {
    const headers = authHeaders(
      options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers,
    );
    const res = await fetch(path, { ...options, headers });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      if (res.status === 401 && path !== "/auth/login" && path !== "/auth/setup" && path !== "/auth/status") {
        state.authToken = null;
        state.user = null;
        const status = await fetch("/auth/status").then((r) => r.json()).catch(() => ({ requires_setup: false }));
        showAuthGate(status);
      }
      const msg = (data && data.detail) || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function saveLocalBackup() {
    if (!state.snapshot) return;
    try {
      localStorage.setItem(
        BACKUP_KEY,
        JSON.stringify({
          saved_at: new Date().toISOString(),
          systems: state.snapshot.systems,
        }),
      );
    } catch {
      // Ignore quota error
    }
  }

  function getAssessmentMap() {
    const map = new Map();
    for (const a of state.analytics?.assessments || []) {
      map.set(a.system_id, a);
    }
    return map;
  }

  async function refreshAll({ persistBackup = false } = {}) {
    if (state.authEnabled && !state.authToken) return;
    try {
      const canAudit = !state.authEnabled || hasRole("admin", "governor", "auditor");
      const isAdmin = state.authEnabled && hasRole("admin");

      const [
        snap,
        analytics,
        pulses,
        connectors,
        frameworks,
        decisions,
        vendors,
        incidents,
        auditLog,
        users,
        migrations,
        policies,
        violations,
        scheduler,
        alerts,
        maturity,
        graph,
        dbStatus,
        diagnostics,
        exportHistory,
        questionnaires,
        orgSettings,
      ] = await Promise.all([
        api("/snapshot"),
        api("/analytics"),
        api("/pulses"),
        api("/connectors"),
        api("/compliance/frameworks"),
        api("/governance/decisions"),
        api("/vendors"),
        api("/incidents"),
        canAudit ? api("/audit-log?limit=80") : Promise.resolve([]),
        isAdmin ? api("/auth/users") : Promise.resolve([]),
        isAdmin ? api("/db/migrations") : Promise.resolve(null),
        api("/policies"),
        api("/policies/violations"),
        api("/scheduler"),
        api("/alerts"),
        api("/intelligence/maturity"),
        api("/intelligence/graph"),
        api("/db/status"),
        api("/connectors/diagnostics"),
        canAudit ? api("/exports/history?limit=40") : Promise.resolve([]),
        api("/compliance/questionnaires"),
        api("/organization/settings"),
      ]);

      state.snapshot = snap;
      state.systems = snap.systems || [];
      state.analytics = analytics;
      state.pulses = pulses || [];
      state.connectors = connectors || [];
      state.frameworks = frameworks || [];
      state.decisions = decisions || [];
      state.vendors = vendors || [];
      state.incidents = incidents || [];
      state.auditLog = auditLog || [];
      state.users = users || [];
      state.migrations = migrations;
      state.policies = policies || [];
      state.violations = violations || [];
      state.scheduler = scheduler;
      state.alerts = alerts || [];
      state.maturity = maturity;
      state.graph = graph;
      state.dbStatus = dbStatus;
      state.diagnostics = diagnostics || null;
      state.exportHistory = exportHistory || [];
      state.questionnaires = questionnaires || [];
      state.orgSettings = orgSettings || null;

      const validIds = new Set(state.systems.map((s) => s.id));
      for (const id of Array.from(state.selectedIds)) {
        if (!validIds.has(id)) state.selectedIds.delete(id);
      }

      if (persistBackup) saveLocalBackup();
      render();
    } catch (err) {
      showToast(err.message || "Failed to load platform data", true);
    }
  }

  function switchView(view) {
    if (!VIEW_LABELS[view]) return;
    state.view = view;
    if (window.location.hash !== `#${view}`) {
      history.replaceState(null, "", `#${view}`);
    }
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebar-backdrop").classList.remove("open");
    render();
  }

  function riskStateClass(risk) {
    if (risk === "high" || risk === "unacceptable") return "state-danger";
    if (risk === "unknown") return "state-warn";
    if (risk === "limited") return "state-accent";
    return "state-ok";
  }

  function scoreStateClass(score) {
    if (score >= 75) return "state-danger";
    if (score >= 55) return "state-warn";
    if (score >= 30) return "state-accent";
    return "state-ok";
  }

  function statusStateClass(status, isShadow) {
    if (isShadow || status === "shadow" || status === "restricted") return "state-danger";
    if (status === "approved") return "state-ok";
    if (status === "under_review" || status === "discovered") return "state-warn";
    return "state-muted";
  }

  function isSystemReady(sys) {
    return Boolean(sys.owner) && sys.risk_level !== "unknown" && !sys.is_shadow;
  }

  function renderDistributionBars(containerId, counts, total, labelMap, toneFn) {
    const root = document.getElementById(containerId);
    root.replaceChildren();
    const entries = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
      root.appendChild(el("div", { className: "cell-sub", text: "No data yet." }));
      return;
    }
    for (const [key, count] of entries) {
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      const fill = el("div", { className: `dist-fill ${toneFn ? toneFn(key) : ""}` });
      fill.style.width = `${pct}%`;
      root.appendChild(
        el("div", { className: "dist-row" }, [
          el("div", { className: "dist-meta" }, [
            el("span", { text: (labelMap && labelMap[key]) || key }),
            el("span", { className: "mono", text: `${count} (${pct}%)` }),
          ]),
          el("div", { className: "dist-track" }, [fill]),
        ]),
      );
    }
  }

  function renderNavAndHeader() {
    document.getElementById("breadcrumb-current").textContent = VIEW_LABELS[state.view];
    for (const btn of document.querySelectorAll(".nav-btn[data-nav]")) {
      btn.classList.toggle("active", btn.dataset.nav === state.view);
    }
    for (const section of document.querySelectorAll("section.view")) {
      section.classList.toggle("view-hidden", section.id !== `view-${state.view}`);
    }
    const total = state.snapshot?.total_systems ?? 0;
    const shadow = state.snapshot?.shadow_count ?? 0;
    const openInc = state.incidents.filter((i) => i.status !== "resolved").length;

    document.getElementById("nav-count-total").textContent = String(total);
    const shadowEl = document.getElementById("nav-count-shadow");
    shadowEl.textContent = shadow > 0 ? `${shadow} shadow` : "0";
    shadowEl.classList.toggle("alert", shadow > 0);

    const incEl = document.getElementById("nav-count-incidents");
    incEl.textContent = openInc > 0 ? `${openInc} open` : "0";
    incEl.classList.toggle("alert", openInc > 0);

    const activeAlerts = state.alerts.filter((a) => a.status === "active").length;
    const alertEl = document.getElementById("nav-count-alerts");
    if (alertEl) {
      alertEl.textContent = activeAlerts > 0 ? `${activeAlerts} alert` : "0";
      alertEl.classList.toggle("alert", activeAlerts > 0);
    }
  }

  function renderOverview() {
    const snap = state.snapshot;
    if (!snap) return;
    const total = snap.total_systems;
    const readyCount = state.systems.filter(isSystemReady).length;
    const readyPct = total > 0 ? Math.round((readyCount / total) * 100) : 0;
    const riskSummary = state.analytics?.automated_risk_summary ?? { avg_score: 0, p0_count: 0, p1_count: 0 };

    document.getElementById("kpi-total").textContent = String(total);
    document.getElementById("kpi-total-note").textContent =
      `${state.systems.filter((s) => !s.is_embedded).length} internal · ${snap.embedded_count} embedded SaaS`;

    const shadowEl = document.getElementById("kpi-shadow");
    shadowEl.textContent = String(snap.shadow_count);
    shadowEl.className = "kpi-value" + (snap.shadow_count > 0 ? " danger" : " ok");
    document.getElementById("kpi-shadow-note").textContent =
      snap.shadow_count > 0 ? "Require triage and ownership" : "No unresolved shadow AI";

    const p0Total = riskSummary.p0_count + riskSummary.p1_count;
    const p0El = document.getElementById("kpi-p0");
    p0El.textContent = String(p0Total);
    p0El.className = "kpi-value" + (riskSummary.p0_count > 0 ? " danger" : p0Total > 0 ? " warn" : " ok");
    document.getElementById("kpi-p0-note").textContent =
      `${riskSummary.p0_count} P0 · ${riskSummary.p1_count} P1 · avg score ${riskSummary.avg_score}/100`;

    const readyEl = document.getElementById("kpi-ready");
    readyEl.textContent = `${readyPct}%`;
    readyEl.className =
      "kpi-value" + (snap.audit_ready ? " ok" : readyPct >= 50 ? " warn" : " danger");
    document.getElementById("kpi-ready-note").textContent =
      `${readyCount} of ${total} systems pass checks`;

    // Queue ranked by automated risk score
    const queue = document.getElementById("overview-queue");
    queue.replaceChildren();
    const assessments = (state.analytics?.assessments || []).filter((a) => a.score >= 30).slice(0, 7);
    if (!assessments.length) {
      queue.appendChild(
        el("div", { className: "empty-state" }, [
          el("p", { className: "empty-title", text: "No elevated-risk items" }),
          el("p", { className: "empty-desc", text: "All registered AI systems currently score low on automated review checks." }),
        ]),
      );
    } else {
      for (const a of assessments) {
        const factorText = a.factors.map((f) => f.label).slice(0, 2).join(" · ") || "Routine review";
        queue.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "queue-item",
              onClick: () => openDetailDrawer(a.system_id),
            },
            [
              el("div", {}, [
                el("div", { className: "queue-title", text: a.system_name }),
                el("div", { className: "queue-desc", text: `${a.review_priority} · ${factorText}` }),
              ]),
              el("span", {
                className: `state-text mono ${scoreStateClass(a.score)}`,
                text: `${a.score}/100`,
              }),
            ],
          ),
        );
      }
    }

    // Source coverage
    const body = document.getElementById("overview-sources-body");
    body.replaceChildren();
    const list = [
      { id: "code_scan", label: "Code Scan", param: "include_code" },
      { id: "saas_scan", label: "SaaS Embedded AI", param: "include_saas" },
      { id: "api_telemetry", label: "API Telemetry", param: "include_api" },
    ];
    for (const src of list) {
      const matched = state.systems.filter((s) => s.discovery_source === src.id);
      const shadowCount = matched.filter((s) => s.is_shadow).length;
      body.appendChild(
        el("tr", {}, [
          el("td", {}, [el("span", { className: "cell-primary", text: src.label })]),
          el("td", {}, [el("span", { className: "state-text state-warn", text: "Simulated adapter" })]),
          el("td", { className: "num mono", text: String(matched.length) }),
          el("td", { className: `num mono ${shadowCount > 0 ? "state-danger" : ""}`, text: String(shadowCount) }),
          el("td", { className: "num" }, [
            el("button", {
              type: "button",
              className: "btn btn-sm",
              text: "Scan",
              onClick: () =>
                runPulse({
                  include_code: src.param === "include_code",
                  include_saas: src.param === "include_saas",
                  include_api: src.param === "include_api",
                }),
            }),
          ]),
        ]),
      );
    }

    renderDistributionBars(
      "overview-risk-bars",
      snap.by_risk,
      total,
      RISK_LABELS,
      (k) => (k === "high" || k === "unacceptable" ? "danger" : k === "unknown" ? "warn" : k === "limited" ? "accent" : "ok"),
    );
    renderDistributionBars("overview-dept-bars", state.analytics?.by_department, total, null, () => "accent");
    renderDistributionBars("overview-vendor-bars", state.analytics?.by_vendor, total, null, () => "");
  }

  function getFilteredSystems() {
    const assessmentMap = getAssessmentMap();
    const q = state.search.trim().toLowerCase();
    const list = state.systems.filter((s) => {
      if (state.nlActive && state.nlResultIds && !state.nlResultIds.has(s.id)) return false;
      if (state.filterTab === "shadow" && !s.is_shadow) return false;
      if (state.filterTab === "embedded" && !s.is_embedded) return false;
      if (state.filterTab === "unclassified" && s.risk_level !== "unknown") return false;
      if (state.filterTab === "needs_audit" && s.last_audited) return false;
      if (state.sourceFilter && s.discovery_source !== state.sourceFilter) return false;
      if (state.riskFilter && s.risk_level !== state.riskFilter) return false;
      if (!state.nlActive && q) {
        const hay = [
          s.name,
          s.owner,
          s.vendor,
          s.department,
          s.purpose,
          s.discovery_source,
          ...(s.models_used || []),
          ...(s.tags || []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = state.sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      switch (state.sortBy) {
        case "name":
          return a.name.localeCompare(b.name) * dir;
        case "owner":
          return (a.owner || "zzz").localeCompare(b.owner || "zzz") * dir;
        case "risk_score":
          return ((assessmentMap.get(a.id)?.score ?? 0) - (assessmentMap.get(b.id)?.score ?? 0)) * dir;
        case "risk_level":
          return ((RISK_ORDER[a.risk_level] || 0) - (RISK_ORDER[b.risk_level] || 0)) * dir;
        case "status":
          return a.status.localeCompare(b.status) * dir;
        case "last_audited":
          return (a.last_audited || "").localeCompare(b.last_audited || "") * dir;
        default:
          return (a.last_seen || "").localeCompare(b.last_seen || "") * dir;
      }
    });
    return list;
  }

  function renderRegister() {
    for (const btn of document.querySelectorAll(".seg-btn[data-filter]")) {
      btn.classList.toggle("active", btn.dataset.filter === state.filterTab);
    }

    const nlBanner = document.getElementById("nl-banner");
    if (state.nlActive && state.nlAppliedFilters.length > 0) {
      nlBanner.classList.remove("view-hidden");
      document.getElementById("nl-banner-text").textContent =
        `Interpreted query filters: ${state.nlAppliedFilters.join(" · ")}`;
    } else {
      nlBanner.classList.add("view-hidden");
    }

    const assessmentMap = getAssessmentMap();
    const filtered = getFilteredSystems();
    const tbody = document.getElementById("register-body");
    const empty = document.getElementById("register-empty");
    tbody.replaceChildren();

    document.getElementById("bulk-bar").classList.toggle("view-hidden", state.selectedIds.size === 0);
    document.getElementById("bulk-selected-count").textContent = String(state.selectedIds.size);
    document.getElementById("select-all-rows").checked =
      filtered.length > 0 && filtered.every((s) => state.selectedIds.has(s.id));

    if (!filtered.length) {
      empty.classList.remove("view-hidden");
      return;
    }
    empty.classList.add("view-hidden");

    for (const sys of filtered) {
      const a = assessmentMap.get(sys.id);
      const checked = state.selectedIds.has(sys.id);
      const cb = el("input", {
        type: "checkbox",
        "aria-label": `Select ${sys.name}`,
        onClick: (e) => {
          e.stopPropagation();
          if (e.target.checked) state.selectedIds.add(sys.id);
          else state.selectedIds.delete(sys.id);
          renderRegister();
        },
      });
      cb.checked = checked;

      const subParts = [SOURCE_LABELS[sys.discovery_source] || sys.discovery_source];
      if (sys.is_embedded) subParts.push("Embedded SaaS");
      if (sys.models_used?.length) subParts.push(sys.models_used.slice(0, 2).join(", "));

      tbody.appendChild(
        el(
          "tr",
          {
            className: `data-row${checked ? " selected" : ""}`,
            onClick: () => openDetailDrawer(sys.id),
          },
          [
            el("td", {}, [cb]),
            el("td", {}, [
              el("span", { className: "cell-primary", text: sys.name }),
              el("span", { className: "cell-sub", text: subParts.join(" · ") }),
            ]),
            el("td", {}, [
              el("span", {
                className: sys.owner ? "cell-primary" : "state-text state-danger",
                text: sys.owner || "Unassigned",
              }),
              el("span", { className: "cell-sub", text: sys.vendor || sys.department || "—" }),
            ]),
            el("td", {}, [
              el("span", {
                className: `state-text mono ${scoreStateClass(a?.score ?? 0)}`,
                text: a ? `${a.score}/100 · ${a.review_priority}` : "—",
              }),
            ]),
            el("td", {}, [
              el("span", {
                className: `state-text ${riskStateClass(sys.risk_level)}`,
                text: RISK_LABELS[sys.risk_level] || sys.risk_level,
              }),
            ]),
            el("td", {}, [
              el("span", {
                className: `state-text ${statusStateClass(sys.status, sys.is_shadow)}`,
                text: sys.is_shadow ? "Shadow AI" : STATUS_LABELS[sys.status] || sys.status,
              }),
            ]),
            el("td", {
              className: "mono",
              style: "font-size: 12px; color: var(--text-secondary); white-space: nowrap;",
              text: formatShortDate(sys.last_audited),
            }),
          ],
        ),
      );
    }
  }

  function renderDiscovery() {
    const diagBox = document.getElementById("diagnostics-summary");
    if (diagBox && state.diagnostics) {
      const st = state.diagnostics.storage || {};
      const co = state.diagnostics.connectors || {};
      const envParts = [
        `Storage: ${st.sqlite_wal_active ? "SQLite WAL live" : "offline"}`,
        `Postgres: ${st.postgres_configured ? `ready (${st.postgres_host || "configured"})` : "unconfigured (SQL dump ready)"}`,
        `Public GitHub: ready`,
        `Slack token: ${co.saas_catalog_live?.slack_configured ? "configured" : "unset"}`,
        `Notion token: ${co.saas_catalog_live?.notion_configured ? "configured" : "unset"}`,
      ];
      diagBox.textContent = envParts.join(" · ");
    }

    const connBody = document.getElementById("connectors-body");
    connBody.replaceChildren();
    for (const c of state.connectors) {
      const modeLabel =
        c.mode === "live_ready"
          ? "Live (ready)"
          : c.mode === "live_unconfigured"
            ? c.id === "github_live"
              ? "Public ready / Env unset"
              : "Awaiting server env"
            : "Simulated adapter";
      const modeCls =
        c.mode === "live_ready" ? "state-ok" : c.mode === "live_unconfigured" ? "state-muted" : "state-warn";
      const actionCell = el("td", { className: "num" });
      const canMutate = !state.authEnabled || hasRole("admin", "governor");
      if (c.id === "github_live") {
        const scanBtn = el("button", {
          type: "button",
          className: "btn btn-sm",
          text: "Scan GitHub Repo",
          onClick: async () => {
            const repoInput = document.getElementById("github-repo-input")?.value.trim();
            const branchInput = document.getElementById("github-branch-input")?.value.trim();
            try {
              const res = await api("/connectors/github/scan", {
                method: "POST",
                body: JSON.stringify({
                  repo: repoInput || undefined,
                  branch: branchInput || undefined,
                }),
              });
              await refreshAll({ persistBackup: true });
              showToast(
                `GitHub scan complete: ${res.findings?.length ?? 0} findings (${res.new_systems ?? 0} new, ${res.updated_systems ?? 0} merged)`,
              );
            } catch (err) {
              showToast(err.message || "Enter owner/repo in GitHub Workbench or configure GITHUB_REPO", true);
            }
          },
        });
        scanBtn.disabled = !canMutate;
        actionCell.appendChild(scanBtn);
      } else if (c.id === "code_local_live") {
        const scanBtn = el("button", {
          type: "button",
          className: "btn btn-sm",
          text: "Scan Workspace",
          onClick: async () => {
            try {
              const res = await api("/connectors/code/scan-local", { method: "POST", body: JSON.stringify({}) });
              await refreshAll({ persistBackup: true });
              const out = document.getElementById("local-scan-result");
              if (out) {
                out.textContent = `Inspected ${res.files_inspected} files · ${res.findings.length} match(es) · ${res.new_systems} new, ${res.updated_systems} merged`;
              }
              showToast(`Local scan inspected ${res.files_inspected} files (${res.findings.length} match(es))`);
            } catch (err) {
              showToast(err.message || "Local scan failed", true);
            }
          },
        });
        scanBtn.disabled = !canMutate;
        actionCell.appendChild(scanBtn);
      } else if (c.id === "slack_live" || c.id === "notion_live") {
        const probeBtn = el("button", {
          type: "button",
          className: "btn btn-sm",
          text: "Probe API",
          onClick: async () => {
            try {
              const res = await api("/connectors/saas/probe-live", { method: "POST" });
              const msg = (res.providers || [])
                .map((p) => `${p.provider}: ${p.connected ? "connected" : p.configured ? "auth failed" : "not configured"}`)
                .join(" · ");
              showToast(msg || "Checked Slack/Notion tokens");
            } catch (err) {
              showToast(err.message || "Probe failed", true);
            }
          },
        });
        probeBtn.disabled = !canMutate;
        actionCell.appendChild(probeBtn);
      } else if (c.id === "saas_catalog_live" || c.id === "telemetry_log_live") {
        actionCell.appendChild(el("span", { className: "cell-sub", text: "Use Workbench" }));
      } else {
        actionCell.appendChild(el("span", { className: "cell-sub", text: "Demo Pulse" }));
      }
      connBody.appendChild(
        el("tr", {}, [
          el("td", {}, [
            el("span", { className: "cell-primary", text: c.name }),
            el("span", { className: "cell-sub", text: c.description }),
          ]),
          el("td", {}, [el("span", { className: `state-text ${modeCls}`, text: modeLabel })]),
          el("td", {
            className: "mono",
            style: "font-size: 12px; white-space: nowrap;",
            text: c.last_run_at ? formatDateTime(c.last_run_at) : "Never",
          }),
          el("td", {}, [el("span", { className: "cell-sub", text: c.setup_hint })]),
          actionCell,
        ]),
      );
    }

    const hist = document.getElementById("pulse-history-list");
    hist.replaceChildren();
    if (!state.pulses.length) {
      hist.appendChild(
        el("div", { className: "empty-state" }, [
          el("p", { className: "empty-title", text: "No pulses executed in this session" }),
          el("p", { className: "empty-desc", text: "Run a scan or ingest custom JSON signals above." }),
        ]),
      );
      return;
    }
    for (const p of state.pulses) {
      const sources = (p.discoveries || []).map((d) => SOURCE_LABELS[d.source] || d.source).join(", ");
      const count = (p.discoveries || []).reduce((acc, d) => acc + (d.systems_found?.length || 0), 0);
      hist.appendChild(
        el("div", { className: "check-row" }, [
          el("div", {}, [
            el("div", { className: "check-label", text: sources || "Discovery pulse" }),
            el("div", {
              className: "check-desc mono",
              text: `${formatDateTime(p.run_at)} · ${count} signals · ${p.new_shadow_systems} new · ${p.updated_systems} merged`,
            }),
          ]),
          el("span", {
            className: `state-text ${p.inventory_health === "healthy" ? "state-ok" : "state-warn"}`,
            text: p.inventory_health.replace("_", " "),
          }),
        ]),
      );
    }
  }

  function renderGovernance() {
    const strip = document.getElementById("framework-strip");
    strip.replaceChildren();
    for (const fw of state.frameworks) {
      strip.appendChild(
        el(
          "button",
          {
            type: "button",
            className: `fw-btn${fw.id === state.activeFrameworkId ? " active" : ""}`,
            onClick: () => {
              state.activeFrameworkId = fw.id;
              renderGovernance();
            },
          },
          [
            el("div", { className: "fw-name", text: fw.name }),
            el("div", { className: "fw-meta", text: `v${fw.version} · ${fw.readiness_pct}% ready` }),
          ],
        ),
      );
    }

    const active = state.frameworks.find((f) => f.id === state.activeFrameworkId) || state.frameworks[0];
    const controlsRoot = document.getElementById("fw-controls-list");
    controlsRoot.replaceChildren();
    if (active) {
      document.getElementById("fw-detail-title").textContent = `${active.name} (v${active.version})`;
      document.getElementById("fw-detail-sub").textContent = active.disclaimer;
      const pctEl = document.getElementById("fw-detail-pct");
      pctEl.textContent = `${active.readiness_pct}% readiness`;
      pctEl.className = `state-text mono ${active.readiness_pct === 100 ? "state-ok" : active.readiness_pct >= 60 ? "state-accent" : "state-warn"}`;

      for (const c of active.controls) {
        const cls = c.status === "pass" ? "state-ok" : c.status === "not_applicable" ? "state-muted" : "state-warn";
        const label = c.status === "pass" ? "Pass" : c.status === "not_applicable" ? "N/A" : "Open gap";
        controlsRoot.appendChild(
          el("div", { className: "check-row" }, [
            el("div", {}, [
              el("div", { className: "check-label", text: `${c.reference} — ${c.title}` }),
              el("div", { className: "check-desc", text: c.description }),
            ]),
            el("div", { className: "check-stat" }, [
              el("div", { className: `state-text ${cls}`, text: label }),
              el("div", {
                className: "mono",
                style: "font-size: 12px; color: var(--text-muted);",
                text: c.status === "not_applicable" ? "0 applicable" : `${c.passed_count} / ${c.total_count}`,
              }),
            ]),
          ]),
        );
      }
    }

    const qSub = document.getElementById("q-panel-sub");
    if (qSub && active) {
      qSub.textContent = `Document evidence-backed responses for ${active.name} (v${active.version}). Stored durably in SQLite/PostgreSQL.`;
    }
    const qBody = document.getElementById("questionnaire-body");
    if (qBody) {
      qBody.replaceChildren();
      const rows = (state.questionnaires || []).filter((q) => !active || q.framework_id === active.id);
      if (!rows.length) {
        qBody.appendChild(
          el("tr", {}, [
            el("td", { colspan: "5", className: "muted", text: "No assessment questionnaire responses saved for this framework yet." }),
          ]),
        );
      } else {
        const respLabel = { yes: "Yes", partial: "Partial", no: "No", n_a: "N/A" };
        const respClass = { yes: "state-ok", partial: "state-warn", no: "state-danger", n_a: "state-muted" };
        for (const q of rows) {
          qBody.appendChild(
            el("tr", {}, [
              el("td", { className: "mono", text: q.question_id }),
              el("td", {}, [
                el("div", { text: q.question_text }),
                q.evidence_note ? el("div", { className: "muted", style: "font-size: 11.5px;", text: `Evidence: ${q.evidence_note}` }) : null,
              ]),
              el("td", {}, [el("span", { className: `state-text ${respClass[q.response] || "state-muted"}`, text: respLabel[q.response] || q.response })]),
              el("td", { text: q.owner || "Unassigned" }),
              el("td", { className: "mono", style: "font-size: 11.5px;", text: formatShortDate(q.updated_at) }),
            ]),
          );
        }
      }
    }

    const decRoot = document.getElementById("decisions-list");
    decRoot.replaceChildren();
    if (!state.decisions.length) {
      decRoot.appendChild(el("div", { className: "empty-state" }, [el("p", { className: "empty-desc", text: "No governance decisions recorded yet." })]));
    } else {
      for (const d of state.decisions) {
        const cls = d.decision === "approve" ? "state-ok" : d.decision === "reject" ? "state-danger" : "state-warn";
        decRoot.appendChild(
          el("div", { className: "check-row" }, [
            el("div", {}, [
              el("div", { className: "check-label", text: d.system_name }),
              el("div", { className: "check-desc", text: `${d.rationale} — ${d.reviewer}` }),
            ]),
            el("div", { className: "check-stat" }, [
              el("div", { className: `state-text ${cls}`, text: DECISION_LABELS[d.decision] || d.decision }),
              el("div", { className: "mono", style: "font-size: 11.5px; color: var(--text-muted);", text: formatShortDate(d.decided_at) }),
            ]),
          ]),
        );
      }
    }

    const logRoot = document.getElementById("audit-log-list");
    logRoot.replaceChildren();
    if (!state.auditLog.length) {
      logRoot.appendChild(el("div", { className: "empty-state" }, [el("p", { className: "empty-desc", text: "No audit events recorded yet." })]));
    } else {
      for (const entry of state.auditLog) {
        logRoot.appendChild(
          el("div", { className: "check-row", style: "padding: 11px 18px;" }, [
            el("div", {}, [
              el("div", { className: "check-label", style: "font-size: 13px;", text: `${entry.action} · ${entry.entity_name || entry.entity_type}` }),
              el("div", { className: "check-desc", text: `${entry.summary} (${entry.actor})` }),
            ]),
            el("span", {
              className: "mono",
              style: "font-size: 11.5px; color: var(--text-muted); white-space: nowrap;",
              text: formatDateTime(entry.timestamp),
            }),
          ]),
        );
      }
    }
  }

  function renderVendorsAndIncidents() {
    const vb = document.getElementById("vendors-body");
    vb.replaceChildren();
    if (!state.vendors.length) {
      vb.appendChild(
        el("tr", {}, [el("td", { colspan: "6", className: "empty-state", text: "No vendor profiles recorded." })]),
      );
    } else {
      for (const v of state.vendors) {
        const appCls = v.approval_status === "approved" ? "state-ok" : v.approval_status === "restricted" ? "state-danger" : "state-warn";
        const dpaCls = v.dpa_status === "signed" || v.dpa_status === "not_required" ? "state-ok" : v.dpa_status === "missing" ? "state-danger" : "state-warn";
        vb.appendChild(
          el("tr", {}, [
            el("td", {}, [
              el("span", { className: "cell-primary", text: v.name }),
              el("span", { className: "cell-sub", text: v.ai_provider_type }),
            ]),
            el("td", {}, [el("span", { className: `state-text ${appCls}`, text: v.approval_status.replace("_", " ") })]),
            el("td", {}, [el("span", { className: "state-text state-muted", text: v.risk_tier })]),
            el("td", {}, [el("span", { className: `state-text ${dpaCls}`, text: v.dpa_status.replace("_", " ") })]),
            el("td", {}, [el("span", { className: "state-text state-muted", text: v.training_opt_out.replace("_", " ") })]),
            el("td", { className: "num" }, [
              el("button", {
                type: "button",
                className: "btn btn-sm",
                text: "Edit",
                onClick: () => openVendorDrawer(v),
              }),
            ]),
          ]),
        );
      }
    }

    const incRoot = document.getElementById("incidents-list");
    incRoot.replaceChildren();
    if (!state.incidents.length) {
      incRoot.appendChild(
        el("div", { className: "empty-state" }, [
          el("p", { className: "empty-title", text: "No AI incidents logged" }),
          el("p", { className: "empty-desc", text: "Register AI policy violations, shadow API leaks, or model safety incidents here." }),
        ]),
      );
      return;
    }

    for (const inc of state.incidents) {
      const sevCls = inc.severity === "critical" || inc.severity === "high" ? "state-danger" : inc.severity === "medium" ? "state-warn" : "state-muted";
      const statusSel = el("select", {
        className: "select",
        style: "height: 30px;",
        onChange: async (e) => {
          try {
            await api(`/incidents/${encodeURIComponent(inc.id)}`, {
              method: "PATCH",
              body: JSON.stringify({ status: e.target.value }),
            });
            await refreshAll();
            showToast(`Updated incident status to ${e.target.value}`);
          } catch (err) {
            showToast(err.message, true);
          }
        },
      });
      for (const st of ["open", "investigating", "mitigated", "resolved"]) {
        const opt = el("option", { value: st, text: st });
        if (st === inc.status) opt.selected = true;
        statusSel.appendChild(opt);
      }

      const affected = inc.affected_system_names?.length
        ? `Affected: ${inc.affected_system_names.join(", ")}`
        : "No linked system";

      incRoot.appendChild(
        el("div", { className: "check-row" }, [
          el("div", {}, [
            el("div", { className: "check-label", text: inc.title }),
            el("div", { className: "check-desc", text: `${inc.description}` }),
            el("div", {
              className: "check-desc mono",
              text: `${inc.category.replace("_", " ")} · ${affected} · Reporter: ${inc.reporter}`,
            }),
          ]),
          el("div", { style: "display: flex; align-items: center; gap: 10px; flex-shrink: 0;" }, [
            el("span", { className: `state-text ${sevCls}`, text: inc.severity }),
            statusSel,
          ]),
        ]),
      );
    }
  }

  async function renderAudit() {
    const dbSub = document.getElementById("db-status-sub");
    const dbDetail = document.getElementById("db-status-detail");
    if (dbSub && dbDetail && state.dbStatus) {
      dbSub.textContent = state.dbStatus.postgres_configured
        ? `Active: SQLite WAL (${state.dbStatus.sqlite_migrations_applied} migrations) · PostgreSQL configured (${state.dbStatus.postgres_host}/${state.dbStatus.postgres_database})`
        : `Active: SQLite WAL (${state.dbStatus.sqlite_migrations_applied} migrations) · PostgreSQL DATABASE_URL not set`;
      dbDetail.textContent = state.dbStatus.setup_hint;
    }
    const expBody = document.getElementById("export-history-body");
    if (expBody) {
      expBody.replaceChildren();
      if (!state.exportHistory?.length) {
        expBody.appendChild(
          el("tr", {}, [
            el("td", { colspan: "6", className: "muted", text: "No exports recorded yet. Download JSON or CSV above to record a SHA-256 provenance entry." }),
          ]),
        );
      } else {
        for (const item of state.exportHistory) {
          expBody.appendChild(
            el("tr", {}, [
              el("td", { className: "mono", text: String(item.format || "").toUpperCase() }),
              el("td", { className: "mono", text: `v${item.report_version || "—"}` }),
              el("td", { text: item.actor || "system" }),
              el("td", { className: "mono", text: String(item.record_count ?? 0) }),
              el("td", { className: "mono", style: "font-size: 11.5px;", title: item.checksum_sha256 || "", text: item.checksum_sha256 ? `${item.checksum_sha256.slice(0, 16)}…` : "—" }),
              el("td", { className: "mono", style: "font-size: 11.5px;", text: formatDateTime(item.exported_at) }),
            ]),
          );
        }
      }
    }

    if (state.authEnabled && !hasRole("admin", "governor", "auditor")) {
      document.getElementById("audit-json-preview").textContent = "Audit exports require Auditor, Governor, or Admin role.";
      return;
    }
    try {
      const data = await api("/audit/export?preview=1");
      document.getElementById("audit-json-preview").textContent = JSON.stringify(data, null, 2);
    } catch {
      document.getElementById("audit-json-preview").textContent = "Unable to load preview.";
    }
  }

  function renderAccess() {
    const usersBody = document.getElementById("users-body");
    usersBody.replaceChildren();
    if (!state.users.length) {
      usersBody.appendChild(
        el("tr", {}, [
          el("td", { colspan: "5", className: "muted", text: "No local database user accounts created yet." }),
        ]),
      );
    } else {
      for (const u of state.users) {
        const isSelf = state.user?.user_id === u.id;
        const roleSel = el("select", {
          className: "select",
          style: "height: 28px; font-size: 12px;",
          "aria-label": `Role for ${u.email}`,
          onchange: async (e) => {
            try {
              await api(`/auth/users/${encodeURIComponent(u.id)}/role`, {
                method: "PATCH",
                body: JSON.stringify({ role: e.target.value }),
              });
              await refreshAll();
              showToast(`Updated ${u.display_name} to ${e.target.value}`);
            } catch (err) {
              showToast(err.message, true);
              await refreshAll();
            }
          },
        });
        for (const r of ["admin", "governor", "auditor", "viewer"]) {
          const opt = el("option", { value: r, text: r });
          if (r === u.role) opt.selected = true;
          roleSel.appendChild(opt);
        }
        if (isSelf) roleSel.disabled = true;

        const delBtn = el("button", {
          type: "button",
          className: "btn btn-danger btn-sm",
          text: "Remove",
          onclick: async () => {
            if (delBtn.dataset.armed !== "true") {
              delBtn.dataset.armed = "true";
              delBtn.textContent = "Confirm";
              delBtn.className = "btn btn-danger-solid btn-sm";
              return;
            }
            try {
              await api(`/auth/users/${encodeURIComponent(u.id)}`, { method: "DELETE" });
              await refreshAll();
              showToast(`Removed user ${u.email}`);
            } catch (err) {
              showToast(err.message, true);
            }
          },
        });
        if (isSelf) delBtn.disabled = true;

        usersBody.appendChild(
          el("tr", {}, [
            el("td", { text: u.display_name }),
            el("td", { className: "mono", text: u.email }),
            el("td", {}, [roleSel]),
            el("td", { className: "mono muted", text: formatShortDate(u.created_at) }),
            el("td", { className: "num" }, [delBtn]),
          ]),
        );
      }
    }

    const migBody = document.getElementById("migrations-body");
    migBody.replaceChildren();
    if (state.migrations) {
      document.getElementById("migrations-sub").textContent =
        `Active engine: ${state.migrations.engine}. PostgreSQL reference DDL: ${state.migrations.postgres_reference_script}.`;
      for (const m of state.migrations.applied || []) {
        migBody.appendChild(
          el("tr", {}, [
            el("td", { className: "mono", text: String(m.version) }),
            el("td", { className: "mono", text: m.name }),
            el("td", { className: "mono muted", text: formatDateTime(m.applied_at) }),
          ]),
        );
      }
    }
  }

  function renderPolicies() {
    const canMutate = !state.authEnabled || hasRole("admin", "governor");
    const canAck = !state.authEnabled || hasRole("admin", "governor", "auditor");
    const isAdmin = !state.authEnabled || hasRole("admin");

    const sched = state.scheduler;
    if (sched) {
      document.getElementById("sched-enabled").checked = Boolean(sched.enabled);
      document.getElementById("sched-freq").value = String(sched.frequency_minutes ?? 60);
      document.getElementById("sched-stale").value = String(sched.stale_audit_days ?? 90);
      document.getElementById("sched-code").checked = Boolean(sched.include_code);
      document.getElementById("sched-saas").checked = Boolean(sched.include_saas);
      document.getElementById("sched-api").checked = Boolean(sched.include_api);
    }
    const org = state.orgSettings;
    const orgNameEl = document.getElementById("org-name");
    if (org && orgNameEl) {
      orgNameEl.value = org.organization_name || "";
      document.getElementById("org-env").value = org.environment_label || "development";
      document.getElementById("org-framework").value = org.default_framework_id || "eu_ai_act";
      document.getElementById("org-officer").value = org.ai_officer_contact || "";
      document.getElementById("org-review-days").value = String(org.default_review_days ?? 90);
      document.getElementById("org-retention-days").value = String(org.audit_retention_days ?? 365);
    }
    if (sched) {
      document.getElementById("scheduler-status-sub").textContent = sched.enabled
        ? `Active — runs every ${sched.frequency_minutes} min. Next run: ${sched.next_run_at ? formatDateTime(sched.next_run_at) : "scheduled"}.`
        : "Scheduled scans remain paused until enabled.";
      document.getElementById("sched-last-meta").textContent = sched.last_run_at
        ? `Last run: ${formatDateTime(sched.last_run_at)} (${sched.last_status})`
        : "Never run";
    }

    const alertsRoot = document.getElementById("alerts-list");
    alertsRoot.replaceChildren();
    if (!state.alerts.length) {
      alertsRoot.appendChild(
        el("div", { className: "empty-state" }, [
          el("p", { className: "empty-title", text: "No active monitoring alerts" }),
          el("p", { className: "empty-desc", text: "Run a scan or sync alerts whenever inventory or policies change." }),
        ]),
      );
    } else {
      for (const a of state.alerts) {
        const sevCls = a.severity === "critical" || a.severity === "high" ? "state-danger" : a.severity === "medium" ? "state-warn" : "state-muted";
        const rightBox = el("div", { style: "display: flex; align-items: center; gap: 10px; flex-shrink: 0;" }, [
          el("span", { className: `state-text ${sevCls}`, text: a.severity }),
        ]);
        if (a.status === "acknowledged") {
          rightBox.appendChild(el("span", { className: "state-text state-muted", text: "Acked" }));
        } else if (canAck) {
          rightBox.appendChild(
            el("button", {
              type: "button",
              className: "btn btn-sm",
              text: "Acknowledge",
              onClick: async () => {
                try {
                  await api(`/alerts/${encodeURIComponent(a.id)}/acknowledge`, { method: "POST" });
                  await refreshAll();
                  showToast(`Acknowledged: ${a.title}`);
                } catch (err) {
                  showToast(err.message, true);
                }
              },
            }),
          );
        }
        alertsRoot.appendChild(
          el("div", { className: "check-row" }, [
            el("div", {}, [
              el("div", { className: "check-label", text: a.title }),
              el("div", { className: "check-desc", text: a.detail }),
            ]),
            rightBox,
          ]),
        );
      }
    }

    const violRoot = document.getElementById("violations-list");
    violRoot.replaceChildren();
    if (!state.violations.length) {
      violRoot.appendChild(
        el("div", { className: "empty-state" }, [
          el("p", { className: "empty-title", text: "All enabled policies are passing" }),
          el("p", { className: "empty-desc", text: "No systems violate the active governance policy set." }),
        ]),
      );
    } else {
      for (const v of state.violations) {
        const sevCls = v.severity === "critical" || v.severity === "high" ? "state-danger" : "state-warn";
        const sample = (v.affected_system_names || []).slice(0, 4).join(", ");
        violRoot.appendChild(
          el("div", { className: "check-row" }, [
            el("div", {}, [
              el("div", { className: "check-label", text: `${v.policy_code} — ${v.policy_title}` }),
              el("div", { className: "check-desc", text: v.remediation_hint }),
              sample
                ? el("div", { className: "check-desc mono", text: `Affected (${v.count}): ${sample}${v.count > 4 ? ", …" : ""}` })
                : null,
            ]),
            el("div", { className: "check-stat" }, [
              el("div", { className: `state-text ${sevCls}`, text: v.severity }),
              el("div", { className: "mono", style: "font-size: 12px; color: var(--text-muted);", text: `${v.count} failed` }),
            ]),
          ]),
        );
      }
    }

    const polBody = document.getElementById("policies-body");
    polBody.replaceChildren();
    for (const p of state.policies) {
      const sevCls = p.severity === "critical" || p.severity === "high" ? "state-danger" : p.severity === "medium" ? "state-warn" : "state-muted";
      const toggle = el("input", {
        type: "checkbox",
        "aria-label": `Enable ${p.code}`,
        onChange: async (e) => {
          try {
            await api(`/policies/${encodeURIComponent(p.id)}`, {
              method: "PATCH",
              body: JSON.stringify({ enabled: e.target.checked }),
            });
            await refreshAll();
            showToast(`${p.code} ${e.target.checked ? "enabled" : "disabled"}`);
          } catch (err) {
            showToast(err.message, true);
            await refreshAll();
          }
        },
      });
      toggle.checked = Boolean(p.enabled);
      toggle.disabled = !canMutate;

      const delBtn = el("button", {
        type: "button",
        className: "btn btn-danger btn-sm",
        text: "Delete",
        onClick: async () => {
          if (delBtn.dataset.armed !== "true") {
            delBtn.dataset.armed = "true";
            delBtn.textContent = "Confirm";
            delBtn.className = "btn btn-danger-solid btn-sm";
            return;
          }
          try {
            await api(`/policies/${encodeURIComponent(p.id)}`, { method: "DELETE" });
            await refreshAll();
            showToast(`Deleted policy ${p.code}`);
          } catch (err) {
            showToast(err.message, true);
          }
        },
      });
      delBtn.disabled = !isAdmin;

      polBody.appendChild(
        el("tr", {}, [
          el("td", { className: "mono", text: p.code }),
          el("td", {}, [
            el("span", { className: "cell-primary", text: p.title }),
            el("span", { className: "cell-sub", text: p.threshold_days ? `${p.rule_type} (${p.threshold_days}d)` : p.rule_type }),
          ]),
          el("td", {}, [el("span", { className: `state-text ${sevCls}`, text: p.severity })]),
          el("td", {}, [toggle]),
          el("td", { className: "num" }, [delBtn]),
        ]),
      );
    }
  }

  function renderRelationshipGraph() {
    const svg = document.getElementById("relationship-graph-svg");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const graph = state.graph;
    if (!graph || !graph.nodes || !graph.nodes.length) {
      document.getElementById("graph-summary").textContent = "No AI systems registered yet to map.";
      return;
    }

    const s = graph.summary || {};
    document.getElementById("graph-summary").textContent =
      `${s.systems ?? 0} systems · ${s.vendors ?? 0} vendors · ${s.models ?? 0} models · ${s.departments ?? 0} departments · ${s.incidents ?? 0} active incidents`;

    const NS = "http://www.w3.org/2000/svg";
    const svgEl = (tag, attrs = {}) => {
      const node = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      return node;
    };

    const columns = [
      { type: "department", x: 96, color: "var(--text-muted)" },
      { type: "system", x: 340, color: "var(--accent)" },
      { type: "vendor", x: 600, color: "var(--primary)" },
      { type: "model", x: 840, color: "var(--ok)" },
    ];

    const positions = new Map();
    const groups = { department: [], system: [], vendor: [], model: [], incident: [] };
    for (const n of graph.nodes) {
      if (groups[n.type]) groups[n.type].push(n);
    }

    const maxCount = Math.max(
      4,
      groups.department.length,
      groups.system.length,
      groups.vendor.length,
      groups.model.length,
    );
    const height = Math.max(440, maxCount * 54 + 60);
    svg.setAttribute("viewBox", `0 0 960 ${height}`);
    svg.style.height = `${Math.min(720, height)}px`;

    for (const col of columns) {
      const list = groups[col.type].slice(0, 20);
      const step = (height - 70) / Math.max(list.length, 1);
      list.forEach((n, idx) => {
        positions.set(n.id, {
          x: col.x,
          y: 35 + step * idx + step / 2,
          color: n.type === "system" && (n.severity === "shadow" || n.severity === "high" || n.severity === "unacceptable")
            ? "var(--danger)"
            : col.color,
          node: n,
        });
      });
    }

    // Place active incidents near bottom center-left under departments
    const incList = groups.incident.slice(0, 8);
    if (incList.length) {
      const startY = Math.max(40, height - incList.length * 46 - 20);
      incList.forEach((n, idx) => {
        positions.set(n.id, { x: 96, y: startY + idx * 44, color: "var(--danger)", node: n });
      });
    }

    // Draw edges first
    for (const e of graph.edges || []) {
      const a = positions.get(e.from);
      const b = positions.get(e.to);
      if (!a || !b) continue;
      const stroke = e.relation === "AFFECTED_BY" ? "var(--danger)" : "var(--border-strong)";
      svg.appendChild(
        svgEl("line", {
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          stroke,
          "stroke-width": e.relation === "AFFECTED_BY" ? 1.6 : 1.1,
          "stroke-opacity": e.relation === "AFFECTED_BY" ? 0.85 : 0.65,
          "stroke-dasharray": e.relation === "AFFECTED_BY" ? "4 3" : "none",
        }),
      );
    }

    // Draw nodes
    for (const pos of positions.values()) {
      const n = pos.node;
      const w = n.type === "system" ? 168 : 138;
      const h = 32;
      const g = svgEl("g", { class: "graph-node" });
      g.appendChild(
        svgEl("rect", {
          x: pos.x - w / 2,
          y: pos.y - h / 2,
          width: w,
          height: h,
          rx: 6,
          fill: "var(--surface)",
          stroke: pos.color,
          "stroke-width": n.type === "system" ? 1.7 : 1.2,
        }),
      );
      const trunc = n.label.length > (n.type === "system" ? 21 : 17)
        ? `${n.label.slice(0, n.type === "system" ? 20 : 16)}…`
        : n.label;
      const labelEl = svgEl("text", {
        x: pos.x - w / 2 + 10,
        y: pos.y + 4,
        class: "graph-label",
      });
      labelEl.textContent = trunc;
      g.appendChild(labelEl);

      if (n.type === "system") {
        const rawId = n.id.replace(/^sys:/, "");
        g.addEventListener("click", () => openDetailDrawer(rawId));
      }
      svg.appendChild(g);
    }
  }

  function renderIntelligence() {
    const m = state.maturity;
    if (m) {
      const valEl = document.getElementById("maturity-score-val");
      valEl.textContent = `${m.overall_score}/100`;
      valEl.className = `maturity-score-val ${m.overall_score >= 75 ? "ok" : m.overall_score >= 50 ? "warn" : "danger"}`;
      document.getElementById("maturity-tier-label").textContent = `Tier: ${m.tier}`;
      document.getElementById("maturity-methodology").textContent = m.methodology;

      const bars = document.getElementById("maturity-bars");
      bars.replaceChildren();
      for (const d of m.dimensions || []) {
        const tone = d.score >= 75 ? "ok" : d.score >= 50 ? "accent" : "danger";
        const fill = el("div", { className: `dist-fill ${tone}` });
        fill.style.width = `${Math.max(0, Math.min(100, d.score))}%`;
        bars.appendChild(
          el("div", { className: "dist-row" }, [
            el("div", { className: "dist-meta" }, [
              el("span", { text: `${d.label} (${d.weight_pct}%)` }),
              el("span", { className: "mono", text: `${d.score}/100` }),
            ]),
            el("div", { className: "dist-track" }, [fill]),
            el("div", { className: "cell-sub", style: "margin-top: 2px;", text: d.detail }),
          ]),
        );
      }
    }
    renderRelationshipGraph();
  }

  async function askGovernanceInsights(question) {
    try {
      const res = await api("/intelligence/ask", {
        method: "POST",
        body: JSON.stringify({ question }),
      });
      document.getElementById("intel-answer-text").textContent = res.answer || "No results.";
      const ul = document.getElementById("intel-answer-highlights");
      ul.replaceChildren();
      for (const h of res.highlights || []) {
        ul.appendChild(el("li", { text: h }));
      }
      document.getElementById("intel-answer-disclaimer").textContent = res.disclaimer || "";
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function render() {
    renderNavAndHeader();
    if (state.view === "access" && !(state.authEnabled && hasRole("admin"))) {
      state.view = "overview";
    }
    if (state.view === "overview") renderOverview();
    else if (state.view === "register") renderRegister();
    else if (state.view === "discovery") renderDiscovery();
    else if (state.view === "governance") renderGovernance();
    else if (state.view === "vendors") renderVendorsAndIncidents();
    else if (state.view === "policies") renderPolicies();
    else if (state.view === "intelligence") renderIntelligence();
    else if (state.view === "audit") renderAudit();
    else if (state.view === "access") renderAccess();
  }

  // Drawers
  function openOverlay() {
    document.getElementById("drawer-overlay").classList.add("open");
  }

  function closeAllDrawers() {
    document.getElementById("drawer-overlay").classList.remove("open");
    for (const id of ["detail-drawer", "create-drawer", "vendor-drawer", "incident-drawer", "user-drawer"]) {
      const d = document.getElementById(id);
      if (!d) continue;
      d.classList.remove("open");
      d.setAttribute("aria-hidden", "true");
    }
    state.activeSystemId = null;
    state.activeAssessment = null;
    state.editingVendorId = null;
    document.getElementById("btn-confirm-delete").classList.add("view-hidden");
    document.getElementById("btn-delete-system").classList.toggle("view-hidden", !hasRole("admin"));
  }

  async function openDetailDrawer(systemId) {
    const sys = state.systems.find((s) => s.id === systemId);
    if (!sys) return;
    state.activeSystemId = sys.id;

    document.getElementById("detail-title").textContent = sys.name;
    document.getElementById("detail-meta").textContent =
      `${SOURCE_LABELS[sys.discovery_source] || sys.discovery_source} · ID ${sys.id.slice(0, 8)}`;

    document.getElementById("d-name").value = sys.name;
    document.getElementById("d-owner").value = sys.owner || "";
    document.getElementById("d-department").value = sys.department || "";
    document.getElementById("d-vendor").value = sys.vendor || "";
    document.getElementById("d-version").value = sys.version || "";
    document.getElementById("d-risk").value = sys.risk_level;
    document.getElementById("d-status").value = sys.status;
    document.getElementById("d-category").value = sys.eu_ai_act_category || "";
    document.getElementById("d-purpose").value = sys.purpose || "";
    document.getElementById("d-models").value = (sys.models_used || []).join(", ");
    document.getElementById("d-endpoints").value = (sys.endpoints || []).join(", ");
    document.getElementById("d-data").value = (sys.data_categories || []).join(", ");
    document.getElementById("d-tags").value = (sys.tags || []).join(", ");
    document.getElementById("d-notes").value = sys.compliance_notes || "";
    document.getElementById("d-shadow").checked = Boolean(sys.is_shadow);
    document.getElementById("d-embedded").checked = Boolean(sys.is_embedded);
    document.getElementById("gov-rationale").value = "";

    const evList = document.getElementById("d-evidence");
    evList.replaceChildren();
    if (!sys.evidence?.length) {
      evList.appendChild(el("li", { text: "No automated scan evidence attached." }));
    } else {
      for (const ev of sys.evidence) evList.appendChild(el("li", { text: ev }));
    }

    document.getElementById("btn-confirm-delete").classList.add("view-hidden");
    document.getElementById("btn-delete-system").classList.toggle("view-hidden", !hasRole("admin"));
    document.getElementById("create-drawer").classList.remove("open");
    document.getElementById("vendor-drawer").classList.remove("open");
    document.getElementById("incident-drawer").classList.remove("open");
    document.getElementById("user-drawer").classList.remove("open");
    document.getElementById("detail-drawer").classList.add("open");
    document.getElementById("detail-drawer").setAttribute("aria-hidden", "false");
    openOverlay();

    try {
      const assess = await api(`/systems/${encodeURIComponent(sys.id)}/risk-assessment`);
      state.activeAssessment = assess;
      const scEl = document.getElementById("intel-score");
      scEl.textContent = `${assess.score}/100`;
      scEl.className = `intel-score ${scoreStateClass(assess.score)}`;
      const recEl = document.getElementById("intel-rec");
      recEl.textContent = `Recommended: ${RISK_LABELS[assess.recommended_level]} (${assess.review_priority})`;
      recEl.className = `state-text ${riskStateClass(assess.recommended_level)}`;

      const facList = document.getElementById("intel-factors");
      facList.replaceChildren();
      if (!assess.factors.length) {
        facList.appendChild(el("li", { text: "No elevated risk factors detected." }));
      } else {
        for (const f of assess.factors) {
          facList.appendChild(el("li", { text: `+${f.points} ${f.label}: ${f.detail}` }));
        }
      }
    } catch {
      document.getElementById("intel-score").textContent = "—";
    }

    const histList = document.getElementById("d-history");
    if (histList) {
      histList.replaceChildren();
      histList.appendChild(el("li", { text: "Loading change history…" }));
      try {
        const hist = await api(`/systems/${encodeURIComponent(sys.id)}/history?limit=30`);
        state.activeSystemHistory = hist || [];
        histList.replaceChildren();
        if (!hist.length) {
          histList.appendChild(el("li", { text: "No metadata, risk, or governance changes recorded yet." }));
        } else {
          for (const h of hist) {
            histList.appendChild(
              el("li", { text: `${formatDateTime(h.changed_at)} · [${h.change_type}] ${h.summary} (${h.actor})` }),
            );
          }
        }
      } catch {
        histList.replaceChildren();
        histList.appendChild(el("li", { text: "Unable to load change history." }));
      }
    }

    await loadSystemEvidence(sys.id);
  }

  async function loadSystemEvidence(systemId) {
    const list = document.getElementById("ev-attach-list");
    if (!list) return;
    list.replaceChildren();
    list.appendChild(el("li", { text: "Loading evidence attachments…" }));
    try {
      const items = await api(`/evidence?entity_type=system&entity_id=${encodeURIComponent(systemId)}`);
      list.replaceChildren();
      if (!items.length) {
        list.appendChild(el("li", { text: "No evidence attachments added yet." }));
        return;
      }
      for (const item of items) {
        const rowChildren = [
          el("span", { text: `[${item.reference_type}] ${item.title}: ` }),
        ];
        if (item.reference_type === "url" && /^https?:\/\//i.test(item.reference_value)) {
          rowChildren.push(
            el("a", {
              href: item.reference_value,
              target: "_blank",
              rel: "noopener noreferrer",
              text: item.reference_value,
            }),
          );
        } else {
          rowChildren.push(el("span", { className: "mono", text: item.reference_value }));
        }
        rowChildren.push(
          el("button", {
            type: "button",
            className: "btn btn-sm",
            style: "margin-left: 8px; padding: 1px 6px; font-size: 11px;",
            text: "Remove",
            onclick: async () => {
              try {
                await api(`/evidence/${encodeURIComponent(item.id)}`, { method: "DELETE" });
                await loadSystemEvidence(systemId);
                showToast("Evidence attachment removed");
              } catch (err) {
                showToast(err.message, true);
              }
            },
          }),
        );
        list.appendChild(el("li", {}, rowChildren));
      }
    } catch {
      list.replaceChildren();
      list.appendChild(el("li", { text: "Unable to load evidence attachments." }));
    }
  }

  function openCreateDrawer() {
    document.getElementById("create-form").reset();
    closeAllDrawers();
    document.getElementById("create-drawer").classList.add("open");
    document.getElementById("create-drawer").setAttribute("aria-hidden", "false");
    openOverlay();
    document.getElementById("c-name").focus();
  }

  function openVendorDrawer(vendor = null) {
    closeAllDrawers();
    state.editingVendorId = vendor?.id ?? null;
    document.getElementById("vendor-drawer-title").textContent = vendor ? `Edit ${vendor.name}` : "Add Vendor Profile";
    document.getElementById("v-name").value = vendor?.name || "";
    document.getElementById("v-type").value = vendor?.ai_provider_type || "";
    document.getElementById("v-approval").value = vendor?.approval_status || "unreviewed";
    document.getElementById("v-tier").value = vendor?.risk_tier || "unknown";
    document.getElementById("v-dpa").value = vendor?.dpa_status || "missing";
    document.getElementById("v-optout").value = vendor?.training_opt_out || "unknown";
    document.getElementById("v-notes").value = vendor?.security_notes || "";
    document.getElementById("vendor-drawer").classList.add("open");
    document.getElementById("vendor-drawer").setAttribute("aria-hidden", "false");
    openOverlay();
  }

  function openIncidentDrawer() {
    closeAllDrawers();
    document.getElementById("incident-form").reset();
    const sel = document.getElementById("i-system");
    sel.replaceChildren(el("option", { value: "", text: "Unlinked / General" }));
    for (const s of state.systems) {
      sel.appendChild(el("option", { value: s.id, text: s.name }));
    }
    document.getElementById("incident-drawer").classList.add("open");
    document.getElementById("incident-drawer").setAttribute("aria-hidden", "false");
    openOverlay();
  }

  // Actions
  async function runPulse(options = { include_code: true, include_saas: true, include_api: true }) {
    const modeSel = document.getElementById("pulse-mode");
    const mode = options.mode || (modeSel ? modeSel.value : "live");
    const statusBox = document.getElementById("pulse-mode-status");
    try {
      const q = new URLSearchParams({
        include_code: String(Boolean(options.include_code)),
        include_saas: String(Boolean(options.include_saas)),
        include_api: String(Boolean(options.include_api)),
        mode,
      });
      const report = await api(`/pulse?${q.toString()}`, { method: "POST" });
      if (statusBox) {
        if (Array.isArray(report.streams)) {
          statusBox.textContent = `Live pulse: ${report.streams
            .map((s) => `${s.stream}=${s.status} (${s.systems_detected})`)
            .join(" · ")}`;
        } else {
          statusBox.textContent = "Demo pulse executed using simulated adapters.";
        }
      }
      await refreshAll({ persistBackup: true });
      showToast(`${mode === "live" ? "Live" : "Demo"} pulse complete: ${report.new_shadow_systems} new, ${report.updated_systems} merged`);
    } catch (err) {
      if (statusBox) statusBox.textContent = err.message || "Pulse failed";
      showToast(err.message, true);
    }
  }

  // Event Wiring
  document.getElementById("btn-theme-toggle").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });

  for (const btn of document.querySelectorAll("[data-nav]")) {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      switchView(btn.dataset.nav);
    });
  }

  document.getElementById("mobile-menu-btn").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
    document.getElementById("sidebar-backdrop").classList.toggle("open");
  });
  document.getElementById("sidebar-backdrop").addEventListener("click", () => {
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebar-backdrop").classList.remove("open");
  });

  document.getElementById("btn-top-pulse").addEventListener("click", () => runPulse());
  document.getElementById("btn-top-register").addEventListener("click", openCreateDrawer);
  document.getElementById("btn-overview-export").addEventListener("click", () => switchView("audit"));
  document.getElementById("btn-open-gaps-register").addEventListener("click", () => switchView("register"));
  document.getElementById("btn-goto-discovery").addEventListener("click", () => switchView("discovery"));
  document.getElementById("btn-open-vendor-drawer").addEventListener("click", () => openVendorDrawer(null));
  document.getElementById("btn-open-incident-drawer").addEventListener("click", openIncidentDrawer);
  document.getElementById("btn-open-user-drawer").addEventListener("click", () => {
    closeAllDrawers();
    document.getElementById("user-form").reset();
    document.getElementById("user-drawer").classList.add("open");
    document.getElementById("user-drawer").setAttribute("aria-hidden", "false");
    openOverlay();
    document.getElementById("u-name").focus();
  });
  document.getElementById("btn-auth-theme").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });
  document.getElementById("btn-logout").addEventListener("click", async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      // Clear local session regardless
    }
    state.authToken = null;
    state.user = null;
    state.selectedIds.clear();
    const status = await fetch("/auth/status").then((r) => r.json()).catch(() => ({ requires_setup: false }));
    showAuthGate(status);
  });

  // Register filtering & NL search
  for (const seg of document.querySelectorAll(".seg-btn[data-filter]")) {
    seg.addEventListener("click", () => {
      state.filterTab = seg.dataset.filter;
      renderRegister();
    });
  }

  document.getElementById("nl-search-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = document.getElementById("reg-search").value.trim();
    state.search = q;
    if (!q) {
      state.nlActive = false;
      state.nlResultIds = null;
      state.nlAppliedFilters = [];
      renderRegister();
      return;
    }
    try {
      const res = await api(`/search?q=${encodeURIComponent(q)}`);
      state.nlActive = true;
      state.nlResultIds = new Set((res.matches || []).map((m) => m.id));
      state.nlAppliedFilters = res.applied_filters || [];
      renderRegister();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("reg-search").addEventListener("input", (e) => {
    state.search = e.target.value;
    if (!e.target.value.trim()) {
      state.nlActive = false;
      state.nlResultIds = null;
      state.nlAppliedFilters = [];
    } else {
      state.nlActive = false;
    }
    renderRegister();
  });

  document.getElementById("btn-clear-nl").addEventListener("click", () => {
    state.search = "";
    state.nlActive = false;
    state.nlResultIds = null;
    state.nlAppliedFilters = [];
    document.getElementById("reg-search").value = "";
    renderRegister();
  });

  document.getElementById("reg-source-filter").addEventListener("change", (e) => {
    state.sourceFilter = e.target.value;
    renderRegister();
  });
  document.getElementById("reg-risk-filter").addEventListener("change", (e) => {
    state.riskFilter = e.target.value;
    renderRegister();
  });
  document.getElementById("btn-clear-filters").addEventListener("click", () => {
    state.filterTab = "all";
    state.search = "";
    state.nlActive = false;
    state.nlResultIds = null;
    state.nlAppliedFilters = [];
    state.sourceFilter = "";
    state.riskFilter = "";
    document.getElementById("reg-search").value = "";
    document.getElementById("reg-source-filter").value = "";
    document.getElementById("reg-risk-filter").value = "";
    renderRegister();
  });

  for (const sortBtn of document.querySelectorAll(".sort-btn[data-sort]")) {
    sortBtn.addEventListener("click", () => {
      const col = sortBtn.dataset.sort;
      if (state.sortBy === col) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      else {
        state.sortBy = col;
        state.sortDir = col === "name" || col === "owner" ? "asc" : "desc";
      }
      renderRegister();
    });
  }

  document.getElementById("select-all-rows").addEventListener("change", (e) => {
    const visible = getFilteredSystems();
    if (e.target.checked) for (const s of visible) state.selectedIds.add(s.id);
    else for (const s of visible) state.selectedIds.delete(s.id);
    renderRegister();
  });

  // Bulk
  document.getElementById("btn-bulk-clear").addEventListener("click", () => {
    state.selectedIds.clear();
    renderRegister();
  });
  document.getElementById("btn-bulk-audit").addEventListener("click", async () => {
    const ids = Array.from(state.selectedIds);
    if (!ids.length) return;
    try {
      const res = await api("/systems/bulk", { method: "POST", body: JSON.stringify({ ids, action: "mark_audited" }) });
      state.selectedIds.clear();
      await refreshAll({ persistBackup: true });
      showToast(`Marked ${res.updated} system(s) audited`);
    } catch (err) {
      showToast(err.message, true);
    }
  });
  document.getElementById("btn-bulk-owner").addEventListener("click", async () => {
    const ids = Array.from(state.selectedIds);
    const owner = document.getElementById("bulk-owner-input").value.trim();
    if (!ids.length || !owner) {
      showToast("Enter an owner name first", true);
      return;
    }
    try {
      const res = await api("/systems/bulk", { method: "POST", body: JSON.stringify({ ids, action: "assign_owner", owner }) });
      document.getElementById("bulk-owner-input").value = "";
      state.selectedIds.clear();
      await refreshAll({ persistBackup: true });
      showToast(`Assigned owner to ${res.updated} system(s)`);
    } catch (err) {
      showToast(err.message, true);
    }
  });
  document.getElementById("btn-bulk-risk").addEventListener("click", async () => {
    const ids = Array.from(state.selectedIds);
    const risk = document.getElementById("bulk-risk-select").value;
    if (!ids.length || !risk) {
      showToast("Select a risk level first", true);
      return;
    }
    try {
      const res = await api("/systems/bulk", { method: "POST", body: JSON.stringify({ ids, action: "set_risk", risk_level: risk, eu_ai_act_category: risk }) });
      document.getElementById("bulk-risk-select").value = "";
      state.selectedIds.clear();
      await refreshAll({ persistBackup: true });
      showToast(`Updated risk on ${res.updated} system(s)`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Discovery
  document.getElementById("btn-run-custom-pulse").addEventListener("click", () => {
    const incCode = document.getElementById("pulse-inc-code").checked;
    const incSaas = document.getElementById("pulse-inc-saas").checked;
    const incApi = document.getElementById("pulse-inc-api").checked;
    const mode = document.getElementById("pulse-mode")?.value || "live";
    if (!incCode && !incSaas && !incApi) {
      showToast("Select at least one discovery source", true);
      return;
    }
    runPulse({ include_code: incCode, include_saas: incSaas, include_api: incApi, mode });
  });

  document.getElementById("ingest-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const source = document.getElementById("ingest-source").value;
    let signals;
    try {
      signals = JSON.parse(document.getElementById("ingest-json").value);
      if (!Array.isArray(signals)) throw new Error("Must be a JSON array");
    } catch (err) {
      showToast(`Invalid JSON: ${err.message}`, true);
      return;
    }
    try {
      const report = await api("/discovery/ingest", { method: "POST", body: JSON.stringify({ source, signals }) });
      await refreshAll({ persistBackup: true });
      showToast(`Ingested signals: ${report.new_shadow_systems} new, ${report.updated_systems} merged`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Authenticated CSV Export
  const triggerCsv = async () => {
    try {
      const res = await fetch("/audit/export.csv", { headers: authHeaders() });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: `Export failed (${res.status})` }));
        throw new Error(err.detail || "Export failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `inventorypulse-ai-register-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      await refreshAll();
      showToast("Downloaded formula-safe CSV");
    } catch (err) {
      showToast(err.message, true);
    }
  };
  document.getElementById("btn-reg-csv").addEventListener("click", triggerCsv);
  document.getElementById("btn-dl-csv").addEventListener("click", triggerCsv);
  document.getElementById("btn-refresh-preview").addEventListener("click", renderAudit);
  const refreshExpBtn = document.getElementById("btn-refresh-export-history");
  if (refreshExpBtn) {
    refreshExpBtn.addEventListener("click", async () => {
      try {
        state.exportHistory = await api("/exports/history?limit=40");
        renderAudit();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
  const dlXlsxBtn = document.getElementById("btn-dl-xlsx");
  if (dlXlsxBtn) {
    dlXlsxBtn.addEventListener("click", async () => {
      try {
        const res = await fetch("/audit/export.xlsx", { headers: authHeaders() });
        if (!res.ok) throw new Error(`Excel export failed (${res.status})`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `inventorypulse-audit-workbook-${new Date().toISOString().slice(0, 10)}.xlsx`;
        a.click();
        URL.revokeObjectURL(url);
        await refreshAll();
        showToast("Downloaded multi-sheet Excel audit workbook");
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
  const dlExecBtn = document.getElementById("btn-dl-exec");
  if (dlExecBtn) {
    dlExecBtn.addEventListener("click", async () => {
      try {
        const data = await api("/reports/executive?download=1");
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `inventorypulse-executive-report-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        await refreshAll();
        showToast("Downloaded executive governance report");
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
  const attachEvBtn = document.getElementById("btn-attach-evidence");
  if (attachEvBtn) {
    attachEvBtn.addEventListener("click", async () => {
      if (!state.activeSystemId) return;
      const title = document.getElementById("ev-title").value.trim();
      const refType = document.getElementById("ev-type").value;
      const refValue = document.getElementById("ev-value").value.trim();
      if (!title || !refValue) {
        showToast("Enter both evidence title and reference/link", true);
        return;
      }
      try {
        await api("/evidence", {
          method: "POST",
          body: JSON.stringify({
            entity_type: "system",
            entity_id: state.activeSystemId,
            title,
            reference_type: refType,
            reference_value: refValue,
          }),
        });
        document.getElementById("ev-title").value = "";
        document.getElementById("ev-value").value = "";
        await loadSystemEvidence(state.activeSystemId);
        showToast("Evidence attachment saved");
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
  const orgForm = document.getElementById("org-settings-form");
  if (orgForm) {
    orgForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const payload = {
          organization_name: document.getElementById("org-name").value.trim(),
          environment_label: document.getElementById("org-env").value.trim(),
          default_framework_id: document.getElementById("org-framework").value,
          ai_officer_contact: document.getElementById("org-officer").value.trim() || null,
          default_review_days: Number.parseInt(document.getElementById("org-review-days").value, 10),
          audit_retention_days: Number.parseInt(document.getElementById("org-retention-days").value, 10),
        };
        await api("/organization/settings", { method: "PATCH", body: JSON.stringify(payload) });
        await refreshAll();
        showToast("Organization governance settings saved");
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
  const qForm = document.getElementById("questionnaire-form");
  if (qForm) {
    qForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const payload = {
          framework_id: state.activeFrameworkId || "eu_ai_act",
          question_id: document.getElementById("q-id").value.trim(),
          question_text: document.getElementById("q-text").value.trim(),
          response: document.getElementById("q-response").value,
          owner: document.getElementById("q-owner").value.trim() || null,
          evidence_note: document.getElementById("q-evidence").value.trim() || null,
        };
        await api("/compliance/questionnaires", { method: "POST", body: JSON.stringify(payload) });
        qForm.reset();
        await refreshAll();
        showToast(`Saved response for ${payload.question_id}`);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
  document.getElementById("btn-print-report").addEventListener("click", () => window.print());

  document.getElementById("btn-dl-json").addEventListener("click", async () => {
    try {
      const data = await api("/audit/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `inventorypulse-audit-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      await refreshAll();
      showToast("Downloaded audit-ready JSON export");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("btn-copy-json").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById("audit-json-preview").textContent);
      showToast("Copied JSON export");
    } catch {
      showToast("Clipboard unavailable — use Download JSON", true);
    }
  });

  document.getElementById("import-json-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const res = await api("/audit/import", { method: "POST", body: JSON.stringify(payload) });
      await refreshAll({ persistBackup: true });
      showToast(`Imported ${res.imported} new, updated ${res.updated}`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`, true);
    } finally {
      e.target.value = "";
    }
  });

  document.getElementById("btn-restore-local").addEventListener("click", async () => {
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      if (!raw) {
        showToast("No local backup saved yet", true);
        return;
      }
      const res = await api("/audit/import", { method: "POST", body: raw });
      await refreshAll();
      showToast(`Restored backup: ${res.imported} new, ${res.updated} updated`);
    } catch (err) {
      showToast(`Restore failed: ${err.message}`, true);
    }
  });

  // Drawers closing
  document.getElementById("drawer-overlay").addEventListener("click", closeAllDrawers);
  for (const id of [
    "btn-close-detail",
    "btn-cancel-detail",
    "btn-close-create",
    "btn-cancel-create",
    "btn-close-vendor",
    "btn-cancel-vendor",
    "btn-close-incident",
    "btn-cancel-incident",
    "btn-close-user",
    "btn-cancel-user",
  ]) {
    document.getElementById(id).addEventListener("click", closeAllDrawers);
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllDrawers();
  });

  document.getElementById("btn-apply-rec-risk").addEventListener("click", () => {
    if (!state.activeAssessment) return;
    document.getElementById("d-risk").value = state.activeAssessment.recommended_level;
    document.getElementById("d-category").value = state.activeAssessment.recommended_level;
    showToast(`Applied recommended risk '${state.activeAssessment.recommended_level}' — click Save Changes`);
  });

  document.getElementById("btn-submit-decision").addEventListener("click", async () => {
    if (!state.activeSystemId) return;
    const rationale = document.getElementById("gov-rationale").value.trim();
    if (!rationale) {
      showToast("Provide a written rationale before recording a decision", true);
      return;
    }
    try {
      await api("/governance/decisions", {
        method: "POST",
        body: JSON.stringify({
          system_id: state.activeSystemId,
          decision: document.getElementById("gov-decision").value,
          reviewer: document.getElementById("gov-reviewer").value.trim() || "AI Governance Committee",
          rationale,
        }),
      });
      await refreshAll({ persistBackup: true });
      openDetailDrawer(state.activeSystemId);
      showToast("Governance decision recorded");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("detail-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.activeSystemId) return;
    const patch = {
      name: document.getElementById("d-name").value.trim(),
      owner: document.getElementById("d-owner").value.trim() || null,
      department: document.getElementById("d-department").value.trim() || null,
      vendor: document.getElementById("d-vendor").value.trim() || null,
      version: document.getElementById("d-version").value.trim() || null,
      risk_level: document.getElementById("d-risk").value,
      status: document.getElementById("d-status").value,
      eu_ai_act_category: document.getElementById("d-category").value.trim() || null,
      purpose: document.getElementById("d-purpose").value.trim() || null,
      models_used: parseCsvList(document.getElementById("d-models").value),
      endpoints: parseCsvList(document.getElementById("d-endpoints").value),
      data_categories: parseCsvList(document.getElementById("d-data").value),
      tags: parseCsvList(document.getElementById("d-tags").value),
      compliance_notes: document.getElementById("d-notes").value.trim() || null,
      is_shadow: document.getElementById("d-shadow").checked,
      is_embedded: document.getElementById("d-embedded").checked,
    };
    try {
      await api(`/systems/${encodeURIComponent(state.activeSystemId)}`, { method: "PATCH", body: JSON.stringify(patch) });
      await refreshAll({ persistBackup: true });
      closeAllDrawers();
      showToast(`Saved changes to ${patch.name}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("btn-detail-audit").addEventListener("click", async () => {
    if (!state.activeSystemId) return;
    try {
      const updated = await api(`/systems/${encodeURIComponent(state.activeSystemId)}/audit`, { method: "POST" });
      await refreshAll({ persistBackup: true });
      openDetailDrawer(updated.id);
      showToast(`Marked ${updated.name} as audited`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("btn-delete-system").addEventListener("click", () => {
    document.getElementById("btn-delete-system").classList.add("view-hidden");
    document.getElementById("btn-confirm-delete").classList.remove("view-hidden");
  });
  document.getElementById("btn-confirm-delete").addEventListener("click", async () => {
    if (!state.activeSystemId) return;
    try {
      await api(`/systems/${encodeURIComponent(state.activeSystemId)}`, { method: "DELETE" });
      await refreshAll({ persistBackup: true });
      closeAllDrawers();
      showToast("Removed system from register");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById("c-name").value.trim(),
      owner: document.getElementById("c-owner").value.trim() || null,
      department: document.getElementById("c-department").value.trim() || null,
      vendor: document.getElementById("c-vendor").value.trim() || null,
      risk_level: document.getElementById("c-risk").value,
      purpose: document.getElementById("c-purpose").value.trim() || null,
      models_used: parseCsvList(document.getElementById("c-models").value),
      data_categories: parseCsvList(document.getElementById("c-data").value),
      compliance_notes: document.getElementById("c-notes").value.trim() || null,
      is_shadow: document.getElementById("c-shadow").checked,
      is_embedded: document.getElementById("c-embedded").checked,
    };
    try {
      const saved = await api("/systems", { method: "POST", body: JSON.stringify(payload) });
      await refreshAll({ persistBackup: true });
      closeAllDrawers();
      showToast(`Registered ${saved.name}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("vendor-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      id: state.editingVendorId || undefined,
      name: document.getElementById("v-name").value.trim(),
      ai_provider_type: document.getElementById("v-type").value.trim(),
      approval_status: document.getElementById("v-approval").value,
      risk_tier: document.getElementById("v-tier").value,
      dpa_status: document.getElementById("v-dpa").value,
      training_opt_out: document.getElementById("v-optout").value,
      security_notes: document.getElementById("v-notes").value.trim() || null,
    };
    try {
      await api("/vendors", { method: "POST", body: JSON.stringify(payload) });
      await refreshAll();
      closeAllDrawers();
      showToast(`Saved vendor ${payload.name}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("incident-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const sysId = document.getElementById("i-system").value;
    const payload = {
      title: document.getElementById("i-title").value.trim(),
      category: document.getElementById("i-category").value,
      severity: document.getElementById("i-severity").value,
      affected_system_ids: sysId ? [sysId] : [],
      reporter: document.getElementById("i-reporter").value.trim() || "Security Team",
      description: document.getElementById("i-desc").value.trim(),
      remediation_plan: document.getElementById("i-plan").value.trim() || null,
    };
    try {
      await api("/incidents", { method: "POST", body: JSON.stringify(payload) });
      await refreshAll();
      closeAllDrawers();
      showToast("AI incident registered");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("user-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      display_name: document.getElementById("u-name").value.trim(),
      email: document.getElementById("u-email").value.trim(),
      role: document.getElementById("u-role").value,
      password: document.getElementById("u-password").value,
    };
    try {
      await api("/auth/users", { method: "POST", body: JSON.stringify(payload) });
      await refreshAll();
      closeAllDrawers();
      showToast(`Created ${payload.role} account for ${payload.email}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("auth-setup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAuthError();
    try {
      const res = await api("/auth/setup", {
        method: "POST",
        body: JSON.stringify({
          display_name: document.getElementById("setup-name").value.trim(),
          email: document.getElementById("setup-email").value.trim(),
          password: document.getElementById("setup-password").value,
        }),
      });
      document.getElementById("setup-password").value = "";
      enterWorkspace(res.token, res.user);
      await refreshAll();
      showToast(`Workspace admin claimed for ${res.user.email}`);
    } catch (err) {
      showAuthError(err.message);
    }
  });

  document.getElementById("auth-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAuthError();
    try {
      const res = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: document.getElementById("login-email").value.trim(),
          password: document.getElementById("login-password").value,
        }),
      });
      document.getElementById("login-password").value = "";
      enterWorkspace(res.token, res.user);
      await refreshAll();
      showToast(`Signed in as ${res.user.display_name} (${res.user.role})`);
    } catch (err) {
      showAuthError(err.message);
    }
  });

  // Policies, Scheduler & Monitoring events
  document.getElementById("btn-refresh-monitoring").addEventListener("click", async () => {
    await refreshAll();
    showToast("Monitoring alerts synced");
  });

  document.getElementById("btn-run-scheduler-now").addEventListener("click", async () => {
    try {
      const res = await api("/scheduler/run-now", { method: "POST" });
      await refreshAll({ persistBackup: true });
      showToast(`Scheduled scan complete: ${res.new_shadow_systems ?? 0} new, ${res.updated_systems ?? 0} merged, ${res.active_alerts ?? 0} active alert(s)`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("scheduler-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/scheduler", {
        method: "POST",
        body: JSON.stringify({
          enabled: document.getElementById("sched-enabled").checked,
          frequency_minutes: Number.parseInt(document.getElementById("sched-freq").value, 10) || 60,
          stale_audit_days: Number.parseInt(document.getElementById("sched-stale").value, 10) || 90,
          include_code: document.getElementById("sched-code").checked,
          include_saas: document.getElementById("sched-saas").checked,
          include_api: document.getElementById("sched-api").checked,
        }),
      });
      await refreshAll();
      showToast("Saved background scheduler settings");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById("policy-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const rule = document.getElementById("pol-rule").value;
    try {
      await api("/policies", {
        method: "POST",
        body: JSON.stringify({
          code: document.getElementById("pol-code").value.trim(),
          title: document.getElementById("pol-title").value.trim(),
          severity: document.getElementById("pol-severity").value,
          rule_type: rule,
          threshold_days: rule === "audit_freshness"
            ? Number.parseInt(document.getElementById("pol-threshold").value, 10) || 90
            : null,
          description: document.getElementById("pol-desc").value.trim(),
        }),
      });
      document.getElementById("policy-form").reset();
      await refreshAll();
      showToast("Created governance policy");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Intelligence & Graph events
  document.getElementById("btn-refresh-intel").addEventListener("click", async () => {
    await refreshAll();
    showToast("Refreshed maturity index and relationship graph");
  });

  document.getElementById("intel-ask-form").addEventListener("submit", (e) => {
    e.preventDefault();
    askGovernanceInsights(document.getElementById("intel-question").value);
  });

  for (const chip of document.querySelectorAll(".chip-ask")) {
    chip.addEventListener("click", () => {
      const q = chip.dataset.q || "";
      document.getElementById("intel-question").value = q;
      askGovernanceInsights(q);
    });
  }

  // Live Discovery Workbench events
  document.getElementById("local-scan-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const subPath = document.getElementById("local-scan-subpath").value.trim();
    const out = document.getElementById("local-scan-result");
    try {
      const res = await api("/connectors/code/scan-local", {
        method: "POST",
        body: JSON.stringify({ sub_path: subPath || undefined }),
      });
      await refreshAll({ persistBackup: true });
      out.textContent = `Inspected ${res.files_inspected} files · ${res.findings.length} match(es) · ${res.new_systems} new, ${res.updated_systems} merged`;
      showToast(`Live code scan complete: ${res.findings.length} match(es)`);
    } catch (err) {
      out.textContent = err.message || "Scan failed";
      showToast(err.message || "Local scan failed", true);
    }
  });

  const ghForm = document.getElementById("github-scan-form");
  if (ghForm) {
    ghForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const repo = document.getElementById("github-repo-input").value.trim();
      const branch = document.getElementById("github-branch-input").value.trim();
      const out = document.getElementById("github-scan-result");
      try {
        const res = await api("/connectors/github/scan", {
          method: "POST",
          body: JSON.stringify({ repo: repo || undefined, branch: branch || undefined }),
        });
        await refreshAll({ persistBackup: true });
        out.textContent = `${res.repository}@${res.branch} (${res.authenticated ? "auth" : "public"}) · ${res.files_inspected} manifests · ${res.findings.length} finding(s)`;
        showToast(`GitHub scan complete: ${res.findings.length} finding(s) in ${res.repository}`);
      } catch (err) {
        out.textContent = err.message || "GitHub scan failed";
        showToast(err.message || "GitHub scan failed", true);
      }
    });
  }

  const saasFileInput = document.getElementById("saas-file-input");
  if (saasFileInput) {
    saasFileInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      document.getElementById("saas-import-data").value = text;
      e.target.value = "";
      showToast(`Loaded '${file.name}' — click Analyze & Import`);
    });
  }

  document.getElementById("saas-import-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = document.getElementById("saas-import-data").value;
    const out = document.getElementById("saas-import-result");
    try {
      const res = await api("/connectors/saas/import", {
        method: "POST",
        body: JSON.stringify({ data, format: "auto" }),
      });
      await refreshAll({ persistBackup: true });
      out.textContent = `Inspected ${res.rows_inspected} rows · ${res.matches.length} embedded-AI match(es) · ${res.new_systems} new, ${res.updated_systems} merged`;
      showToast(`SaaS catalog analyzed: ${res.matches.length} embedded-AI match(es)`);
    } catch (err) {
      out.textContent = err.message || "Import failed";
      showToast(err.message || "SaaS catalog import failed", true);
    }
  });

  document.getElementById("btn-probe-saas-live").addEventListener("click", async () => {
    const out = document.getElementById("saas-import-result");
    try {
      const res = await api("/connectors/saas/probe-live", { method: "POST" });
      out.textContent = (res.providers || [])
        .map((p) => `${p.provider}: ${p.connected ? "connected" : p.configured ? "auth failed" : "not configured"}`)
        .join(" · ");
      showToast("Checked configured SaaS API tokens");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  const telFileInput = document.getElementById("telemetry-file-input");
  if (telFileInput) {
    telFileInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      document.getElementById("telemetry-logs-input").value = text;
      e.target.value = "";
      showToast(`Loaded '${file.name}' — click Analyze Gateway Logs`);
    });
  }

  document.getElementById("telemetry-scan-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const logs = document.getElementById("telemetry-logs-input").value;
    const out = document.getElementById("telemetry-scan-result");
    try {
      const res = await api("/connectors/telemetry/scan", {
        method: "POST",
        body: JSON.stringify({ logs }),
      });
      await refreshAll({ persistBackup: true });
      out.textContent = `Inspected ${res.lines_inspected} lines · ${res.findings.length} provider(s) · ${res.new_systems} new, ${res.updated_systems} merged`;
      showToast(`Telemetry scan complete: ${res.findings.length} AI provider(s) detected`);
    } catch (err) {
      out.textContent = err.message || "Analysis failed";
      showToast(err.message || "Telemetry scan failed", true);
    }
  });

  // Database Backup, PostgreSQL SQL Dump, Verification & Sync events
  const sqliteBackupBtn = document.getElementById("btn-sqlite-backup");
  if (sqliteBackupBtn) {
    sqliteBackupBtn.addEventListener("click", async () => {
      const detail = document.getElementById("db-status-detail");
      try {
        const res = await fetch("/db/sqlite/backup/download", { headers: authHeaders() });
        if (!res.ok) throw new Error(`SQLite backup failed (${res.status})`);
        const sha = res.headers.get("X-Export-SHA256") || "";
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `inventorypulse-backup-${new Date().toISOString().slice(0, 10)}.db`;
        a.click();
        URL.revokeObjectURL(url);
        if (detail) detail.textContent = `Downloaded online SQLite WAL backup (${blob.size} bytes · SHA-256 ${sha.slice(0, 12)}…)`;
        await refreshAll();
        showToast("Downloaded consistent SQLite backup (.db)");
      } catch (err) {
        showToast(err.message || "SQLite backup failed", true);
      }
    });
  }

  const pgDumpBtn = document.getElementById("btn-pg-dump");
  if (pgDumpBtn) {
    pgDumpBtn.addEventListener("click", async () => {
      const detail = document.getElementById("db-status-detail");
      try {
        const res = await fetch("/db/postgres/dump.sql", { headers: authHeaders() });
        if (!res.ok) throw new Error(`PostgreSQL dump failed (${res.status})`);
        const sha = res.headers.get("X-Export-SHA256") || "";
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `inventorypulse-postgres-dump-${new Date().toISOString().slice(0, 10)}.sql`;
        a.click();
        URL.revokeObjectURL(url);
        if (detail) detail.textContent = `Downloaded portable PostgreSQL 15-table .sql dump (${blob.size} bytes · SHA-256 ${sha.slice(0, 12)}…)`;
        await refreshAll();
        showToast("Downloaded PostgreSQL .sql dump");
      } catch (err) {
        showToast(err.message || "PostgreSQL dump failed", true);
      }
    });
  }

  document.getElementById("btn-pg-verify").addEventListener("click", async () => {
    const detail = document.getElementById("db-status-detail");
    try {
      const res = await api("/db/postgres/verify", {
        method: "POST",
        body: JSON.stringify({ apply_schema: true }),
      });
      detail.textContent = `Connected: ${res.server_version} · DB '${res.database}' · ${res.migrations_applied} migration(s) ready`;
      showToast("PostgreSQL connection verified");
    } catch (err) {
      detail.textContent = err.message || "PostgreSQL not configured";
      showToast(err.message || "PostgreSQL verification failed", true);
    }
  });

  document.getElementById("btn-pg-sync").addEventListener("click", async () => {
    const detail = document.getElementById("db-status-detail");
    try {
      const res = await api("/db/postgres/sync", { method: "POST" });
      detail.textContent = `Synced ${res.total_rows} rows across ${Object.keys(res.table_counts || {}).length} tables to PostgreSQL '${res.database}'`;
      showToast(`Synced ${res.total_rows} rows to PostgreSQL`);
    } catch (err) {
      detail.textContent = err.message || "PostgreSQL sync failed";
      showToast(err.message || "PostgreSQL sync failed", true);
    }
  });

  // Cloud Dynasty Scroll Progress Indicator & Brand Navigation Controls
  const cdProgressBar = document.getElementById("cd-scroll-progress-bar");
  function updateScrollProgress() {
    if (!cdProgressBar) return;
    const doc = document.documentElement;
    const scrollTop = window.scrollY || doc.scrollTop || 0;
    const maxScroll = Math.max(0, doc.scrollHeight - window.innerHeight);
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0;
    cdProgressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }
  window.addEventListener("scroll", updateScrollProgress, { passive: true });
  window.addEventListener("resize", updateScrollProgress, { passive: true });

  const toggleRealm = () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(current === "dark" ? "light" : "dark");
  };
  document.getElementById("btn-light-realm-toggle")?.addEventListener("click", toggleRealm);
  document.getElementById("btn-footer-theme")?.addEventListener("click", toggleRealm);
  document.getElementById("btn-hero-intelligence")?.addEventListener("click", () => {
    switchView("intelligence");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  document.getElementById("btn-light-realm-cta")?.addEventListener("click", () => {
    switchView("intelligence");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  document.querySelectorAll("[data-pillar-nav]").forEach((el) => {
    el.addEventListener("click", () => {
      const target = el.getAttribute("data-pillar-nav");
      if (target && VIEW_LABELS[target]) {
        switchView(target);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  });

  // Boot (Cloud Dynasty Midnight Realm by default)
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    applyTheme(savedTheme === "light" ? "light" : "dark");
  } catch {
    applyTheme("dark");
  }
  updateScrollProgress();
  const initialHash = window.location.hash.replace("#", "");
  if (VIEW_LABELS[initialHash]) state.view = initialHash;

  (async () => {
    try {
      const status = await fetch("/auth/status").then((r) => r.json());
      if (status && status.auth_enabled === false) {
        enterWorkspace(null, status.user, false);
        await refreshAll();
        return;
      }
      state.authEnabled = true;
      showAuthGate(status);
    } catch {
      enterWorkspace(null, { display_name: "Workspace User", email: "workspace@local", role: "admin" }, false);
      await refreshAll();
    }
  })();
})();

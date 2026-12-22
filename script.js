// DBMS Capstone Project - Client Logic with Robust Event Handlers

const $ = id => document.getElementById(id);

let currentActiveTable = null;

// Clean HTML escaping
function safe(value) {
  if (value === null || value === undefined) {
    return '<span class="null-badge">NULL</span>';
  }
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

// API Fetch helper
async function api(url, options = {}) {
  try {
    const res = await fetch(url, options);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || data.message || `HTTP ${res.status}`);
    }
    return data;
  } catch (err) {
    console.error(`API Error on ${url}:`, err);
    throw err;
  }
}

// Navigation between pages
function showPage(name) {
  if (!name) return;

  // Hide all sections
  document.querySelectorAll(".page-content").forEach(p => p.classList.add("hidden"));

  // Show active section
  const target = $(name);
  if (target) {
    target.classList.remove("hidden");
  }

  // Update navigation button active state
  document.querySelectorAll(".nav-link").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.page === name);
  });

  // Update Topbar Title
  const titles = {
    overview: "Overview",
    crud: "Data Management (CRUD)",
    tables: "Tables Explorer",
    sql: "SQL Query Editor",
    schema: "Schema Comparison",
    migrations: "Migration History",
    constraints: "Integrity Constraints"
  };
  if ($("pageTitle")) {
    $("pageTitle").textContent = titles[name] || "Dashboard";
  }

  // Load section data
  if (name === "overview") loadDashboard();
  if (name === "crud") loadCrudData();
  if (name === "tables") loadTables();
  if (name === "schema") loadSchema();
  if (name === "migrations") loadMigrations();
  if (name === "constraints") loadConstraints();

  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Render simple HTML table
function renderTable(columns, rows, codeColIndex = -1) {
  if (!columns || !columns.length) {
    return `<p class="placeholder-text">No records found.</p>`;
  }

  const ths = columns.map(c => `<th>${safe(c)}</th>`).join("");
  const trs = rows.map(row => {
    const tds = row.map((val, idx) => {
      const isCode = idx === codeColIndex ? ' class="code-col"' : "";
      return `<td${isCode}>${safe(val)}</td>`;
    }).join("");
    return `<tr>${tds}</tr>`;
  }).join("");

  return `
    <div class="table-wrap">
      <table>
        <thead><tr>${ths}</tr></thead>
        <tbody>${trs}</tbody>
      </table>
    </div>
  `;
}

// 1. Dashboard Overview Loader
async function loadDashboard() {
  try {
    const data = await api("/api/dashboard");

    if ($("tablesCount")) $("tablesCount").textContent = data.tables ?? 0;
    if ($("studentsCount")) $("studentsCount").textContent = data.students ?? 0;
    if ($("coursesCount")) $("coursesCount").textContent = data.courses ?? 0;
    if ($("enrollmentsCount")) $("enrollmentsCount").textContent = data.enrollments ?? 0;

    if (data.pg_version) {
      if ($("sidebarDbEngine")) $("sidebarDbEngine").textContent = data.pg_version;
      if ($("metaPgVersion")) $("metaPgVersion").textContent = data.pg_version;
    }
    if (data.database_name) {
      if ($("sidebarDbName")) $("sidebarDbName").textContent = `${data.database_name} (localhost)`;
      if ($("metaDbName")) $("metaDbName").textContent = data.database_name;
    }
    if (data.current_version) {
      if ($("metaSchemaVersion")) $("metaSchemaVersion").textContent = `Version ${data.current_version} (Applied)`;
      if ($("topbarVersion")) $("topbarVersion").textContent = `Schema V${data.current_version}`;
    }

    const tables = await api("/api/tables");
    if ($("tableQuickList")) {
      $("tableQuickList").innerHTML = tables.map(t => `
        <button type="button" class="chip-btn" onclick="showPage('tables'); loadTables('${safe(t)}')">
          ${safe(t)}
        </button>
      `).join("");
    }
  } catch (err) {
    console.error("Dashboard metric load error:", err);
    if ($("tableQuickList")) {
      $("tableQuickList").innerHTML = `<div class="status-box error">Database error: ${safe(err.message)}</div>`;
    }
  }
}

// 2. Tables Explorer Loader
async function loadTables(selectedTable = null) {
  try {
    const tables = await api("/api/tables");
    if ($("tableSidebarCount")) $("tableSidebarCount").textContent = tables.length;

    const targetTable = selectedTable || currentActiveTable || (tables.includes("students") ? "students" : tables[0]);

    if ($("tableList")) {
      $("tableList").innerHTML = tables.map(name => `
        <button type="button" class="table-choice-btn ${targetTable === name ? 'active' : ''}" id="btn-table-${safe(name)}" onclick="loadTable('${safe(name)}')">
          ${safe(name)}
        </button>
      `).join("");
    }

    if (targetTable) {
      await loadTable(targetTable);
    }
  } catch (err) {
    console.error("Tables load error:", err);
    if ($("tableList")) {
      $("tableList").innerHTML = `<div class="status-box error">${safe(err.message)}</div>`;
    }
  }
}

async function loadTable(tableName) {
  if (!tableName) return;
  currentActiveTable = tableName;

  // Highlight active in list
  document.querySelectorAll(".table-choice-btn").forEach(btn => btn.classList.remove("active"));
  const activeBtn = $(`btn-table-${tableName}`);
  if (activeBtn) activeBtn.classList.add("active");

  if ($("selectedTable")) $("selectedTable").textContent = `Table: ${tableName}`;
  if ($("tableActionGroup")) $("tableActionGroup").style.display = "block";

  if ($("tableDetails")) {
    $("tableDetails").innerHTML = `<span class="loading-text">Loading details for '${safe(tableName)}'...</span>`;
  }

  try {
    const data = await api(`/api/table/${encodeURIComponent(tableName)}`);

    if ($("tableMetaInfo")) {
      $("tableMetaInfo").textContent = `${data.total_rows} row(s) in PostgreSQL &bull; ${data.columns.length} column(s)`;
    }

    // 1. Column Specifications
    const colRows = data.columns.map(c => [
      c.column_name,
      c.data_type,
      c.is_nullable === "YES" ? "Nullable" : "NOT NULL",
      c.column_default || "—"
    ]);
    const columnsHtml = renderTable(["Column Name", "Data Type", "Nullability", "Default Value"], colRows, 0);

    // 2. Table Constraints
    let constraintsHtml = "";
    if (data.constraints && data.constraints.length > 0) {
      const cRows = data.constraints.map(c => {
        let details = "—";
        if (c.constraint_type === "FOREIGN KEY") {
          details = `References ${c.foreign_table}.${c.foreign_column}`;
        } else if (c.constraint_type === "CHECK") {
          details = c.check_clause || "Condition check";
        } else if (c.constraint_type === "PRIMARY KEY") {
          details = `Primary Key on (${c.column_name})`;
        } else if (c.constraint_type === "UNIQUE") {
          details = `Unique index on (${c.column_name})`;
        }
        return [c.constraint_name, c.constraint_type, c.column_name || "—", details];
      });
      constraintsHtml = `
        <div class="section-subtitle">
          <span>Table Constraints (${data.constraints.length})</span>
        </div>
        ${renderTable(["Constraint Name", "Type", "Column", "Details"], cRows, 0)}
      `;
    }

    // 3. Stored Records
    const colNames = data.columns.map(c => c.column_name);
    const dataRows = data.rows.map(row => colNames.map(col => row[col]));
    const recordsHtml = `
      <div class="section-subtitle">
        <span>Stored Records (Showing up to 100 rows)</span>
        <span class="badge badge-gray">${data.rows.length} of ${data.total_rows} row(s)</span>
      </div>
      ${renderTable(colNames, dataRows)}
    `;

    if ($("tableDetails")) {
      $("tableDetails").innerHTML = `
        <div class="section-subtitle">
          <span>Column Specifications</span>
        </div>
        ${columnsHtml}
        ${constraintsHtml}
        ${recordsHtml}
      `;
    }
  } catch (err) {
    if ($("tableDetails")) {
      $("tableDetails").innerHTML = `<div class="status-box error">Error loading table: ${safe(err.message)}</div>`;
    }
  }
}

function querySelectedTable() {
  if (!currentActiveTable) return;
  setQuery(`SELECT * FROM ${currentActiveTable} LIMIT 50;`);
  if ($("queryMessage")) {
    $("queryMessage").className = "status-box";
    $("queryMessage").textContent = `Query loaded for table '${currentActiveTable}'. Click Execute Query to run.`;
  }
  showPage("sql");
}

// 3. SQL Query Editor
function setQuery(sql) {
  if ($("sqlInput")) {
    $("sqlInput").value = sql;
    $("sqlInput").focus();
  }
}

function clearSQL() {
  if ($("sqlInput")) {
    $("sqlInput").value = "";
    $("sqlInput").focus();
  }
  if ($("queryResults")) $("queryResults").innerHTML = `<p class="placeholder-text">Enter a SELECT statement and click Execute Query.</p>`;
  if ($("queryMessage")) {
    $("queryMessage").className = "status-box";
    $("queryMessage").textContent = "Editor cleared. Enter a SELECT query.";
  }
  if ($("queryStatusBadge")) $("queryStatusBadge").textContent = "Awaiting query";
  if ($("queryResultsCountBadge")) $("queryResultsCountBadge").innerHTML = "";
  if ($("queryTimingCaption")) $("queryTimingCaption").textContent = "";
}

async function runSQL() {
  const sql = ($("sqlInput") ? $("sqlInput").value : "").trim();
  if (!sql) {
    if ($("queryMessage")) {
      $("queryMessage").className = "status-box error";
      $("queryMessage").textContent = "Please enter a SQL query.";
    }
    return;
  }

  if ($("queryMessage")) {
    $("queryMessage").className = "status-box";
    $("queryMessage").textContent = "Executing query against PostgreSQL...";
  }
  if ($("queryStatusBadge")) $("queryStatusBadge").textContent = "Executing...";

  try {
    const data = await api("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql })
    });

    const countText = `${data.count} row(s) returned`;
    const limitNotice = data.limited ? " (limited to 200 rows)" : "";
    const timeNotice = data.time_ms ? ` in ${data.time_ms} ms` : "";

    if ($("queryMessage")) {
      $("queryMessage").className = "status-box success";
      $("queryMessage").textContent = `Query executed successfully: ${countText}${limitNotice}${timeNotice}`;
    }

    if ($("queryStatusBadge")) {
      $("queryStatusBadge").textContent = `${data.count} rows (${data.time_ms} ms)`;
    }

    if ($("queryTimingCaption")) {
      $("queryTimingCaption").textContent = `Execution time: ${data.time_ms} ms`;
    }

    if ($("queryResultsCountBadge")) {
      $("queryResultsCountBadge").innerHTML = `<span class="badge badge-success">${data.count} ROWS</span>`;
    }

    if ($("queryResults")) {
      $("queryResults").innerHTML = renderTable(data.columns, data.rows);
    }
  } catch (err) {
    if ($("queryMessage")) {
      $("queryMessage").className = "status-box error";
      $("queryMessage").textContent = `SQL Error: ${err.message}`;
    }
    if ($("queryStatusBadge")) $("queryStatusBadge").textContent = "Error";
    if ($("queryResults")) $("queryResults").innerHTML = "";
    if ($("queryResultsCountBadge")) $("queryResultsCountBadge").innerHTML = `<span class="badge badge-danger">FAILED</span>`;
  }
}

// 4. Schema Comparison Loader
async function loadSchema() {
  try {
    const data = await api("/api/schema");

    // Version 1 Columns
    if ($("v1Columns")) {
      $("v1Columns").innerHTML = `
        <div class="schema-list">
          ${Object.entries(data.students_v1).map(([name, type]) => `
            <div class="schema-item">
              <span class="schema-name">${safe(name)}</span>
              <span class="schema-type">${safe(type)}</span>
              <span class="badge badge-gray">Baseline V1</span>
            </div>
          `).join("")}
        </div>
      `;
    }

    // Version 2 Columns
    if ($("v2Columns")) {
      $("v2Columns").innerHTML = `
        <div class="schema-list">
          ${data.students_current.map(c => {
            const isAdded = c.status.includes("Added");
            return `
              <div class="schema-item ${isAdded ? 'added' : ''}">
                <span class="schema-name">${safe(c.name)}</span>
                <span class="schema-type">${safe(c.type)}</span>
                <span class="badge ${isAdded ? 'badge-blue' : 'badge-gray'}">
                  ${isAdded ? '+ Added in V2' : 'Existing in V1'}
                </span>
              </div>
            `;
          }).join("")}
        </div>
      `;
    }

    // All Database Columns
    if ($("allSchema")) {
      const rows = data.columns.map(c => [
        c.table_name,
        c.column_name,
        c.data_type,
        c.is_nullable === "YES" ? "Nullable" : "NOT NULL",
        c.column_default || "—"
      ]);
      $("allSchema").innerHTML = renderTable(["Table", "Column Name", "Data Type", "Nullability", "Default"], rows, 1);
    }
  } catch (err) {
    console.error("Schema load error:", err);
    if ($("allSchema")) {
      $("allSchema").innerHTML = `<div class="status-box error">${safe(err.message)}</div>`;
    }
  }
}

// 5. Migration History Loader
async function loadMigrations() {
  try {
    const data = await api("/api/migrations");

    // Formal Schema Versions
    if ($("migrationVersions")) {
      if (data.versions && data.versions.length > 0) {
        const rows = data.versions.map(v => [
          `Version ${v.version}`,
          v.description,
          v.applied_at
        ]);
        $("migrationVersions").innerHTML = renderTable(["Schema Version", "Migration Description", "Applied At"], rows, 0);
      } else {
        $("migrationVersions").innerHTML = `<p class="placeholder-text">No migration records found.</p>`;
      }
    }

    // Granular Change Log
    if ($("migrationChanges")) {
      if (data.changes && data.changes.length > 0) {
        const rows = data.changes.map(c => [
          c.change_id,
          `v${c.version}`,
          c.table_name,
          `<span class="badge badge-gray">${safe(c.change_type)}</span>`,
          c.change_description,
          c.changed_at
        ]);
        const ths = ["ID", "Version", "Table", "Operation", "Description", "Timestamp"].map(h => `<th>${h}</th>`).join("");
        const trs = rows.map(r => `
          <tr>
            <td class="code-col">${r[0]}</td>
            <td><strong>${r[1]}</strong></td>
            <td class="code-col">${r[2]}</td>
            <td>${r[3]}</td>
            <td>${r[4]}</td>
            <td style="font-family:monospace;font-size:11px;color:#64748b;">${r[5]}</td>
          </tr>
        `).join("");
        $("migrationChanges").innerHTML = `
          <div class="table-wrap">
            <table>
              <thead><tr>${ths}</tr></thead>
              <tbody>${trs}</tbody>
            </table>
          </div>
        `;
      } else {
        $("migrationChanges").innerHTML = `<p class="placeholder-text">No schema change log records found.</p>`;
      }
    }
  } catch (err) {
    console.error("Migration load error:", err);
    if ($("migrationVersions")) {
      $("migrationVersions").innerHTML = `<div class="status-box error">${safe(err.message)}</div>`;
    }
  }
}

// 6. Integrity Constraints Loader
async function loadConstraints() {
  try {
    const data = await api("/api/constraints");
    if ($("constraintList")) {
      if (data && data.length > 0) {
        const ths = ["Table", "Constraint Name", "Type", "Column", "Rule & Purpose"].map(h => `<th>${h}</th>`).join("");
        const trs = data.map(c => {
          let badgeClass = "badge-blue";
          if (c.constraint_type === "PRIMARY KEY") badgeClass = "badge-blue";
          if (c.constraint_type === "FOREIGN KEY") badgeClass = "badge-gray";
          if (c.constraint_type === "UNIQUE") badgeClass = "badge-warning";
          if (c.constraint_type === "CHECK") badgeClass = "badge-success";

          return `
            <tr>
              <td class="code-col"><strong>${safe(c.table_name)}</strong></td>
              <td class="code-col">${safe(c.constraint_name)}</td>
              <td><span class="badge ${badgeClass}">${safe(c.constraint_type)}</span></td>
              <td class="code-col">${safe(c.column_name || "—")}</td>
              <td><span style="font-size:12px;color:#475569;">${safe(c.explanation)}</span></td>
            </tr>
          `;
        }).join("");

        $("constraintList").innerHTML = `
          <div class="table-wrap">
            <table>
              <thead><tr>${ths}</tr></thead>
              <tbody>${trs}</tbody>
            </table>
          </div>
        `;
      } else {
        $("constraintList").innerHTML = `<p class="placeholder-text">No constraints found.</p>`;
      }
    }
  } catch (err) {
    console.error("Constraints load error:", err);
    if ($("constraintList")) {
      $("constraintList").innerHTML = `<div class="status-box error">${safe(err.message)}</div>`;
    }
  }
}

// -------------------------------------------------------------
// Data Management (CRUD) Implementation
// -------------------------------------------------------------

let currentCrudTable = "students";
let currentCrudData = null;
let editingRecordKey = null;
let deletingRecordKey = null;

function switchCrudTable(tableName) {
  if (!tableName) return;
  currentCrudTable = tableName;

  // Update tab styles
  document.querySelectorAll(".crud-tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.id === `tab-${tableName}`);
  });

  const searchBox = $("crudSearchInput");
  if (searchBox) searchBox.value = "";

  loadCrudData();
}

async function loadCrudData() {
  const tableWrap = $("crudTableWrap");
  if (tableWrap) {
    tableWrap.innerHTML = `<span class="loading-text">Fetching records for '${safe(currentCrudTable)}' from PostgreSQL...</span>`;
  }
  if ($("crudActiveTableTitle")) {
    $("crudActiveTableTitle").textContent = `Table: ${currentCrudTable}`;
  }

  try {
    const data = await api(`/api/crud/${currentCrudTable}`);
    currentCrudData = data;

    if ($("crudActiveTableMeta")) {
      $("crudActiveTableMeta").textContent = `${data.total_count} record(s) in PostgreSQL capstone_db`;
    }

    if ($(`crudCount-${currentCrudTable}`)) {
      $(`crudCount-${currentCrudTable}`).textContent = data.total_count;
    }

    renderCrudTable(data.rows);
    loadAllCrudCounts();
  } catch (err) {
    console.error("Error loading CRUD data:", err);
    if (tableWrap) {
      tableWrap.innerHTML = `<div class="status-box error">Failed to load data: ${safe(err.message)}</div>`;
    }
  }
}

async function loadAllCrudCounts() {
  try {
    const dash = await api("/api/dashboard");
    if ($("crudCount-students")) $("crudCount-students").textContent = dash.students ?? 0;
    if ($("crudCount-departments")) $("crudCount-departments").textContent = dash.departments ?? 0;
    if ($("crudCount-courses")) $("crudCount-courses").textContent = dash.courses ?? 0;
    if ($("crudCount-enrollments")) $("crudCount-enrollments").textContent = dash.enrollments ?? 0;
  } catch (err) {
    console.warn("Could not load counts:", err);
  }
}

function renderCrudTable(rows) {
  const tableWrap = $("crudTableWrap");
  if (!tableWrap || !currentCrudData) return;

  if (!rows || rows.length === 0) {
    tableWrap.innerHTML = `
      <div style="padding: 24px; text-align: center; color: #64748b;">
        <p style="margin-bottom: 10px; font-size: 13px;">No records found in table <strong>${safe(currentCrudTable)}</strong>.</p>
        <button type="button" class="btn btn-primary btn-sm" onclick="openAddModal()">+ Add New Record</button>
      </div>
    `;
    return;
  }

  const columns = currentCrudData.columns.map(c => c.column_name);
  const pks = currentCrudData.primary_keys || [];

  const ths = columns.map(c => {
    const isPk = pks.includes(c);
    return `<th>${safe(c)}${isPk ? ' <span class="badge badge-blue" style="font-size:9px;padding:1px 4px;">PK</span>' : ''}</th>`;
  }).join("") + `<th style="text-align: right; width: 140px;">Actions</th>`;

  const trs = rows.map((row, idx) => {
    const tds = columns.map(c => {
      let val = row[c];
      const isPk = pks.includes(c);
      let content = safe(val);
      if (isPk) {
        content = `<span class="crud-id-badge">${content}</span>`;
      }
      return `<td>${content}</td>`;
    }).join("");

    const actions = `
      <td style="text-align: right; white-space: nowrap;">
        <div class="action-btn-group">
          <button type="button" class="btn btn-secondary btn-sm" onclick="openEditModal(${idx})" title="Edit this record">
            Edit
          </button>
          <button type="button" class="btn btn-danger btn-sm" onclick="openDeleteModal(${idx})" title="Delete this record">
            Delete
          </button>
        </div>
      </td>
    `;
    return `<tr>${tds}${actions}</tr>`;
  }).join("");

  tableWrap.innerHTML = `
    <table>
      <thead><tr>${ths}</tr></thead>
      <tbody>${trs}</tbody>
    </table>
  `;
}

function filterCrudRecords() {
  if (!currentCrudData || !currentCrudData.rows) return;
  const q = ($("crudSearchInput") ? $("crudSearchInput").value : "").trim().toLowerCase();
  if (!q) {
    renderCrudTable(currentCrudData.rows);
    return;
  }

  const filtered = currentCrudData.rows.filter(row => {
    return Object.values(row).some(v => String(v ?? "").toLowerCase().includes(q));
  });
  renderCrudTable(filtered);
}

function showCrudAlert(type, message) {
  const alert = $("crudAlert");
  if (!alert) return;
  alert.className = `status-box ${type}`;
  alert.textContent = message;
  alert.classList.remove("hidden");
  window.scrollTo({ top: alert.offsetTop - 80, behavior: "smooth" });

  if (type === "success") {
    setTimeout(() => {
      if (alert.textContent === message) {
        alert.classList.add("hidden");
      }
    }, 6000);
  }
}

function openAddModal() {
  if (!currentCrudData) return;
  editingRecordKey = null;
  const modal = $("crudRecordModal");
  const title = $("crudModalTitle");
  const submitBtn = $("crudModalSubmitBtn");
  const formFields = $("crudModalFormFields");
  const alertBox = $("modalAlert");

  if (title) title.textContent = `Add Record — ${currentCrudTable}`;
  if (submitBtn) submitBtn.textContent = "Save Record";
  if (alertBox) alertBox.classList.add("hidden");

  formFields.innerHTML = generateFormFields(currentCrudTable, null, false);
  if (modal) modal.classList.remove("hidden");
}

function openEditModal(rowIndex) {
  if (!currentCrudData || !currentCrudData.rows || !currentCrudData.rows[rowIndex]) return;
  const row = currentCrudData.rows[rowIndex];
  const pks = currentCrudData.primary_keys || [];

  editingRecordKey = {};
  pks.forEach(pk => {
    editingRecordKey[pk] = row[pk];
  });

  const modal = $("crudRecordModal");
  const title = $("crudModalTitle");
  const submitBtn = $("crudModalSubmitBtn");
  const formFields = $("crudModalFormFields");
  const alertBox = $("modalAlert");

  const pkSummary = pks.map(k => `${k}=${row[k]}`).join(", ");
  if (title) title.textContent = `Edit Record — ${currentCrudTable} (${pkSummary})`;
  if (submitBtn) submitBtn.textContent = "Save Changes";
  if (alertBox) alertBox.classList.add("hidden");

  formFields.innerHTML = generateFormFields(currentCrudTable, row, true);
  if (modal) modal.classList.remove("hidden");
}

function closeCrudModal() {
  const modal = $("crudRecordModal");
  if (modal) modal.classList.add("hidden");
  editingRecordKey = null;
}

function generateFormFields(tableName, row = null, isEdit = false) {
  const ref = (currentCrudData && currentCrudData.reference_data) || { departments: [], students: [], courses: [] };

  if (tableName === "students") {
    const studentId = row ? row.student_id : "";
    const fullName = row ? (row.full_name || "") : "";
    const age = row && row.age !== null && row.age !== undefined ? row.age : "";
    const deptId = row ? row.department_id : "";
    const email = row ? (row.email || "") : "";
    const phone = row ? (row.phone || "") : "";

    const deptOptions = (ref.departments || []).map(d => {
      const selected = deptId == d.department_id ? "selected" : "";
      return `<option value="${d.department_id}" ${selected}>${d.department_id} - ${safe(d.department_name)}</option>`;
    }).join("");

    return `
      <div class="form-group">
        <label class="form-label" for="inp_student_id">Student ID <span class="required-star">*</span></label>
        <input type="number" id="inp_student_id" name="student_id" class="form-input" value="${safe(studentId)}" required ${isEdit ? "readonly disabled" : "placeholder='e.g. 104'"}>
        <div class="form-hint">${isEdit ? "Primary key (cannot be modified)" : "Unique integer student identifier (PRIMARY KEY)"}</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_full_name">Full Name <span class="required-star">*</span></label>
        <input type="text" id="inp_full_name" name="full_name" class="form-input" value="${safe(fullName)}" required placeholder="e.g. Ananya Desai">
        <div class="form-hint">Student legal full name (NOT NULL)</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_age">Age</label>
        <input type="number" id="inp_age" name="age" class="form-input" value="${safe(age)}" min="16" max="100" placeholder="e.g. 21">
        <div class="form-hint">CHECK constraint: Value must be between 16 and 100 years</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_department_id">Department (Foreign Key)</label>
        <select id="inp_department_id" name="department_id" class="form-select">
          <option value="">-- No Department (NULL) --</option>
          ${deptOptions}
        </select>
        <div class="form-hint">References <code>departments.department_id</code> (Foreign Key)</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_email">Email Address <span class="required-star">*</span></label>
        <input type="email" id="inp_email" name="email" class="form-input" value="${safe(email)}" required placeholder="e.g. ananya@college.edu">
        <div class="form-hint">UNIQUE and CHECK: Must be unique and contain '@'</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_phone">Phone Number <span class="required-star">*</span></label>
        <input type="text" id="inp_phone" name="phone" class="form-input" value="${safe(phone)}" required placeholder="e.g. +919876543210">
        <div class="form-hint">UNIQUE and NOT NULL: Unique contact number</div>
      </div>
    `;
  } else if (tableName === "departments") {
    const deptId = row ? row.department_id : "";
    const deptName = row ? (row.department_name || "") : "";

    return `
      <div class="form-group">
        <label class="form-label" for="inp_department_id">Department ID <span class="required-star">*</span></label>
        <input type="number" id="inp_department_id" name="department_id" class="form-input" value="${safe(deptId)}" required ${isEdit ? "readonly disabled" : "placeholder='e.g. 3'"}>
        <div class="form-hint">${isEdit ? "Primary key (cannot be modified)" : "Unique integer department identifier (PRIMARY KEY)"}</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_department_name">Department Name <span class="required-star">*</span></label>
        <input type="text" id="inp_department_name" name="department_name" class="form-input" value="${safe(deptName)}" required placeholder="e.g. Mechanical Engineering">
        <div class="form-hint">UNIQUE and NOT NULL: Department title</div>
      </div>
    `;
  } else if (tableName === "courses") {
    const courseId = row ? row.course_id : "";
    const courseName = row ? (row.course_name || "") : "";

    return `
      <div class="form-group">
        <label class="form-label" for="inp_course_id">Course ID <span class="required-star">*</span></label>
        <input type="number" id="inp_course_id" name="course_id" class="form-input" value="${safe(courseId)}" required ${isEdit ? "readonly disabled" : "placeholder='e.g. 204'"}>
        <div class="form-hint">${isEdit ? "Primary key (cannot be modified)" : "Unique integer course identifier (PRIMARY KEY)"}</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_course_name">Course Name <span class="required-star">*</span></label>
        <input type="text" id="inp_course_name" name="course_name" class="form-input" value="${safe(courseName)}" required placeholder="e.g. Cloud Computing">
        <div class="form-hint">UNIQUE and NOT NULL: Course offering title</div>
      </div>
    `;
  } else if (tableName === "enrollments") {
    const studentId = row ? row.student_id : "";
    const courseId = row ? row.course_id : "";
    const enrolledOn = row ? (row.enrolled_on || "") : new Date().toISOString().split("T")[0];

    const studentOptions = (ref.students || []).map(s => {
      const selected = studentId == s.student_id ? "selected" : "";
      return `<option value="${s.student_id}" ${selected}>${s.student_id} - ${safe(s.full_name)} (${safe(s.email)})</option>`;
    }).join("");

    const courseOptions = (ref.courses || []).map(c => {
      const selected = courseId == c.course_id ? "selected" : "";
      return `<option value="${c.course_id}" ${selected}>${c.course_id} - ${safe(c.course_name)}</option>`;
    }).join("");

    return `
      <div class="form-group">
        <label class="form-label" for="inp_student_id">Student (Foreign Key) <span class="required-star">*</span></label>
        <select id="inp_student_id" name="student_id" class="form-select" required ${isEdit ? "disabled" : ""}>
          <option value="">-- Select Student --</option>
          ${studentOptions}
        </select>
        <div class="form-hint">References <code>students.student_id</code> (Composite PK)</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_course_id">Course (Foreign Key) <span class="required-star">*</span></label>
        <select id="inp_course_id" name="course_id" class="form-select" required ${isEdit ? "disabled" : ""}>
          <option value="">-- Select Course --</option>
          ${courseOptions}
        </select>
        <div class="form-hint">References <code>courses.course_id</code> (Composite PK)</div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inp_enrolled_on">Enrolled Date</label>
        <input type="date" id="inp_enrolled_on" name="enrolled_on" class="form-input" value="${safe(enrolledOn)}">
        <div class="form-hint">Defaults to today's date (CURRENT_DATE)</div>
      </div>
    `;
  }
  return "";
}

async function handleCrudFormSubmit(event) {
  event.preventDefault();
  const alertBox = $("modalAlert");
  if (alertBox) alertBox.classList.add("hidden");

  const form = $("crudRecordForm");
  const formData = new FormData(form);
  const payload = {};

  formData.forEach((value, key) => {
    payload[key] = value.trim();
  });

  // Client-side quick constraint validations
  if (currentCrudTable === "students") {
    if (payload.age !== "" && payload.age !== undefined) {
      const ageNum = parseInt(payload.age, 10);
      if (isNaN(ageNum) || ageNum < 16 || ageNum > 100) {
        if (alertBox) {
          alertBox.className = "status-box error";
          alertBox.textContent = "Constraint Error: Age must be between 16 and 100 years (students_age_check).";
          alertBox.classList.remove("hidden");
        }
        return;
      }
    }
    if (payload.email && !payload.email.includes("@")) {
      if (alertBox) {
        alertBox.className = "status-box error";
        alertBox.textContent = "Constraint Error: Email address must contain an '@' sign (chk_students_email).";
        alertBox.classList.remove("hidden");
      }
      return;
    }
  }

  const submitBtn = $("crudModalSubmitBtn");
  const originalBtnText = submitBtn ? submitBtn.textContent : "Save";
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Saving to PostgreSQL...";
  }

  try {
    let res;
    if (editingRecordKey) {
      res = await api(`/api/crud/${currentCrudTable}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys: editingRecordKey, data: payload })
      });
    } else {
      res = await api(`/api/crud/${currentCrudTable}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
    }

    closeCrudModal();
    showCrudAlert("success", res.message || "Record successfully updated in PostgreSQL capstone_db.");
    await loadCrudData();
    loadDashboard();
  } catch (err) {
    console.error("CRUD Save Error:", err);
    if (alertBox) {
      alertBox.className = "status-box error";
      alertBox.textContent = err.message || "Failed to save record.";
      alertBox.classList.remove("hidden");
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalBtnText;
    }
  }
}

function openDeleteModal(rowIndex) {
  if (!currentCrudData || !currentCrudData.rows || !currentCrudData.rows[rowIndex]) return;
  const row = currentCrudData.rows[rowIndex];
  const pks = currentCrudData.primary_keys || [];

  deletingRecordKey = {};
  pks.forEach(pk => {
    deletingRecordKey[pk] = row[pk];
  });

  const modal = $("crudDeleteModal");
  const detailsBox = $("deleteTargetDetails");
  const alertBox = $("deleteModalAlert");

  if (alertBox) alertBox.classList.add("hidden");

  if (detailsBox) {
    const formatted = Object.entries(row).map(([k, v]) => `<strong>${safe(k)}:</strong> ${safe(v)}`).join("<br>");
    detailsBox.innerHTML = `Table: <strong>${safe(currentCrudTable)}</strong><br>${formatted}`;
  }

  if (modal) modal.classList.remove("hidden");
}

function closeDeleteModal() {
  const modal = $("crudDeleteModal");
  if (modal) modal.classList.add("hidden");
  deletingRecordKey = null;
}

async function confirmDeleteRecord() {
  if (!deletingRecordKey) return;
  const alertBox = $("deleteModalAlert");
  const confirmBtn = $("confirmDeleteBtn");

  if (alertBox) alertBox.classList.add("hidden");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Deleting from PostgreSQL...";
  }

  try {
    const res = await api(`/api/crud/${currentCrudTable}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: deletingRecordKey })
    });

    closeDeleteModal();
    showCrudAlert("success", res.message || `Record removed from '${currentCrudTable}' in PostgreSQL capstone_db.`);
    await loadCrudData();
    loadDashboard();
  } catch (err) {
    console.error("Delete Error:", err);
    if (alertBox) {
      alertBox.className = "status-box error";
      alertBox.textContent = err.message || "Failed to delete record.";
      alertBox.classList.remove("hidden");
    }
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "Delete Record";
    }
  }
}

function handleModalOverlayClick(event, modalId) {
  if (event.target && event.target.id === modalId) {
    if (modalId === "crudRecordModal") closeCrudModal();
    if (modalId === "crudDeleteModal") closeDeleteModal();
  }
}

// Global Event Delegation & Shortcuts
document.addEventListener("click", (e) => {
  const navBtn = e.target.closest(".nav-link");
  if (navBtn && navBtn.dataset.page) {
    e.preventDefault();
    showPage(navBtn.dataset.page);
    return;
  }

  const presetBtn = e.target.closest(".btn-preset");
  if (presetBtn && presetBtn.dataset.sql) {
    e.preventDefault();
    setQuery(presetBtn.dataset.sql);
    return;
  }
});

// Attach keyboard shortcuts
document.addEventListener("DOMContentLoaded", () => {
  const sqlArea = $("sqlInput");
  if (sqlArea) {
    sqlArea.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runSQL();
      }
    });
  }
  loadDashboard();
});

// Explicitly bind all functions to window for global access
window.showPage = showPage;
window.loadDashboard = loadDashboard;
window.loadTables = loadTables;
window.loadTable = loadTable;
window.querySelectedTable = querySelectedTable;
window.setQuery = setQuery;
window.runSQL = runSQL;
window.clearSQL = clearSQL;
window.loadSchema = loadSchema;
window.loadMigrations = loadMigrations;
window.loadConstraints = loadConstraints;
window.switchCrudTable = switchCrudTable;
window.loadCrudData = loadCrudData;
window.filterCrudRecords = filterCrudRecords;
window.openAddModal = openAddModal;
window.openEditModal = openEditModal;
window.closeCrudModal = closeCrudModal;
window.handleCrudFormSubmit = handleCrudFormSubmit;
window.openDeleteModal = openDeleteModal;
window.closeDeleteModal = closeDeleteModal;
window.confirmDeleteRecord = confirmDeleteRecord;
window.handleModalOverlayClick = handleModalOverlayClick;

// Initial execution
loadDashboard();

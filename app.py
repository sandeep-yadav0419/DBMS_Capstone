from flask import Flask, render_template, jsonify, request
import psycopg
from psycopg.rows import dict_row
from dotenv import load_dotenv
import os
import re
import time

load_dotenv()
app = Flask(__name__)

DB_CONFIG = {
    "host": os.getenv("DB_HOST", "localhost"),
    "port": os.getenv("DB_PORT", "5432"),
    "dbname": os.getenv("DB_NAME", "capstone_db"),
    "user": os.getenv("DB_USER", "sandeep"),
    "password": os.getenv("DB_PASSWORD", "")
}

def get_db():
    return psycopg.connect(**DB_CONFIG, row_factory=dict_row)

@app.route("/")
def home():
    return render_template("index.html")

@app.route("/api/dashboard")
def dashboard():
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                counts = {}
                for table in ["students", "courses", "departments", "enrollments"]:
                    cur.execute(f'SELECT COUNT(*) AS total FROM public."{table}"')
                    counts[table] = cur.fetchone()["total"]

                cur.execute("""
                    SELECT COUNT(*) AS total
                    FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                """)
                counts["tables"] = cur.fetchone()["total"]

                # PostgreSQL engine version
                cur.execute("SELECT version()")
                v = cur.fetchone()["version"]
                counts["pg_version"] = v.split(" on ")[0] if " on " in v else v
                counts["database_name"] = DB_CONFIG["dbname"]

                # Current migration version
                cur.execute("SELECT COALESCE(MAX(version), 1) AS max_v FROM schema_migrations")
                counts["current_version"] = cur.fetchone()["max_v"]

        return jsonify({"status": "Connected", **counts})
    except Exception as e:
        return jsonify({"status": "Error", "message": str(e)}), 500

@app.route("/api/tables")
def tables():
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT table_name
                    FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                    ORDER BY table_name
                """)
                names = [r["table_name"] for r in cur.fetchall()]
        return jsonify(names)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/table/<table_name>")
def table_details(table_name):
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", table_name):
        return jsonify({"error": "Invalid table name"}), 400
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT column_name, data_type, is_nullable, column_default
                    FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = %s
                    ORDER BY ordinal_position
                """, (table_name,))
                columns = cur.fetchall()

                if not columns:
                    return jsonify({"error": "Table not found"}), 404

                # Fetch table constraints
                cur.execute("""
                    SELECT 
                        tc.constraint_name,
                        tc.constraint_type,
                        COALESCE(kcu.column_name, '') AS column_name,
                        ccu.table_name AS foreign_table,
                        ccu.column_name AS foreign_column,
                        cc.check_clause
                    FROM information_schema.table_constraints tc
                    LEFT JOIN information_schema.key_column_usage kcu
                        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                    LEFT JOIN information_schema.constraint_column_usage ccu
                        ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema AND tc.constraint_type = 'FOREIGN KEY'
                    LEFT JOIN information_schema.check_constraints cc
                        ON cc.constraint_name = tc.constraint_name AND cc.constraint_schema = tc.table_schema
                    WHERE tc.table_schema = 'public' AND tc.table_name = %s
                    ORDER BY tc.constraint_type, tc.constraint_name
                """, (table_name,))
                raw_constraints = cur.fetchall()

                # Deduplicate constraints
                seen = set()
                constraints = []
                for c in raw_constraints:
                    ckey = (c["constraint_name"], c["constraint_type"])
                    if ckey not in seen:
                        seen.add(ckey)
                        constraints.append(c)

                # Fetch row count
                cur.execute(f'SELECT COUNT(*) AS total FROM public."{table_name}"')
                total_rows = cur.fetchone()["total"]

                # Fetch up to 100 rows
                cur.execute(f'SELECT * FROM public."{table_name}" LIMIT 100')
                rows = cur.fetchall()

                # Format values safely for JSON serialization
                formatted_rows = []
                for row in rows:
                    row_dict = {}
                    for k, val in row.items():
                        if hasattr(val, "isoformat"):
                            row_dict[k] = val.isoformat()
                        else:
                            row_dict[k] = val
                    formatted_rows.append(row_dict)

        return jsonify({
            "table": table_name,
            "columns": columns,
            "constraints": constraints,
            "total_rows": total_rows,
            "rows": formatted_rows
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/query", methods=["POST"])
def run_query():
    sql = (request.json or {}).get("sql", "").strip()

    # Only read-only SELECT statements allowed
    if not sql or not re.match(r"(?is)^\s*SELECT\b", sql):
        return jsonify({"error": "Only SELECT queries are allowed for security."}), 400
    if ";" in sql.rstrip(";"):
        return jsonify({"error": "Please execute one query statement at a time."}), 400
    if "--" in sql or "/*" in sql or "*/" in sql:
        return jsonify({"error": "SQL comments are not permitted in queries."}), 400

    start_time = time.time()
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute(sql)
                if cur.description is None:
                    return jsonify({"error": "Query executed but did not return rows."}), 400
                columns = [d.name for d in cur.description]
                rows = cur.fetchmany(200)

        elapsed_ms = round((time.time() - start_time) * 1000, 2)

        return jsonify({
            "columns": columns,
            "rows": [[str(row.get(c)) if row.get(c) is not None else "NULL"
                      for c in columns] for row in rows],
            "count": len(rows),
            "limited": len(rows) == 200,
            "time_ms": elapsed_ms
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 400

@app.route("/api/schema")
def schema():
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT table_name, column_name, data_type,
                           is_nullable, column_default
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                    ORDER BY table_name, ordinal_position
                """)
                current = cur.fetchall()

        original = {
            "student_id": "integer",
            "full_name": "character varying",
            "age": "integer",
            "department_id": "integer"
        }
        student_columns = [
            {"name": c["column_name"], "type": c["data_type"],
             "status": "Existing in V1" if c["column_name"] in original
             else "Added in V2"}
            for c in current if c["table_name"] == "students"
        ]
        return jsonify({"columns": current, "students_v1": original,
                        "students_current": student_columns})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/migrations")
def migrations():
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                # Correct column: applied_at instead of installed_on
                cur.execute("""
                    SELECT version, description, applied_at
                    FROM schema_migrations
                    ORDER BY version
                """)
                raw_versions = cur.fetchall()
                versions = []
                for v in raw_versions:
                    versions.append({
                        "version": v["version"],
                        "description": v["description"],
                        "applied_at": v["applied_at"].strftime("%Y-%m-%d %H:%M:%S") if v.get("applied_at") else "Initial"
                    })

                cur.execute("""
                    SELECT change_id, version, table_name, change_type, change_description, changed_at
                    FROM schema_change_log
                    ORDER BY change_id
                """)
                raw_changes = cur.fetchall()
                changes = []
                for c in raw_changes:
                    changes.append({
                        "change_id": c["change_id"],
                        "version": c["version"],
                        "table_name": c["table_name"],
                        "change_type": c["change_type"],
                        "change_description": c["change_description"],
                        "changed_at": c["changed_at"].strftime("%Y-%m-%d %H:%M:%S") if c.get("changed_at") else "—"
                    })

        return jsonify({"versions": versions, "changes": changes})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/constraints")
def constraints():
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT 
                        tc.table_name, 
                        tc.constraint_name, 
                        tc.constraint_type,
                        COALESCE(kcu.column_name, '') AS column_name,
                        ccu.table_name AS foreign_table,
                        ccu.column_name AS foreign_column,
                        cc.check_clause
                    FROM information_schema.table_constraints tc
                    LEFT JOIN information_schema.key_column_usage kcu
                        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                    LEFT JOIN information_schema.constraint_column_usage ccu
                        ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema AND tc.constraint_type = 'FOREIGN KEY'
                    LEFT JOIN information_schema.check_constraints cc
                        ON cc.constraint_name = tc.constraint_name AND cc.constraint_schema = tc.table_schema
                    WHERE tc.table_schema = 'public'
                    ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name
                """)
                raw = cur.fetchall()

                seen = set()
                results = []
                for r in raw:
                    ckey = (r["table_name"], r["constraint_name"], r["constraint_type"])
                    if ckey in seen:
                        continue
                    seen.add(ckey)

                    ctype = r["constraint_type"]
                    tname = r["table_name"]
                    cname = r["column_name"]
                    clause = r["check_clause"]

                    if ctype == "PRIMARY KEY":
                        explanation = f"Guarantees that each row in '{tname}' has a unique non-null identifier ({cname})."
                    elif ctype == "FOREIGN KEY":
                        explanation = f"Enforces referential integrity: '{tname}.{cname}' must reference a valid key in '{r['foreign_table']}.{r['foreign_column']}'."
                    elif ctype == "UNIQUE":
                        explanation = f"Prevents duplicate values across rows in '{tname}.{cname}' to maintain uniqueness."
                    elif ctype == "CHECK":
                        if "not_null" in r["constraint_name"].lower():
                            explanation = f"Enforces that field '{cname or 'value'}' cannot contain NULL in table '{tname}'."
                        elif "chk_students_email" in r["constraint_name"].lower():
                            explanation = "Validates format: Email address must contain an '@' sign."
                        elif "students_age_check" in r["constraint_name"].lower():
                            explanation = "Validates range: Student age must be between 16 and 100 years."
                        else:
                            explanation = f"Condition must evaluate to TRUE: {clause}"
                    else:
                        explanation = f"Enforces integrity constraints on '{tname}'."

                    results.append({
                        "table_name": tname,
                        "constraint_name": r["constraint_name"],
                        "constraint_type": ctype,
                        "column_name": cname,
                        "foreign_table": r["foreign_table"],
                        "foreign_column": r["foreign_column"],
                        "check_clause": clause,
                        "explanation": explanation
                    })

        return jsonify(results)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# -------------------------------------------------------------
# Data Management (CRUD) Routes & Helpers
# -------------------------------------------------------------

CRUD_CONFIGS = {
    "students": {
        "pks": ["student_id"],
        "columns": ["student_id", "full_name", "age", "department_id", "email", "phone"],
        "sort": "student_id"
    },
    "departments": {
        "pks": ["department_id"],
        "columns": ["department_id", "department_name"],
        "sort": "department_id"
    },
    "courses": {
        "pks": ["course_id"],
        "columns": ["course_id", "course_name"],
        "sort": "course_id"
    },
    "enrollments": {
        "pks": ["student_id", "course_id"],
        "columns": ["student_id", "course_id", "enrolled_on"],
        "sort": "student_id, course_id"
    }
}

def format_db_error(e):
    if not hasattr(e, "diag") or e.diag is None:
        return str(e)
    cname = e.diag.constraint_name or ""
    primary = e.diag.message_primary or str(e)
    detail = e.diag.message_detail or ""

    # Check for foreign key delete/update referential block
    if e.sqlstate == "23503":
        if "still referenced" in detail.lower() or "update or delete" in primary.lower():
            return f"Referential Integrity Violation: Cannot delete or alter this record because it is referenced in another table ({detail or primary})."
        elif cname == "students_department_id_fkey":
            return "Foreign Key Violation: The selected Department does not exist in the departments table."
        elif cname == "enrollments_student_id_fkey":
            return "Foreign Key Violation: The selected Student does not exist in the students table."
        elif cname == "enrollments_course_id_fkey":
            return "Foreign Key Violation: The selected Course does not exist in the courses table."
        return f"Referential Integrity Violation: {primary} ({detail})".strip()

    friendly_map = {
        "chk_students_email": "Invalid Email Format: Email address must contain an '@' sign.",
        "students_age_check": "Invalid Age Constraint: Student age must be between 16 and 100 years.",
        "uq_students_email": f"Unique Violation: Email address is already registered. ({detail})",
        "uq_students_phone": f"Unique Violation: Phone number is already registered. ({detail})",
        "students_pkey": f"Duplicate Primary Key: Student ID already exists. ({detail})",
        "departments_pkey": f"Duplicate Primary Key: Department ID already exists. ({detail})",
        "courses_pkey": f"Duplicate Primary Key: Course ID already exists. ({detail})",
        "departments_department_name_key": f"Unique Violation: Department name already exists. ({detail})",
        "courses_course_name_key": f"Unique Violation: Course name already exists. ({detail})",
        "enrollments_pkey": f"Duplicate Primary Key: This student is already enrolled in this course. ({detail})",
    }

    if cname in friendly_map:
        return friendly_map[cname]

    if e.sqlstate == "23505":
        return f"Unique Constraint Violation: Duplicate record detected. {detail}"
    elif e.sqlstate == "23502":
        col = e.diag.column_name or "required column"
        return f"Not-Null Constraint Violation: Column '{col}' cannot be null or empty."
    elif e.sqlstate == "23514":
        return f"Check Constraint Violation: {primary} {detail}"

    return f"{primary} {detail}".strip()

def get_crud_reference_data(cur):
    cur.execute("SELECT department_id, department_name FROM public.departments ORDER BY department_id")
    departments = cur.fetchall()
    cur.execute("SELECT student_id, full_name, email FROM public.students ORDER BY student_id")
    students = cur.fetchall()
    cur.execute("SELECT course_id, course_name FROM public.courses ORDER BY course_id")
    courses = cur.fetchall()
    return {
        "departments": departments,
        "students": students,
        "courses": courses
    }

@app.route("/api/crud/<table_name>", methods=["GET"])
def crud_get_records(table_name):
    if table_name not in CRUD_CONFIGS:
        return jsonify({"error": f"Table '{table_name}' is not supported for data management."}), 400
    cfg = CRUD_CONFIGS[table_name]
    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                # Column specifications
                cur.execute("""
                    SELECT column_name, data_type, is_nullable, column_default
                    FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = %s
                    ORDER BY ordinal_position
                """, (table_name,))
                columns = cur.fetchall()

                # Stored records
                cur.execute(f'SELECT * FROM public."{table_name}" ORDER BY {cfg["sort"]}')
                raw_rows = cur.fetchall()

                formatted_rows = []
                for r in raw_rows:
                    row_dict = {}
                    for k, val in r.items():
                        if hasattr(val, "isoformat"):
                            row_dict[k] = val.isoformat()
                        else:
                            row_dict[k] = val
                    formatted_rows.append(row_dict)

                ref_data = get_crud_reference_data(cur)

        return jsonify({
            "table": table_name,
            "primary_keys": cfg["pks"],
            "columns": columns,
            "rows": formatted_rows,
            "total_count": len(formatted_rows),
            "reference_data": ref_data
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/crud/<table_name>", methods=["POST"])
def crud_add_record(table_name):
    if table_name not in CRUD_CONFIGS:
        return jsonify({"error": f"Table '{table_name}' is not supported for data management."}), 400
    cfg = CRUD_CONFIGS[table_name]
    payload = request.json or {}

    insert_cols = []
    insert_vals = []

    for col in cfg["columns"]:
        if col in payload:
            val = payload[col]
            if val == "" or val is None:
                val = None
            elif col in ("student_id", "age", "department_id", "course_id"):
                try:
                    val = int(val)
                except ValueError:
                    return jsonify({"error": f"Field '{col}' must be a valid integer."}), 400
            elif isinstance(val, str):
                val = val.strip()

            if val is None and col == "enrolled_on":
                continue

            insert_cols.append(col)
            insert_vals.append(val)

    if not insert_cols:
        return jsonify({"error": "No valid record fields provided for insertion."}), 400

    col_names_sql = ", ".join([f'"{c}"' for c in insert_cols])
    placeholders = ", ".join(["%s"] * len(insert_cols))
    sql = f'INSERT INTO public."{table_name}" ({col_names_sql}) VALUES ({placeholders}) RETURNING *;'

    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, insert_vals)
                new_row = cur.fetchone()
                conn.commit()

                formatted_row = {}
                for k, v in new_row.items():
                    formatted_row[k] = v.isoformat() if hasattr(v, "isoformat") else v

        return jsonify({
            "success": True,
            "message": f"Successfully inserted new record into '{table_name}'.",
            "record": formatted_row
        }), 201
    except psycopg.Error as e:
        return jsonify({"error": format_db_error(e)}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/crud/<table_name>", methods=["PUT"])
def crud_edit_record(table_name):
    if table_name not in CRUD_CONFIGS:
        return jsonify({"error": f"Table '{table_name}' is not supported for data management."}), 400
    cfg = CRUD_CONFIGS[table_name]
    body = request.json or {}
    keys = body.get("keys", {})
    data = body.get("data", {})

    if not keys:
        return jsonify({"error": "Missing primary key identifier for update."}), 400

    for pk in cfg["pks"]:
        if pk not in keys or keys[pk] is None or keys[pk] == "":
            return jsonify({"error": f"Primary key field '{pk}' is required."}), 400

    set_cols = []
    set_vals = []

    for col in cfg["columns"]:
        if col in cfg["pks"]:
            continue
        if col in data:
            val = data[col]
            if val == "" or val is None:
                val = None
            elif col in ("age", "department_id"):
                try:
                    val = int(val)
                except ValueError:
                    return jsonify({"error": f"Field '{col}' must be a valid integer."}), 400
            elif isinstance(val, str):
                val = val.strip()

            set_cols.append(col)
            set_vals.append(val)

    if not set_cols:
        return jsonify({"error": "No modifiable fields provided for update."}), 400

    set_sql = ", ".join([f'"{c}" = %s' for c in set_cols])
    where_sql = " AND ".join([f'"{pk}" = %s' for pk in cfg["pks"]])
    where_vals = []
    for pk in cfg["pks"]:
        pk_val = keys[pk]
        if pk in ("student_id", "department_id", "course_id"):
            pk_val = int(pk_val)
        where_vals.append(pk_val)

    sql = f'UPDATE public."{table_name}" SET {set_sql} WHERE {where_sql} RETURNING *;'

    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, set_vals + where_vals)
                updated_row = cur.fetchone()
                if not updated_row:
                    return jsonify({"error": "Record not found to update."}), 404
                conn.commit()

                formatted_row = {}
                for k, v in updated_row.items():
                    formatted_row[k] = v.isoformat() if hasattr(v, "isoformat") else v

        return jsonify({
            "success": True,
            "message": f"Successfully updated record in '{table_name}'.",
            "record": formatted_row
        })
    except psycopg.Error as e:
        return jsonify({"error": format_db_error(e)}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/crud/<table_name>", methods=["DELETE"])
def crud_delete_record(table_name):
    if table_name not in CRUD_CONFIGS:
        return jsonify({"error": f"Table '{table_name}' is not supported for data management."}), 400
    cfg = CRUD_CONFIGS[table_name]
    body = request.json or {}
    keys = body.get("keys", {})

    if not keys:
        return jsonify({"error": "Missing primary key identifier for deletion."}), 400

    for pk in cfg["pks"]:
        if pk not in keys or keys[pk] is None or keys[pk] == "":
            return jsonify({"error": f"Primary key field '{pk}' is required."}), 400

    where_sql = " AND ".join([f'"{pk}" = %s' for pk in cfg["pks"]])
    where_vals = []
    for pk in cfg["pks"]:
        pk_val = keys[pk]
        if pk in ("student_id", "department_id", "course_id"):
            pk_val = int(pk_val)
        where_vals.append(pk_val)

    sql = f'DELETE FROM public."{table_name}" WHERE {where_sql} RETURNING *;'

    try:
        with get_db() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, where_vals)
                deleted_row = cur.fetchone()
                if not deleted_row:
                    return jsonify({"error": "Record not found to delete."}), 404
                conn.commit()

        return jsonify({
            "success": True,
            "message": f"Successfully deleted record from '{table_name}' in PostgreSQL."
        })
    except psycopg.Error as e:
        return jsonify({"error": format_db_error(e)}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)

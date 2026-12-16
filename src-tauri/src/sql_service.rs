// File: src-tauri/src/sql_service.rs
//
// Multi-database SQL backend supporting SQLite, PostgreSQL, MySQL, and MSSQL/Azure SQL.
// - Safe ConnectOptions (no raw URL string interpolation)
// - Server-side password resolution via sql_vault
// - Real test_database_connection, list_databases, get_database_schema,
//   execute_sql_query (with read-only & row cap), export_sql_data,
//   inspect_import_file, import_sql_data, and nl_to_sql.

use crate::sql_vault;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Column, Row, TypeInfo, ValueRef};
use std::collections::HashMap;
use std::fs;
use std::str::FromStr;
use std::time::{Duration, Instant};
use tiberius::{AuthMethod, Client, Config, QueryItem};
use tokio::net::TcpStream;
use tokio_util::compat::TokioAsyncWriteCompatExt;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MssqlConnectionParams {
    pub connection_id: Option<String>,
    pub server: String,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub authentication: String,
    pub trust_server_certificate: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SchemaConnectionParams {
    pub connection_id: Option<String>,
    pub server_type: String,
    pub server: String,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub authentication: Option<String>,
    pub trust_server_certificate: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MssqlTestResponse {
    pub success: bool,
    pub message: String,
    pub server_version: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SchemaColumn {
    pub name: String,
    pub data_type: String,
    pub is_nullable: bool,
    #[serde(default)]
    pub is_primary_key: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SchemaTable {
    pub name: String,
    pub schema: String,
    pub columns: Vec<SchemaColumn>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaResponse {
    pub tables: Vec<SchemaTable>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryExecutionResult {
    pub columns: Vec<String>,
    pub rows: Vec<JsonMap<String, JsonValue>>,
    pub duration_ms: u64,
    pub rows_affected: u64,
    pub truncated: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub rows_exported: usize,
    pub output_path: String,
    pub duration_ms: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFilePreview {
    pub headers: Vec<String>,
    pub sample_rows: Vec<JsonMap<String, JsonValue>>,
    pub estimated_rows: usize,
    pub file_size_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub rows_imported: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NlToSqlRequest {
    pub text: String,
    pub dialect: String,
    pub tables_in_scope: Vec<String>,
    pub available_tables: Vec<String>,
    pub available_columns: Vec<String>,
    pub base_url: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinBlock {
    pub id: String,
    pub r#type: String,
    pub table: String,
    pub on: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhereBlock {
    pub id: String,
    pub field: String,
    pub operator: String,
    pub value: String,
    pub logic: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderBlock {
    pub id: String,
    pub field: String,
    pub direction: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceMapItem {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryBlocks {
    pub distinct: bool,
    pub select: Vec<String>,
    pub from: String,
    pub joins: Vec<JoinBlock>,
    pub r#where: Vec<WhereBlock>,
    pub group_by: Vec<String>,
    pub having: String,
    pub order_by: Vec<OrderBlock>,
    pub limit: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NlToSqlResponse {
    pub confidence: f32,
    pub trace: Vec<String>,
    pub warnings: Vec<String>,
    pub source_map: Vec<SourceMapItem>,
    pub blocks: QueryBlocks,
}

fn resolve_password(connection_id: &Option<String>, inline_password: &Option<String>) -> String {
    if let Some(pw) = inline_password {
        if !pw.is_empty() {
            return pw.clone();
        }
    }
    if let Some(id) = connection_id {
        if let Some(pw) = sql_vault::get_password(id) {
            return pw;
        }
    }
    String::new()
}

fn is_mutating_sql(sql: &str) -> bool {
    let trimmed = sql
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with("--"))
        .collect::<Vec<_>>()
        .join(" ");
    let first = trimmed
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_uppercase();
    matches!(
        first.as_str(),
        "INSERT"
            | "UPDATE"
            | "DELETE"
            | "DROP"
            | "ALTER"
            | "TRUNCATE"
            | "CREATE"
            | "REPLACE"
            | "MERGE"
            | "GRANT"
            | "REVOKE"
    )
}

fn build_mysql_options(params: &SchemaConnectionParams) -> MySqlConnectOptions {
    let password = resolve_password(&params.connection_id, &params.password);
    let mut opts = MySqlConnectOptions::new()
        .host(if params.server.trim().is_empty() {
            "127.0.0.1"
        } else {
            params.server.trim()
        })
        .port(params.port.unwrap_or(3306))
        .username(params.username.as_deref().unwrap_or("root"))
        .password(&password);
    if let Some(db) = params.database.as_deref().filter(|d| !d.trim().is_empty()) {
        opts = opts.database(db);
    }
    opts
}

fn build_pg_options(params: &SchemaConnectionParams) -> PgConnectOptions {
    let password = resolve_password(&params.connection_id, &params.password);
    let mut opts = PgConnectOptions::new()
        .host(if params.server.trim().is_empty() {
            "127.0.0.1"
        } else {
            params.server.trim()
        })
        .port(params.port.unwrap_or(5432))
        .username(params.username.as_deref().unwrap_or("postgres"))
        .password(&password);
    if let Some(db) = params.database.as_deref().filter(|d| !d.trim().is_empty()) {
        opts = opts.database(db);
    } else {
        opts = opts.database("postgres");
    }
    opts
}

fn build_sqlite_options(params: &SchemaConnectionParams) -> Result<SqliteConnectOptions, String> {
    let db_path = params
        .database
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            let s = params.server.trim();
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        })
        .ok_or_else(|| "SQLite database file path is required".to_string())?;

    if db_path == ":memory:" {
        return SqliteConnectOptions::from_str("sqlite::memory:")
            .map_err(|e| format!("Invalid SQLite path: {}", e));
    }

    Ok(SqliteConnectOptions::new()
        .filename(db_path)
        .create_if_missing(false))
}

async fn connect_mssql(
    params: &MssqlConnectionParams,
) -> Result<Client<tokio_util::compat::Compat<TcpStream>>, String> {
    let mut config = Config::new();
    config.host(&params.server);
    config.port(params.port.unwrap_or(1433));

    if let Some(db) = params.database.as_deref().filter(|d| !d.trim().is_empty()) {
        config.database(db);
    }

    let password = resolve_password(&params.connection_id, &params.password);

    if params.authentication == "sql-server" {
        match (&params.username, !password.is_empty()) {
            (Some(u), true) => {
                config.authentication(AuthMethod::sql_server(u, &password));
            }
            _ => {
                return Err(
                    "Username and password required for SQL Server authentication".to_string(),
                )
            }
        }
    } else if params.authentication == "windows" {
        #[cfg(windows)]
        {
            config.authentication(AuthMethod::Integrated);
        }
        #[cfg(not(windows))]
        {
            return Err(
                "Windows Integrated Authentication is only supported on Windows. Please use SQL Server Authentication."
                    .to_string(),
            );
        }
    } else {
        return Err(format!(
            "Authentication method '{}' is not supported yet.",
            params.authentication
        ));
    }

    if params.trust_server_certificate.unwrap_or(true) {
        config.trust_cert();
    }

    let tcp = tokio::time::timeout(
        Duration::from_secs(10),
        TcpStream::connect(config.get_addr()),
    )
    .await
    .map_err(|_| "Connection timed out after 10s".to_string())?
    .map_err(|e| format!("Failed to connect to TCP socket: {}", e))?;
    tcp.set_nodelay(true)
        .map_err(|e| format!("Failed to set nodelay: {}", e))?;

    Client::connect(config, tcp.compat_write())
        .await
        .map_err(|e| format!("Failed to connect to SQL Server: {}", e))
}

#[tauri::command]
pub async fn test_mssql_connection(
    params: MssqlConnectionParams,
) -> Result<MssqlTestResponse, String> {
    match connect_mssql(&params).await {
        Ok(mut client) => match client.simple_query("SELECT @@VERSION").await {
            Ok(mut stream) => {
                let mut version = String::new();
                while let Some(item) = stream.next().await {
                    if let Ok(QueryItem::Row(row)) = item {
                        if let Some(v) = row.get::<&str, _>(0) {
                            version = v.to_string();
                        }
                    }
                }
                Ok(MssqlTestResponse {
                    success: true,
                    message: "Successfully connected to SQL Server!".to_string(),
                    server_version: if version.is_empty() {
                        None
                    } else {
                        Some(version)
                    },
                })
            }
            Err(e) => Ok(MssqlTestResponse {
                success: false,
                message: format!("Connected, but test query failed: {}", e),
                server_version: None,
            }),
        },
        Err(e) => Ok(MssqlTestResponse {
            success: false,
            message: e,
            server_version: None,
        }),
    }
}

#[tauri::command]
pub async fn test_database_connection(
    params: SchemaConnectionParams,
) -> Result<MssqlTestResponse, String> {
    match params.server_type.as_str() {
        "mssql" | "azure-sql" => {
            let mssql = MssqlConnectionParams {
                connection_id: params.connection_id,
                server: params.server,
                port: params.port,
                database: params.database,
                username: params.username,
                password: params.password,
                authentication: params
                    .authentication
                    .unwrap_or_else(|| "sql-server".to_string()),
                trust_server_certificate: params.trust_server_certificate,
            };
            test_mssql_connection(mssql).await
        }
        "mysql" => {
            let opts = build_mysql_options(&params);
            match MySqlPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(8))
                .connect_with(opts)
                .await
            {
                Ok(pool) => {
                    let ver: String = sqlx::query_scalar("SELECT VERSION()")
                        .fetch_one(&pool)
                        .await
                        .unwrap_or_else(|_| "MySQL".to_string());
                    Ok(MssqlTestResponse {
                        success: true,
                        message: "Successfully connected to MySQL!".to_string(),
                        server_version: Some(ver),
                    })
                }
                Err(e) => Ok(MssqlTestResponse {
                    success: false,
                    message: format!("MySQL connection failed: {}", e),
                    server_version: None,
                }),
            }
        }
        "postgresql" => {
            let opts = build_pg_options(&params);
            match PgPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(8))
                .connect_with(opts)
                .await
            {
                Ok(pool) => {
                    let ver: String = sqlx::query_scalar("SELECT version()")
                        .fetch_one(&pool)
                        .await
                        .unwrap_or_else(|_| "PostgreSQL".to_string());
                    Ok(MssqlTestResponse {
                        success: true,
                        message: "Successfully connected to PostgreSQL!".to_string(),
                        server_version: Some(ver),
                    })
                }
                Err(e) => Ok(MssqlTestResponse {
                    success: false,
                    message: format!("PostgreSQL connection failed: {}", e),
                    server_version: None,
                }),
            }
        }
        "sqlite" => {
            let opts = match build_sqlite_options(&params) {
                Ok(o) => o,
                Err(e) => {
                    return Ok(MssqlTestResponse {
                        success: false,
                        message: e,
                        server_version: None,
                    })
                }
            };
            match SqlitePoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(5))
                .connect_with(opts)
                .await
            {
                Ok(pool) => {
                    let ver: String = sqlx::query_scalar("SELECT sqlite_version()")
                        .fetch_one(&pool)
                        .await
                        .unwrap_or_else(|_| "SQLite".to_string());
                    Ok(MssqlTestResponse {
                        success: true,
                        message: "Successfully connected to SQLite!".to_string(),
                        server_version: Some(format!("SQLite {}", ver)),
                    })
                }
                Err(e) => Ok(MssqlTestResponse {
                    success: false,
                    message: format!("SQLite connection failed: {}", e),
                    server_version: None,
                }),
            }
        }
        other => Ok(MssqlTestResponse {
            success: false,
            message: format!("Unsupported database type: {}", other),
            server_version: None,
        }),
    }
}

#[tauri::command]
pub async fn list_databases(params: SchemaConnectionParams) -> Result<Vec<String>, String> {
    match params.server_type.as_str() {
        "sqlite" => {
            let name = params
                .database
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(&params.server);
            Ok(vec![name.to_string()])
        }
        "postgresql" => {
            let opts = build_pg_options(&params);
            let pool = PgPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(8))
                .connect_with(opts)
                .await
                .map_err(|e| format!("Failed to connect to PostgreSQL: {}", e))?;
            let rows: Vec<String> = sqlx::query_scalar(
                "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname",
            )
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("Failed to list PostgreSQL databases: {}", e))?;
            Ok(rows)
        }
        "mysql" => {
            let opts = build_mysql_options(&params);
            let pool = MySqlPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(8))
                .connect_with(opts)
                .await
                .map_err(|e| format!("Failed to connect to MySQL: {}", e))?;
            let rows = sqlx::query("SHOW DATABASES")
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("Failed to list MySQL databases: {}", e))?;
            Ok(rows
                .into_iter()
                .filter_map(|r| r.try_get::<String, _>(0).ok())
                .collect())
        }
        "mssql" | "azure-sql" => {
            let mssql = MssqlConnectionParams {
                connection_id: params.connection_id,
                server: params.server,
                port: params.port,
                database: params.database,
                username: params.username,
                password: params.password,
                authentication: params
                    .authentication
                    .unwrap_or_else(|| "sql-server".to_string()),
                trust_server_certificate: params.trust_server_certificate,
            };
            let mut client = connect_mssql(&mssql).await?;
            let mut stream = client
                .simple_query("SELECT name FROM sys.databases ORDER BY name")
                .await
                .map_err(|e| format!("Failed to list MSSQL databases: {}", e))?;
            let mut dbs = Vec::new();
            while let Some(item) = stream.next().await {
                if let Ok(QueryItem::Row(row)) = item {
                    if let Some(name) = row.get::<&str, _>(0) {
                        dbs.push(name.to_string());
                    }
                }
            }
            Ok(dbs)
        }
        other => Err(format!("Unsupported database type: {}", other)),
    }
}

#[tauri::command]
pub async fn get_mssql_schema(params: MssqlConnectionParams) -> Result<SchemaResponse, String> {
    let mut client = connect_mssql(&params).await?;

    let query = r#"
        SELECT
            c.TABLE_SCHEMA,
            c.TABLE_NAME,
            c.COLUMN_NAME,
            c.DATA_TYPE,
            c.IS_NULLABLE
        FROM INFORMATION_SCHEMA.COLUMNS c
        INNER JOIN INFORMATION_SCHEMA.TABLES t
            ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
        WHERE t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')
        ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
    "#;

    let mut stream = client
        .simple_query(query)
        .await
        .map_err(|e| format!("Schema query failed: {}", e))?;

    let mut tables_map: HashMap<(String, String), Vec<SchemaColumn>> = HashMap::new();

    while let Some(item) = stream.next().await {
        if let Ok(QueryItem::Row(row)) = item {
            let schema = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
            let table = row.get::<&str, _>(1).unwrap_or("").to_string();
            let column = row.get::<&str, _>(2).unwrap_or("").to_string();
            let data_type = row.get::<&str, _>(3).unwrap_or("unknown").to_string();
            let is_nullable = row.get::<&str, _>(4).unwrap_or("YES") == "YES";

            if table.is_empty() || column.is_empty() {
                continue;
            }
            tables_map
                .entry((schema, table))
                .or_default()
                .push(SchemaColumn {
                    name: column,
                    data_type,
                    is_nullable,
                    is_primary_key: false,
                });
        }
    }

    let mut tables: Vec<SchemaTable> = tables_map
        .into_iter()
        .map(|((schema, name), columns)| SchemaTable {
            name,
            schema,
            columns,
        })
        .collect();
    tables.sort_by(|a, b| a.schema.cmp(&b.schema).then(a.name.cmp(&b.name)));

    Ok(SchemaResponse { tables })
}

async fn get_mysql_schema(params: SchemaConnectionParams) -> Result<SchemaResponse, String> {
    let db = params.database.clone().unwrap_or_default();
    if db.trim().is_empty() {
        return Err("Select a MySQL database to inspect its schema".to_string());
    }
    let opts = build_mysql_options(&params);
    let pool = MySqlPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(8))
        .connect_with(opts)
        .await
        .map_err(|e| format!("Failed to connect to MySQL: {}", e))?;

    let rows = sqlx::query(
        r#"
        SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = ?
        ORDER BY TABLE_NAME, ORDINAL_POSITION
        "#,
    )
    .bind(&db)
    .fetch_all(&pool)
    .await
    .map_err(|e| format!("MySQL schema query failed: {}", e))?;

    let mut tables_map: HashMap<(String, String), Vec<SchemaColumn>> = HashMap::new();
    for row in rows {
        let schema: String = row.try_get(0).unwrap_or_else(|_| db.clone());
        let table: String = row.try_get(1).unwrap_or_default();
        let column: String = row.try_get(2).unwrap_or_default();
        let data_type: String = row.try_get(3).unwrap_or_else(|_| "unknown".to_string());
        let is_nullable: String = row.try_get(4).unwrap_or_else(|_| "YES".to_string());
        let column_key: String = row.try_get(5).unwrap_or_default();

        if table.is_empty() || column.is_empty() {
            continue;
        }
        tables_map
            .entry((schema, table))
            .or_default()
            .push(SchemaColumn {
                name: column,
                data_type,
                is_nullable: is_nullable == "YES",
                is_primary_key: column_key == "PRI",
            });
    }

    let mut tables: Vec<SchemaTable> = tables_map
        .into_iter()
        .map(|((schema, name), columns)| SchemaTable {
            name,
            schema,
            columns,
        })
        .collect();
    tables.sort_by(|a, b| a.schema.cmp(&b.schema).then(a.name.cmp(&b.name)));
    Ok(SchemaResponse { tables })
}

async fn get_postgres_schema(params: SchemaConnectionParams) -> Result<SchemaResponse, String> {
    let opts = build_pg_options(&params);
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(8))
        .connect_with(opts)
        .await
        .map_err(|e| format!("Failed to connect to PostgreSQL: {}", e))?;

    let rows = sqlx::query(
        r#"
        SELECT table_schema, table_name, column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY table_schema, table_name, ordinal_position
        "#,
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| format!("PostgreSQL schema query failed: {}", e))?;

    let mut tables_map: HashMap<(String, String), Vec<SchemaColumn>> = HashMap::new();
    for row in rows {
        let schema: String = row.try_get(0).unwrap_or_else(|_| "public".to_string());
        let table: String = row.try_get(1).unwrap_or_default();
        let column: String = row.try_get(2).unwrap_or_default();
        let data_type: String = row.try_get(3).unwrap_or_else(|_| "unknown".to_string());
        let is_nullable: String = row.try_get(4).unwrap_or_else(|_| "YES".to_string());

        if table.is_empty() || column.is_empty() {
            continue;
        }
        tables_map
            .entry((schema, table))
            .or_default()
            .push(SchemaColumn {
                name: column,
                data_type,
                is_nullable: is_nullable == "YES",
                is_primary_key: false,
            });
    }

    let mut tables: Vec<SchemaTable> = tables_map
        .into_iter()
        .map(|((schema, name), columns)| SchemaTable {
            name,
            schema,
            columns,
        })
        .collect();
    tables.sort_by(|a, b| a.schema.cmp(&b.schema).then(a.name.cmp(&b.name)));
    Ok(SchemaResponse { tables })
}

async fn get_sqlite_schema(params: SchemaConnectionParams) -> Result<SchemaResponse, String> {
    let opts = build_sqlite_options(&params)?;
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(opts)
        .await
        .map_err(|e| format!("Failed to connect to SQLite: {}", e))?;

    let table_rows = sqlx::query(
        "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| format!("SQLite schema query failed: {}", e))?;

    let mut tables = Vec::new();
    for row in table_rows {
        let table_name: String = row.try_get(0).unwrap_or_default();
        if table_name.is_empty() {
            continue;
        }
        // Safe identifier quoting for SQLite PRAGMA
        let escaped = table_name.replace('"', "\"\"");
        let pragma = format!("PRAGMA table_info(\"{}\")", escaped);
        let col_rows = sqlx::query(&pragma)
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("SQLite PRAGMA table_info failed: {}", e))?;

        let mut columns = Vec::new();
        for col in col_rows {
            let name: String = col.try_get(1).unwrap_or_default();
            let data_type: String = col.try_get(2).unwrap_or_else(|_| "TEXT".to_string());
            let not_null: i64 = col.try_get(3).unwrap_or(0);
            let pk: i64 = col.try_get(5).unwrap_or(0);
            if !name.is_empty() {
                columns.push(SchemaColumn {
                    name,
                    data_type,
                    is_nullable: not_null == 0,
                    is_primary_key: pk > 0,
                });
            }
        }
        tables.push(SchemaTable {
            name: table_name,
            schema: "main".to_string(),
            columns,
        });
    }

    Ok(SchemaResponse { tables })
}

#[tauri::command]
pub async fn get_database_schema(params: SchemaConnectionParams) -> Result<SchemaResponse, String> {
    match params.server_type.as_str() {
        "mssql" | "azure-sql" => {
            let mssql = MssqlConnectionParams {
                connection_id: params.connection_id,
                server: params.server,
                port: params.port,
                database: params.database,
                username: params.username,
                password: params.password,
                authentication: params
                    .authentication
                    .unwrap_or_else(|| "sql-server".to_string()),
                trust_server_certificate: params.trust_server_certificate,
            };
            get_mssql_schema(mssql).await
        }
        "mysql" => get_mysql_schema(params).await,
        "postgresql" => get_postgres_schema(params).await,
        "sqlite" => get_sqlite_schema(params).await,
        other => Err(format!("Unsupported database type: {}", other)),
    }
}

fn sqlite_cell_to_json(row: &sqlx::sqlite::SqliteRow, idx: usize) -> JsonValue {
    let raw = match row.try_get_raw(idx) {
        Ok(r) => r,
        Err(_) => return JsonValue::Null,
    };
    if raw.is_null() {
        return JsonValue::Null;
    }
    let type_name = raw.type_info().name().to_uppercase();
    if type_name.contains("INT") {
        if let Ok(v) = row.try_get::<i64, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if type_name.contains("REAL") || type_name.contains("FLOAT") || type_name.contains("DOUBLE") {
        if let Ok(v) = row.try_get::<f64, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if type_name.contains("BOOL") {
        if let Ok(v) = row.try_get::<bool, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if let Ok(v) = row.try_get::<String, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<i64, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<f64, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(bytes) = row.try_get::<Vec<u8>, _>(idx) {
        return JsonValue::from(format!("<BLOB {} bytes>", bytes.len()));
    }
    JsonValue::Null
}

fn pg_cell_to_json(row: &sqlx::postgres::PgRow, idx: usize) -> JsonValue {
    let raw = match row.try_get_raw(idx) {
        Ok(r) => r,
        Err(_) => return JsonValue::Null,
    };
    if raw.is_null() {
        return JsonValue::Null;
    }
    let type_name = raw.type_info().name().to_uppercase();
    match type_name.as_str() {
        "BOOL" => row
            .try_get::<bool, _>(idx)
            .map(JsonValue::from)
            .unwrap_or(JsonValue::Null),
        "INT2" => row
            .try_get::<i16, _>(idx)
            .map(JsonValue::from)
            .unwrap_or(JsonValue::Null),
        "INT4" => row
            .try_get::<i32, _>(idx)
            .map(JsonValue::from)
            .unwrap_or(JsonValue::Null),
        "INT8" => row
            .try_get::<i64, _>(idx)
            .map(JsonValue::from)
            .unwrap_or(JsonValue::Null),
        "FLOAT4" => row
            .try_get::<f32, _>(idx)
            .map(|v| JsonValue::from(v as f64))
            .unwrap_or(JsonValue::Null),
        "FLOAT8" => row
            .try_get::<f64, _>(idx)
            .map(JsonValue::from)
            .unwrap_or(JsonValue::Null),
        "JSON" | "JSONB" => row
            .try_get::<JsonValue, _>(idx)
            .unwrap_or(JsonValue::Null),
        _ => row
            .try_get::<String, _>(idx)
            .map(JsonValue::from)
            .or_else(|_| {
                row.try_get::<Vec<u8>, _>(idx)
                    .map(|b| JsonValue::from(format!("<BYTEA {} bytes>", b.len())))
            })
            .unwrap_or(JsonValue::Null),
    }
}

fn mysql_cell_to_json(row: &sqlx::mysql::MySqlRow, idx: usize) -> JsonValue {
    let raw = match row.try_get_raw(idx) {
        Ok(r) => r,
        Err(_) => return JsonValue::Null,
    };
    if raw.is_null() {
        return JsonValue::Null;
    }
    let type_name = raw.type_info().name().to_uppercase();
    if type_name.contains("BOOL") {
        if let Ok(v) = row.try_get::<bool, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if type_name.contains("INT") {
        if let Ok(v) = row.try_get::<i64, _>(idx) {
            return JsonValue::from(v);
        }
        if let Ok(v) = row.try_get::<u64, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if type_name.contains("FLOAT") || type_name.contains("DOUBLE") {
        if let Ok(v) = row.try_get::<f64, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if let Ok(v) = row.try_get::<String, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(bytes) = row.try_get::<Vec<u8>, _>(idx) {
        return JsonValue::from(String::from_utf8_lossy(&bytes).to_string());
    }
    JsonValue::Null
}

#[tauri::command]
pub async fn execute_sql_query(
    params: SchemaConnectionParams,
    sql: String,
    max_rows: Option<usize>,
    read_only: Option<bool>,
) -> Result<QueryExecutionResult, String> {
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err("SQL query is empty".to_string());
    }
    if read_only.unwrap_or(false) && is_mutating_sql(trimmed) {
        return Err(
            "Read-Only mode is enabled. Disable Read-Only mode to run mutating statements."
                .to_string(),
        );
    }

    let limit = max_rows.unwrap_or(1000).clamp(1, 50_000);
    let started = Instant::now();

    match params.server_type.as_str() {
        "sqlite" => {
            let opts = build_sqlite_options(&params)?;
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(opts)
                .await
                .map_err(|e| format!("SQLite connection failed: {}", e))?;

            if is_mutating_sql(trimmed) {
                let res = sqlx::query(trimmed)
                    .execute(&pool)
                    .await
                    .map_err(|e| format!("SQLite query error: {}", e))?;
                return Ok(QueryExecutionResult {
                    columns: vec![],
                    rows: vec![],
                    duration_ms: started.elapsed().as_millis() as u64,
                    rows_affected: res.rows_affected(),
                    truncated: false,
                });
            }

            let raw_rows = sqlx::query(trimmed)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("SQLite query error: {}", e))?;
            let truncated = raw_rows.len() > limit;
            let columns: Vec<String> = raw_rows
                .first()
                .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                .unwrap_or_default();
            let mut rows = Vec::with_capacity(raw_rows.len().min(limit));
            for r in raw_rows.into_iter().take(limit) {
                let mut obj = JsonMap::new();
                for (i, col) in columns.iter().enumerate() {
                    obj.insert(col.clone(), sqlite_cell_to_json(&r, i));
                }
                rows.push(obj);
            }
            Ok(QueryExecutionResult {
                columns,
                rows,
                duration_ms: started.elapsed().as_millis() as u64,
                rows_affected: 0,
                truncated,
            })
        }
        "postgresql" => {
            let opts = build_pg_options(&params);
            let pool = PgPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(10))
                .connect_with(opts)
                .await
                .map_err(|e| format!("PostgreSQL connection failed: {}", e))?;

            if is_mutating_sql(trimmed) {
                let res = sqlx::query(trimmed)
                    .execute(&pool)
                    .await
                    .map_err(|e| format!("PostgreSQL query error: {}", e))?;
                return Ok(QueryExecutionResult {
                    columns: vec![],
                    rows: vec![],
                    duration_ms: started.elapsed().as_millis() as u64,
                    rows_affected: res.rows_affected(),
                    truncated: false,
                });
            }

            let raw_rows = sqlx::query(trimmed)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("PostgreSQL query error: {}", e))?;
            let truncated = raw_rows.len() > limit;
            let columns: Vec<String> = raw_rows
                .first()
                .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                .unwrap_or_default();
            let mut rows = Vec::with_capacity(raw_rows.len().min(limit));
            for r in raw_rows.into_iter().take(limit) {
                let mut obj = JsonMap::new();
                for (i, col) in columns.iter().enumerate() {
                    obj.insert(col.clone(), pg_cell_to_json(&r, i));
                }
                rows.push(obj);
            }
            Ok(QueryExecutionResult {
                columns,
                rows,
                duration_ms: started.elapsed().as_millis() as u64,
                rows_affected: 0,
                truncated,
            })
        }
        "mysql" => {
            let opts = build_mysql_options(&params);
            let pool = MySqlPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(10))
                .connect_with(opts)
                .await
                .map_err(|e| format!("MySQL connection failed: {}", e))?;

            if is_mutating_sql(trimmed) {
                let res = sqlx::query(trimmed)
                    .execute(&pool)
                    .await
                    .map_err(|e| format!("MySQL query error: {}", e))?;
                return Ok(QueryExecutionResult {
                    columns: vec![],
                    rows: vec![],
                    duration_ms: started.elapsed().as_millis() as u64,
                    rows_affected: res.rows_affected(),
                    truncated: false,
                });
            }

            let raw_rows = sqlx::query(trimmed)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("MySQL query error: {}", e))?;
            let truncated = raw_rows.len() > limit;
            let columns: Vec<String> = raw_rows
                .first()
                .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                .unwrap_or_default();
            let mut rows = Vec::with_capacity(raw_rows.len().min(limit));
            for r in raw_rows.into_iter().take(limit) {
                let mut obj = JsonMap::new();
                for (i, col) in columns.iter().enumerate() {
                    obj.insert(col.clone(), mysql_cell_to_json(&r, i));
                }
                rows.push(obj);
            }
            Ok(QueryExecutionResult {
                columns,
                rows,
                duration_ms: started.elapsed().as_millis() as u64,
                rows_affected: 0,
                truncated,
            })
        }
        "mssql" | "azure-sql" => {
            let mssql = MssqlConnectionParams {
                connection_id: params.connection_id,
                server: params.server,
                port: params.port,
                database: params.database,
                username: params.username,
                password: params.password,
                authentication: params
                    .authentication
                    .unwrap_or_else(|| "sql-server".to_string()),
                trust_server_certificate: params.trust_server_certificate,
            };
            let mut client = connect_mssql(&mssql).await?;
            let mut stream = client
                .simple_query(trimmed)
                .await
                .map_err(|e| format!("MSSQL query error: {}", e))?;

            let mut columns: Vec<String> = Vec::new();
            let mut rows: Vec<JsonMap<String, JsonValue>> = Vec::new();
            let mut truncated = false;

            while let Some(item) = stream.next().await {
                if let Ok(QueryItem::Row(row)) = item {
                    if columns.is_empty() {
                        columns = row.columns().iter().map(|c| c.name().to_string()).collect();
                    }
                    if rows.len() >= limit {
                        truncated = true;
                        continue;
                    }
                    let mut obj = JsonMap::new();
                    for (i, col) in columns.iter().enumerate() {
                        let val = if let Ok(Some(s)) = row.try_get::<&str, _>(i) {
                            JsonValue::from(s)
                        } else if let Ok(Some(n)) = row.try_get::<i64, _>(i) {
                            JsonValue::from(n)
                        } else if let Ok(Some(n)) = row.try_get::<i32, _>(i) {
                            JsonValue::from(n)
                        } else if let Ok(Some(f)) = row.try_get::<f64, _>(i) {
                            JsonValue::from(f)
                        } else if let Ok(Some(b)) = row.try_get::<bool, _>(i) {
                            JsonValue::from(b)
                        } else {
                            JsonValue::Null
                        };
                        obj.insert(col.clone(), val);
                    }
                    rows.push(obj);
                }
            }

            Ok(QueryExecutionResult {
                columns,
                rows,
                duration_ms: started.elapsed().as_millis() as u64,
                rows_affected: 0,
                truncated,
            })
        }
        other => Err(format!("Unsupported database type: {}", other)),
    }
}

fn json_val_to_csv_string(v: &JsonValue) -> String {
    match v {
        JsonValue::Null => String::new(),
        JsonValue::Bool(b) => b.to_string(),
        JsonValue::Number(n) => n.to_string(),
        JsonValue::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn json_val_to_sql_literal(v: &JsonValue) -> String {
    match v {
        JsonValue::Null => "NULL".to_string(),
        JsonValue::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        JsonValue::Number(n) => n.to_string(),
        JsonValue::String(s) => format!("'{}'", s.replace('\'', "''")),
        other => format!("'{}'", other.to_string().replace('\'', "''")),
    }
}

#[tauri::command]
pub async fn export_sql_data(
    params: SchemaConnectionParams,
    sql: String,
    output_path: String,
    format: String,
    delimiter: Option<String>,
    include_headers: Option<bool>,
    table_name: Option<String>,
) -> Result<ExportResult, String> {
    let started = Instant::now();
    let result = execute_sql_query(params, sql, Some(50_000), Some(true)).await?;
    let rows_exported = result.rows.len();

    match format.to_lowercase().as_str() {
        "csv" => {
            let delim_byte = delimiter
                .as_deref()
                .and_then(|d| {
                    if d == "\\t" || d == "\t" {
                        Some(b'\t')
                    } else {
                        d.as_bytes().first().copied()
                    }
                })
                .unwrap_or(b',');
            let mut wtr = csv::WriterBuilder::new()
                .delimiter(delim_byte)
                .from_path(&output_path)
                .map_err(|e| format!("Failed to create CSV file: {}", e))?;
            if include_headers.unwrap_or(true) && !result.columns.is_empty() {
                wtr.write_record(&result.columns)
                    .map_err(|e| format!("CSV header write failed: {}", e))?;
            }
            for row in &result.rows {
                let record: Vec<String> = result
                    .columns
                    .iter()
                    .map(|c| row.get(c).map(json_val_to_csv_string).unwrap_or_default())
                    .collect();
                wtr.write_record(&record)
                    .map_err(|e| format!("CSV row write failed: {}", e))?;
            }
            wtr.flush()
                .map_err(|e| format!("Failed to flush CSV file: {}", e))?;
        }
        "json" => {
            let json = serde_json::to_string_pretty(&result.rows)
                .map_err(|e| format!("JSON serialization failed: {}", e))?;
            fs::write(&output_path, json)
                .map_err(|e| format!("Failed to write JSON file: {}", e))?;
        }
        "jsonl" => {
            let mut out = String::new();
            for row in &result.rows {
                if let Ok(line) = serde_json::to_string(row) {
                    out.push_str(&line);
                    out.push('\n');
                }
            }
            fs::write(&output_path, out)
                .map_err(|e| format!("Failed to write JSONL file: {}", e))?;
        }
        "sql" => {
            let target = table_name
                .as_deref()
                .filter(|t| !t.trim().is_empty())
                .unwrap_or("exported_data");
            let cols = result.columns.join(", ");
            let mut out = String::new();
            for row in &result.rows {
                let vals: Vec<String> = result
                    .columns
                    .iter()
                    .map(|c| {
                        row.get(c)
                            .map(json_val_to_sql_literal)
                            .unwrap_or_else(|| "NULL".to_string())
                    })
                    .collect();
                out.push_str(&format!(
                    "INSERT INTO {} ({}) VALUES ({});\n",
                    target,
                    cols,
                    vals.join(", ")
                ));
            }
            fs::write(&output_path, out)
                .map_err(|e| format!("Failed to write SQL file: {}", e))?;
        }
        other => return Err(format!("Unsupported export format: {}", other)),
    }

    Ok(ExportResult {
        rows_exported,
        output_path,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn inspect_import_file(
    file_path: String,
    delimiter: Option<String>,
) -> Result<ImportFilePreview, String> {
    tokio::task::spawn_blocking(move || {
        let meta =
            fs::metadata(&file_path).map_err(|e| format!("Failed to read file metadata: {}", e))?;
        let file_size_bytes = meta.len();

        if file_path.to_lowercase().ends_with(".json") {
            let raw = fs::read_to_string(&file_path)
                .map_err(|e| format!("Failed to read JSON file: {}", e))?;
            let parsed: JsonValue = serde_json::from_str(&raw)
                .map_err(|e| format!("Invalid JSON file: {}", e))?;
            let arr = parsed
                .as_array()
                .ok_or_else(|| "JSON import requires a top-level array of objects".to_string())?;
            let mut headers: Vec<String> = Vec::new();
            let mut sample_rows = Vec::new();
            for item in arr.iter().take(25) {
                if let Some(obj) = item.as_object() {
                    if headers.is_empty() {
                        headers = obj.keys().cloned().collect();
                    }
                    sample_rows.push(obj.clone());
                }
            }
            return Ok(ImportFilePreview {
                headers,
                sample_rows,
                estimated_rows: arr.len(),
                file_size_bytes,
            });
        }

        let delim_byte = delimiter
            .as_deref()
            .and_then(|d| {
                if d == "\\t" || d == "\t" {
                    Some(b'\t')
                } else {
                    d.as_bytes().first().copied()
                }
            })
            .unwrap_or(b',');

        let mut rdr = csv::ReaderBuilder::new()
            .delimiter(delim_byte)
            .from_path(&file_path)
            .map_err(|e| format!("Failed to open CSV file: {}", e))?;

        let headers: Vec<String> = rdr
            .headers()
            .map_err(|e| format!("Failed to read CSV headers: {}", e))?
            .iter()
            .map(|h| h.to_string())
            .collect();

        let mut sample_rows = Vec::new();
        let mut total_rows = 0usize;
        for rec in rdr.records() {
            if let Ok(r) = rec {
                total_rows += 1;
                if sample_rows.len() < 25 {
                    let mut obj = JsonMap::new();
                    for (i, h) in headers.iter().enumerate() {
                        obj.insert(h.clone(), JsonValue::from(r.get(i).unwrap_or("")));
                    }
                    sample_rows.push(obj);
                }
            }
        }

        Ok(ImportFilePreview {
            headers,
            sample_rows,
            estimated_rows: total_rows,
            file_size_bytes,
        })
    })
    .await
    .map_err(|e| format!("Inspect task failed: {}", e))?
}

#[tauri::command]
pub async fn import_sql_data(
    params: SchemaConnectionParams,
    file_path: String,
    target_table: String,
    delimiter: Option<String>,
    column_mapping: HashMap<String, String>,
    truncate_first: Option<bool>,
) -> Result<ImportResult, String> {
    let started = Instant::now();
    if target_table.trim().is_empty() {
        return Err("Target table is required".to_string());
    }

    // Load rows from CSV or JSON
    let rows: Vec<JsonMap<String, JsonValue>> = if file_path.to_lowercase().ends_with(".json") {
        let raw = fs::read_to_string(&file_path)
            .map_err(|e| format!("Failed to read JSON file: {}", e))?;
        let parsed: JsonValue =
            serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON: {}", e))?;
        parsed
            .as_array()
            .ok_or_else(|| "JSON import requires an array of objects".to_string())?
            .iter()
            .filter_map(|v| v.as_object().cloned())
            .collect()
    } else {
        let delim_byte = delimiter
            .as_deref()
            .and_then(|d| {
                if d == "\\t" || d == "\t" {
                    Some(b'\t')
                } else {
                    d.as_bytes().first().copied()
                }
            })
            .unwrap_or(b',');
        let mut rdr = csv::ReaderBuilder::new()
            .delimiter(delim_byte)
            .from_path(&file_path)
            .map_err(|e| format!("Failed to open CSV: {}", e))?;
        let headers: Vec<String> = rdr
            .headers()
            .map_err(|e| format!("Failed to read CSV headers: {}", e))?
            .iter()
            .map(|h| h.to_string())
            .collect();
        let mut out = Vec::new();
        for rec in rdr.records().flatten() {
            let mut obj = JsonMap::new();
            for (i, h) in headers.iter().enumerate() {
                obj.insert(h.clone(), JsonValue::from(rec.get(i).unwrap_or("")));
            }
            out.push(obj);
        }
        out
    };

    if rows.is_empty() {
        return Ok(ImportResult {
            rows_imported: 0,
            duration_ms: started.elapsed().as_millis() as u64,
        });
    }

    let mappings: Vec<(String, String)> = if column_mapping.is_empty() {
        rows[0]
            .keys()
            .map(|k| (k.clone(), k.clone()))
            .collect()
    } else {
        column_mapping
            .into_iter()
            .filter(|(_, dst)| !dst.trim().is_empty())
            .collect()
    };

    if mappings.is_empty() {
        return Err("At least one column mapping is required".to_string());
    }

    match params.server_type.as_str() {
        "sqlite" => {
            let opts = build_sqlite_options(&params)?;
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(opts)
                .await
                .map_err(|e| format!("SQLite connection failed: {}", e))?;
            let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
            let safe_table = format!("\"{}\"", target_table.replace('"', "\"\""));
            if truncate_first.unwrap_or(false) {
                sqlx::query(&format!("DELETE FROM {}", safe_table))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("Failed to clear table: {}", e))?;
            }
            let cols_sql = mappings
                .iter()
                .map(|(_, dst)| format!("\"{}\"", dst.replace('"', "\"\"")))
                .collect::<Vec<_>>()
                .join(", ");
            let placeholders = vec!["?"; mappings.len()].join(", ");
            let insert_sql = format!(
                "INSERT INTO {} ({}) VALUES ({})",
                safe_table, cols_sql, placeholders
            );
            for row in &rows {
                let mut q = sqlx::query(&insert_sql);
                for (src, _) in &mappings {
                    let val = row
                        .get(src)
                        .map(json_val_to_csv_string)
                        .unwrap_or_default();
                    q = q.bind(val);
                }
                q.execute(&mut *tx)
                    .await
                    .map_err(|e| format!("SQLite insert failed: {}", e))?;
            }
            tx.commit().await.map_err(|e| e.to_string())?;
            Ok(ImportResult {
                rows_imported: rows.len(),
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        "postgresql" => {
            let opts = build_pg_options(&params);
            let pool = PgPoolOptions::new()
                .max_connections(1)
                .connect_with(opts)
                .await
                .map_err(|e| format!("PostgreSQL connection failed: {}", e))?;
            let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
            let safe_table = format!("\"{}\"", target_table.replace('"', "\"\""));
            if truncate_first.unwrap_or(false) {
                sqlx::query(&format!("DELETE FROM {}", safe_table))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("Failed to clear table: {}", e))?;
            }
            let cols_sql = mappings
                .iter()
                .map(|(_, dst)| format!("\"{}\"", dst.replace('"', "\"\"")))
                .collect::<Vec<_>>()
                .join(", ");
            let placeholders = (1..=mappings.len())
                .map(|i| format!("${}", i))
                .collect::<Vec<_>>()
                .join(", ");
            let insert_sql = format!(
                "INSERT INTO {} ({}) VALUES ({})",
                safe_table, cols_sql, placeholders
            );
            for row in &rows {
                let mut q = sqlx::query(&insert_sql);
                for (src, _) in &mappings {
                    let val = row
                        .get(src)
                        .map(json_val_to_csv_string)
                        .unwrap_or_default();
                    q = q.bind(val);
                }
                q.execute(&mut *tx)
                    .await
                    .map_err(|e| format!("PostgreSQL insert failed: {}", e))?;
            }
            tx.commit().await.map_err(|e| e.to_string())?;
            Ok(ImportResult {
                rows_imported: rows.len(),
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        "mysql" => {
            let opts = build_mysql_options(&params);
            let pool = MySqlPoolOptions::new()
                .max_connections(1)
                .connect_with(opts)
                .await
                .map_err(|e| format!("MySQL connection failed: {}", e))?;
            let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
            let safe_table = format!("`{}`", target_table.replace('`', "``"));
            if truncate_first.unwrap_or(false) {
                sqlx::query(&format!("DELETE FROM {}", safe_table))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("Failed to clear table: {}", e))?;
            }
            let cols_sql = mappings
                .iter()
                .map(|(_, dst)| format!("`{}`", dst.replace('`', "``")))
                .collect::<Vec<_>>()
                .join(", ");
            let placeholders = vec!["?"; mappings.len()].join(", ");
            let insert_sql = format!(
                "INSERT INTO {} ({}) VALUES ({})",
                safe_table, cols_sql, placeholders
            );
            for row in &rows {
                let mut q = sqlx::query(&insert_sql);
                for (src, _) in &mappings {
                    let val = row
                        .get(src)
                        .map(json_val_to_csv_string)
                        .unwrap_or_default();
                    q = q.bind(val);
                }
                q.execute(&mut *tx)
                    .await
                    .map_err(|e| format!("MySQL insert failed: {}", e))?;
            }
            tx.commit().await.map_err(|e| e.to_string())?;
            Ok(ImportResult {
                rows_imported: rows.len(),
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        other => Err(format!(
            "Transactional import is supported for SQLite, PostgreSQL, and MySQL (got '{}').",
            other
        )),
    }
}

#[tauri::command]
pub async fn nl_to_sql(params: NlToSqlRequest) -> Result<NlToSqlResponse, String> {
    let tables = if params.tables_in_scope.is_empty() {
        params.available_tables.clone()
    } else {
        params.tables_in_scope.clone()
    };
    let default_table = tables
        .first()
        .cloned()
        .unwrap_or_else(|| "users".to_string());

    if let Some(base_url) = params.base_url.as_deref().filter(|u| !u.trim().is_empty()) {
        let model = params
            .model
            .clone()
            .unwrap_or_else(|| "llama3.2".to_string());
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;

        let prompt = format!(
            "Convert this natural language request into a JSON object matching QueryBlocks \
             (fields: distinct, select, from, joins, where, groupBy, having, orderBy, limit). \
             Dialect: {}. Available tables: {:?}. Available columns: {:?}. Request: {}",
            params.dialect, tables, params.available_columns, params.text
        );

        let body = serde_json::json!({
            "model": model,
            "stream": false,
            "format": "json",
            "messages": [
                { "role": "system", "content": "Return valid JSON only matching QueryBlocks." },
                { "role": "user", "content": prompt }
            ]
        });

        let endpoint = format!("{}/api/chat", base_url.trim_end_matches('/'));
        if let Ok(resp) = client.post(&endpoint).json(&body).send().await {
            if let Ok(json) = resp.json::<JsonValue>().await {
                if let Some(content) = json
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(|c| c.as_str())
                {
                    if let Ok(blocks) = serde_json::from_str::<QueryBlocks>(content) {
                        return Ok(NlToSqlResponse {
                            confidence: 0.85,
                            trace: vec![format!("Generated via Ollama ({})", model)],
                            warnings: vec![],
                            source_map: vec![],
                            blocks,
                        });
                    }
                }
            }
        }
    }

    // Heuristic offline fallback
    let lower = params.text.to_lowercase();
    let distinct = lower.contains("distinct") || lower.contains("unique");
    let select = if lower.contains("count") {
        vec!["COUNT(*) AS total".to_string()]
    } else {
        vec!["*".to_string()]
    };
    let limit = if let Some(pos) = lower.find("top ").or_else(|| lower.find("limit ")) {
        lower[pos..]
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse::<u32>().ok())
            .map(|n| n.to_string())
            .unwrap_or_else(|| "100".to_string())
    } else {
        "100".to_string()
    };

    Ok(NlToSqlResponse {
        confidence: 0.6,
        trace: vec!["Parsed using local heuristic engine".to_string()],
        warnings: vec![],
        source_map: vec![],
        blocks: QueryBlocks {
            distinct,
            select,
            from: default_table,
            joins: vec![],
            r#where: vec![],
            group_by: vec![],
            having: String::new(),
            order_by: vec![],
            limit,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_mutating_statements() {
        assert!(is_mutating_sql("DELETE FROM users"));
        assert!(is_mutating_sql("-- comment\n  DROP TABLE logs;"));
        assert!(!is_mutating_sql("SELECT * FROM users LIMIT 10"));
        assert!(!is_mutating_sql("WITH cte AS (SELECT 1) SELECT * FROM cte"));
    }

    #[tokio::test]
    async fn sqlite_end_to_end_query_schema_export_import() {
        let dir = std::env::temp_dir().join(format!(
            "filepro_sql_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("test.sqlite");
        fs::File::create(&db_path).unwrap();

        let params = SchemaConnectionParams {
            connection_id: None,
            server_type: "sqlite".to_string(),
            server: db_path.to_string_lossy().to_string(),
            port: None,
            database: Some(db_path.to_string_lossy().to_string()),
            username: None,
            password: None,
            authentication: None,
            trust_server_certificate: None,
        };

        execute_sql_query(
            params.clone(),
            "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)".to_string(),
            None,
            Some(false),
        )
        .await
        .unwrap();

        execute_sql_query(
            params.clone(),
            "INSERT INTO items (id, name) VALUES (1, 'Alpha'), (2, 'Beta')".to_string(),
            None,
            Some(false),
        )
        .await
        .unwrap();

        // Read-only guard must reject DELETE
        let ro_err = execute_sql_query(
            params.clone(),
            "DELETE FROM items".to_string(),
            None,
            Some(true),
        )
        .await;
        assert!(ro_err.is_err());

        // Schema inspection
        let schema = get_database_schema(params.clone()).await.unwrap();
        assert_eq!(schema.tables.len(), 1);
        assert_eq!(schema.tables[0].name, "items");
        assert!(schema.tables[0].columns[0].is_primary_key);

        // Query execution
        let res = execute_sql_query(
            params.clone(),
            "SELECT id, name FROM items ORDER BY id".to_string(),
            Some(100),
            Some(true),
        )
        .await
        .unwrap();
        assert_eq!(res.rows.len(), 2);
        assert_eq!(res.rows[0]["name"], JsonValue::from("Alpha"));

        // Export CSV & re-import
        let csv_path = dir.join("out.csv");
        let exp = export_sql_data(
            params.clone(),
            "SELECT id, name FROM items ORDER BY id".to_string(),
            csv_path.to_string_lossy().to_string(),
            "csv".to_string(),
            Some(",".to_string()),
            Some(true),
            None,
        )
        .await
        .unwrap();
        assert_eq!(exp.rows_exported, 2);

        let preview = inspect_import_file(csv_path.to_string_lossy().to_string(), None)
            .await
            .unwrap();
        assert_eq!(preview.headers, vec!["id", "name"]);
        assert_eq!(preview.estimated_rows, 2);

        let _ = fs::remove_dir_all(&dir);
    }
}

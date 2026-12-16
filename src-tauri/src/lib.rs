// File: file-pro/src-tauri/src/lib.rs
//
// Main Tauri application entry point with voice service integration.
//
// Known issue: On macOS, a crash in Tao's app delegate (did_finish_launching) can
// cause SIGABRT with "panic in a function that cannot unwind" (see tauri-apps/tauri#12886).
// If the app crashes immediately on launch, try: (1) run from terminal with
// RUST_BACKTRACE=1 for a backtrace, (2) ensure Tauri/tao/wry are up to date.

mod voice_service;
mod sql_vault;
mod sql_service;
mod search_service;
mod curator_service;
mod loopback_redirect;
mod ai_vault;
mod provider_oauth;
mod ai_proxy;
mod file_converter_service;
mod terminal_service;
mod duplicate_service;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let run_result = tauri::Builder::default()
        .manage(terminal_service::TerminalManager::new())
        .manage(search_service::SearchManager::new())
        .manage(duplicate_service::DuplicateScanManager::new())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(desktop)]
            // app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            voice_service::transcribe_audio,
            voice_service::synthesize_speech,
            voice_service::check_voice_service_health,
            voice_service::start_voice_service,
            voice_service::check_voice_service_dependencies,
            sql_vault::sql_vault_save_password,
            sql_vault::sql_vault_delete_password,
            sql_vault::sql_vault_has_password,
            sql_service::test_mssql_connection,
            sql_service::test_database_connection,
            sql_service::list_databases,
            sql_service::get_mssql_schema,
            sql_service::get_database_schema,
            sql_service::execute_sql_query,
            sql_service::export_sql_data,
            sql_service::inspect_import_file,
            sql_service::import_sql_data,
            sql_service::nl_to_sql,
            search_service::search_filesystem,
            search_service::cancel_search,
            search_service::replace_in_files,
            search_service::undo_replace_session,
            curator_service::start_curation_scan,
            curator_service::resume_curation_scan,
            curator_service::cancel_curation_scan,
            curator_service::update_curation_checkpoint,
            curator_service::get_curation_checkpoint,
            curator_service::estimate_curation_cost,
            ai_vault::list_ai_connections,
            ai_vault::save_ai_connection,
            ai_vault::delete_ai_connection,
            ai_vault::migrate_legacy_ai_settings,
            provider_oauth::begin_provider_sign_in,
            provider_oauth::finish_provider_sign_in,
            provider_oauth::complete_manual_sign_in,
            provider_oauth::cancel_provider_sign_in,
            ai_proxy::ai_complete,
            ai_proxy::test_ai_connection,
            ai_proxy::list_connection_models,
            file_converter_service::fc_get_file_size,
            file_converter_service::fc_convert_document_to_pdf,
            file_converter_service::fc_convert_spreadsheet_libreoffice,
            file_converter_service::fc_create_doc_preview_pdf,
            file_converter_service::fc_cleanup_preview_files,
            terminal_service::terminal_create,
            terminal_service::terminal_write,
            terminal_service::terminal_resize,
            terminal_service::terminal_kill,
            duplicate_service::scan_duplicates,
            duplicate_service::cancel_duplicate_scan,
            duplicate_service::trash_duplicate_files,
        ])
        .run(tauri::generate_context!());

    if let Err(ref error) = run_result {
        eprintln!("ProjectFile Pro failed to run: {}", error);
        std::process::exit(1);
    }
}

mod login;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                login::focus(&window);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init());
    builder
        .plugin(tauri_plugin_process::init())
        .manage(login::PendingAuth::default())
        .invoke_handler(tauri::generate_handler![
            login::open_login,
            login::take_desktop_auth
        ])
        .setup(|app| {
            #[cfg(desktop)]
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                login::install(app.handle());
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("nodentity failed to start");
}

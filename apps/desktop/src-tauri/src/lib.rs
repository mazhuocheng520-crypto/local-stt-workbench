use std::{
    env, fs,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use tauri::{Manager, RunEvent};

struct DesktopApiProcess(Mutex<Option<Child>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let child = start_desktop_api(app);
            app.manage(DesktopApiProcess(Mutex::new(child)));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build local-stt-workbench desktop shell");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            stop_desktop_api(app_handle);
        }
    });
}

fn start_desktop_api(app: &tauri::App) -> Option<Child> {
    if env_flag_enabled("LOCAL_STT_DISABLE_DESKTOP_API") {
        eprintln!("desktop api sidecar disabled by LOCAL_STT_DISABLE_DESKTOP_API");
        return None;
    }

    if cfg!(debug_assertions) && !env_flag_enabled("LOCAL_STT_DESKTOP_API") {
        return None;
    }

    let api_dir = match env::var_os("LOCAL_STT_DESKTOP_API_DIR") {
        Some(value) if !value.is_empty() => PathBuf::from(value),
        _ => match app.path().resource_dir() {
            Ok(resource_dir) => resource_dir.join("desktop-api"),
            Err(error) => {
                eprintln!("failed to resolve desktop api resource dir: {error}");
                return None;
            }
        },
    };

    let node_path = api_dir.join(if cfg!(windows) { "node.exe" } else { "node" });
    let server_path = api_dir.join("dist").join("server.js");
    let migrations_dir = api_dir.join("drizzle");

    if !node_path.is_file() || !server_path.is_file() || !migrations_dir.is_dir() {
        eprintln!(
            "desktop api payload missing: node={}, server={}, migrations={}",
            node_path.display(),
            server_path.display(),
            migrations_dir.display()
        );
        return None;
    }

    let data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| api_dir.join("data"));
    if let Err(error) = fs::create_dir_all(&data_dir) {
        eprintln!(
            "failed to create desktop api data dir {}: {error}",
            data_dir.display()
        );
        return None;
    }

    let mut command = Command::new(node_path);
    let tool_bin_dir = api_dir.join("bin");
    let process_path = build_child_path(&tool_bin_dir);
    command
        .arg(server_path)
        .current_dir(&api_dir)
        .env("API_ROOT_DIR", &api_dir)
        .env("DATA_DIR", &data_dir)
        .env("MIGRATIONS_DIR", &migrations_dir)
        .env("HOST_API", "127.0.0.1")
        .env("PORT_API", "5174")
        .env("NODE_ENV", "production")
        .env("PATH", process_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    match command.spawn() {
        Ok(child) => Some(child),
        Err(error) => {
            eprintln!("failed to start desktop api sidecar: {error}");
            None
        }
    }
}

fn stop_desktop_api(app_handle: &tauri::AppHandle) {
    if let Some(state) = app_handle.try_state::<DesktopApiProcess>() {
        if let Ok(mut child) = state.0.lock() {
            if let Some(mut process) = child.take() {
                let _ = process.kill();
                let _ = process.wait();
            }
        }
    }
}

fn env_flag_enabled(name: &str) -> bool {
    env::var(name)
        .map(|value| {
            let normalized = value.trim().to_ascii_lowercase();
            matches!(normalized.as_str(), "1" | "true" | "yes" | "on")
        })
        .unwrap_or(false)
}

fn build_child_path(tool_bin_dir: &PathBuf) -> std::ffi::OsString {
    let existing_path = env::var_os("PATH").unwrap_or_default();
    if !tool_bin_dir.is_dir() {
        return existing_path;
    }

    let mut paths = vec![tool_bin_dir.clone()];
    paths.extend(env::split_paths(&existing_path));
    env::join_paths(paths).unwrap_or(existing_path)
}

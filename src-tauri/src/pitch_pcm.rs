// Decode a single local utterance for spectral alignment, never the full video.
#[tauri::command]
pub async fn pitch_pcm(video_path: String, from: f64, to: f64) -> Result<tauri::ipc::Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let path = std::path::Path::new(&video_path);
    if !path.is_absolute() || !crate::convert::plays_natively(path) || !path.is_file()
      || !from.is_finite() || !to.is_finite() || from < 0.0 || to <= from || to - from > 45.0 {
      return Err("pitch:invalid range".to_string());
    }
    let exe = crate::convert::find().ok_or("pitch:no decoder")?;
    let out = crate::paths::command(exe)
      .args(["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-ss", &from.to_string(), "-i"])
      .arg(path)
      .args(["-t", &(to - from).to_string(), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"])
      .output().map_err(|e| e.to_string())?;
    if !out.status.success() || out.stdout.is_empty() || out.stdout.len() > 45*32000 {
      return Err("pitch:decode failed".to_string());
    }
    Ok(tauri::ipc::Response::new(out.stdout))
  }).await.map_err(|e| e.to_string())?
}

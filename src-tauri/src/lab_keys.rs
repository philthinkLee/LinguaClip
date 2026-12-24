// Never expose the service/account selector over IPC.
#[cfg(target_os = "macos")]
const SERVICE: &str = "com.linguaclip.lab";

#[tauri::command]
pub fn lab_read_keys() -> Result<String, String> {
  #[cfg(target_os = "macos")]
  if option_env!("LINGUACLIP_PREVIEW").is_some() {
    return match security_framework::passwords::get_generic_password(SERVICE, "model-keys") {
      Ok(bytes) => String::from_utf8(bytes).map_err(|_| "invalid credentials".into()),
      Err(e) if e.code() == -25300 => Ok(String::new()), // errSecItemNotFound
      Err(_) => Err("keychain unavailable".into()),
    };
  }
  Err("not a lab build".into())
}

#[tauri::command]
pub fn lab_write_keys(json: String) -> Result<(), String> {
  #[cfg(target_os = "macos")]
  if option_env!("LINGUACLIP_PREVIEW").is_some() {
    return security_framework::passwords::set_generic_password(SERVICE, "model-keys", json.as_bytes())
      .map_err(|_| "keychain unavailable".into());
  }
  let _ = json;
  Err("not a lab build".into())
}

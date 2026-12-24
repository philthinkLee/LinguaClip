// Groq's hosted Whisper (OpenAI-compatible): one multipart upload per piece,
// words and lines straight back in the answer.
use tauri_plugin_http::reqwest;

use crate::cloud_asr::{form_body, Resp, Seg};

const URL: &str = "https://api.groq.com/openai/v1/audio/transcriptions";
const MODEL: &str = "whisper-large-v3-turbo";

pub(crate) async fn send(
  client: &reqwest::Client,
  api_key: &str,
  lang: &str,
  audio: (Vec<u8>, &str, &str),
) -> Result<Resp, String> {
  send_to(client, URL, MODEL, api_key, lang, audio).await
}

pub(crate) async fn send_to(
  client: &reqwest::Client,
  url: &str,
  model: &str,
  api_key: &str,
  lang: &str,
  (audio, name, mime): (Vec<u8>, &str, &str),
) -> Result<Resp, String> {
  let text = upload(client, url, model, api_key, lang, (audio, name, mime)).await?;
  if text_only(model) { return parse_text(&text, None); }
  serde_json::from_str(&text).map_err(|e| format!("cloud:{e}"))
}

// OpenAI file transcription has several mutually incompatible wire formats.
// Only the Whisper-compatible API accepts word-level timestamp requests.
#[derive(Debug, PartialEq, Eq)]
enum Format { Whisper, Transcribe, FourO, Diarized }

fn format_for(model: &str) -> Format {
  let name = model.rsplit('/').next().unwrap_or(model);
  if name.starts_with("gpt-4o-transcribe-diarize") {
    Format::Diarized
  } else if name.starts_with("gpt-4o-transcribe") || name.starts_with("gpt-4o-mini-transcribe") {
    Format::FourO
  } else if name.starts_with("gpt-transcribe") {
    Format::Transcribe
  } else {
    Format::Whisper
  }
}

pub(crate) fn diarized(model: &str) -> bool {
  format_for(model) == Format::Diarized
}

pub(crate) fn text_only(model: &str) -> bool {
  matches!(format_for(model), Format::Transcribe | Format::FourO)
}

fn request_fields<'a>(model: &'a str, lang: &'a str) -> Vec<(&'static str, &'a str)> {
  let format = format_for(model);
  let mut fields = vec![("model", model)];
  match format {
    Format::Whisper => fields.extend([
      ("response_format", "verbose_json"),
      ("timestamp_granularities[]", "word"),
      ("timestamp_granularities[]", "segment"),
      ("temperature", "0"),
    ]),
    Format::Diarized => fields.extend([("response_format", "diarized_json"), ("chunking_strategy", "auto")]),
    Format::FourO | Format::Transcribe => {} // default JSON
  }
  if lang != "auto" && !lang.is_empty() {
    fields.push((if format == Format::Transcribe { "languages[]" } else { "language" }, lang));
  }
  fields
}

// A single cue covers the actual quiet-cut audio range. No word list means
// the player marks word locations as estimates. Shadowing and probing only
// read the text, so use a zero-length placeholder when no duration is known.
fn parse_text(json: &str, duration: Option<f64>) -> Result<Resp, String> {
  #[derive(serde::Deserialize)]
  struct Transcript { text: String }
  let transcript: Transcript = serde_json::from_str(json).map_err(|e| format!("cloud:{e}"))?;
  let text = transcript.text.split_whitespace().collect::<Vec<_>>().join(" ");
  if text.is_empty() { return Ok(Resp::default()); }
  let segment = Seg { start: 0.0, end: duration.unwrap_or_default(), text };
  Ok(Resp { segments: vec![segment], words: vec![] })
}

async fn upload(
  client: &reqwest::Client,
  url: &str,
  model: &str,
  api_key: &str,
  lang: &str,
  (audio, name, mime): (Vec<u8>, &str, &str),
) -> Result<String, String> {
  let boundary = format!("lc{}", uuid::Uuid::new_v4().simple());
  let fields = request_fields(model, lang);
  let body = form_body(&boundary, &fields, (&audio, name, mime));

  let res = client
    .post(url)
    .bearer_auth(api_key)
    .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
    .body(body)
    .send()
    .await
    .map_err(|e| format!("cloud:network:{e}"))?;
  let status = res.status().as_u16();
  let text = res.text().await.map_err(|e| format!("cloud:network:{e}"))?;
  if status != 200 {
    return Err(http_error(status, &text));
  }
  Ok(text)
}

pub(crate) async fn send_timed(
  client: &reqwest::Client,
  url: &str,
  model: &str,
  api_key: &str,
  lang: &str,
  audio: (Vec<u8>, &str, &str),
  duration: Option<f64>,
) -> Result<Resp, String> {
  let text = upload(client, url, model, api_key, lang, audio).await?;
  if text_only(model) { return parse_text(&text, duration); }
  parse_timed(&text)
}

fn parse_timed(text: &str) -> Result<Resp, String> {
  let resp: Resp = serde_json::from_str(text).map_err(|e| format!("cloud:{e}"))?;
  if resp.segments.is_empty() && serde_json::from_str::<serde_json::Value>(text)
    .ok().is_some_and(|v| v["text"].as_str().is_some_and(|s| !s.trim().is_empty())) {
    return Err("cloud:timestamps".into());
  }
  Ok(resp)
}

// Raw codes; utils/importJob.ts formatImportError turns them into sentences.
fn http_error(status: u16, body: &str) -> String {
  let msg = serde_json::from_str::<serde_json::Value>(body)
    .ok()
    .and_then(|v| v.pointer("/error/message").and_then(|m| m.as_str()).map(str::to_string))
    .unwrap_or_else(|| body.chars().take(200).collect());
  match status {
    401 => "cloud:key".into(),
    429 => format!("cloud:quota:{msg}"),
    413 => "cloud:toolarge".into(),
    403 => format!("cloud:denied:{msg}"),
    _ => format!("cloud:HTTP {status} {msg}"),
  }
}

#[test]
fn timed_response_rejects_untimed_text_and_allows_silent_pieces() {
  assert!(matches!(parse_timed(r#"{"text":"line"}"#), Err(e) if e == "cloud:timestamps"));
  assert!(parse_timed(r#"{"text":""}"#).is_ok());
  let timed = parse_timed(r#"{"segments":[{"text":"word","start":0,"end":1}]}"#).unwrap();
  assert_eq!(timed.segments.len(), 1);
}

#[test]
fn model_specific_transcription_fields() {
  assert_eq!(request_fields("gpt-transcribe", "auto"), vec![("model", "gpt-transcribe")]);
  assert_eq!(request_fields("gpt-transcribe", "en")[1], ("languages[]", "en"));
  for model in ["gpt-4o-transcribe", "gpt-4o-mini-transcribe", "openai/gpt-4o-mini-transcribe-2025-12-15"] {
    assert_eq!(request_fields(model, "en"), vec![("model", model), ("language", "en")]);
    assert!(text_only(model));
  }
  let diarized = "gpt-4o-transcribe-diarize";
  assert!(!text_only(diarized));
  assert!(request_fields(diarized, "auto").contains(&("response_format", "diarized_json")));
  assert!(request_fields(diarized, "auto").contains(&("chunking_strategy", "auto")));
  for model in [MODEL, "whisper-1"] {
    assert!(request_fields(model, "auto").contains(&("timestamp_granularities[]", "word")));
    assert!(!text_only(model));
  }
}

#[test]
fn text_only_preserves_cut_offsets_without_inventing_words() {
  let a = parse_text(r#"{"text":"hello","languages":[{"code":"en"}]}"#, Some(13.25)).unwrap();
  let b = parse_text(r#"{"text":"second\npart"}"#, Some(15.6)).unwrap();
  assert!(a.words.is_empty() && b.words.is_empty());
  assert_eq!(crate::shadow::transcript_from_cloud_resp(&a).text, "hello");
  let lines = crate::cloud_pieces::lines(&[a, b], &[0, 13250]);
  assert_eq!((lines[1].start, lines[1].end, lines[1].text.as_str()), (13250, 28850, "second part"));
  assert!(parse_text(r#"{"text":""}"#, Some(1.0)).unwrap().segments.is_empty());
  assert!(parse_text("{}", Some(1.0)).is_err());
}

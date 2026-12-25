// Local acoustic timing for existing English subtitles. The Lab bundle ships
// the native helper and en-US model, never invoking a shell or remote service.
use crate::{cloud_asr::wav_data, import_queue};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Stdio};
use std::sync::{Arc, Mutex};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
  start_time: f64,
  end_time: f64,
  text: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Timed {
  w: String,
  from: u64,
  to: u64,
  line_index: usize,
}

struct Scratch(PathBuf);
impl Drop for Scratch {
  fn drop(&mut self) {
    let _ = std::fs::remove_file(&self.0);
  }
}

struct Decoder {
  child: Arc<Mutex<Child>>,
  input: ChildStdin,
  output: BufReader<ChildStdout>,
}
impl Drop for Decoder {
  fn drop(&mut self) {
    import_queue::unwatch();
    let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
    let _ = child.kill();
    let _ = child.wait();
  }
}

fn failure(_: std::io::Error) -> String {
  import_queue::check().err().unwrap_or_else(|| "align:engine".into())
}

impl Decoder {
  fn new(exe: &Path, model: &Path, blind: bool) -> Result<Self, String> {
    let mut cmd = crate::paths::command(exe);
    cmd.arg(model.join("en-us")).arg(model.join("cmudict-en-us.dict"));
    if blind {
      cmd.arg(model.join("en-us.lm.bin"));
    }
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    let mut c = cmd
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .stderr(Stdio::null())
      .spawn()
      .map_err(failure)?;
    let input = c.stdin.take().ok_or("align:stdin")?;
    let output = BufReader::new(c.stdout.take().ok_or("align:stdout")?);
    let child = Arc::new(Mutex::new(c));
    import_queue::watch(&child);
    Ok(Self { child, input, output })
  }

  fn decode(&mut self, pcm: &[u8], text: &str) -> Result<String, String> {
    import_queue::check()?;
    writeln!(self.input, "{} {text}", pcm.len() / 2).map_err(failure)?;
    self.input.write_all(pcm).map_err(failure)?;
    let mut line = String::new();
    self.output.read_line(&mut line).map_err(failure)?;
    import_queue::check()?;
    if !line.ends_with('\n') {
      return Err("align:engine".into());
    }
    Ok(line)
  }
}

// Match the exact transcript, preserving occurrences of repeated words.
// Pronunciation alternatives emitted as "the(2)" count as the same word.
fn parse(raw: &str, expected: &str, line_index: usize, at: u64, lo: u64, hi: u64) -> Option<Vec<Timed>> {
  let mut parts = raw.split_whitespace();
  let mut tokens = expected.split_whitespace();
  let mut out = Vec::new();
  let mut last = lo;
  while let Some(word) = parts.next() {
    let w = word.split('(').next()?;
    if !expected.is_empty() && tokens.next()? != w {
      return None;
    }
    let from = (at + parts.next()?.parse::<u64>().ok()?).max(lo);
    let to = (at + parts.next()?.parse::<u64>().ok()?).min(hi);
    if from < last || to < from + 20 {
      return None;
    }
    out.push(Timed {
      w: w.into(),
      from,
      to,
      line_index,
    });
    last = to;
  }
  (tokens.next().is_none() && !out.is_empty()).then_some(out)
}

fn english(text: &str) -> Option<String> {
  if text.len() > 8192 || text.chars().any(|c| c.is_alphanumeric() && !c.is_ascii_alphabetic()) {
    return None;
  }
  let normalized = text.to_ascii_lowercase().replace('’', "'");
  let words = normalized
    .split(|c: char| !c.is_ascii_alphabetic() && c != '\'')
    .map(|s| s.trim_matches('\''))
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>();
  if words.is_empty() || words.len() > 400 || words.iter().any(|w| w.len() > 100) {
    return None;
  }
  Some(words.join(" "))
}

fn run(decoder: &mut Decoder, path: &Path, lines: Vec<Line>) -> Result<Vec<Timed>, String> {
  let (data, samples) = wav_data(path).map_err(failure)?;
  let mut f = File::open(path).map_err(failure)?;
  let duration = samples / 16;
  let blind = lines.is_empty();
  let lines = if blind {
    vec![Line {
      start_time: 0.,
      end_time: duration as f64 / 1000.,
      text: String::new(),
    }]
  } else {
    lines
  };
  let mut out = Vec::new();
  let mut buf = Vec::new();
  let mut total = 0;
  for (i, line) in lines.into_iter().enumerate() {
    import_queue::check()?;
    let text = if blind {
      String::new()
    } else if let Some(t) = english(&line.text) {
      t
    } else {
      continue;
    };
    let lo = (line.start_time * 1000.).round() as u64;
    let hi = ((line.end_time * 1000.).round() as u64).min(duration);
    if hi <= lo || !(100..=120_000).contains(&(hi - lo)) {
      continue;
    }
    total += hi - lo;
    if total > 86_400_000 {
      return Err("align:too_long".into());
    }
    // Some ASR cue ends clip a final consonant. Retry with limited context,
    // retaining only valid spans inside the original subtitle boundaries.
    for pad in [0, 700] {
      let at = lo.saturating_sub(pad);
      let until = (hi + pad).min(duration);
      if until - at > 120_000 || (pad != 0 && (blind || (at == lo && until == hi))) {
        break;
      }
      f.seek(SeekFrom::Start(data + at * 32)).map_err(failure)?;
      buf.resize(((until - at) * 32) as usize, 0);
      f.read_exact(&mut buf).map_err(failure)?;
      let speech = &buf[((lo - at) * 32) as usize..((hi - at) * 32) as usize];
      let energy: i64 = speech
        .chunks_exact(2)
        .map(|p| (i16::from_le_bytes([p[0], p[1]]) as i64).pow(2))
        .sum();
      if energy < (speech.len() / 2) as i64 * 64 * 64 {
        break;
      }
      if let Some(words) = parse(&decoder.decode(&buf, &text)?, &text, i, at, lo, hi) {
        out.extend(words);
        break;
      }
    }
  }
  Ok(out)
}

#[tauri::command]
pub async fn align_words(
  app: tauri::AppHandle,
  job: String,
  video_path: Option<String>,
  wav: Option<Vec<u8>>,
  lines: Vec<Line>,
) -> Result<Vec<Timed>, String> {
  use tauri::Manager;
  if video_path.is_some() == wav.is_some() || lines.len() > 30000 || (lines.is_empty() && wav.is_none()) {
    return Err("align:input".into());
  }
  let exe = std::env::current_exe().map_err(failure)?.with_file_name("lc-align");
  let model = app.path().resource_dir().map_err(|_| "align:model")?.join("alignment");
  if !exe.is_file() || !model.is_dir() {
    return Err("align:model".into());
  }
  let ticket = import_queue::reserve(&crate::pitch::job_id(&job)?, false)?;
  tauri::async_runtime::spawn_blocking(move || {
    let _turn = ticket.wait_turn(|| {})?;
    let tmp = Scratch(std::env::temp_dir().join(format!("lc-align-{}.wav", uuid::Uuid::new_v4())));
    if let Some(bytes) = wav {
      let info = crate::shadow::validate_wav_bytes(&bytes)?;
      if (info.sample_rate, info.channels, info.bits_per_sample) != (16000, 1, 16) {
        return Err("align:wav".into());
      }
      let mut options = std::fs::OpenOptions::new();
      #[cfg(unix)]
      std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
      options
        .write(true)
        .create_new(true)
        .open(&tmp.0)
        .map_err(failure)?
        .write_all(&bytes)
        .map_err(failure)?;
    } else if let Some(src) = video_path {
      let video = Path::new(&src);
      if !video.is_absolute() || !video.is_file() || !crate::convert::plays_natively(video) {
        return Err("align:media".into());
      }
      crate::import::extract_wav(video, &tmp.0, |_| {})?;
    }
    import_queue::check()?;
    let mut decoder = Decoder::new(&exe, &model, lines.is_empty())?;
    run(&mut decoder, &tmp.0, lines)
  })
  .await
  .map_err(|_| "align:worker".to_string())?
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn rejects_missing_words_and_ambiguous_boundaries() {
    let raw = "the(2) 0 100 the 140 250 boat 250 430 ";
    let words = parse(raw, "the the boat", 3, 1000, 1010, 1410).unwrap();
    assert_eq!(words.len(), 3);
    assert_eq!((words[0].from, words[2].to), (1010, 1410));
    assert_eq!(words[1].line_index, 3);
    assert!(parse(raw, "the boat", 3, 1000, 1010, 1410).is_none());
    assert!(parse(raw, "the the boat", 3, 1000, 1010, 1200).is_none());
    assert!(parse("one 0 100 two 90 180", "one two", 0, 0, 0, 200).is_none());
    assert!(parse("", "one", 0, 0, 0, 500).is_none());
    assert_eq!(english("It’s\n'OK'!").unwrap(), "it's ok");
    assert!(english("hello 世界").is_none());
  }
}

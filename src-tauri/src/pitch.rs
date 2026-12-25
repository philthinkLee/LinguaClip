// Local speech F0 inference. Autocorrelation supplies observations to a small
// hidden Markov model. Zero Hz means no reliable pitch (including silence).
use crate::cloud_asr::{wav_data, RATE};
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

const STEP_MS: usize = 50;
const SAMPLES: usize = RATE as usize * STEP_MS / 1000;
const BLOCK: usize = 256; // limit Viterbi backtracking to 12.8 seconds
const STATES: usize = 4; // unvoiced + three candidate pitches
type Frame = [(u16, f32); STATES]; // Hz and observation log score
const QUIET: Frame = [
  (0, 0.),
  (0, f32::NEG_INFINITY),
  (0, f32::NEG_INFINITY),
  (0, f32::NEG_INFINITY),
];

fn observations(bytes: &[u8]) -> Frame {
  // Average four adjacent samples before decimating to 4 kHz.
  let mut signal = [0f32; SAMPLES / 4];
  let n = bytes.len() / 8;
  if n < 120 {
    return QUIET;
  }
  let x = &mut signal[..n];
  for (v, chunk) in x.iter_mut().zip(bytes.chunks_exact(8)) {
    *v = chunk
      .chunks_exact(2)
      .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32)
      .sum::<f32>()
      / 4.;
  }
  let mean = x.iter().sum::<f32>() / n as f32;
  for v in x.iter_mut() {
    *v -= mean;
  }
  if x.iter().map(|v| v * v).sum::<f32>() < 64. * 64. * n as f32 {
    return QUIET;
  }

  // Normalized square difference at lags corresponding to ~65–500 Hz.
  let mut corr = [0f32; 64];
  for (lag, r) in corr.iter_mut().enumerate().skip(7) {
    let mut dot = 0.;
    let mut energy = 0.;
    for (&a, &b) in x.iter().zip(&x[lag..]) {
      dot += a * b;
      energy += a * a + b * b;
    }
    *r = 2. * dot / energy.max(1.);
  }
  let mut frame = QUIET;
  for lag in 8..=62 {
    let (left, peak, right) = (corr[lag - 1], corr[lag], corr[lag + 1]);
    if peak < 0.42 || peak <= left || peak < right {
      continue;
    }
    let delta = 0.5 * (right - left) / (2. * peak - left - right);
    let period = lag as f32 + delta;
    let hz = (4000. / period).round() as u16;
    // Slight preference for the first period over its multiples.
    let score = 8. * (peak + 0.25 * delta * (right - left) - 0.55) - 0.009 * period;
    let mut candidate = (hz, score);
    for slot in &mut frame[1..] {
      if candidate.1 > slot.1 {
        std::mem::swap(slot, &mut candidate);
      }
    }
  }
  frame
}

fn penalty(a: u16, b: u16) -> f32 {
  match (a, b) {
    (0, 0) => 0.,
    (0, _) | (_, 0) => 0.55,
    _ => (3.5 * (a as f32 / b as f32).log2().abs()).min(2.5),
  }
}

// Viterbi decoding in log space discourages isolated octave jumps while
// allowing genuine unvoiced gaps. Carry the last state into the next block.
fn decode(frames: &[Frame], out: &mut Vec<u16>) {
  let mut prev = QUIET;
  prev[0].0 = out.last().copied().unwrap_or(0);
  let mut links = [[0usize; STATES]; BLOCK];
  for (t, frame) in frames.iter().enumerate() {
    let mut next = *frame;
    for (j, (hz, score)) in next.iter_mut().enumerate() {
      if !score.is_finite() {
        continue;
      }
      let mut best = f32::NEG_INFINITY;
      for (i, &(last, value)) in prev.iter().enumerate() {
        let cost = value - penalty(last, *hz);
        if cost > best {
          best = cost;
          links[t][j] = i;
        }
      }
      *score += best;
    }
    prev = next;
  }
  let mut state = (0..STATES).max_by(|&a, &b| prev[a].1.total_cmp(&prev[b].1)).unwrap();
  let base = out.len();
  out.resize(base + frames.len(), 0);
  for t in (0..frames.len()).rev() {
    out[base + t] = frames[t][state].0;
    state = links[t][state];
  }
}

pub(crate) fn analyze(wav: &Path) -> Result<String, String> {
  let io_error = |e: std::io::Error| format!("pitch:{e}");
  let (start, samples) = wav_data(wav).map_err(io_error)?;
  let mut reader = BufReader::new(std::fs::File::open(wav).map_err(io_error)?);
  reader.seek(SeekFrom::Start(start)).map_err(io_error)?;
  let mut bytes = [0u8; SAMPLES * 2];
  let mut frames = Vec::with_capacity(BLOCK);
  let mut hz = Vec::new();
  let mut remaining = samples;
  while remaining > 0 {
    crate::import_queue::check()?;
    frames.clear();
    while remaining > 0 && frames.len() < BLOCK {
      let count = remaining.min(SAMPLES as u64);
      let chunk = &mut bytes[..count as usize * 2];
      reader.read_exact(chunk).map_err(io_error)?;
      frames.push(observations(chunk));
      remaining -= count;
    }
    decode(&frames, &mut hz);
  }
  #[derive(serde::Serialize)]
  #[serde(rename_all = "camelCase")]
  struct Track {
    step_ms: usize,
    hz: Vec<u16>,
  }
  serde_json::to_string(&Track { step_ms: STEP_MS, hz }).map_err(|e| format!("pitch:{e}"))
}

// A distinct job ID isolates cancellation from any import of the same video.
// Use the same serial queue so each native decoder has its own killable turn.
pub(crate) fn job_id(job: &str) -> Result<String, String> {
  let id = uuid::Uuid::parse_str(job).map_err(|_| "pitch:bad job".to_owned())?;
  Ok(format!("pitch:{id}"))
}

#[tauri::command]
pub fn cancel_pitch(job: String) -> Result<(), String> {
  crate::import_queue::cancel(&job_id(&job)?);
  Ok(())
}

struct ScratchWav(std::path::PathBuf);
impl Drop for ScratchWav {
  fn drop(&mut self) {
    let _ = std::fs::remove_file(&self.0);
  }
}

#[tauri::command]
pub async fn generate_pitch(job: String, video_path: String) -> Result<String, String> {
  let ticket = crate::import_queue::reserve(&job_id(&job)?, false)?;
  tauri::async_runtime::spawn_blocking(move || {
    let _turn = ticket.wait_turn(|| {})?;
    let video = Path::new(&video_path);
    if !video.is_absolute() || !video.is_file() || !crate::convert::plays_natively(video) {
      return Err("pitch:unsupported local file".into());
    }
    let wav = ScratchWav(std::env::temp_dir().join(format!("lc-pitch-{}.wav", uuid::Uuid::new_v4())));
    crate::import::extract_wav(video, &wav.0, |_| {})?;
    crate::import_queue::check()?;
    analyze(&wav.0)
  })
  .await
  .map_err(|e| format!("pitch:{e}"))?
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn pitch_jobs_never_cancel_a_video_import() {
    let id = uuid::Uuid::new_v4().to_string();
    assert_eq!(job_id(&id).unwrap(), format!("pitch:{id}"));
    assert!(job_id("invalid").is_err());
  }

  #[test]
  fn silence_dc_and_short_tail_are_unvoiced() {
    assert_eq!(observations(&[0; SAMPLES * 2]), QUIET);
    assert_eq!(observations(&[11; SAMPLES * 2]), QUIET);
    assert_eq!(observations(&[5, 6]), QUIET);
  }

  #[test]
  fn smooths_octave_ambiguity_without_filling_silence() {
    let mut stable = QUIET;
    stable[1] = (175, 2.);
    let mut ambiguous = stable;
    ambiguous[2] = (350, 2.3);
    let mut hz = Vec::new();
    decode(&[stable, ambiguous, stable, QUIET], &mut hz);
    decode(&[QUIET, stable, stable], &mut hz);
    assert_eq!(hz, [175, 175, 175, 0, 0, 175, 175]);
  }
}

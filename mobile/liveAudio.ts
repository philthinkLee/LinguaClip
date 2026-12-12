// Each MediaRecorder instance produces an independently decodable audio file.
import { cuesOf, type Cue } from './cleanup';
import { transcribe } from './transcribe';

export async function captureCaptions(source: 'tab' | 'mic', signal: AbortSignal,
  onLines: (lines: Cue[]) => void, onFinishing: () => void, onDone: (error?: string) => void) {
  const devices = navigator.mediaDevices;
  if (!devices || typeof MediaRecorder === 'undefined') throw new Error('请使用支持录音的 HTTPS 或 localhost 浏览器。');
  if (source === 'tab' && !devices.getDisplayMedia) throw new Error('此浏览器不支持标签页共享，可选择麦克风收听外放。');
  const stream = source === 'tab' ? await devices.getDisplayMedia({ video: true, audio: true })
    : await devices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach(track => track.stop());
  if (signal.aborted) { release(); return; }
  if (!stream.getAudioTracks().length) { release(); throw new Error('共享中没有音频。请选择视频标签页，并勾选共享音频。'); }

  const audio = new MediaStream(stream.getAudioTracks());
  const started = performance.now();
  let recorder: MediaRecorder;
  let timer: ReturnType<typeof setTimeout>;
  let stopping = false;
  let pending = 0;
  let queue = Promise.resolve();
  let problem = '';
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    onFinishing();
    if (recorder?.state === 'recording') recorder.stop();
    release();
  };
  const record = () => {
    const offset = Math.round(performance.now() - started);
    const current = new MediaRecorder(audio);
    recorder = current;
    const parts: Blob[] = [];
    current.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    current.onerror = () => { problem = '浏览器录音中断'; stop(); };
    current.onstop = () => {
      const blob = new Blob(parts, { type: current.mimeType });
      if (blob.size && !signal.aborted && !problem) {
        pending++;
        queue = queue.then(async () => {
          if (signal.aborted || problem) return;
          const name = current.mimeType.includes('mp4') ? 'audio.m4a' : current.mimeType.includes('ogg') ? 'audio.ogg' : 'audio.webm';
          const response = await transcribe({ file: blob, name }, 'auto', signal, true);
          if (!signal.aborted) onLines(cuesOf(response).map(cue => ({ ...cue, from: cue.from + offset, to: cue.to + offset })));
        }).catch(e => { problem = e.message; stop(); }).finally(() => { pending--; });
      }
      if (pending >= 5 && !stopping) { stop(); problem = '转录服务响应过慢，请稍后重试。'; }
      if (!stopping && !signal.aborted) {
        try { record(); return; } catch (e) { problem = String(e); stop(); }
      }
      void queue.finally(() => { signal.removeEventListener('abort', stop); onDone(problem); });
    };
    current.start();
    timer = setTimeout(() => { if (current.state === 'recording') current.stop(); }, 6000);
  };
  try { record(); } catch (e) { release(); throw e; }
  signal.addEventListener('abort', stop, { once: true });
  stream.getTracks().forEach(track => track.addEventListener('ended', stop, { once: true }));
  return stop;
}

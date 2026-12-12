"""Serve the personal LinguaClip web app and two same-origin audio operations."""
import http.client
import os
import re
import shutil
import subprocess
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import urlsplit

MAX_AUDIO = 25 * 1024 * 1024
slots = BoundedSemaphore(2)


class Handler(SimpleHTTPRequestHandler):
    def do_POST(self):
        # Cross-site forms cannot supply this header. CORS is intentionally disabled.
        if self.headers.get("X-LinguaClip") != "web":
            return self.send_error(403)
        if not slots.acquire(blocking=False):
            return self.send_error(429)
        try:
            match = re.fullmatch(r"/api/youtube/([a-zA-Z0-9_-]{11})", self.path)
            if match:
                self.audio(match[1])
            elif self.path == "/api/transcribe":
                self.transcribe()
            else:
                self.send_error(404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (TimeoutError, subprocess.TimeoutExpired):
            self.send_error(504)
        except (OSError, http.client.HTTPException):
            self.send_error(502)
        finally:
            slots.release()

    def audio(self, video_id):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "audio.m4a"
            result = subprocess.run([
                "yt-dlp", "--ignore-config", "--no-playlist", "--no-cache-dir",
                "--js-runtimes", "node", "--socket-timeout", "15", "--retries", "1",
                "--match-filter", "!is_live & duration <= 3600",
                "--max-filesize", str(MAX_AUDIO), "-f", "bestaudio[ext=m4a][protocol=https]",
                "-o", str(output), "https://www.youtube.com/watch?v=" + video_id,
            ], stdout=subprocess.DEVNULL, timeout=150)
            if result.returncode or not output.exists() or not 0 < output.stat().st_size <= MAX_AUDIO:
                return self.send_error(422, "Audio unavailable or exceeds import limits")
            self.send_response(200)
            self.send_header("Content-Type", "audio/mp4")
            self.send_header("Content-Length", str(output.stat().st_size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with output.open("rb") as source:
                shutil.copyfileobj(source, self.wfile)

    def transcribe(self):
        auth = self.headers.get("Authorization", "")
        mime = self.headers.get("Content-Type", "")
        size = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"Bearer [!-~]{1,512}", auth):
            return self.send_error(401)
        if not mime.startswith("multipart/form-data; boundary="):
            return self.send_error(415)
        if not size.isdecimal() or not 0 < int(size) <= MAX_AUDIO + 8192:
            return self.send_error(413)
        self.connection.settimeout(30)
        data = self.rfile.read(int(size))
        if len(data) != int(size):
            return self.send_error(400)
        conn = http.client.HTTPSConnection("api.openai.com", timeout=180)
        try:
            conn.request("POST", "/v1/audio/transcriptions", data,
                         {"Authorization": auth, "Content-Type": mime})
            response = conn.getresponse()
            self.send_response(response.status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            shutil.copyfileobj(response, self.wfile)
        finally:
            conn.close()


if __name__ == "__main__":
    os.chdir(os.environ.get("WEB_ROOT", "/www"))
    ThreadingHTTPServer(("", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()

"""Announce cues: always to the sink (console/GUI), out loud when possible.

Speaking the cues is deliberate: hearing "reapers should be at their ramp,
one-thirty" every game is how the timings migrate from the tool into your
head - the point is to eventually not need the tool.

Voice backends, most reliable first per platform:
  Windows - the built-in speech engine driven through PowerShell
            (System.Speech). One hidden process stays open and is fed a
            line per cue, so there is no start-up wait before each one.
  macOS   - the built-in `say` command.
  other   - pyttsx3 if installed (initialized INSIDE the speaking thread;
            SAPI/espeak engines refuse cross-thread use).

All speech happens on one worker thread fed by a queue, so cues never block
the coach loop and never overlap each other.
"""

from __future__ import annotations

import importlib.util
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time

from ..models import format_time


def humanize(text: str) -> str:
    """Make replay-derived names speakable: 'SpawningPool' -> 'Spawning Pool'.

    Splits lowercase-to-uppercase boundaries only, so acronyms like SCV
    survive intact."""
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text).replace("_", " ")


def speak_time(seconds: float) -> str:
    """Say a game time the way a person would: '48 seconds', '1 35', '2 minutes'."""
    seconds = int(round(seconds))
    if seconds < 60:
        return f"{seconds} seconds"
    minutes, secs = divmod(seconds, 60)
    if secs == 0:
        return f"{minutes} {'minute' if minutes == 1 else 'minutes'}"
    return f"{minutes} {secs:02d}"


MAX_WAIT = 6.0  # seconds a cue may wait for the voice before it is skipped


def _detect_backend() -> str:
    if sys.platform == "win32" and shutil.which("powershell"):
        return "windows"
    if sys.platform == "darwin" and shutil.which("say"):
        return "macos"
    if importlib.util.find_spec("pyttsx3") is not None:
        return "pyttsx3"
    return "none"


class Announcer:
    def __init__(self, use_tts: bool = True, sink=None, voice: str = ""):
        """sink: callable(str) that receives each cue line; default prints.
        A GUI passes its own sink to show cues in-window.
        voice: name (or substring) of an installed system voice to use."""
        self._sink = sink or (lambda line: print(line, flush=True))
        self._queue: "queue.Queue[tuple]" = queue.Queue()  # (when queued, text)
        self.voice = voice or ""
        self._process = None  # the open Windows speech process
        self.backend = _detect_backend() if use_tts else "off"
        if self.backend not in ("none", "off"):
            threading.Thread(target=self._speech_loop, daemon=True).start()

    @property
    def tts_available(self) -> bool:
        return self.backend not in ("none", "off")

    def describe_voice(self) -> str:
        return {
            "windows": "Windows speech",
            "macos": "macOS speech",
            "pyttsx3": "pyttsx3",
            "none": "unavailable (no speech engine found)",
            "off": "off",
        }[self.backend]

    def announce(self, game_time: float, text: str, spoken: str = "") -> None:
        """Show `text` in the sink; say `spoken` (or a humanized `text`) aloud.
        Pass spoken="-" to display without speaking (status lines, filenames)."""
        self._sink(f"[{format_time(game_time)}] {text}")
        if self.tts_available and spoken != "-":
            self._queue.put((time.monotonic(), humanize(spoken or text)))

    def say(self, spoken: str) -> None:
        """Speak without showing anything."""
        if self.tts_available:
            self._queue.put((time.monotonic(), humanize(spoken)))

    def close(self) -> None:
        self._queue.put((time.monotonic(), None))

    def test_voice(self) -> None:
        self._queue.put((time.monotonic(), "Voice check. Supply depot at 17 seconds."))

    def list_voices(self) -> list:
        """Names of installed system voices (Windows only for now)."""
        if self.backend != "windows":
            return []
        try:
            out = subprocess.run(
                [
                    "powershell", "-NoProfile", "-Command",
                    "Add-Type -AssemblyName System.Speech; "
                    "(New-Object System.Speech.Synthesis.SpeechSynthesizer)"
                    ".GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }",
                ],
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                capture_output=True, text=True, timeout=20,
            )
            return [line.strip() for line in out.stdout.splitlines() if line.strip()]
        except Exception:
            return []

    # ---------- speech worker ----------

    def _next_utterance(self) -> str:
        """Everything waiting, as one sentence. Starting the voice costs about a
        second, so cues that piled up while it was talking are said together,
        and any that waited too long to be useful are dropped."""
        waiting = [self._queue.get()]
        while True:
            try:
                waiting.append(self._queue.get_nowait())
            except queue.Empty:
                break
        if any(text is None for _, text in waiting):
            return None
        now = time.monotonic()
        fresh = [text for at, text in waiting if now - at <= MAX_WAIT]
        return ", ".join(fresh or [waiting[-1][1]])

    def _speech_loop(self) -> None:
        speak = self._make_speaker()
        while True:
            text = self._next_utterance()
            if text is None:
                if self._process:
                    self._process.stdin.close()
                return
            try:
                speak(text)
            except Exception:
                self._process = None

    def _make_speaker(self):
        if self.backend == "windows":
            no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            select = ""
            if self.voice:
                safe_voice = self.voice.replace("'", "''")
                select = (
                    "$m = $v.GetInstalledVoices() | Where-Object "
                    f"{{ $_.VoiceInfo.Name -like '*{safe_voice}*' }} | Select-Object -First 1; "
                    "if ($m) { $v.SelectVoice($m.VoiceInfo.Name) }; "
                )

            quiet = "$v.SetOutputToNull(); " if os.environ.get("SC2COPILOT_SILENT") else ""
            script = (
                "Add-Type -AssemblyName System.Speech; "
                "$v = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                f"{quiet}{select}$v.Rate = 1; [Console]::Out.WriteLine('ready'); "
                "while ($null -ne ($line = [Console]::In.ReadLine())) "
                "{ $v.Speak($line); [Console]::Out.WriteLine('done') }"
            )

            def open_voice():
                self._process = subprocess.Popen(
                    ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    creationflags=no_window, text=True, encoding="ascii", errors="replace", bufsize=1,
                )
                if self._process.stdout.readline().strip() != "ready":
                    raise OSError("speech did not start")

            def speak(text: str) -> None:
                if self._process is None or self._process.poll() is not None:
                    open_voice()
                self._process.stdin.write(text.replace("\n", " ") + "\n")
                self._process.stdin.flush()
                self._process.stdout.readline()  # returns when it has been said

            try:
                open_voice()  # now, so the first cue is not late
            except OSError:
                self._process = None
            return speak

        if self.backend == "macos":
            args = ["say"] + (["-v", self.voice] if self.voice else [])
            return lambda text: subprocess.run(args + [text], timeout=30)

        # pyttsx3: engine must be created on this thread (its SAPI/espeak
        # drivers are single-apartment and go silent if used cross-thread).
        try:
            import pyttsx3

            engine = pyttsx3.init()

            def speak(text: str) -> None:
                engine.say(text)
                engine.runAndWait()

            return speak
        except Exception:
            self.backend = "none"
            return lambda text: None

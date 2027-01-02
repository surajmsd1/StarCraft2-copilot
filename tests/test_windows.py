"""Things that only Windows can answer: does copying the screen work, does the
voice start and stay open, can the overlay be made, does the app start and stop."""
import os
import sys
import threading
import time

import pytest

pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="Windows only")


def test_reads_the_numbers_from_a_window_called_starcraft():
    import tkinter as tk

    from png import DATA
    from sc2copilot.practice.screen import DigitReader, GameScreen, place, red_spots

    screen = GameScreen()
    root = tk.Tk()
    try:
        root.title("StarCraft II")
        root.overrideredirect(False)
        picture = tk.PhotoImage(file=str(DATA / "game_1600x900.png"))
        wide, high = root.winfo_screenwidth(), root.winfo_screenheight()
        tk.Label(root, image=picture, bd=0, highlightthickness=0).pack()
        root.geometry("1600x900+0+0")
        root.attributes("-topmost", True)
        root.update()
        root.focus_force()
        for _ in range(20):
            root.update()
            time.sleep(0.1)
        box = screen.window()
        if box is None and "front" in screen.problem:
            pytest.skip("this machine does not let a test window come to the front")
        assert box is not None, screen.problem
        if wide < 1600 or high < 900:
            pytest.skip(f"screen is only {wide} by {high}")
        shot = screen.numbers()
        assert shot, screen.problem
        r = DigitReader().read(*shot)
        assert (r.minerals, r.gas, r.used, r.cap) == (457, 88, 23, 30)
        assert [place(s) for s in red_spots(screen.minimap())] == ["top left"]
    finally:
        root.destroy()


def test_copying_any_piece_of_the_screen():
    from sc2copilot.practice.screen import GameScreen

    pic = GameScreen().grab(0, 0, 320, 40)
    assert pic and len(pic.data) == 320 * 40 * 4


def test_the_voice_stays_open_and_answers_quickly(monkeypatch):
    from sc2copilot.practice.announce import Announcer

    monkeypatch.setenv("SC2COPILOT_SILENT", "1")
    voice = Announcer(use_tts=True, sink=lambda line: None)
    assert voice.backend == "windows"
    speak = voice._make_speaker()
    if voice._process is None:
        pytest.skip("no speech engine on this machine")
    process = voice._process
    speak("Spawning pool, 21 seconds")
    started = time.monotonic()
    speak("Two drones; it's \"fine\" $now")
    assert voice._process is process and process.poll() is None
    assert time.monotonic() - started < 8
    process.stdin.close()
    process.wait(10)


def test_the_app_starts_and_stops(tmp_path, monkeypatch):
    import json
    import urllib.request

    from sc2copilot.app import launcher

    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    seen = {}

    def show(url):
        def use():
            seen["page"] = b"SC2 Copilot" in urllib.request.urlopen(url, timeout=20).read()
            ask = lambda n: json.loads(urllib.request.urlopen(urllib.request.Request(f"{url}api/{n}", data=b"{}"), timeout=20).read())
            seen["state"] = ask("state")
            time.sleep(1)
            seen["lines"] = ask("state")["lines"]
            ask("quit")
        threading.Thread(target=use, daemon=True).start()

    launcher.main(show=show)
    assert seen["page"] and seen["state"]["can_read"] is True
    assert not any("overlay could not start" in line for line in seen["lines"]), seen["lines"]

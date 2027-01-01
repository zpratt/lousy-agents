import fcntl
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios

IDLE_SECONDS = 15
WINDOW = struct.pack("HHHH", 50, 1000, 0, 0)


def take_terminal():
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)


def stop(child):
    os.killpg(child.pid, signal.SIGKILL)
    os.kill(os.getpid(), signal.SIGKILL)


def main():
    prompt, keys, *command = sys.argv[1:]
    controller, terminal = pty.openpty()
    fcntl.ioctl(terminal, termios.TIOCSWINSZ, WINDOW)
    child = subprocess.Popen(
        command,
        stdin=terminal,
        stdout=terminal,
        start_new_session=True,
        preexec_fn=take_terminal,
    )
    signal.signal(signal.SIGTERM, lambda *_: stop(child))
    os.close(terminal)
    seen = b""
    answered = False
    while True:
        ready, _, _ = select.select([controller], [], [], IDLE_SECONDS)
        if not ready:
            stop(child)
        try:
            chunk = os.read(controller, 65536)
        except OSError:
            break
        if not chunk:
            break
        seen += chunk
        os.write(sys.stdout.fileno(), chunk)
        if not answered and prompt.encode() in seen:
            answered = True
            os.write(controller, keys.encode())
    status = child.wait()
    if status < 0:
        os.kill(os.getpid(), signal.SIGKILL)
    sys.exit(status)


main()

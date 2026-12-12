"""Forward termination to managed processes and always reap them."""

import signal
import subprocess
from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Shutdown:
    signal_number: int = 0

    def request(self, number: int, _frame: object) -> None:
        self.signal_number = number

    def check(self) -> None:
        if self.signal_number:
            raise SystemExit(128 + self.signal_number)


@contextmanager
def child(
    args: list[str],
    shutdown: Shutdown,
    *,
    cwd: Path,
    env: dict[str, str] | None = None,
    pass_fds: tuple[int, ...] = (),
    start_new_session: bool = False,
) -> Generator[subprocess.Popen, None, None]:
    shutdown.check()
    process = subprocess.Popen(
        args, cwd=cwd, env=env, pass_fds=pass_fds, start_new_session=start_new_session
    )
    try:
        yield process
    finally:
        if process.poll() is None:
            process.send_signal(shutdown.signal_number or signal.SIGTERM)
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

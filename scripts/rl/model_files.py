"""Shared paths and single-file replacement for RL checkpoints and exports."""

import os
from contextlib import contextmanager


MODEL_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "models", "rl_model",
)


def ensure_parent_dir(path):
    directory = os.path.dirname(path)
    if directory and not os.path.isdir(directory):
        os.makedirs(directory, exist_ok=True)


@contextmanager
def atomic_output(destination):
    """Publish only after the writer closes the temporary file."""
    ensure_parent_dir(destination)
    temporary_path = os.fspath(destination) + ".tmp"
    try:
        yield temporary_path
        os.replace(temporary_path, destination)
    finally:
        if os.path.exists(temporary_path):
            os.remove(temporary_path)

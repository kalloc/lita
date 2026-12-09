"""Verify historical benchmark inputs against their exact recorded source hashes.

Current files may have English-only presentation edits. The immutable snapshot
contains the original measured bytes; neither path is accepted without matching
the hash in the measurement manifest.
"""

import hashlib
from pathlib import Path
import re
import zipfile

PROJECT = Path(__file__).resolve().parent.parent
SNAPSHOT = PROJECT / "benchmarks/measured-source-snapshot.zip"


def read_measured_bytes(path, expected_sha256):
    """Return verified original bytes from the current file or saved snapshot."""
    path = Path(path).resolve()
    if not path.is_relative_to(PROJECT):
        raise ValueError(f"Measured source is outside the project: {path}")
    if re.fullmatch(r"[0-9a-f]{64}", expected_sha256) is None:
        raise ValueError("Invalid SHA-256 in the measurement manifest")
    current = path.read_bytes() if path.is_file() else None
    if current is not None and hashlib.sha256(current).hexdigest() == expected_sha256:
        return current
    relative = path.relative_to(PROJECT).as_posix()
    with zipfile.ZipFile(SNAPSHOT) as archive:
        original = archive.read(relative)
    if hashlib.sha256(original).hexdigest() != expected_sha256:
        raise ValueError(f"Snapshot source does not match the measured hash: {relative}")
    return original

#!/usr/bin/env python3
"""Install local SDK development dependencies without changing system runtimes."""
import argparse
import importlib.util
import os
import platform
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('lita_conformance_launcher', ROOT / 'conformance/run.py')
shared = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shared)


def run(command, cwd=ROOT, timeout=600):
    print('+ ' + ' '.join(map(str, command)), flush=True)
    subprocess.run(list(map(str, command)), cwd=cwd, check=True, timeout=timeout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--language', choices=['all', 'go', 'js', 'python'], default='all')
    parser.add_argument('--skip-browser', action='store_true', help='Skip Playwright browser download on non-Linux platforms.')
    args = parser.parse_args()
    selected = ['go', 'js', 'python'] if args.language == 'all' else [args.language]
    # Check runtimes before beginning installation; no language is silently skipped.
    go = shared.go_executable() if 'go' in selected else None
    npm = (os.environ.get('LITA_NPM') or shutil.which('npm')) if 'js' in selected else None
    explicit_python = os.environ.get('LITA_PYTHON')
    if 'js' in selected and not npm: raise RuntimeError('npm not found; install Node.js20+ or set LITA_NPM')
    if 'python' in selected and sys.version_info < (3, 10): raise RuntimeError('Python3.10+ is required')
    if 'python' in selected and explicit_python:
        run([explicit_python, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else "Python3.10+ is required")'])
    if go: run([go, 'mod', 'download'], ROOT / 'go')
    if npm:
        run([npm, 'ci'], ROOT / 'js')
        if platform.system() != 'Linux' and not args.skip_browser and not os.environ.get('LITA_CHROMIUM_EXECUTABLE'):
            node = os.environ.get('LITA_NODE') or shutil.which('node')
            if not node: raise RuntimeError('Node.js not found')
            run([node, str(ROOT / 'js/node_modules/playwright/cli.js'), 'install', 'chromium'], ROOT / 'js')
    if 'python' in selected:
        if explicit_python:
            # An explicit target is also the interpreter selected by the tests.
            python = explicit_python
        else:
            environment = ROOT / '.venv'
            venv.EnvBuilder(with_pip=True).create(environment)
            python = environment / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
        run([python, '-m', 'pip', '--disable-pip-version-check', 'install', '-e', str(ROOT / 'python')])
    print('Dependencies ready. Run: python3 run_tests.py', flush=True)
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (RuntimeError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)

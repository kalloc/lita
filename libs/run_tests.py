#!/usr/bin/env python3
"""Run local unit tests, real-browser tests and cross-language conformance."""
import argparse
import importlib.util
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('lita_conformance_launcher', ROOT / 'conformance/run.py')
shared = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shared)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--language', choices=['all', 'go', 'js', 'python'], default='all')
    parser.add_argument('--skip-browser', action='store_true', help='Explicitly skip real Chromium; recorded as skipped in report.')
    parser.add_argument('--conformance-only', action='store_true')
    parser.add_argument('--output', type=Path, default=ROOT / 'test-results')
    args = parser.parse_args()
    args.output = args.output.resolve()
    args.output.mkdir(parents=True, exist_ok=True)
    languages = ['go', 'js', 'python'] if args.language == 'all' else [args.language]
    report = {'format': 'lita-sdk-tests/1', 'startedAt': datetime.now(timezone.utc).isoformat(), 'languages': languages, 'passed': True, 'stages': []}

    def run(name, command, cwd, env=None, timeout=180):
        print(f'[{name}] running', flush=True)
        log = args.output / (name + '.log')
        # A failed spawn/timeout must never leave the previous run's log behind.
        log.write_text('', encoding='utf-8')
        try:
            result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout)
            log.write_text(result.stdout + ('\nSTDERR:\n' + result.stderr if result.stderr else ''), encoding='utf-8')
            stage = {'name': name, 'passed': result.returncode == 0, 'exitCode': result.returncode, 'log': log.name}
            if result.returncode: print((result.stdout + result.stderr)[-6000:], file=sys.stderr)
        except Exception as error:
            output = getattr(error, 'stdout', '') or ''
            stderr = getattr(error, 'stderr', '') or ''
            if isinstance(output, bytes): output = output.decode('utf-8', errors='replace')
            if isinstance(stderr, bytes): stderr = stderr.decode('utf-8', errors='replace')
            log.write_text(output + stderr + '\nLAUNCHER ERROR: ' + str(error) + '\n', encoding='utf-8')
            stage = {'name': name, 'passed': False, 'error': str(error), 'log': log.name}
        report['stages'].append(stage)
        report['passed'] &= stage['passed']
        print(f'[{name}] {"passed" if stage["passed"] else "FAILED"}', flush=True)
        return stage['passed']

    try:
        if not args.conformance_only:
            if 'go' in languages: run('unit-go', [shared.go_executable(), 'test', '-json', '-buildvcs=false', './...'], ROOT / 'go')
            if 'js' in languages:
                npm = os.environ.get('LITA_NPM') or shutil.which('npm')
                if not npm: raise RuntimeError('npm not found')
                run('unit-js', [npm, 'test'], ROOT / 'js')
                run('types-js', [npm, 'run', 'test:types'], ROOT / 'js')
                node = os.environ.get('LITA_NODE') or shutil.which('node')
                if not node: raise RuntimeError('Node.js not found. Set LITA_NODE or install Node.js.')
                run('session-json-renderer', [node, '--test', str(ROOT.parent / 'examples/session/json.test.mjs')], ROOT)
                if args.skip_browser:
                    report['stages'].append({'name': 'browser-js', 'skipped': True, 'reason': '--skip-browser explicitly requested'})
                else:
                    browser_receipt = ROOT / 'js/test-results/browser.json'
                    browser_receipt.unlink(missing_ok=True)
                    run('browser-js', [npm, 'run', 'test:browser'], ROOT / 'js', timeout=240)
                    if browser_receipt.exists():
                        report['browser'] = json.loads(browser_receipt.read_text(encoding='utf-8'))
            if 'python' in languages: run('unit-python', [shared.python_executable(), str(ROOT / 'python/run_tests.py')], ROOT)
        # Named JSON and numeric MessagePack share the session contract. These
        # committed example/corpus checks also run with --conformance-only.
        run('session-json-integrity', [shared.python_executable(), str(ROOT.parent / 'examples/session/test_json.py')], ROOT)
        if 'js' in languages:
            node = os.environ.get('LITA_NODE') or shutil.which('node')
            if not node: raise RuntimeError('Node.js not found. Set LITA_NODE or install Node.js.')
            run('session-examples', [node, str(ROOT.parent / 'examples/session/generate.mjs'), '--check'], ROOT)
        conformance_path = args.output / 'conformance.json'
        conformance_path.unlink(missing_ok=True)
        run('conformance', [shared.python_executable(), str(ROOT / 'conformance/run.py'), '--languages', *languages, '--output', str(conformance_path)], ROOT, timeout=240)
        if conformance_path.exists(): report['conformance'] = json.loads(conformance_path.read_text(encoding='utf-8'))
        v06_path = args.output / 'conformance-v06.json'
        v06_path.unlink(missing_ok=True)
        run('conformance-v06', [shared.python_executable(), str(ROOT / 'conformance/run_v06.py'), '--languages', *languages, '--output', str(v06_path)], ROOT, timeout=240)
        if v06_path.exists(): report['conformanceV06'] = json.loads(v06_path.read_text(encoding='utf-8'))
        json_path = args.output / 'conformance-json.json'
        json_path.unlink(missing_ok=True)
        run('conformance-json', [shared.python_executable(), str(ROOT / 'conformance/run_json.py'), '--languages', *languages, '--output', str(json_path)], ROOT, timeout=240)
        if json_path.exists(): report['conformanceJSON'] = json.loads(json_path.read_text(encoding='utf-8'))
        session_json_path = args.output / 'session-json.json'
        session_json_path.unlink(missing_ok=True)
        run('session-json', [shared.python_executable(), str(ROOT.parent / 'examples/session/check_json.py'),
                            '--languages', *languages, '--output', str(session_json_path)], ROOT, timeout=240)
        if session_json_path.exists(): report['sessionJSON'] = json.loads(session_json_path.read_text(encoding='utf-8'))
    except Exception as error:
        report['passed'] = False
        report['stages'].append({'name': 'launcher', 'passed': False, 'error': str(error)})
    report['finishedAt'] = datetime.now(timezone.utc).isoformat()
    (args.output / 'summary.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'passed': report['passed'], 'summary': str(args.output / 'summary.json')}, ensure_ascii=False), flush=True)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())

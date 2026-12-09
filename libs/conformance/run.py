#!/usr/bin/env python3
"""Run common fixtures and every producer/consumer pair against real SDK CLIs."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIBS = HERE.parent


def python_executable():
    candidate = LIBS / '.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    return os.environ.get('LITA_PYTHON') or (str(candidate) if candidate.exists() else sys.executable)


def go_executable():
    selected = os.environ.get('LITA_GO') or shutil.which('go')
    if not selected:
        raise RuntimeError('Go compiler not found. Set LITA_GO to its executable path.')
    result = subprocess.run([selected, 'version'], capture_output=True, text=True, timeout=15)
    if result.returncode or not result.stdout.startswith('go version go'):
        raise RuntimeError(f'{selected} is not a Go compiler. Set LITA_GO to the compiler executable.')
    return selected


def prepare(languages):
    config = {}
    env = os.environ.copy()
    if 'python' in languages:
        pyenv = dict(env)
        pyenv['PYTHONPATH'] = str(LIBS / 'python/src') + (os.pathsep + pyenv['PYTHONPATH'] if pyenv.get('PYTHONPATH') else '')
        config['python'] = ([python_executable(), '-m', 'lita.interop'], LIBS, pyenv)
    if 'js' in languages:
        node = os.environ.get('LITA_NODE') or shutil.which('node')
        if not node: raise RuntimeError('Node.js not found. Set LITA_NODE or install Node.js.')
        config['js'] = ([node, str(LIBS / 'js/bin/interop.mjs')], LIBS, env)
    if 'go' in languages:
        build = LIBS / '.test-build'
        build.mkdir(exist_ok=True)
        binary = build / ('lita-vectors.exe' if os.name == 'nt' else 'lita-vectors')
        result = subprocess.run([go_executable(), 'build', '-buildvcs=false', '-o', str(binary), './cmd/lita-vectors'], cwd=LIBS / 'go', capture_output=True, text=True, timeout=180)
        if result.returncode: raise RuntimeError('Go CLI build failed:\n' + result.stdout + result.stderr)
        config['go'] = ([str(binary)], LIBS / 'go', env)
    return {name: config[name] for name in languages}


def invoke(config, requests):
    command, cwd, env = config
    data = ''.join(json.dumps(request, ensure_ascii=True, separators=(',', ':')) + '\n' for request in requests)
    result = subprocess.run(command, cwd=cwd, env=env, input=data, capture_output=True, text=True, encoding='utf-8', timeout=120)
    if result.returncode:
        raise RuntimeError(f'CLI exited {result.returncode}: {result.stderr[-4000:]}')
    lines = result.stdout.splitlines()
    if len(lines) != len(requests):
        raise RuntimeError(f'CLI returned {len(lines)} lines for {len(requests)} requests; stderr={result.stderr[-2000:]}')
    return [json.loads(line) for line in lines]


def normalize(value):
    if isinstance(value, list):
        if len(value) == 2 and value[0] == 'map':
            return ['map', [[key, normalize(child)] for key, child in sorted(value[1], key=lambda pair: pair[0])]]
        return [normalize(child) for child in value]
    if isinstance(value, dict): return {key: normalize(child) for key, child in value.items()}
    return value


def brief(value):
    text = json.dumps(value, ensure_ascii=True, separators=(',', ':'))
    return text if len(text) <= 1200 else text[:1200] + f'... ({len(text)} chars)'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--languages', nargs='+', choices=['go', 'js', 'python'], default=['go', 'js', 'python'])
    parser.add_argument('--output', type=Path, default=LIBS / 'test-results/conformance.json')
    args = parser.parse_args()
    cases_path = HERE / 'cases.json'
    cases = json.loads(cases_path.read_text(encoding='utf-8'))
    languages = list(dict.fromkeys(args.languages))
    started = datetime.now(timezone.utc).isoformat()
    report = {'format': 'lita-sdk-conformance-result/1', 'startedAt': started, 'languages': languages, 'passed': False, 'checks': 0, 'failures': [], 'producerConsumer': {}, 'corpus': {'sha256': hashlib.sha256(cases_path.read_bytes()).hexdigest(), **{key: len(cases[key]) for key in ['values', 'invalid_wire', 'commands']}}}

    def check(language, name, actual, expected):
        report['checks'] += 1
        valid = isinstance(actual, dict) and actual.get('ok') is expected['ok']
        if valid and not expected['ok']:
            valid = isinstance(actual.get('error'), str) and bool(actual['error'])
        if valid and expected['ok']:
            valid = all(normalize(actual.get(key)) == normalize(value) for key, value in expected.items())
        if not valid:
            report['failures'].append({'language': language, 'case': name, 'expected': brief(expected), 'actual': brief(actual)})
        return valid

    try:
        configurations = prepare(languages)
        encoded = {}
        for language in languages:
            results = invoke(configurations[language], [{'op': 'encode', 'value': case['value']} for case in cases['values']])
            encoded[language] = {}
            for case, result in zip(cases['values'], results):
                expected = {'ok': True}
                if case['exact_encode']: expected['hex'] = case['wire_hex']
                passed = check(language, 'encode/' + case['id'], result, expected)
                if passed and isinstance(result.get('hex'), str):
                    bytes.fromhex(result['hex'])
                    encoded[language][case['id']] = result['hex']
                elif passed:
                    report['failures'].append({'language': language, 'case': 'encode/' + case['id'], 'expected': 'hex string', 'actual': brief(result)})
            print(f'{language}: encoded {len(encoded[language])}/{len(cases["values"])} vectors', flush=True)

        for consumer in languages:
            tasks = []
            for case in cases['values']:
                tasks.append(('reference/' + case['id'], {'op': 'decode', 'hex': case['wire_hex']}, {'ok': True, 'value': case['value']}, None))
                for producer in languages:
                    wire = encoded[producer].get(case['id'])
                    if wire is not None:
                        tasks.append((f'{producer}->{consumer}/{case["id"]}', {'op': 'decode', 'hex': wire}, {'ok': True, 'value': case['value']}, producer))
            for case in cases['invalid_wire']:
                recipe = case.get('recipe')
                wire = case.get('hex') if recipe is None else recipe['prefix'] + recipe['unit'] * recipe['count']
                tasks.append(('reject/' + case['id'], {'op': 'decode', 'hex': wire}, {'ok': False}, None))
            for case in cases['commands']:
                tasks.append((case['id'], case['request'], case['expect'], None))
            results = invoke(configurations[consumer], [task[1] for task in tasks])
            for (name, _, expected, producer), result in zip(tasks, results):
                passed = check(consumer, name, result, expected)
                if producer:
                    pair = report['producerConsumer'].setdefault(producer + '->' + consumer, {'checks': 0, 'passed': 0})
                    pair['checks'] += 1
                    pair['passed'] += int(passed)
            print(f'{consumer}: checked {len(tasks)} decoded values, malformed inputs and commands', flush=True)
        report['passed'] = not report['failures']
    except Exception as error:
        report['failures'].append({'stage': 'launcher', 'error': str(error)})
    report['finishedAt'] = datetime.now(timezone.utc).isoformat()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'failures': len(report['failures']), 'result': str(args.output)}, ensure_ascii=False), flush=True)
    for failure in report['failures'][:15]: print(json.dumps(failure, ensure_ascii=True), file=sys.stderr)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())

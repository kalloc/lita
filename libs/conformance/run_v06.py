#!/usr/bin/env python3
"""Verify discovery, authorization, duplex updates, and unions in every SDK."""
import argparse
import hashlib
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIBS = HERE.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--languages', nargs='+', choices=['go', 'js', 'python'], default=['go', 'js', 'python'])
    parser.add_argument('--output', type=Path, default=LIBS / 'test-results/conformance-v06.json')
    args = parser.parse_args()
    languages = list(dict.fromkeys(args.languages))
    spec = importlib.util.spec_from_file_location('lita_shared_runner', HERE / 'run.py')
    shared = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(shared)
    fixture_path = HERE / 'v06_cases.json'
    corpus = json.loads(fixture_path.read_text())
    report = {'format': 'lita-conformance-result/0.6', 'startedAt': datetime.now(timezone.utc).isoformat(),
              'languages': languages, 'passed': False, 'checks': 0, 'failures': [], 'producerConsumer': {},
              'corpus': {'sha256': hashlib.sha256(fixture_path.read_bytes()).hexdigest(),
                         'events': len(corpus['events']), 'commands': len(corpus['commands'])}}

    def check(language, name, actual, expected):
        report['checks'] += 1
        valid = isinstance(actual, dict) and actual.get('ok') is expected['ok']
        if valid and not expected['ok']:
            valid = isinstance(actual.get('error'), str) and bool(actual['error'])
        if valid and expected['ok']:
            valid = all(shared.normalize(actual.get(key)) == shared.normalize(value) for key, value in expected.items())
        if not valid:
            report['failures'].append({'language': language, 'case': name,
                                       'expected': shared.brief(expected), 'actual': shared.brief(actual)})
        return valid

    try:
        configs = shared.prepare(languages)
        encoded = {}
        for language in languages:
            tasks = [{'op': 'encode_event', 'profile': '0.6', 'direction': case['direction'], 'value': case['value']}
                     for case in corpus['events']]
            encoded[language] = {}
            for case, actual in zip(corpus['events'], shared.invoke(configs[language], tasks)):
                if check(language, 'encode/' + case['id'], actual, {'ok': True, 'hex': case['hex']}):
                    encoded[language][case['id']] = actual['hex']
            print(f'{language}: {len(encoded[language])}/{len(tasks)} profile 0.6 event encodings match', flush=True)
        for language in languages:
            tasks = [(case['id'], case['request'], case['expect'], None) for case in corpus['commands']]
            for producer in languages:
                for case in corpus['events']:
                    wire = encoded[producer].get(case['id'])
                    if wire is not None:
                        tasks.append((f'{producer}->{language}/{case["id"]}',
                                      {'op': 'decode_event', 'profile': '0.6', 'direction': case['direction'], 'hex': wire},
                                      {'ok': True, 'value': case['value']}, producer))
            for direction in ['client', 'server']:
                entries = [case for case in corpus['events'] if case['direction'] == direction]
                raw = bytes.fromhex('4c49544100060100') + b''.join(
                    len(bytes.fromhex(case['hex'])).to_bytes(4, 'big') + bytes.fromhex(case['hex']) for case in entries)
                tasks += [
                    (f'frames/{direction}/encode', {'op': 'frame_encode', 'profile': '0.6', 'direction': direction,
                      'events': [case['value'] for case in entries]}, {'ok': True, 'hex': raw.hex()}, None),
                    (f'frames/{direction}/bytewise', {'op': 'frames', 'profile': '0.6', 'direction': direction,
                      'chunks': [f'{byte:02x}' for byte in raw], 'finish': True},
                     {'ok': True, 'events': [case['value'] for case in entries]}, None),
                    (f'frames/{direction}/truncated', {'op': 'frames', 'profile': '0.6', 'direction': direction,
                      'chunks': [raw[:-1].hex()], 'finish': True}, {'ok': False}, None),
                ]
            tasks.append(('frames/reject-legacy-prefix', {'op': 'frames', 'profile': '0.6', 'chunks': ['4c49544100050100']}, {'ok': False}, None))
            passed = 0
            for (name, request, expected, producer), actual in zip(tasks, shared.invoke(configs[language], [item[1] for item in tasks])):
                valid = check(language, name, actual, expected)
                passed += int(valid)
                if producer:
                    pair = report['producerConsumer'].setdefault(producer + '->' + language, {'checks': 0, 'passed': 0})
                    pair['checks'] += 1; pair['passed'] += int(valid)
            print(f'{language}: {passed}/{len(tasks)} discovery/auth/update/union/framing checks passed', flush=True)
        report['passed'] = not report['failures']
    except Exception as error:
        report['failures'].append({'stage': 'launcher', 'error': str(error)})
    report['finishedAt'] = datetime.now(timezone.utc).isoformat()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=True, indent=2) + '\n')
    for failure in report['failures'][:20]: print(json.dumps(failure, ensure_ascii=True), flush=True)
    print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'failures': len(report['failures']),
                      'result': str(args.output)}, ensure_ascii=True), flush=True)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())

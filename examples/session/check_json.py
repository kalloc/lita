#!/usr/bin/env python3
"""Check named JSON exchanges and original MessagePack captures in all SDKs."""

import argparse
import hashlib
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PREFIX = bytes.fromhex('4c49544100060100')


def load_reference():
    spec = importlib.util.spec_from_file_location('lita_named_json_reference', ROOT / 'libs/conformance/json_shared.py')
    reference = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reference)
    return reference


REFERENCE = load_reference()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def same(actual, expected, message):
    # Preserve JSON types: Python's ordinary equality equates True with 1.
    require(json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True), message)


def reject_constant(value):
    raise ValueError(f'non-JSON constant: {value}')


def read_records(path):
    """Keep raw number lexemes: SDKs, rather than a host float, decode values."""
    data = path.read_bytes()
    require(data and data.endswith(b'\n'), f'{path.name}: incomplete final record (LF required)')
    require(b'\r' not in data, f'{path.name}: raw CR and CRLF are forbidden')
    records = []
    for number, line in enumerate(data[:-1].split(b'\n'), 1):
        require(line.strip(), f'{path.name}:{number}: empty record')
        try:
            text = line.decode('utf-8')
            value = REFERENCE.normalize_json(text)
        except (UnicodeError, ValueError) as error:
            raise ValueError(f'{path.name}:{number}: invalid JSON record') from error
        require(type(value) is dict, f'{path.name}:{number}: expected a named JSON event object')
        records.append(text)
    return records


def tagged_map(value):
    require(isinstance(value, list) and len(value) == 2 and value[0] == 'map', 'expected a tagged map')
    result = {}
    for key, child in value[1]:
        require(type(key) is int and key not in result, 'invalid or duplicate tagged map key')
        result[key] = child
    return result


def tagged_strings(value):
    require(isinstance(value, list) and len(value) == 2 and value[0] == 'array', 'expected tagged roles array')
    require(all(isinstance(item, list) and len(item) == 2 and item[0] == 'str'
                and isinstance(item[1], str) for item in value[1]), 'expected string roles')
    return [item[1] for item in value[1]]


def load_example(directory, fixture=None):
    if fixture is None:
        fixture = json.loads((ROOT / 'libs/conformance/json_cases.json').read_text(encoding='utf-8'))['examples'][directory.name]
    manifest_path = directory / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'), parse_constant=reject_constant)
    same(manifest['format'], 'lita-session-example/1', 'unexpected manifest format')
    same(manifest['profile'], '0.6', 'unexpected session profile')
    same(manifest['fixtureOnly'], True, 'expected a fixture-only manifest')
    same(manifest['scenario'], directory.name, 'scenario name differs from directory')
    same(manifest['expectedState'], 'ready', 'unexpected final session state')
    require(type(manifest['clientCached']) is bool, 'clientCached must state whether the client owns a cached descriptor')
    same(sorted(manifest['channels']), ['client', 'server'], 'unexpected channel directions')
    require(isinstance(manifest['timeline'], list) and manifest['timeline'], 'missing event timeline')

    records, captures, hashes = {}, {}, {}
    for direction, channel in manifest['channels'].items():
        same(channel['file'], f'{direction}.bin', 'unexpected capture filename')
        path = directory / f'{direction}.ndjson'
        records[direction] = read_records(path)
        same(len(records[direction]), channel['events'], f'{direction}: JSON event count differs from manifest')
        hashes[path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
        capture = (directory / channel['file']).read_bytes()
        same(len(capture), channel['bytes'], f'{direction}: capture length differs from manifest')
        same(hashlib.sha256(capture).hexdigest(), channel['sha256'], f'{direction}: capture hash differs from manifest')
        require(capture.startswith(PREFIX), f'{direction}: unexpected profile prefix')
        captures[direction] = capture

    same(len(manifest['timeline']), len(fixture['steps']), 'timeline count differs from independent JSON fixture')
    cursors, offsets, steps, json_steps = {'client': 0, 'server': 0}, {'client': len(PREFIX), 'server': len(PREFIX)}, [], []
    for index, entry in enumerate(manifest['timeline']):
        label = f'{directory.name}/timeline[{index}]'
        direction = entry['direction']
        require(direction in records, f'{label}: unknown direction')
        cursor = cursors[direction]
        require(cursor < len(records[direction]), f'{label}: missing JSON event')
        document = records[direction][cursor]
        reference = fixture['steps'][index]
        same(direction, reference['direction'], f'{label}: direction differs from JSON reference')
        same(REFERENCE.normalize_json(document), REFERENCE.normalize_json(reference['json']),
             f'{label}: JSON event differs from independent reference or is out of order')
        capture, offset = captures[direction], offsets[direction]
        same(entry['frameOffset'], offset, f'{label}: incorrect frame offset')
        same(entry['payloadOffset'], offset + 4, f'{label}: incorrect payload offset')
        require(offset + 4 <= len(capture), f'{label}: truncated frame length')
        size = int.from_bytes(capture[offset:offset + 4], 'big')
        same(size, entry['payloadBytes'], f'{label}: incorrect frame length')
        require(offset + 4 + size <= len(capture), f'{label}: truncated payload')
        same(capture[offset + 4:offset + 4 + size].hex(), entry['payloadHex'],
             f'{label}: payload differs from manifest')
        steps.append({'direction': direction, 'event': entry['event']})
        json_steps.append({'direction': direction, 'json': document})
        cursors[direction] += 1
        offsets[direction] += 4 + size
    for direction in records:
        same(cursors[direction], len(records[direction]), f'{direction}: unaccounted JSON events')
        same(offsets[direction], len(captures[direction]), f'{direction}: unaccounted binary bytes')
    same(steps, fixture['native_steps'], f'{directory.name}: native capture timeline differs from JSON source fixture')
    return {'name': directory.name, 'manifest': manifest, 'records': records,
            'captures': captures, 'steps': steps, 'json_steps': json_steps, 'fixture': fixture, 'sha256': hashes}


def load_launcher():
    spec = importlib.util.spec_from_file_location('lita_session_json_launcher', ROOT / 'libs/conformance/run.py')
    shared = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(shared)
    return shared


def tasks_for(example):
    manifest = example['manifest']
    tasks = []

    def add(name, command, expected):
        tasks.append((f'{example["name"]}/{name}', {'profile': '0.6', **command}, expected))

    for index, (entry, step) in enumerate(zip(manifest['timeline'], example['steps'])):
        add(f'encode/{index:02d}-{entry["name"]}',
            {'op': 'encode_event', 'direction': step['direction'], 'value': step['event']},
            {'ok': True, 'hex': entry['payloadHex']})
        add(f'decode/{index:02d}-{entry["name"]}',
            {'op': 'decode_event', 'direction': step['direction'], 'hex': entry['payloadHex']},
            {'ok': True, 'value': step['event']})
    for direction in example['records']:
        events = [step['event'] for step in example['steps'] if step['direction'] == direction]
        add(f'frames/{direction}', {'op': 'frame_encode', 'direction': direction, 'events': events},
            {'ok': True, 'hex': example['captures'][direction].hex()})

    descriptor_auth = tagged_map(tagged_map(manifest['descriptor'])[5])
    expected = {'ok': True, 'state': manifest['expectedState'], 'active_operations': 0,
                'subject': None, 'roles': tagged_strings(descriptor_auth[5])}
    for step in example['steps']:
        event = tagged_map(step['event'])
        if event[1] == ['int', '24']:
            principal = tagged_map(event[21])
            expected['subject'] = principal[1][1]
            expected['roles'] = tagged_strings(principal[2])
    for side in ['client', 'server']:
        command = {'op': 'protocol_session', 'side': side, 'now': manifest['clock'],
                   'steps': example['steps'], 'finish': True}
        if side == 'server' or manifest['clientCached']:
            command['descriptor'] = manifest['descriptor']
        if side == 'server':
            command['keys'] = manifest['keys']
        if 'binding' in manifest:
            command['binding'] = manifest['binding']
        add(f'session/{side}', command, expected)
        named = {**command, 'op': 'json_session'}
        fixture_steps = example['fixture']['steps']
        add(f'json-encode/{side}', named,
            {**expected, 'steps': [{'json': step['json']} for step in fixture_steps]})
        add(f'json-decode/{side}', {**named, 'steps': example['json_steps']},
            {**expected, 'steps': [{'event': step['event']} for step in fixture_steps]})
        chunks = [{'direction': step['direction'],
                   'json_chunks': [bytes([byte]).hex() for byte in (step['json'] + '\n').encode('utf-8')]}
                  for step in example['json_steps']]
        add(f'json-bytes/{side}', {**named, 'steps': chunks},
            {**expected, 'steps': [{'events': [step['event']]} for step in fixture_steps]})
    return tasks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--languages', nargs='+', choices=['go', 'js', 'python'], default=['go', 'js', 'python'])
    parser.add_argument('--examples', type=Path, default=HERE)
    parser.add_argument('--output', type=Path, default=ROOT / 'libs/test-results/session-json.json')
    args = parser.parse_args()
    languages = list(dict.fromkeys(args.languages))
    report = {'format': 'lita-session-json-check/1', 'startedAt': datetime.now(timezone.utc).isoformat(),
              'languages': languages, 'passed': False, 'checks': 0, 'examples': [], 'failures': []}
    try:
        shared = load_launcher()
        corpus = json.loads((ROOT / 'libs/conformance/v06_cases.json').read_text(encoding='utf-8'))
        named_corpus = json.loads((ROOT / 'libs/conformance/json_cases.json').read_text(encoding='utf-8'))
        directories = sorted(path.parent for path in args.examples.glob('*/manifest.json'))
        same([path.name for path in directories], sorted(corpus['examples']), 'scenario set differs from shared corpus')
        same(sorted(named_corpus['examples']), sorted(corpus['examples']), 'named JSON scenario set differs from native corpus')
        tasks = []
        for directory in directories:
            example = load_example(directory, named_corpus['examples'][directory.name])
            fixture = corpus['examples'][directory.name]
            same(example['steps'], fixture['steps'], f'{directory.name}: native exchange differs from shared scenario')
            for key, source in [('descriptor', 'descriptor'), ('keys', 'keys'), ('clock', 'now')]:
                same(example['manifest'][key], fixture[source], f'{directory.name}: fixture {key} differs')
                same(example['fixture'][source], fixture[source], f'{directory.name}: named fixture {key} differs')
            same(example['manifest']['clientCached'], fixture['client_cached'], f'{directory.name}: client cache metadata differs')
            same(example['manifest'].get('binding'), fixture.get('binding'), f'{directory.name}: header binding metadata differs')
            same(example['fixture']['client_cached'], fixture['client_cached'], f'{directory.name}: named client cache metadata differs')
            same(example['fixture'].get('binding'), fixture.get('binding'), f'{directory.name}: named header binding metadata differs')
            report['examples'].append({'name': example['name'], 'events': len(example['steps']),
                                       'channels': {side: len(events) for side, events in example['records'].items()},
                                       'sha256': example['sha256']})
            tasks.extend(tasks_for(example))
        configurations = shared.prepare(languages)
        for language in languages:
            results = shared.invoke(configurations[language], [task[1] for task in tasks])
            passed = 0
            for (name, _, expected), actual in zip(tasks, results):
                report['checks'] += 1
                valid = isinstance(actual, dict) and actual.get('ok') is True
                if valid:
                    try:
                        valid = all(REFERENCE.normalize_result(actual.get(key)) == REFERENCE.normalize_result(value)
                                    for key, value in expected.items())
                    except (TypeError, ValueError):
                        valid = False
                if valid:
                    passed += 1
                else:
                    report['failures'].append({'language': language, 'case': name,
                                               'expected': shared.brief(expected), 'actual': shared.brief(actual)})
            print(f'{language}: {passed}/{len(tasks)} named JSON, byte-stream and native capture checks passed', flush=True)
        report['passed'] = not report['failures']
    except Exception as error:
        report['failures'].append({'stage': 'fixtures-or-launcher', 'error': str(error)})
    report['finishedAt'] = datetime.now(timezone.utc).isoformat()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=True, indent=2) + '\n', encoding='utf-8')
    for failure in report['failures'][:10]:
        print(json.dumps(failure, ensure_ascii=True), flush=True)
    print(json.dumps({'passed': report['passed'], 'examples': len(report['examples']),
                      'checks': report['checks'], 'result': str(args.output)}, ensure_ascii=True), flush=True)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())

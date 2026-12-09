#!/usr/bin/env python3
"""Check binary examples with the real Go, JavaScript and Python SDK CLIs."""

import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PREFIX = bytes.fromhex('4c49544100050100')
OPCODES = {1, 16, 17, 18, 19, 20, 21, 22, 32, 33}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def equal(actual, expected, message):
    require(actual == expected, f'{message}: expected {expected!r}, got {actual!r}')


def integer(value, label):
    require(type(value) is int and value >= 0, f'{label} must be a nonnegative integer')
    return value


def digest(data):
    return hashlib.sha256(data).hexdigest()


def local_file(directory, name):
    require(isinstance(name, str) and name, 'fixture filename must be a nonempty string')
    relative = Path(name)
    require(not relative.is_absolute(), f'fixture filename must be relative: {name}')
    resolved = (directory / relative).resolve()
    require(resolved.is_relative_to(directory.resolve()), f'fixture leaves its scenario directory: {name}')
    return resolved


def tagged_map(value):
    """Inspect diagnostic metadata only; the SDKs decode every wire payload."""
    require(isinstance(value, list) and len(value) == 2 and value[0] == 'map', 'expected a tagged map')
    require(isinstance(value[1], list), 'tagged map entries must be an array')
    result = {}
    for pair in value[1]:
        require(isinstance(pair, list) and len(pair) == 2, 'invalid tagged map entry')
        key, child = pair
        require(type(key) is int and key not in result, 'invalid or duplicate tagged map key')
        result[key] = child
    return result


def load_example(directory, contract_hash):
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
    equal(manifest['format'], 'lita-binary-example/1', 'manifest format')
    equal(manifest['profile'], '0.5', 'manifest profile')
    equal(manifest['contractSha256'], contract_hash, 'exact descriptor SHA-256')
    equal(manifest['expectedState'], 'complete', 'expected terminal state')
    equal(integer(manifest['flow'], 'flow'), 1 if directory.name == 'stream' else 0, 'scenario flow')
    require(isinstance(manifest['requestId'], str) and manifest['requestId'], 'missing request ID')
    equal(set(manifest['channels']), {'client', 'server'}, 'channel directions')
    timeline = manifest['timeline']
    require(isinstance(timeline, list) and timeline, 'timeline must be a nonempty array')

    frames = {}
    entries = {'client': [], 'server': []}
    offsets = {'client': len(PREFIX), 'server': len(PREFIX)}
    for direction, channel in manifest['channels'].items():
        data = local_file(directory, channel['file']).read_bytes()
        equal(len(data), integer(channel['bytes'], 'channel bytes'), f'{direction} byte length')
        equal(digest(data), channel['sha256'], f'{direction} SHA-256')
        equal(data[:len(PREFIX)], PREFIX, f'{direction} profile prefix')
        frames[direction] = data

    previous_time = -1
    payload_files = set()
    for index, entry in enumerate(timeline):
        label = f'timeline[{index}]'
        direction = entry['direction']
        require(direction in entries, f'{label}: unknown direction')
        at_ms = integer(entry['atMs'], f'{label}.atMs')
        require(at_ms >= previous_time, f'{label}: timestamps are out of order')
        previous_time = at_ms
        op = integer(entry['op'], f'{label}.op')
        require(op in OPCODES, f'{label}: unknown opcode')
        require(isinstance(entry['name'], str) and entry['name'], f'{label}: missing event name')
        seq = integer(entry['seq'], f'{label}.seq')
        equal(seq, len(entries[direction]), f'{label}: per-direction sequence')
        event = tagged_map(entry['event'])
        equal(event.get(1), ['int', str(op)], f'{label}: event opcode')
        equal(event.get(2), ['str', manifest['requestId']], f'{label}: event request ID')
        equal(event.get(3), ['int', str(seq)], f'{label}: event sequence')
        if op == 1:
            equal(tagged_map(event[4]).get(2), ['bin', contract_hash], f'{label}: query contract')
            flow = tagged_map(event[5]).get(1, ['int', '0']) if 5 in event else ['int', '0']
            equal(flow, ['int', str(manifest['flow'])], f'{label}: query flow')
        if op == 16:
            equal(event.get(7), ['int', str(manifest['flow'])], f'{label}: server flow')

        payload_path = local_file(directory, entry['payloadFile'])
        require(payload_path not in payload_files, f'{label}: duplicate payload file')
        payload_files.add(payload_path)
        payload = payload_path.read_bytes()
        equal(len(payload), integer(entry['payloadBytes'], f'{label}.payloadBytes'), f'{label}: payload length')
        equal(digest(payload), entry['payloadSha256'], f'{label}: payload SHA-256')
        equal(payload.hex(), entry['payloadHex'], f'{label}: payload hex')

        data, offset = frames[direction], offsets[direction]
        equal(integer(entry['frameOffset'], f'{label}.frameOffset'), offset, f'{label}: frame offset')
        equal(integer(entry['payloadOffset'], f'{label}.payloadOffset'), offset + 4, f'{label}: payload offset')
        require(offset + 4 <= len(data), f'{label}: missing frame length')
        size = int.from_bytes(data[offset:offset + 4], 'big')
        equal(size, len(payload), f'{label}: u32be frame length')
        require(offset + 4 + size <= len(data), f'{label}: truncated frame payload')
        equal(data[offset + 4:offset + 4 + size], payload, f'{label}: frame/WebSocket payload equality')
        offsets[direction] += 4 + size
        entries[direction].append(entry)

    for direction, channel in manifest['channels'].items():
        equal(len(entries[direction]), integer(channel['events'], 'channel event count'), f'{direction} event count')
        require(entries[direction], f'{direction} channel must contain events')
        equal(offsets[direction], len(frames[direction]), f'{direction}: unaccounted trailing bytes')
    equal((timeline[0]['direction'], timeline[0]['op']), ('client', 1), 'first timeline event')
    equal((timeline[-1]['direction'], timeline[-1]['op']), ('server', 21), 'last timeline event')
    return {'name': directory.name, 'manifest': manifest, 'frames': frames, 'entries': entries}


def load_launcher():
    path = ROOT / 'libs/conformance/run.py'
    spec = importlib.util.spec_from_file_location('lita_binary_conformance', path)
    require(spec is not None and spec.loader is not None, f'cannot load SDK launcher: {path}')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def tasks_for(example):
    manifest = example['manifest']
    timeline = manifest['timeline']
    tasks = []

    def add(name, command, expected, error_contains=None):
        tasks.append((f'{example["name"]}/{name}', {'profile': manifest['profile'], **command}, expected, error_contains))

    def session(steps, finish=True, descendants=False):
        command = {'op': 'session', 'expected_contract': manifest['contractSha256'],
                   'steps': steps, 'finish': finish}
        if descendants:
            command['descendants_of'] = 7
        return command

    for index, entry in enumerate(timeline):
        name = f'{index + 1:02d}-{entry["direction"]}-{entry["name"]}'
        add(f'encode/{name}', {'op': 'encode_event', 'direction': entry['direction'], 'value': entry['event']},
            {'ok': True, 'hex': entry['payloadHex']})
        add(f'decode/{name}', {'op': 'decode_event', 'direction': entry['direction'], 'hex': entry['payloadHex']},
            {'ok': True, 'value': entry['event']})

    for direction, entries in example['entries'].items():
        wire = example['frames'][direction]
        events = [entry['event'] for entry in entries]
        add(f'frames/{direction}/encode', {'op': 'frame_encode', 'direction': direction, 'events': events},
            {'ok': True, 'hex': wire.hex()})
        add(f'frames/{direction}/one-byte-chunks',
            {'op': 'frames', 'direction': direction, 'chunks': [f'{byte:02x}' for byte in wire], 'finish': True},
            {'ok': True, 'events': events})
        add(f'frames/{direction}/truncated',
            {'op': 'frames', 'direction': direction, 'chunks': [wire[:-1].hex()], 'finish': True}, {'ok': False})

    # Directional files are separate captures, not the operation's event order.
    steps = [{'direction': entry['direction'], 'event': entry['event']} for entry in timeline]
    streamed = manifest['flow'] == 1
    expected = {'ok': True, 'state': manifest['expectedState']}
    if streamed:
        expected['active_descendants'] = []
    add('session/complete', session(steps, descendants=streamed), expected)

    if not streamed:
        add('session/before-complete', session(steps[:-1], finish=False), {'ok': True, 'state': 'active'})
        add('session/unfinished-eof', session(steps[:-1]), {'ok': False})
        return tasks

    cancel_index = next(index for index, entry in enumerate(timeline) if entry['op'] == 33)
    cancel = tagged_map(timeline[cancel_index]['event'])
    equal(cancel.get(11), ['int', '7'], 'stream example cancellation ID')
    equal(cancel.get(17), ['int', '1'], 'stream example cancellation target')
    through_cancel = steps[:cancel_index + 1]
    add('session/cancel-awaits-stream-end', session(through_cancel, finish=False, descendants=True),
        {'ok': True, 'state': 'active', 'active_descendants': [7]})
    add('session/unfinished-live-eof', session(through_cancel), {'ok': False})

    first_item = next(index for index, entry in enumerate(timeline) if entry['op'] == 19)
    before_item = timeline[:first_item]
    require(any(entry['op'] == 32 for entry in before_item), 'stream example must grant credit before its first item')
    without_credit = [step for entry, step in zip(before_item, steps) if entry['op'] != 32]
    add('session/no-credit-before-item', session(without_credit, finish=False, descendants=True),
        {'ok': True, 'state': 'active', 'active_descendants': [7]})
    add('session/no-credit-rejects-item', session(without_credit + [steps[first_item]], finish=False),
        {'ok': False}, error_contains='credit')
    return tasks


def brief(value):
    text = json.dumps(value, ensure_ascii=True, separators=(',', ':'))
    return text if len(text) <= 1200 else text[:1200] + f'... ({len(text)} chars)'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--languages', nargs='+', choices=['go', 'js', 'python'], default=['go', 'js', 'python'])
    parser.add_argument('--examples', type=Path, default=HERE, help='directory containing order/ and stream/ fixtures')
    args = parser.parse_args()
    languages = list(dict.fromkeys(args.languages))
    report = {'format': 'lita-binary-example-check/1', 'passed': False, 'languages': languages,
              'examples': [], 'checks': 0, 'failures': []}

    try:
        contract_hash = digest((ROOT / 'libs/contracts/pizza-query.json').read_bytes())
        examples = []
        for name in ('order', 'stream'):
            report['checks'] += 1
            try:
                example = load_example(args.examples.resolve() / name, contract_hash)
                examples.append(example)
                report['examples'].append(name)
            except Exception as error:
                report['failures'].append({'stage': 'fixtures', 'example': name, 'error': str(error)})
        require(not report['failures'], 'binary fixture metadata validation failed')
        print(f'fixtures: {len(examples)} examples, {sum(len(e["manifest"]["timeline"]) for e in examples)} events verified', flush=True)
        tasks = [task for example in examples for task in tasks_for(example)]
        launcher = load_launcher()
        configurations = launcher.prepare(languages)
        for language in languages:
            passed = 0
            try:
                results = launcher.invoke(configurations[language], [task[1] for task in tasks])
                for (name, _, expected, error_contains), actual in zip(tasks, results):
                    report['checks'] += 1
                    valid = isinstance(actual, dict) and actual.get('ok') is expected['ok']
                    if valid and expected['ok']:
                        valid = all(launcher.normalize(actual.get(key)) == launcher.normalize(value)
                                    for key, value in expected.items())
                    elif valid:
                        valid = isinstance(actual.get('error'), str) and bool(actual['error'])
                        if valid and error_contains:
                            valid = error_contains in actual['error'].lower()
                    if valid:
                        passed += 1
                    else:
                        report['failures'].append({'language': language, 'case': name,
                                                   'expected': brief(expected), 'actual': brief(actual)})
                print(f'{language}: {passed}/{len(tasks)} checks passed', flush=True)
            except Exception as error:
                report['failures'].append({'language': language, 'stage': 'CLI', 'error': str(error)})
                print(f'{language}: SDK CLI failed', flush=True)
        report['passed'] = not report['failures']
    except Exception as error:
        report['failures'].append({'stage': 'launcher', 'error': str(error)})

    for failure in report['failures'][:15]:
        print(json.dumps(failure, ensure_ascii=True), file=sys.stderr)
    print(json.dumps({**report, 'failures': len(report['failures'])}, ensure_ascii=True), flush=True)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())

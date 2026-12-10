#!/usr/bin/env python3
"""Ensure fixture verification rejects damaged named JSON transcripts."""

import json
import shutil
import tempfile
import unittest
from pathlib import Path

from check_json import HERE, load_example, tasks_for


class JSONFixtureTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='lita-session-json-')
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name) / 'anonymous-read'
        self.directory.mkdir()
        for name in ['manifest.json', 'client.ndjson', 'server.ndjson', 'client.bin', 'server.bin']:
            shutil.copyfile(HERE / 'anonymous-read' / name, self.directory / name)
        self.path = self.directory / 'server.ndjson'

    def test_complete_fixture_builds_independent_client_and_server_replays(self):
        example = load_example(self.directory)
        sessions = [command for _, command, _ in tasks_for(example) if command['op'] == 'protocol_session']
        self.assertEqual([command['side'] for command in sessions], ['client', 'server'])
        self.assertIn('descriptor', sessions[0])
        self.assertIn('keys', sessions[1])
        self.assertEqual(sessions[0]['steps'], example['steps'])
        json_sessions = [command for _, command, _ in tasks_for(example) if command['op'] == 'json_session']
        self.assertEqual(len(json_sessions), 6)
        self.assertEqual(json_sessions[1]['steps'], example['json_steps'])

    def test_cold_client_replay_does_not_inherit_the_server_descriptor(self):
        example = load_example(self.directory)
        example['manifest']['clientCached'] = False
        sessions = [command for _, command, _ in tasks_for(example) if command['op'] == 'protocol_session']
        self.assertNotIn('descriptor', sessions[0])
        self.assertIn('descriptor', sessions[1])

    def test_transport_binding_is_supplied_to_both_replays(self):
        example = load_example(self.directory)
        example['manifest']['binding'] = {'control_id': 'headers', 'requested': '00' * 32, 'accepted': '00' * 32}
        sessions = [command for _, command, _ in tasks_for(example) if command['op'] == 'protocol_session']
        for command in sessions:
            self.assertEqual(command['binding'], example['manifest']['binding'])
            self.assertIn('descriptor', command)

    def test_corrupted_event_is_rejected(self):
        lines = self.path.read_text().splitlines()
        event = json.loads(lines[-1])
        event['requestId'] = 'different-request'
        lines[-1] = json.dumps(event)
        self.path.write_text('\n'.join(lines) + '\n')
        with self.assertRaisesRegex(ValueError, 'JSON event differs'):
            load_example(self.directory)

    def test_truncated_record_is_rejected(self):
        self.path.write_bytes(self.path.read_bytes()[:-2] + b'\n')
        with self.assertRaisesRegex(ValueError, 'invalid JSON record'):
            load_example(self.directory)

    def test_missing_final_lf_is_rejected(self):
        self.path.write_bytes(self.path.read_bytes()[:-1])
        with self.assertRaisesRegex(ValueError, 'LF required'):
            load_example(self.directory)

    def test_crlf_is_rejected(self):
        self.path.write_bytes(self.path.read_bytes().replace(b'\n', b'\r\n'))
        with self.assertRaisesRegex(ValueError, 'CRLF'):
            load_example(self.directory)

    def test_duplicate_decoded_key_is_rejected(self):
        lines = self.path.read_text().splitlines()
        lines[0] = lines[0].replace('{', '{"\\u006fp":28,', 1)
        self.path.write_text('\n'.join(lines) + '\n')
        with self.assertRaisesRegex(ValueError, 'invalid JSON record'):
            load_example(self.directory)

    def test_removed_event_is_rejected(self):
        lines = self.path.read_bytes().splitlines(keepends=True)
        self.path.write_bytes(b''.join(lines[:-1]))
        with self.assertRaisesRegex(ValueError, 'JSON event count'):
            load_example(self.directory)

    def test_reordered_events_are_rejected(self):
        lines = self.path.read_bytes().splitlines(keepends=True)
        lines[-1], lines[-2] = lines[-2], lines[-1]
        self.path.write_bytes(b''.join(lines))
        with self.assertRaisesRegex(ValueError, 'JSON event differs'):
            load_example(self.directory)


if __name__ == '__main__':
    unittest.main(verbosity=2)

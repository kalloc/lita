"""Runnable named NDJSON with cached, discovery, and header negotiation."""
from lita import JSONSession, JSONLineDecoder, branch, connect, connected, discover, discovered, session_query
from schema_session import model


def run(mode):
    peers = {'client': JSONSession(None if mode == 'discovery' else model, side='client'),
             'server': JSONSession(model)}
    decoders = {'client': JSONLineDecoder(peers['server'], 'client'),
                'server': JSONLineDecoder(peers['client'], 'server')}

    def exchange(direction, event):
        record = peers[direction].encode_line(direction, event)
        restored = []
        # A transport may split a record at any byte, including inside UTF-8.
        for offset in range(0, len(record), 3):
            restored.extend(decoders[direction].feed(record[offset:offset + 3]))
        assert len(restored) == 1
        print(mode, direction, record.decode('utf-8').rstrip('\n'))
        return restored[0]

    if mode == 'headers':
        for peer in peers.values():
            peer.bind_contract('control', model.contract, model.contract)
    else:
        if mode == 'discovery':
            exchange('client', discover('schema'))
            exchange('server', discovered('schema', model))
        exchange('client', connect('control', model.contract))
        exchange('server', connected('control', model.contract))

    exchange('client', session_query('read', [branch(1, 1, {1: 'item-1'}, [1])]))
    exchange('server', {1: 16, 2: 'read', 3: 0, 6: [1], 7: 0})
    exchange('server', {1: 17, 2: 'read', 3: 1, 8: 1, 9: {1: 'item-1'}})
    exchange('server', {1: 21, 2: 'read', 3: 2, 14: 0, 15: 0, 16: {
        1: {1: 1, 2: 1, 3: 0, 4: 0}, 2: {1: 0, 2: 0, 3: 0, 4: 0},
    }})
    for decoder in decoders.values():
        decoder.finish()
    assert peers['client'].finish() == peers['server'].finish() == 'ready'


if __name__ == '__main__':
    for mode in ['cached', 'discovery', 'headers']:
        run(mode)

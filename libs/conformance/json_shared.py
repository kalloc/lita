"""Standard-library helpers for named JSON test runners and fixture checks."""
import json
import math
import struct


def config(fixture,side='server'):
    value={'op':'json_session','profile':'0.6','side':side,'now':fixture['now'],'finish':fixture.get('finish',True)}
    if side=='server' or fixture.get('client_cached',True): value['descriptor']=fixture['descriptor']
    if side=='server': value['keys']=fixture.get('keys',[])
    if fixture.get('binding') is not None: value['binding']=fixture['binding']
    return value


def outcome(fixture):
    def fields(value): return dict(value[1])
    def strings(value): return [v[1] for v in value[1]]
    auth=fields(fields(fixture['descriptor'])[5]); subject=None
    steps=fixture.get('native_steps',fixture['steps'])
    events=[fields(s['event']) for s in steps]
    bound=bool(fixture.get('binding')) or any(e[1]==['int','28'] for e in events)
    roles=strings(auth[5]) if bound else []
    for event in events:
        if event[1]==['int','24']:
            principal=fields(event[21]); subject=principal[1][1]; roles=strings(principal[2])
    state='ready' if bound else 'new'
    if bound and auth[1]==['bool',True] and subject is None: state='negotiated'
    return {'ok':True,'state':state,'active_operations':0,'subject':subject,'roles':roles}


def normalize_json(text):
    """Ignore object order while retaining bool types and f64 signed zero."""
    def pairs(items):
        result={}
        for k,v in items:
            if k in result: raise ValueError('duplicate JSON member')
            result[k]=v
        return result
    def bad(_): raise ValueError('non-finite JSON')
    value=json.loads(text,parse_int=float,parse_float=float,parse_constant=bad,object_pairs_hook=pairs)
    def visit(v):
        if type(v) is float:
            if not math.isfinite(v): raise ValueError('non-finite JSON')
            return ['$number',struct.pack('>d',v).hex()]
        if type(v) is list: return [visit(i) for i in v]
        if type(v) is dict: return {k:visit(i) for k,i in sorted(v.items())}
        return v
    return visit(value)


def normalize_result(value):
    if type(value) is list:
        if len(value)==2 and value[0]=='map': return ['map',[[k,normalize_result(v)] for k,v in sorted(value[1])]]
        return [normalize_result(v) for v in value]
    if type(value) is dict:
        return {k:normalize_json(v) if k=='json' and type(v) is str else normalize_result(v) for k,v in value.items()}
    return value

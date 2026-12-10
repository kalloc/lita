"""Independent fixture translator for named JSON 0.6.

This builds expected values from trusted fixture data. It is not a production
parser or validator and imports no SDK implementation.
"""
import base64
import copy
import json
import math
import struct

import msgpack


ENVELOPE = {1:'op',2:'requestId',3:'seq',4:'select',5:'options',6:'branches',7:'flow',8:'branchId',
            9:'data',10:'error',11:'streamId',12:'itemSeq',13:'position',14:'status',15:'reason',
            16:'summary',17:'target',18:'items',19:'descriptor',20:'token',21:'principal',
            22:'ackMode',23:'packetId',24:'contract',255:'meta'}
FLOW=['transport','credit']
MODE=['*','read','update']
ACK=['none','optional','required']
STREAM_STATUS=['success','error','cancelled']
COMPLETE_STATUS=['success','failed','cancelled','partial']
REASON=['finished','deadline','cancelled']


def tagged(value):
    if value is None: return ['null']
    if type(value) is bool: return ['bool',value]
    if type(value) is str: return ['str',value]
    if type(value) is int: return ['int',str(value)]
    if type(value) is float: return ['float64',struct.pack('>d',value).hex()]
    if type(value) is bytes: return ['bin',value.hex()]
    if isinstance(value,msgpack.ExtType):
        code,data=value
        if code==1: return ['stream',*struct.unpack('>IBB',data)]
        if code==3:
            return ['decimal',struct.unpack('>i',data[:4])[0],str(int.from_bytes(data[5:],'big')*(-1 if data[4] else 1))]
        if code==4: return ['i64',str(int.from_bytes(data,'big',signed=True))]
        if code==5: return ['u64',str(int.from_bytes(data,'big'))]
        if code==2: return ['bigint',str(int.from_bytes(data[1:],'big')*(-1 if data[0] else 1))]
        raise ValueError('unknown fixture extension')
    if type(value) is list: return ['array',[tagged(v) for v in value]]
    if type(value) is dict: return ['map',[[k,tagged(v)] for k,v in sorted(value.items())]]
    raise TypeError(type(value))


def native(value):
    tag,*args=value
    if tag=='null': return None
    if tag in ('bool','str'): return args[0]
    if tag=='int': return int(args[0])
    if tag=='float64': return struct.unpack('>d',bytes.fromhex(args[0]))[0]
    if tag=='bin': return bytes.fromhex(args[0])
    if tag=='array': return [native(v) for v in args[0]]
    if tag=='map': return {k:native(v) for k,v in args[0]}
    if tag=='stream': return msgpack.ExtType(1,struct.pack('>IBB',*args))
    if tag in ('i64','u64'): return msgpack.ExtType(4 if tag=='i64' else 5,int(args[0]).to_bytes(8,'big',signed=tag=='i64'))
    if tag=='decimal':
        exp,coefficient=args; coefficient=int(coefficient)
        return msgpack.ExtType(3,struct.pack('>i',exp)+bytes([coefficient<0])+abs(coefficient).to_bytes((abs(coefficient).bit_length()+7)//8,'big'))
    if tag=='bigint':
        number=int(args[0]); return msgpack.ExtType(2,bytes([number<0])+abs(number).to_bytes((abs(number).bit_length()+7)//8,'big'))
    raise ValueError(tag)


def document(value):
    return json.dumps(value,ensure_ascii=True,sort_keys=True,separators=(',',':'),allow_nan=False)


def record(value, fields, reverse=False):
    if reverse: return {key:value[name] for key,name in fields.items() if name in value}
    return {name:value[key] for key,name in fields.items() if key in value}


FIELD={1:'id',2:'name',3:'type'}
AUTH={1:'required',2:'issuer',3:'audience',4:'algorithms',5:'anonymousRoles',6:'tokenType'}


def descriptor_to_json(d):
    return {
        'format':d[1],
        'models':[{'id':m[1],'name':m[2],'fields':[record(f,FIELD) for f in m[3]]} for m in d[2]],
        'apis':[{'id':a[1],'name':a[2],'methods':[
            {'id':m[1],'name':m[2],'mode':MODE[m[3]],'entity':m[4],
             'arguments':[record(f,FIELD) for f in m[5]],'result':m[6],**({'input':m[7]} if 7 in m else {})}
            for m in a[3]]} for a in d[3]],
        'roles':[{'name':r[1],'grants':[{'entity':g[1],'modes':[MODE[m] for m in g[2]]} for g in r[2]]} for r in d[4]],
        'auth':record(d[5],AUTH),
        **({'unions':[{'id':u[1],'name':u[2],'variants':[record(v,FIELD) for v in u[3]]} for u in d[6]]} if 6 in d else {}),
        **({'enums':[{'id':e[1],'name':e[2],'members':[record(m,{1:'code',2:'name'}) for m in e[3]]} for e in d[7]]} if 7 in d else {}),
    }


def descriptor_from_json(d):
    return {
        1:d['format'],
        2:[{1:m['id'],2:m['name'],3:[record(f,FIELD,True) for f in m['fields']]} for m in d['models']],
        3:[{1:a['id'],2:a['name'],3:[
            {1:m['id'],2:m['name'],3:MODE.index(m['mode']),4:m['entity'],
             5:[record(f,FIELD,True) for f in m['arguments']],6:m['result'],**({7:m['input']} if 'input' in m else {})}
            for m in a['methods']]} for a in d['apis']],
        4:[{1:r['name'],2:[{1:g['entity'],2:[MODE.index(m) for m in g['modes']]} for g in r['grants']]} for r in d['roles']],
        5:record(d['auth'],AUTH,True),
        **({6:[{1:u['id'],2:u['name'],3:[record(v,FIELD,True) for v in u['variants']]} for u in d['unions']]} if 'unions' in d else {}),
        **({7:[{1:e['id'],2:e['name'],3:[record(m,{1:'code',2:'name'},True) for m in e['members']]} for e in d['enums']]} if 'enums' in d else {}),
    }


class Reference:
    def __init__(self, descriptor):
        self.set_descriptor(descriptor)
        self.operations={}

    def set_descriptor(self,d):
        self.d=d
        self.named={r[2]:(kind,r) for kind,key in [('model',2),('union',6),('enum',7)] for r in d.get(key,[])}
        self.apis={a[1]:a for a in d[3]}

    def type(self,text):
        if text.endswith('?'): return {'kind':'nullable','inner':self.type(text[:-1])}
        if text.startswith('list<'): return {'kind':'list','inner':self.type(text[5:-1])}
        if text.startswith('stream<'):
            child,mode=text[7:-1].rsplit(',',1)
            return {'kind':'stream','inner':self.type(child),'mode':['finite','open'].index(mode)}
        if text in self.named:
            kind,definition=self.named[text]
            return {'kind':kind,'name':text,'definition':definition}
        return {'kind':'scalar','name':text}

    @staticmethod
    def atom(t):
        while 'inner' in t: t=t['inner']
        return t

    def projection_native(self,t,selected):
        base=self.atom(t); members={f[1]:f for f in base['definition'][3]}; fields=[]
        for item in selected:
            ident=item[1] if type(item) is dict else item
            member=members[ident]; child=self.type(member[3]); nested=item.get(2) if type(item) is dict else None
            fields.append({'id':ident,'alias':member[2], 'plan':self.projection_native(child,nested) if nested is not None else {'type':child}})
        return {'type':t,'fields':fields}

    def selection(self,plan):
        result={}
        for f in plan.get('fields',[]):
            assert f['alias'] not in result, 'ambiguous native fixture projection'
            result[f['alias']]={'select':self.selection(f['plan'])} if 'fields' in f['plan'] else True
        return result

    def projection_json(self,t,selected):
        base=self.atom(t); byname={f[2]:f for f in base['definition'][3]}; fields=[]; numeric=[]
        for alias,value in sorted(selected.items()):
            member=byname[value.get('field',alias) if type(value) is dict else alias]
            child=self.type(member[3]); nested=value.get('select') if type(value) is dict else None
            if nested is not None:
                plan,selection=self.projection_json(child,nested); numeric.append({1:member[1],2:selection})
            else: plan={'type':child}; numeric.append(member[1])
            fields.append({'id':member[1],'alias':alias,'plan':plan})
        return {'type':t,'fields':fields},numeric

    def scalar(self,t,value,decode=False):
        if t['kind']=='enum':
            members=t['definition'][3]
            return next(m[1] for m in members if m[2]==value) if decode else next(m[2] for m in members if m[1]==value)
        name=t['name']
        if name in ('i64','u64'):
            return native([name,value]) if decode else tagged(value)[1]
        if name=='decimal':
            if decode: return native(['decimal',value['exponent'],value['coefficient']])
            _,exponent,coefficient=tagged(value)
            return {'exponent':exponent,'coefficient':coefficient}
        if name=='bytes': return base64.b64decode(value) if decode else base64.b64encode(value).decode()
        if name=='f64': return float(value)
        return value

    def full(self,t,value,decode=False):
        kind=t['kind']
        if kind=='nullable': return None if value is None else self.full(t['inner'],value,decode)
        if kind=='list': return [self.full(t['inner'],v,decode) for v in value]
        if kind=='model':
            return {(m[1] if decode else m[2]):self.full(self.type(m[3]),value[m[2] if decode else m[1]],decode) for m in t['definition'][3]}
        if kind=='union':
            member=next(m for m in t['definition'][3] if m[2 if decode else 1]==value['variant' if decode else 1])
            payload=self.full(self.type(member[3]),value['value' if decode else 2],decode)
            return {1:member[1],2:payload} if decode else {'variant':member[2],'value':payload}
        return self.scalar(t,value,decode)

    def output(self,p,value,streams,decode=False):
        t=p['type']; kind=t['kind']
        if kind=='nullable': return None if value is None else self.output({**p,'type':t['inner']},value,streams,decode)
        if kind=='list': return [self.output({**p,'type':t['inner']},v,streams,decode) for v in value]
        if kind=='stream':
            if decode:
                ident=value['streamId']; mode=['finite','open'].index(value['mode']); order=['source','readiness'].index(value['order'])
                result=native(['stream',ident,mode,order])
            else:
                _,ident,mode,order=tagged(value)
                result={'streamId':ident,'mode':['finite','open'][mode],'order':['source','readiness'][order]}
            streams[ident]={**p,'type':t['inner']}
            return result
        if kind=='model':
            return {(index+1 if decode else f['alias']):self.output(f['plan'],value[f['alias'] if decode else index+1],streams,decode) for index,f in enumerate(p['fields'])}
        if kind=='union':
            member=next(m for m in t['definition'][3] if m[2 if decode else 1]==value['variant' if decode else 1])
            child=next(f['plan'] for f in p['fields'] if f['id']==member[1])
            payload=self.output(child,value['value' if decode else 2],streams,decode)
            return {1:member[1],2:payload} if decode else {'variant':member[2],'value':payload}
        return self.scalar(t,value,decode)

    def query(self,e,decode=False):
        raw=e['select' if decode else 4]; branches=[]; plans=[]
        for branch in raw['branches' if decode else 3]:
            if decode:
                api=next(a for a in self.apis.values() if a[2]==branch['api'])
                method=next(m for m in api[3] if m[2]==branch['method'])
                args={a[1]:self.full(self.type(a[3]),branch['args'][a[2]],True) for a in method[5]}
                if branch['select']:
                    plan,selected=self.projection_json(self.type(method[6]),branch['select'])
                else: plan,selected=None,[]
                branches.append({1:api[1],2:method[1],3:args,4:selected})
            else:
                api=self.apis[branch[1]]; method=next(m for m in api[3] if m[1]==branch[2])
                args={a[2]:self.full(self.type(a[3]),branch[3][a[1]]) for a in method[5]}
                plan=self.projection_native(self.type(method[6]),branch[4]) if branch[4] else None
                branches.append({'api':api[2],'method':method[2],'args':args,'select':self.selection(plan) if plan else {}})
            plans.append({'method':method,'plan':plan})
        self.operations[e['requestId' if decode else 2]]={'branches':plans,'streams':{}}
        if decode: return {1:raw['format'],3:branches,**({2:bytes.fromhex(raw['contract'])} if 'contract' in raw else {})}
        return {'format':raw[1],'branches':branches,**({'contract':raw[2].hex()} if 2 in raw else {})}

    def event(self,e,decode=False):
        op=e['op' if decode else 1]; ident=e['requestId' if decode else 2]
        mapping={**ENVELOPE,23:'lastPacketId' if op==35 else 'packetId'}
        byname={name:key for key,name in mapping.items()}
        raw={byname[k]:v for k,v in e.items()} if decode else e
        result={}
        if op in (1,4): query=self.query(e,decode)
        operation=self.operations.get(ident)
        for key,value in raw.items():
            if key==4: value=query
            elif key==5: value={1:FLOW.index(value['flow'])} if decode and 'flow' in value else ({'flow':FLOW[value[1]]} if not decode and 1 in value else {})
            elif key==7: value=FLOW.index(value) if decode else FLOW[value]
            elif key==9:
                if op in (4,34):
                    t=self.type(operation['branches'][0]['method'][7]); t=t['inner'] if op==34 else t
                    value=self.full(t,value,decode)
                elif op==17:
                    plan=operation['branches'][raw[8]-1]['plan']
                    value=None if plan is None else self.output(plan,value,operation['streams'],decode)
                elif op==19: value=self.output(operation['streams'][raw[11]],value,operation['streams'],decode)
                else: raise ValueError('unexpected fixture data')
            elif key==10: value=record(value,{1:'code',2:'message',3:'retryable'},decode)
            elif key==14:
                choices=STREAM_STATUS if op==20 else COMPLETE_STATUS
                value=choices.index(value) if decode else choices[value]
            elif key==15: value=REASON.index(value) if decode else REASON[value]
            elif key==16:
                value={(index if decode else name):record(value[name if decode else index],fields,decode) for index,name,fields in [
                    (1,'roots',{1:'total',2:'succeeded',3:'failed',4:'cancelled'}),
                    (2,'streams',{1:'opened',2:'succeeded',3:'failed',4:'cancelled'})]}
            elif key==17: value=['request','stream'].index(value) if decode else ['request','stream'][value]
            elif key==19: value=descriptor_from_json(value) if decode else descriptor_to_json(value)
            elif key==21: value=record(value,{1:'subject',2:'roles',3:'expiresAt'},decode)
            elif key==22: value=ACK.index(value) if decode else ACK[value]
            elif key==24: value=bytes.fromhex(value) if decode else value.hex()
            elif key==255: assert value=={}
            result[key if decode else mapping[key]]=value
        if op in (21,22): self.operations.pop(ident,None)
        return result


def translate_fixture(fixture):
    encoder=Reference(native(fixture['descriptor'])); decoder=Reference(native(fixture['descriptor']))
    steps=[]
    for step in fixture['steps']:
        named=encoder.event(native(step['event']))
        decoded=decoder.event(copy.deepcopy(named),True)
        steps.append({**step,'event':tagged(decoded),'json':document(named)})
    return {**fixture,'steps':steps,'native_steps':copy.deepcopy(fixture['steps'])}


def normalize_json(text):
    """Object-order independent comparison, retaining bool and f64 signed zero."""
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

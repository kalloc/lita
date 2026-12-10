#!/usr/bin/env python3
"""Build independent named-JSON fixtures and hostile-input regression cases."""
import argparse
import copy
import hashlib
import json
import struct
from pathlib import Path

import generate_v06 as source
from json_reference import Reference, descriptor_to_json, document, native, tagged, translate_fixture
from json_shared import config, outcome


HERE=Path(__file__).resolve().parent


def scalar_fixture(ratio=-0.0):
    fields=[('id','string'),('signed','i64'),('unsigned','u64'),('amount','decimal'),('ratio','f64'),
            ('blob','bytes'),('flag','bool'),('count','i32'),('size','u32'),('tag','Status'),
            ('child','Child'),('many','list<Child>'),('maybe','Child?'),('choice','Choice'),
            ('events','stream<Child,finite>'),('__proto__','string'),('constructor','string'),
            ('\ue000','string'),('😀','string'),('2','string'),('10','string')]
    desc={1:1,2:[{1:1,2:'Root',3:[{1:i+1,2:n,3:t} for i,(n,t) in enumerate(fields)]},
                  {1:2,2:'Child',3:[{1:1,2:'id',3:'string'},{1:2,2:'label',3:'string'}]}],
          3:[{1:1,2:'Test',3:[{1:1,2:'read',3:1,4:1,5:[],6:'Root'}]}],
          4:[{1:'viewer',2:[{1:0,2:[1]}]}],
          5:{1:False,2:'',3:'',4:[],5:['viewer'],6:'lita+jwt'},
          6:[{1:1,2:'Choice',3:[{1:1,2:'child',3:'Child'},{1:2,2:'text',3:'string'}]}],
          7:[{1:1,2:'Status',3:[{1:1,2:'active'},{1:2,2:'paused'}]}]}
    selected=[1,2,3,4,5,6,7,8,9,10,{1:11,2:[2,1]},{1:12,2:[1,2]},
              {1:13,2:[1]},{1:14,2:[{1:1,2:[2]},2]},{1:15,2:[2,1]},16,17,18,19,20,21]
    data={1:'root',2:source.i64(-9223372036854775808),3:source.u64(18446744073709551615),
          4:source.decimal(-4,1234500),5:ratio,6:b'\x00\xff',7:True,8:-2147483648,9:4294967295,10:1,
          11:{1:'nested',2:'child-1'},12:[{1:'child-2',2:'list'}],13:None,
          14:{1:1,2:{1:'variant-child'}},15:source.stream(88,0),16:'ordinary proto',17:'ordinary constructor',
          18:'private-use',19:'astral',20:'two',21:'ten'}
    steps=source.handshake(desc)+[
        source.c(source.call(desc,'typed',1,{},selected)),source.s(source.start('typed')),
        source.s(source.result('typed',1,data)),
        source.s(source.event(19,'typed',2,**{'11':88,'12':0,'9':{1:'Привет 😀',2:'child-stream'}})),
        source.s(source.event(20,'typed',3,**{'11':88,'14':0})),source.s(source.complete('typed',4,1))]
    return {'descriptor':tagged(desc),'keys':[],'now':source.NOW,'client_cached':True,'finish':True,
            'steps':[{**s,'event':tagged(s['event'])} for s in steps]}


def build():
    v06=json.loads((HERE/'v06_cases.json').read_text())
    examples={name:translate_fixture(f) for name,f in v06['examples'].items()}
    extra={name:translate_fixture(scalar_fixture(value)) for name,value in [
        ('typed-negative-zero',-0.0),('typed-fraction',0.1),
        ('typed-min-subnormal',float.fromhex('0x0.0000000000001p-1022')),
        ('typed-max-finite',float.fromhex('0x1.fffffffffffffp+1023'))]}
    commands=[]

    def add(name,request,expect=None,ok=True):
        commands.append({'id':name,'request':request,'expect':expect if expect is not None else {'ok':ok}})

    def decode_request(fixture,side='server'):
        return {**config(fixture,side),'steps':[{'direction':s['direction'],'json':s['json'],
                 **({'now':s['now']} if 'now' in s else {})} for s in fixture['steps']]}

    def expected_decode(fixture):
        return {**outcome(fixture),'steps':[{'event':s['event']} for s in fixture['steps']]}

    for name,fixture in {**examples,**extra}.items():
        for side in ('server','client'):
            encoded={**config(fixture,side),'steps':fixture['native_steps']}
            add(f'encode/{name}/{side}',encoded,{**outcome(fixture),'steps':[{'json':s['json']} for s in fixture['steps']]})
            add(f'decode/{name}/{side}',decode_request(fixture,side),expected_decode(fixture))
            # Use real endpoint directionality, preserving each endpoint's own
            # numeric projection order instead of comparing accidental slots.
            ref=Reference(native(fixture['descriptor'])); mixed=[]; expected=[]
            for original,named in zip(fixture['native_steps'],fixture['steps']):
                outgoing=original['direction']==side
                if outgoing:
                    native_event=native(original['event']) if side=='client' else native(named['event'])
                    wire=ref.event(native_event)
                    mixed.append({'direction':original['direction'],'event':tagged(native_event)})
                    expected.append({'json':document(wire)})
                else:
                    event=ref.event(json.loads(named['json']),True)
                    mixed.append({'direction':original['direction'],'json':named['json']})
                    expected.append({'event':tagged(event)})
            add(f'endpoint/{name}/{side}',{**config(fixture,side),'steps':mixed},{**outcome(fixture),'steps':expected})

    base=examples['anonymous-read']
    # Dict ordering has no semantic effect, including discovery descriptor maps.
    def reverse_dicts(v):
        if type(v) is dict: return {k:reverse_dicts(x) for k,x in reversed(list(v.items()))}
        if type(v) is list: return [reverse_dicts(x) for x in v]
        return v
    for name in ('anonymous-read','discovery-read','duplex-update','union-payment-read'):
        fixture=examples[name]; request=decode_request(fixture)
        for step in request['steps']: step['json']=json.dumps(reverse_dicts(json.loads(step['json'])),ensure_ascii=False,separators=(',',':'))
        add('ordering/'+name,request,expected_decode(fixture))

    # Named aliases are retained in the codec context; duplicate native field
    # selections cannot silently overwrite a dictionary entry.
    fixture=extra['typed-negative-zero']; desc=native(fixture['descriptor'])
    connection=fixture['steps'][:2]
    alias_query={'op':1,'requestId':'aliases','seq':0,'select':{'format':1,'branches':[
        {'api':'Test','method':'read','args':{},'select':{
            'first':{'field':'id'},'second':{'field':'id'},'__proto__':{'field':'id'},
            '2':{'field':'id'},'10':{'field':'id'},'\ue000':{'field':'id'},'😀':{'field':'id'},
            'nested':{'field':'child','select':{'title':{'field':'label'},'identifier':{'field':'id'}}}}}]}}
    named_alias=[*(json.loads(s['json']) for s in connection),alias_query,
        {'op':16,'requestId':'aliases','seq':0,'branches':[1],'flow':'transport'},
        {'op':17,'requestId':'aliases','seq':1,'branchId':1,'data':{
            **{key:'root-id' for key in alias_query['select']['branches'][0]['select'] if key!='nested'},
            'nested':{'title':'child-label','identifier':'child-id'}}},
        {'op':21,'requestId':'aliases','seq':2,'status':'success','reason':'finished','summary':{
            'roots':{'total':1,'succeeded':1,'failed':0,'cancelled':0},
            'streams':{'opened':0,'succeeded':0,'failed':0,'cancelled':0}}}]
    alias_ref=Reference(desc); alias_steps=[]
    for row in named_alias:
        direction='client' if row['op'] in (1,5) else 'server'
        alias_steps.append({'direction':direction,'json':document(row),'event':tagged(alias_ref.event(copy.deepcopy(row),True))})
    alias_fixture={**fixture,'steps':alias_steps,'native_steps':[{'direction':s['direction'],'event':s['event']} for s in alias_steps]}
    for side in ('server','client'):
        add('aliases/decode/'+side,decode_request(alias_fixture,side),expected_decode(alias_fixture))
    mixed=[{'direction':s['direction'],'json':s['json']} if s['direction']=='client'
           else {'direction':s['direction'],'event':s['event']} for s in alias_steps]
    add('aliases/server-response', {**config(alias_fixture),'steps':mixed},
        {**outcome(alias_fixture),'steps':[{'event':s['event']} if s['direction']=='client' else {'json':s['json']} for s in alias_steps]})

    duplicate=copy.deepcopy(v06['examples']['anonymous-read'])
    raw=[{**s,'event':native(s['event'])} for s in duplicate['steps']]
    query=raw[2]['event']; query[4][3][0][4]=[1,1]
    result=raw[4]['event']; original_item=result[9][0]
    result[9]=[{1:original_item[1],2:original_item[1]}]
    duplicate['steps']=[{**s,'event':tagged(s['event'])} for s in raw]
    add('encode/reject-ambiguous-native-projection',{**config(duplicate),'steps':duplicate['steps']},ok=False)

    # Named NDJSON framing: chunk boundaries split tokens, records, and UTF-8.
    for name in ('anonymous-read','typed-negative-zero','discovery-read'):
        fixture=({**examples,**extra})[name]; request=config(fixture); request['steps']=[]; results=[]
        for s in fixture['steps']:
            wire=(json.dumps(json.loads(s['json']),ensure_ascii=False,separators=(',',':'))+'\n').encode()
            widths=[1,2,3,7,17,64]; chunks=[]; offset=0; index=0
            while offset<len(wire):
                width=widths[index%len(widths)]; chunks.append(wire[offset:offset+width].hex()); offset+=width; index+=1
            request['steps'].append({'direction':s['direction'],'json_chunks':chunks})
            results.append({'events':[s['event']]})
        add('ndjson/chunked/'+name,request,{**outcome(fixture),'steps':results})
    line_request={**config(base),'steps':[{**s,'line':True} for s in base['native_steps']]}
    add('ndjson/encode-lines',line_request,{**outcome(base),'steps':[{'json':s['json']+'\n'} for s in base['steps']]})
    batch=decode_request(base); batch['steps']=batch['steps'][:3]+[{
        'direction':'server','json_chunks':[''.join(s['json']+'\n' for s in base['steps'][3:]).encode().hex()]}]
    add('ndjson/coalesced-responses',batch,{**outcome(base),'steps':[
        *({'event':s['event']} for s in base['steps'][:3]),{'events':[s['event'] for s in base['steps'][3:]]}]})

    def bad_json(name,fixture,index,mutate=None,text=None):
        request=decode_request(fixture)
        if mutate is not None:
            value=json.loads(request['steps'][index]['json']); mutate(value)
            request['steps'][index]['json']=document(value)
        else: request['steps'][index]['json']=text
        add('reject/'+name,request,ok=False)

    first=base['steps'][0]['json']
    bad_json('duplicate-envelope',base,0,text=first[:-1]+',"op":5}')
    bad_json('escaped-duplicate-envelope',base,0,text=first[:-1]+',"o\\u0070":5}')
    bad_json('integer-fraction-lexeme',base,0,text=first.replace('"seq":0','"seq":0.0'))
    bad_json('integer-exponent-lexeme',base,0,text=first.replace('"seq":0','"seq":0e0'))
    bad_json('integer-negative-zero',base,0,text=first.replace('"seq":0','"seq":-0'))
    bad_json('trailing-document',base,0,text=first+' {}')
    bad_json('bom-document',base,0,text='\ufeff'+first)
    bad_json('tagged-test-array',base,0,text=json.dumps(base['native_steps'][0]['event']))
    bad_json('numeric-envelope-keys',base,0,text=document({'1':5,'2':'control','3':0,'24':json.loads(first)['contract']}))
    for name,mutation in [
        ('unknown-envelope',lambda v:v.update(extra=1)),
        ('nonempty-meta',lambda v:v.update(meta={'trace':'x'})),
        ('short-contract',lambda v:v.update(contract='00')),
        ('uppercase-contract',lambda v:v.update(contract=v['contract'].upper())),
        ('wrong-op-type',lambda v:v.update(op='connect')),
    ]: bad_json(name,base,0,mutation)
    # Empty metadata is represented as an ordinary dictionary.
    empty=decode_request(base); row=json.loads(empty['steps'][0]['json']); row['meta']={}; empty['steps'][0]['json']=document(row)
    expected=expected_decode(base); native_first=native(expected['steps'][0]['event']); native_first[255]={}; expected['steps'][0]['event']=tagged(native_first)
    add('metadata/empty-object',empty,expected)

    for name,mutation in [
        ('unknown-api',lambda v:v['select']['branches'][0].update(api='Missing')),
        ('unknown-method',lambda v:v['select']['branches'][0].update(method='Missing')),
        ('numeric-argument-name',lambda v:v['select']['branches'][0]['args'].update({'1':'kitchen-1'})),
        ('unknown-selection',lambda v:v['select']['branches'][0]['select'].update(unknown=True)),
        ('false-selector',lambda v:v['select']['branches'][0]['select'].update(id=False)),
        ('selection-list',lambda v:v['select']['branches'][0].update(select=['id'])),
        ('empty-selection-key',lambda v:v['select']['branches'][0]['select'].update({'':True})),
    ]: bad_json(name,base,2,mutation)
    for name,mutation in [
        ('unknown-output-member',lambda v:v['data'][0].update(unknown=True)),
        ('missing-output-member',lambda v:v['data'][0].pop('id')),
        ('positional-output-array',lambda v:v.update(data=[list(v['data'][0].values())])),
        ('numeric-output-member',lambda v:v['data'][0].update({'1':'pizza-1'})),
        ('unpaired-output-surrogate',lambda v:v['data'][0].update(id='\ud800')),
    ]: bad_json(name,base,4,mutation)
    result=json.loads(base['steps'][4]['json'])
    result_text=document(result); needle='"id":'+document(result['data'][0]['id'])
    bad_json('duplicate-output-member',base,4,text=result_text.replace(needle,needle+','+needle,1))
    bad_json('escaped-duplicate-output',base,4,text=result_text.replace(needle,needle+',"\\u0069d":'+document(result['data'][0]['id']),1))

    typed=extra['typed-negative-zero']
    for name,mutation in [
        ('i64-number',lambda v:v['data'].update(signed=1)),
        ('i64-leading-zero',lambda v:v['data'].update(signed='01')),
        ('i64-negative-zero',lambda v:v['data'].update(signed='-0')),
        ('i64-overflow',lambda v:v['data'].update(signed='9223372036854775808')),
        ('u64-negative',lambda v:v['data'].update(unsigned='-1')),
        ('u64-overflow',lambda v:v['data'].update(unsigned='18446744073709551616')),
        ('i32-overflow',lambda v:v['data'].update(count=2147483648)),
        ('u32-boolean',lambda v:v['data'].update(size=True)),
        ('decimal-coefficient-number',lambda v:v['data']['amount'].update(coefficient=1234500)),
        ('decimal-coefficient-leading-zero',lambda v:v['data']['amount'].update(coefficient='01234500')),
        ('decimal-extra-key',lambda v:v['data']['amount'].update(value='123.45')),
        ('base64-unused-bits',lambda v:v['data'].update(blob='AB==')),
        ('base64-missing-padding',lambda v:v['data'].update(blob='AP8')),
        ('enum-code-instead-of-name',lambda v:v['data'].update(tag=1)),
        ('unknown-enum-member',lambda v:v['data'].update(tag='missing')),
        ('unknown-union-variant',lambda v:v['data']['choice'].update(variant='missing')),
        ('union-extra-member',lambda v:v['data']['choice'].update(variantId=1)),
        ('missing-nested-member',lambda v:v['data']['child'].pop('label')),
        ('stream-wrong-mode',lambda v:v['data']['events'].update(mode='open')),
        ('stream-unknown-key',lambda v:v['data']['events'].update(type='Child')),
    ]: bad_json(name,typed,4,mutation)
    bad_json('non-finite-f64',typed,4,text=typed['steps'][4]['json'].replace('"ratio":-0.0','"ratio":1e9999'))
    bad_json('tagged-f64-object',typed,4,lambda v:v['data'].update(ratio={'bits':'8000000000000000'}))

    # A regex end anchor in some hosts can match before a final line terminator.
    # Canonical scalar strings require end-of-input, not end-of-line.
    for ending_name,ending in [('lf','\n'),('cr','\r'),('crlf','\r\n'),
                               ('line-separator','\u2028'),('paragraph-separator','\u2029')]:
        bad_json('contract-trailing-'+ending_name,base,0,
                 lambda v,suffix=ending:v.update(contract=v['contract']+suffix))
        for field,label in [('signed','i64'),('unsigned','u64'),('blob','base64')]:
            bad_json(label+'-trailing-'+ending_name,typed,4,
                     lambda v,key=field,suffix=ending:v['data'].update({key:v['data'][key]+suffix}))
        bad_json('coefficient-trailing-'+ending_name,typed,4,
                 lambda v,suffix=ending:v['data']['amount'].update(coefficient=v['data']['amount']['coefficient']+suffix))

    unary=examples['unary-update']; update_index=next(i for i,s in enumerate(unary['steps']) if native(s['event'])[1]==4)
    bad_json('unknown-input-member',unary,update_index,lambda v:v['data'].update(extra=True))
    bad_json('missing-input-member',unary,update_index,lambda v:v['data'].pop('id'))
    bad_json('numeric-input-member',unary,update_index,lambda v:v['data'].update({'1':'order-105'}))
    duplex=examples['duplex-update']; input_index=next(i for i,s in enumerate(duplex['steps']) if native(s['event'])[1]==34)
    bad_json('input-tuple',duplex,input_index,lambda v:v.update(data=list(v['data'].values())))
    union=examples['union-payment-read']; union_result=next(i for i,s in enumerate(union['steps']) if native(s['event'])[1]==17)
    bad_json('union-numeric-variant',union,union_result,lambda v:v['data'].update(variant=2))

    for name,wire in [
        ('missing-final-lf',base['steps'][-1]['json'].encode()),
        ('truncated-record',base['steps'][-1]['json'][:-1].encode()),
        ('empty-line',b'\n'),('whitespace-line',b' \t\n'),
        ('crlf',(base['steps'][-1]['json']+'\r\n').encode()),
    ]:
        request=decode_request(base); request['steps'][-1]={'direction':'server','json_chunks':[wire.hex()]}
        add('reject/ndjson-'+name,request,ok=False)
    request=decode_request(base)
    invalid=(base['steps'][4]['json']+'\n').encode().replace(result['data'][0]['id'].encode(),b'\xff',1)
    request['steps'][4]={'direction':'server','json_chunks':[invalid.hex()]}
    add('reject/ndjson-invalid-utf8',request,ok=False)

    no_cache=decode_request(base,'client'); no_cache.pop('descriptor')
    add('reject/cached-client-without-schema',no_cache,ok=False)
    unbound=decode_request(base); unbound['steps']=unbound['steps'][2:]
    add('reject/application-before-negotiation',unbound,ok=False)
    bad_auth=decode_request(duplex)
    for step in bad_auth['steps']:
        row=json.loads(step['json'])
        if row['op']==3: row['token']=row['token'][:-2]+'AA'; step['json']=document(row); break
    add('reject/invalid-jwt-without-fallback',bad_auth,ok=False)

    return {'format':'lita-json-conformance/0.6','examples':examples,'extra_examples':extra,'commands':commands}


def main():
    parser=argparse.ArgumentParser(description=__doc__); parser.add_argument('--check',action='store_true'); args=parser.parse_args()
    result=build(); text=json.dumps(result,ensure_ascii=True,separators=(',',':'))+'\n'
    path=HERE/'json_cases.json'
    if args.check:
        if not path.exists() or path.read_text()!=text: raise SystemExit('Named JSON corpus is stale')
    else: path.write_text(text)
    print(json.dumps({'checked':args.check,'examples':len(result['examples']),'extraExamples':len(result['extra_examples']),
                      'commands':len(result['commands']),'sha256':hashlib.sha256(text.encode()).hexdigest()}))


if __name__=='__main__': main()

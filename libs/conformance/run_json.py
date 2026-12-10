#!/usr/bin/env python3
"""Verify named JSON against independent vectors and every SDK producer/consumer pair."""
import argparse
import hashlib
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path

from json_shared import config, outcome, normalize_result


HERE=Path(__file__).resolve().parent
LIBS=HERE.parent


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--languages',nargs='+',choices=['go','js','python'],default=['go','js','python'])
    parser.add_argument('--output',type=Path,default=LIBS/'test-results/conformance-json.json')
    args=parser.parse_args(); languages=list(dict.fromkeys(args.languages))
    spec=importlib.util.spec_from_file_location('lita_shared_runner',HERE/'run.py')
    shared=importlib.util.module_from_spec(spec); spec.loader.exec_module(shared)
    path=HERE/'json_cases.json'; corpus=json.loads(path.read_text())
    transcripts={**corpus['examples'],**corpus['extra_examples']}
    report={'format':'lita-json-conformance-result/0.6','startedAt':datetime.now(timezone.utc).isoformat(),
            'languages':languages,'passed':False,'checks':0,'failures':[],'producerConsumer':{},
            'corpus':{'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'commands':len(corpus['commands']),
                      'examples':len(corpus['examples']),'typedTranscripts':len(corpus['extra_examples'])}}

    def check(language,name,actual,expected):
        report['checks']+=1
        valid=type(actual) is dict and actual.get('ok') is expected['ok']
        try:
            if valid and not expected['ok']: valid=isinstance(actual.get('error'),str) and bool(actual['error'])
            if valid and expected['ok']:
                valid=all(normalize_result(actual.get(k))==normalize_result(v) for k,v in expected.items())
        except Exception:
            valid=False
        if not valid: report['failures'].append({'language':language,'case':name,'expected':shared.brief(expected),'actual':shared.brief(actual)})
        return valid

    try:
        configurations=shared.prepare(languages); encoded={}
        for language in languages:
            results=shared.invoke(configurations[language],[c['request'] for c in corpus['commands']])
            encoded[language]={}; passed=0
            for case,result in zip(corpus['commands'],results):
                good=check(language,case['id'],result,case['expect']); passed+=good
                if good and case['id'].startswith('encode/') and case['id'].endswith('/server'):
                    name=case['id'][7:-7]
                    encoded[language][name]=[s['json'] for s in result['steps']]
            print(f'{language}: {passed}/{len(results)} named JSON command checks passed',flush=True)
        for consumer in languages:
            tasks=[]
            for producer in languages:
                for name,fixture in transcripts.items():
                    wire=encoded[producer].get(name)
                    if wire is None: continue
                    for side in ('server','client'):
                        request={**config(fixture,side),'steps':[
                            {'direction':s['direction'],'json':text,**({'now':s['now']} if 'now' in s else {})}
                            for s,text in zip(fixture['steps'],wire)]}
                        expected={**outcome(fixture),'steps':[{'event':s['event']} for s in fixture['steps']]}
                        tasks.append((f'{producer}->{consumer}/{name}/{side}',producer,request,expected))
            passed=0
            for (name,producer,_,expected),actual in zip(tasks,shared.invoke(configurations[consumer],[t[2] for t in tasks])):
                good=check(consumer,name,actual,expected); passed+=good
                pair=report['producerConsumer'].setdefault(producer+'->'+consumer,{'checks':0,'passed':0})
                pair['checks']+=1; pair['passed']+=good
            print(f'{consumer}: {passed}/{len(tasks)} producer/consumer JSON sessions passed',flush=True)
        report['passed']=not report['failures']
    except Exception as error:
        report['failures'].append({'stage':'launcher','error':str(error)})
    report['finishedAt']=datetime.now(timezone.utc).isoformat()
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(report,ensure_ascii=True,indent=2)+'\n')
    for failure in report['failures'][:20]: print(json.dumps(failure,ensure_ascii=True),flush=True)
    print(json.dumps({'passed':report['passed'],'checks':report['checks'],'failures':len(report['failures']),'result':str(args.output)}),flush=True)
    return 0 if report['passed'] else 1


if __name__=='__main__': raise SystemExit(main())

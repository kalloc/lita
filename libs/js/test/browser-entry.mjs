import { runSmoke } from './smoke.mjs';
import { runV06Smoke } from './v06-smoke.mjs';
import corpus from '../../conformance/v06_cases.json';
import jsonCorpus from '../../conformance/json_cases.json';
globalThis.LitaSDKSmoke = async () => {
  const legacy = runSmoke(), v06 = await runV06Smoke(corpus), json = await runV06Smoke(jsonCorpus);
  return { ...legacy, assertions: legacy.assertions + v06.assertions + json.assertions, legacyAssertions: legacy.assertions, v06, json };
};

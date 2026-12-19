"""Offline contract examples only. Requires existing jsonschema with Draft202012Validator.
No network, server, model, database, renderer, fixture login or deployment.
"""
import copy
import json
from pathlib import Path

from jsonschema import Draft202012Validator

base = Path(__file__).resolve().parent
schema = json.loads((base / 'BuilderTurn.schema.json').read_text(encoding='utf-8'))
Draft202012Validator.check_schema(schema)
validator = Draft202012Validator(schema)
examples = [json.loads(p.read_text(encoding='utf-8')) for p in sorted((base / 'examples').glob('*.json'))]
if len(examples) != 6:
    raise ValueError('Expected six turns')
for turn in examples:
    validator.validate(turn)

# The examples deliberately use only a subset of operations. This is a fixture oracle.
original, edit, answer, _, _, insert = examples
draft = copy.deepcopy(original)
doc = draft['document']
sections = doc['pages'][0]['sections']
for operation in edit['operations']:
    if operation['op'] == 'setTheme':
        doc['theme'] = operation['theme']
    elif operation['op'] == 'replaceText' and operation['target'] == 'intro' and operation['field'] == 'heading':
        sections[0]['heading'] = operation['value']
    else:
        raise ValueError('Unexpected example operation')
expected = copy.deepcopy(original)
expected['document']['theme']['palette'] = 'midnight'
expected['document']['pages'][0]['sections'][0]['heading'] = 'A better ride starts here.'
if draft != expected:
    raise ValueError('Edit changed unrelated copy')
validator.validate(draft)
if set(answer['evidence']) != {i['id'] for i in sections[1]['items']}:
    raise ValueError('Incorrect evidence IDs')
insertion = insert['operations'][0]
if insertion['page'] != 'home' or insertion['after'] != sections[1]['id']:
    raise ValueError('Wrong insertion point')
sections.insert(2, insertion['section'])
validator.validate(draft)
if [s['id'] for s in sections] != ['intro','repairs','questions','prepare']:
    raise ValueError('Section order changed')

# These must all fail shape validation. Business rules are separate checks.
bad = [
    dict(original, published=True),
    dict(answer, versionId='unexpected'),
    dict(original, document=dict(original['document'], pages=[])),
    dict(original, document=dict(original['document'], theme='raw CSS')),
    {'kind':'edit', 'operations':[], 'assumptions':[]},
    {'kind':'edit', 'operations':[{'op':'publish'}], 'assumptions':[]},
    {'kind':'edit', 'operations':[{'op':'removeSection','target':'../path'}], 'assumptions':[]},
    {'kind':'edit', 'operations':[{'op':'renameSite','name':'a'*81}], 'assumptions':[]},
    {'kind':'answer', 'answer':'   ', 'evidence':[]},
    {'kind':'create', 'document':{'html':'<div>hello</div>'}, 'assumptions':[]},
    {'kind':'clarify', 'question':'Which color?', 'operations':[]},
    {'kind':'unsupported','reason':'paid_upgrade'}
]
for i, item in enumerate(bad, 1):
    if validator.is_valid(item):
        raise ValueError(f'Invalid example {i} was accepted')
print(f'PASS | {len(examples)} valid turns, {len(bad)} invalid turns, edit scope, evidence and insertion order')

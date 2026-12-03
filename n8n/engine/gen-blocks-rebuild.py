"""Generate the WC Blocks Rebuild workflow source.

Code-node bodies are embedded as JSON string literals, never as template literals:
a backtick template eats backslashes, which silently destroys every regex in the
body and leaves a workflow that looks right and rejects everything.
"""
import json, pathlib

SRC = pathlib.Path(__file__).resolve().parent


def js(name):
    body = (SRC / f'{name}.js').read_text()
    lit = json.dumps(body)
    assert json.loads(lit) == body, f'{name} does not round-trip'
    return lit


TPL = """import {{ workflow, node, trigger, ifElse }} from '@n8n/workflow-sdk';

const hook = trigger({{
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {{ name: 'Rebuild In', parameters: {{ httpMethod: 'POST', path: 'wc-blocks-rebuild', responseMode: 'responseNode', options: {{}} }}, position: [0, 0] }},
  output: [{{ body: {{}} }}]
}});

const readBookings = node({{
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {{
    name: 'Read Bookings',
    alwaysOutputData: true,
    parameters: {{ resource: 'row', operation: 'get', dataTableId: {{ __rl: true, mode: 'id', value: 'eVSnYteTsWQJGsqO' }}, returnAll: true, filters: {{}} }},
    position: [220, 0]
  }},
  output: [{{ carid: 1 }}]
}});

const build = node({{
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {{ name: 'Build Blocks', parameters: {{ jsCode: {build} }}, position: [440, 0] }},
  output: [{{ carid: 1, rebuilt_at: 'x' }}]
}});

const haveBlocks = ifElse({{
  version: 2.2,
  config: {{
    name: 'Have Blocks',
    parameters: {{
      conditions: {{
        options: {{ caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }},
        conditions: [{{ id: 'have-blocks', leftValue: '={{{{ $json.__empty === true || !$json.rebuilt_at }}}}', rightValue: false, operator: {{ type: 'boolean', operation: 'equals' }} }}],
        combinator: 'and'
      }},
      options: {{}}
    }},
    position: [660, 0]
  }}
}});

const clearOld = node({{
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {{
    name: 'Clear Old',
    executeOnce: true,
    alwaysOutputData: true,
    parameters: {{
      resource: 'row',
      operation: 'deleteRows',
      dataTableId: {{ __rl: true, mode: 'id', value: 'e6Kn9rmAbUrLHEUp' }},
      matchType: 'allConditions',
      filters: {{ conditions: [{{ keyName: 'rebuilt_at', condition: 'neq', keyValue: '={{{{ $json.rebuilt_at }}}}' }}] }},
      options: {{}}
    }},
    position: [880, -100]
  }},
  output: [{{}}]
}});

const restore = node({{
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {{ name: 'Restore Blocks', parameters: {{ jsCode: {restore} }}, position: [1100, -100] }},
  output: [{{ carid: 1 }}]
}});

const insert = node({{
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {{
    name: 'Write Blocks',
    alwaysOutputData: true,
    parameters: {{
      resource: 'row',
      operation: 'insert',
      dataTableId: {{ __rl: true, mode: 'id', value: 'e6Kn9rmAbUrLHEUp' }},
      columns: {{ mappingMode: 'defineBelow', value: {{ carid: '={{{{ $json.carid }}}}', fleetno: '={{{{ $json.fleetno }}}}', categoryid: '={{{{ $json.categoryid }}}}', pickup_iso: '={{{{ $json.pickup_iso }}}}', dropoff_iso: '={{{{ $json.dropoff_iso }}}}', pickup_locid: '={{{{ $json.pickup_locid }}}}', dropoff_locid: '={{{{ $json.dropoff_locid }}}}', nonrevenue: '={{{{ $json.nonrevenue }}}}', source: '={{{{ $json.source }}}}', rebuilt_at: '={{{{ $json.rebuilt_at }}}}' }} }},
      options: {{ optimizeBulk: true }}
    }},
    position: [1320, -100]
  }},
  output: [{{ id: 1 }}]
}});

const summarise = node({{
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {{ name: 'Summarise', executeOnce: true, parameters: {{ jsCode: {summarise} }}, position: [1540, -100] }},
  output: [{{ httpStatus: 200, response: {{}} }}]
}});

const emptyReply = node({{
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {{ name: 'Nothing To Do', executeOnce: true, parameters: {{ jsCode: {nothing} }}, position: [1100, 140] }},
  output: [{{ httpStatus: 500, response: {{}} }}]
}});

const reply = node({{
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.1,
  config: {{ name: 'Rebuild Out', parameters: {{ respondWith: 'json', responseCode: '={{{{ $json.httpStatus }}}}', responseBody: '={{{{ JSON.stringify($json.response) }}}}', options: {{}} }}, position: [1760, 0] }},
  output: [{{}}]
}});

export default workflow('wc-blocks-rebuild', 'WC Blocks Rebuild')
  .add(hook)
  .to(readBookings)
  .to(build)
  .to(haveBlocks
    .onTrue(clearOld.to(restore.to(insert.to(summarise.to(reply)))))
    .onFalse(emptyReply.to(reply)));
"""

out = TPL.format(
    build=js('build-blocks'),
    restore=js('restore-blocks'),
    summarise=js('summarise-blocks'),
    nothing=js('nothing-to-do'),
)
(SRC / 'blocks-rebuild.gen.js').write_text(out)
print('written', len(out), 'bytes')

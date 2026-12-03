"""Generate the WC Availability workflow source.

The Code node body is embedded as a JSON string literal. A backtick template
literal would eat the backslashes and silently break every regex in it.
"""
import json, pathlib

SRC = pathlib.Path(__file__).resolve().parent
ORIGINS = 'https://waka-campa.github.io,https://wakacampa.com,https://www.wakacampa.com'


def js(name):
    body = (SRC / f'{name}.js').read_text()
    lit = json.dumps(body)
    assert json.loads(lit) == body, f'{name} does not round-trip'
    return lit


TPL = """import {{ workflow, node, trigger }} from '@n8n/workflow-sdk';

const hook = trigger({{
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {{
    name: 'Avail In',
    parameters: {{ httpMethod: 'POST', path: 'availability', responseMode: 'responseNode', options: {{ allowedOrigins: '{origins}' }} }},
    position: [0, 0]
  }},
  output: [{{ body: {{}} }}]
}});

const readFleet = node({{
  type: 'n8n-nodes-base.httpRequest',
  version: 4.2,
  config: {{
    name: 'Read Fleet',
    parameters: {{
      method: 'POST',
      url: 'https://services.leadconnectorhq.com/objects/custom_objects.vehicle_fleets/records/search',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendHeaders: true,
      headerParameters: {{ parameters: [{{ name: 'Version', value: '2021-07-28' }}] }},
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{{{ JSON.stringify({{ locationId: "wMnxsKTekNKeaukJxYh8", page: 1, pageLimit: 200 }}) }}}}',
      options: {{}}
    }},
    credentials: {{ httpHeaderAuth: {{ id: 'E3oAwKSekfBUVmED', name: 'GHL PIT (Authorization header)' }} }},
    position: [220, 0]
  }},
  output: [{{ records: [] }}]
}});

const readBlocks = node({{
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {{
    name: 'Read Blocks',
    alwaysOutputData: true,
    parameters: {{ resource: 'row', operation: 'get', dataTableId: {{ __rl: true, mode: 'id', value: 'e6Kn9rmAbUrLHEUp' }}, returnAll: true, filters: {{}} }},
    position: [440, 0]
  }},
  output: [{{ carid: 1 }}]
}});

const readSettings = node({{
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {{
    name: 'Read Settings',
    executeOnce: true,
    alwaysOutputData: true,
    parameters: {{ resource: 'row', operation: 'get', dataTableId: {{ __rl: true, mode: 'id', value: '649Xtp31mtdHFkrS' }}, returnAll: true, filters: {{}} }},
    position: [660, 0]
  }},
  output: [{{ skey: 'x', svalue: 'y' }}]
}});

const compute = node({{
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {{ name: 'Compute', parameters: {{ jsCode: {avail} }}, position: [880, 0] }},
  output: [{{ httpStatus: 200, response: {{}} }}]
}});

const reply = node({{
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.1,
  config: {{
    name: 'Avail Out',
    parameters: {{ respondWith: 'json', responseCode: '={{{{ $json.httpStatus }}}}', responseBody: '={{{{ JSON.stringify($json.response) }}}}', options: {{}} }},
    position: [1100, 0]
  }},
  output: [{{}}]
}});

export default workflow('wc-availability', 'WC Availability')
  .add(hook)
  .to(readFleet)
  .to(readBlocks)
  .to(readSettings)
  .to(compute)
  .to(reply);
"""

out = TPL.format(avail=js('availability'), origins=ORIGINS)
(SRC / 'availability.gen.js').write_text(out)
print('written', len(out), 'bytes')

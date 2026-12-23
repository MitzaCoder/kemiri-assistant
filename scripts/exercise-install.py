"""Run only on disposable installs. Supply a local streaming model and approve a tool."""
import base64
import json
import os
import re
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

state = Path('/var/lib/kemiri-assistant')
private = state / 'canary'
accounts = state / '.agent-skill-accounts'
probe = (f'test ! -e {private} && test ! -e {accounts} && '
         'test -z "$CHECK_SECRET" && echo grants-ok')
model = {'provider': 'kemiri-local', 'id': 'test-model'}


class Provider(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        if self.path == '/page':
            self.wfile.write(b'<title>VM page</title>')
        else:
            self.wfile.write(b'{"data":[{"id":"test-model","context_length":65536}]}')

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['content-length'])))
        if self.path != '/v1/chat/completions':
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        last = body['messages'][-1]
        if body.get('tools') and last['role'] == 'user':
            command = probe
            if 'approval-request' in str(last['content']):
                command = 'rm -f obsolete-test-file && echo grants-ok'
            if 'plot-request' in str(last['content']):
                command += (' && python3 -c "import matplotlib.pyplot as p; '
                            "p.plot([1,2]); p.savefig('chart.png')\"")
            function = {'name': 'bash', 'arguments': json.dumps({'command': command})}
            delta = {'tool_calls': [{'index': 0, 'id': 'call_check', 'type': 'function', 'function': function}]}
            finish = 'tool_calls'
        else:
            answer = 'OK'
            if last['role'] == 'tool':
                print('Tool result:', str(last['content'])[:500], flush=True)
                answer = 'verified-result' if 'grants-ok' in str(last['content']) else 'failed-result'
            delta, finish = {'content': answer}, 'stop'
        for part, reason in [({'role': 'assistant'}, None), (delta, None), ({}, finish)]:
            chunk = {'id': 'chatcmpl-test', 'model': model['id'], 'object': 'chat.completion.chunk',
                     'choices': [{'index': 0, 'delta': part, 'finish_reason': reason}]}
            self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
        self.wfile.write(b'data: [DONE]\n\n')


origin = os.environ.get('TEST_ORIGIN', 'http://127.0.0.1:3000')
headers = {'Content-Type': 'application/json', 'Origin': origin}


def api(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    with urlopen(Request(origin + '/api/' + path, data, headers), timeout=60) as response:
        if path == 'auth/pair':
            headers['Authorization'] = 'Bearer ' + response.headers['set-auth-token']
        return json.loads(response.read() or 'null')


def verify(chat):
    for _ in range(90):
        transcript = str(api(f'sessions/{chat}/transcript'))
        if 'verified-result' in transcript:
            return
        time.sleep(1)
    raise AssertionError(transcript[-1000:])


def approve(address):
    chat = api('sessions', {'model': model, 'thinkingLevel': 'off'})['id']
    api(f'sessions/{chat}/messages', {'text': 'approval-request'})
    with urlopen(Request(origin + f'/api/sessions/{chat}/events', headers=headers), timeout=30) as events:
        for line in events:
            if not line.startswith(b'data: '):
                continue
            event = json.loads(line[6:])
            if event.get('uiRequests'):
                request = event['uiRequests'][0]
                break
            if event.get('type') == 'ui_request':
                request = event['request']
                break
        else:
            raise AssertionError('No approval requested')

    # Use the web command, not the native JSON API. SvelteKit identifies
    # chat.remote.ts by its path hash and encodes arguments with devalue.
    args = [{'sessionId': 1, 'requestId': 2, 'response': 3}, chat, request['id'], {'confirmed': 4}, True]
    payload = base64.urlsafe_b64encode(json.dumps(args).encode()).decode().rstrip('=')
    data = json.dumps({'payload': payload, 'refreshes': []}).encode()
    endpoint = origin + '/_app/remote/qqmagt/respondToUi'
    host = address.split('://')[1]

    def respond(authority, source):
        sent = dict(headers, Host=authority, Origin=source)
        sent['X-Forwarded-Host'] = 'unlisted.invalid'
        sent['X-Forwarded-Proto'] = 'http' if address.startswith('https:') else 'https'
        try:
            with urlopen(Request(endpoint, data, sent), timeout=20) as response:
                return response.status
        except HTTPError as error:
            message = error.read().decode()
            assert 'KEMIRI_ASSISTANT_PUBLIC_URLS' in message and '.invalid' not in message
            return error.code

    assert respond('unlisted.invalid', 'https://unlisted.invalid') == 403
    assert respond(host, 'https://other.invalid') == 403
    assert respond(host, address) == 200
    verify(chat)
    print('Approved and verified via', address, flush=True)


if __name__ == '__main__':
    offer = subprocess.check_output([os.environ.get('TEST_CLI', 'kemiri-assistant'), 'pair'], text=True)
    api('auth/pair', {'token': re.search(r'#token=([\w-]+)', offer)[1]})
    setup = api('setup')
    assert setup['step'] == 'model' and setup['tools']
    if '--approval-only' not in sys.argv:
        assert setup['browser']
    server = ThreadingHTTPServer(('127.0.0.1', 0), Provider)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    api('setup', {'action': 'connect', 'address': f'http://127.0.0.1:{server.server_port}', 'key': '', 'id': model['id']})
    assert api('setup', {'action': 'continue'})['step'] == 'name'
    api('setup', {'action': 'name', 'name': 'Sparrow'})
    api('setup', {'action': 'finish'})
    approve(origin)
    approve('https://assistant.test')  # preserved public Host after TLS termination
    if '--approval-only' in sys.argv:
        sys.exit(0)
    chat = api('sessions', {'model': model, 'thinkingLevel': 'off'})['id']
    api(f'sessions/{chat}/messages', {'text': 'plot-request'})
    verify(chat)
    assert (state / 'agent/workspace/chart.png').read_bytes().startswith(b'\x89PNG')
    task = api('tasks', {'task': {'title': 'VM task', 'prompt': 'test grants', 'sessionId': None,
                                  'model': model, 'schedule': {'kind': 'cron', 'cron': '1 1 1 1 *'}}})
    verify(api(f"tasks/{task['id']}/run", {})['sessionId'])
    Path('/root/session').write_text(headers['Authorization'])

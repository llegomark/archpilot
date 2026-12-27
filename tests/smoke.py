"""Exercise the real release server without running upgrades or network checks."""

import http.client
import json
from pathlib import Path
import os
import select
import subprocess
import sys
from tempfile import TemporaryDirectory


def get(path, status=200, headers=None):
    conn = http.client.HTTPConnection('127.0.0.1', 8787, timeout=40)
    try:
        conn.request('GET', path, headers={} if headers is None else headers)
        response = conn.getresponse()
        body = response.read()
        assert response.status == status, (path, response.status)
        assert response.getheader('Cache-Control') == 'no-store'
        print(path, response.status, len(body), flush=True)
        return body
    finally:
        conn.close()


def api(name):
    return json.loads(get('/api/' + name, headers={'X-ArchPilot': '1'}))


def exercise(program, directory):
    server = subprocess.Popen([program], cwd=directory, env=dict(os.environ, XDG_STATE_HOME=directory),
                              stdout=subprocess.PIPE, text=True)
    try:
        assert select.select([server.stdout], [], [], 5)[0], 'startup timed out'
        assert 'http://127.0.0.1:8787/' in server.stdout.readline()
        assert b'<title>ArchPilot</title>' in get('/')
        assert b'trackUpgrade' in get('/app.js')
        assert b'export' in get('/panels.js')
        get('/package.blood', 404)
        get('/api/history', 403)
        get('/api/sample', 403, {'X-ArchPilot': '1', 'Sec-Fetch-Site': 'cross-site'})
        assert 'phase' in api('upgrade')
        assert api('previews')['busy'] is None
        assert 'locked' in api('readiness')
        assert 'network' in api('sample')
        assert 'kernel' in api('machine')
        assert 'boot' in api('diagnostics')
        for name in ['dependencies', 'packages', 'processes']:
            rows = api(name)
            if rows is not None:
                assert len(rows) > 0
                if name == 'processes':
                    assert set(rows[0]) == {'pid', 'name', 'rss', 'cpu', 'state'}
        timeline = api('history')
        if timeline['current']:
            assert timeline['saved']
            assert api('history')['events'] == timeline['events']
            assert (Path(directory) / 'archpilot/history.json').stat().st_mode & 0o077 == 0
        assert api('reports') == []
    finally:
        server.terminate()
        try:
            assert server.wait(timeout=8) == 0
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
            raise


if __name__ == '__main__':
    with TemporaryDirectory() as directory:
        exercise(Path(sys.argv[1] if len(sys.argv) > 1 else './archpilot').resolve(), directory)

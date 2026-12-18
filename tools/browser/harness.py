"""Playwright harness for browser checks: serves the repo at http://app.local/ through a
route (no web server needed) and opens the application page.

    from harness import open_app
    with open_app() as (pg, ctx):
        pg.evaluate("window.openscadGui.run('addCube')")

Needs `pip install playwright` and a Chromium (CHROME env: its path; default: the one
Playwright installed). window.openscadGui is the app object (project, scene, run(cmd), …).
"""
import contextlib, mimetypes, os, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]


def handler(route):
    path = route.request.url.split('app.local/', 1)[1].split('?')[0]
    f = ROOT / path
    if not f.is_file():
        return route.fulfill(status=404, body='not found')
    ct = 'text/javascript' if f.suffix == '.js' else mimetypes.guess_type(str(f))[0] or 'application/octet-stream'
    route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': ct})


@contextlib.contextmanager
def open_app(width=1700, height=1100, page='web/openscad-gui.html'):
    with sync_playwright() as p:
        kw = {'args': ['--use-gl=swiftshader', '--enable-unsafe-swiftshader']}
        if os.environ.get('CHROME'):
            kw['executable_path'] = os.environ['CHROME']
        br = p.chromium.launch(**kw)
        ctx = br.new_context(viewport={'width': width, 'height': height}, accept_downloads=True)
        ctx.route('http://app.local/**', handler)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(f'http://app.local/{page}')
        pg.wait_for_timeout(900)
        pg.evaluate("document.getElementById('desktop-banner')?.remove()")
        try:
            yield pg, ctx
        finally:
            for e in errors:
                print('PAGE ERROR:', e)
            br.close()

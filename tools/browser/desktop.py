"""The browser harness with a stand-in for the desktop backend: OpenSCAD really runs (from
the PATH), files are real, dialogs answer with the paths given. For the functions that a
plain browser page does not have: rendering, export, imported STL files, the slicers.

    from desktop import open_desktop
    with open_desktop(open_file='/tmp/part.stl') as (pg, log):
        pg.evaluate("window.openscadGui.run('addTemplate')")

`log`: the programs started ('openscad' runs, 'launch' of a slicer). Run this file with an
STL as argument for an example: STL rebuild reads it and says what it found.
"""
import base64, contextlib, json, os, pathlib, subprocess, sys, tempfile
from playwright.sync_api import BrowserContext
from harness import open_app

MOCK = """
const ok = async () => () => {};
const win = { onCloseRequested: ok, onDragDropEvent: ok, setTitle() {} };
window.__TAURI__ = {
  core: { invoke: (c, a) => window.__py(c, a || {}) }, event: { listen: ok },
  webview: { getCurrentWebview: () => win }, window: { getCurrentWindow: () => win }, webviewWindow: { getCurrentWebviewWindow: () => win },
  dialog: { open: async () => window.__open || %s, save: async () => window.__save || %s },
};
"""


@contextlib.contextmanager
def open_desktop(open_file=None, save_file=None, prefs=None, width=2560, height=1400):
    tmp, log = tempfile.mkdtemp(prefix='openscad-gui-') + '/', []

    def backend(cmd, a):
        path = pathlib.Path(a['path']) if a.get('path') else None
        if cmd == 'path_exists': return path.exists()
        if cmd == 'read_text': return path.read_text()
        if cmd == 'write_text': path.write_text(a['text']); return None
        if cmd == 'read_base64': return base64.b64encode(path.read_bytes()).decode()
        if cmd == 'write_base64': path.write_bytes(base64.b64decode(a['data'])); return None
        if cmd == 'temp_dir': return tmp
        if cmd == 'find_openscad': return 'openscad'
        if cmd == 'openscad_version': return 'OpenSCAD version 2021.01'
        if cmd == 'load_prefs': return json.dumps({'reopenLast': False, **(prefs or {})})
        if cmd == 'find_slicer': return sys.executable  # (any file that exists)
        if cmd == 'launch_program': log.append(('launch', a['exe'], a['args'])); return None
        if cmd == 'run_openscad':
            r = subprocess.run(['openscad', *a['args']], capture_output=True, text=True)
            log.append(('openscad', a['args'], r.returncode))
            return {'code': r.returncode, 'stdout': r.stdout, 'stderr': r.stderr, 'cancelled': False}
        return None

    new_page = BrowserContext.new_page

    def with_backend(self, *args, **kw):
        self.expose_function('__py', backend)
        self.add_init_script(MOCK % (json.dumps(open_file), json.dumps(save_file)))
        return new_page(self, *args, **kw)

    BrowserContext.new_page = with_backend
    try:
        with open_app(width, height) as (pg, _):
            yield pg, log
    finally:
        BrowserContext.new_page = new_page


if __name__ == '__main__':
    with open_desktop(open_file=os.path.abspath(sys.argv[1])) as (pg, log):
        pg.evaluate("window.openscadGui.run('addTemplate')")
        pg.wait_for_timeout(4000)
        pg.locator('button', has_text='Find the round holes').click()
        pg.wait_for_timeout(1500)
        print(pg.locator('#rebuild-panel').inner_text())
        print(log)

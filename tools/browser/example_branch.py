"""Example browser check (v002.5): open a .scad, right-click an object that is not in the
model, Show this branch, the Note box, File comment, Save the view as PNG.
    python3 tools/browser/example_branch.py
"""
import pathlib, tempfile
from harness import open_app

SCAD = '''part = "base"; // [base, lid]
grid = true;
// lid
if (part == "lid") translate([0, 0, 10]) cube([20, 20, 2]);
if (!grid) {
  // no grid ball
  sphere(4);
}
'''
tmp = pathlib.Path(tempfile.mkdtemp()) / 'sel.scad'
tmp.write_text(SCAD)
tree = "[...document.querySelectorAll('#tree .row')].map(r => r.innerText.replace(/\\n/g, ' ') + (r.classList.contains('inactive') ? ' [off]' : '')).join(' | ')"
with open_app() as (pg, ctx):
    with pg.expect_file_chooser() as fc:
        pg.evaluate("window.openscadGui.run('open')")
    fc.value.set_files(str(tmp)); pg.wait_for_timeout(800)
    print('tree:', pg.evaluate(tree))
    pg.locator('#tree .row', has_text='lid').first.click(button='right'); pg.wait_for_timeout(300)
    pg.locator('.mb-popup .mb-item', has_text='Show this branch').click(); pg.wait_for_timeout(300)
    print('after:', pg.evaluate("window.openscadGui.project.params.map(q => q.name + '=' + JSON.stringify(q.expr.v))"))
    pg.locator('#tree .row', has_text='no grid ball').first.click(); pg.wait_for_timeout(200)
    pg.locator('button:has-text("Show it")').click(); pg.wait_for_timeout(300)
    pg.locator('textarea.note-box').fill('first line\nsecond line'); pg.locator('textarea.note-box').blur()
    pg.wait_for_timeout(300)
    print(pg.evaluate('window.openscadGui.gen.text'))
    with pg.expect_download() as dl:
        pg.evaluate("window.openscadGui.run('saveImage')")
    print('png:', dl.value.suggested_filename)

#!/bin/bash
# Runs a self-test script inside the real desktop application (Linux, no screen needed):
# the app starts, waits 4 s, runs the script in its page; the script reports with
# window.__TAURI__.core.invoke('selftest_report', { text }), which prints and quits.
#   tools/selftest/run.sh script.js        (builds the debug app first if needed)
set -e
here=$(cd "$(dirname "$0")" && pwd)
app="$here/../../src-tauri/target/debug/openscad-gui"
(cd "$here/../../src-tauri" && cargo build -q)
OPENSCAD_GUI_SELFTEST="$(realpath "$1")" timeout "${2:-180}" xvfb-run -a "$app" 2>/dev/null | grep -v '^$'

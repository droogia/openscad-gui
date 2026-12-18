#!/bin/bash
# Downloads the corpus of OpenSCAD files used to check the file reader and the code
# generator (about 265 files): OpenSCAD's own examples and five public libraries.
#   tools/fetch-corpus.sh [dir]      (default: corpus/ in the repo, ignored by git)
set -e
dest=${1:-$(dirname "$0")/../corpus}
mkdir -p "$dest/src" && cd "$dest"
if [ ! -d ex ]; then
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/openscad/openscad.git oscad
  (cd oscad && git sparse-checkout set examples)
  mv oscad/examples ex && rm -rf oscad
fi
cd src
for r in openscad/MCAD nophead/Mendel90 josefprusa/PrusaMendel Obijuan/obiscad rcolyer/threads-scad; do
  [ -d "$(basename $r)" ] || git clone -q --depth 1 "https://github.com/$r.git"
done
echo "corpus in $(cd .. && pwd): ex/ and src/"

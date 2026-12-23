#!/usr/bin/env bash
# install_diffvg.sh — build pydiffvg into scripts/bestiary/.venv
# (CPU DiffVG; CUDA optional if torch.cuda is available at build time).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
VENV="$HERE/.venv"
BUILD="${DIFFVG_BUILD_DIR:-/tmp/diffvg-bestiary}"

if [[ ! -x "$VENV/bin/python" ]]; then
  uv venv --python 3.11 "$VENV"
fi
# shellcheck disable=SC1091
source "$VENV/bin/activate"
uv pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
uv pip install numpy pillow scikit-image svgwrite svgpathtools cssutils matplotlib scipy

if [[ ! -d "$BUILD/.git" ]]; then
  rm -rf "$BUILD"
  git clone --depth 1 --recursive https://github.com/BachiLi/diffvg.git "$BUILD"
fi
# modern pybind11 (upstream ships an ancient one that breaks on py3.11+)
if [[ ! -f "$BUILD/pybind11/include/pybind11/pybind11.h" ]] || \
   ! grep -q "PYBIND11_VERSION_MAJOR 2" "$BUILD/pybind11/include/pybind11/detail/common.h" 2>/dev/null; then
  rm -rf "$BUILD/pybind11"
  git clone --depth 1 --branch v2.13.6 https://github.com/pybind/pybind11.git "$BUILD/pybind11"
fi

PY="$VENV/bin/python"
PYROOT="$(python -c 'import sys; print(sys.base_prefix)')"
rm -rf "$BUILD/build_cpu" && mkdir -p "$BUILD/build_cpu"
(
  cd "$BUILD/build_cpu"
  cmake .. \
    -DCMAKE_BUILD_TYPE=Release \
    -DDIFFVG_CUDA=0 \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DPython_ROOT_DIR="$PYROOT" \
    -DPython_INCLUDE_DIR="$PYROOT/include/python3.11" \
    -DPython_LIBRARY="$PYROOT/lib/libpython3.11.so" \
    -DPYTHON_EXECUTABLE="$PY" \
    -DPYTHON_INCLUDE_DIR="$PYROOT/include/python3.11" \
    -DPYTHON_LIBRARY="$PYROOT/lib/libpython3.11.so"
  cmake --build . -j"$(nproc)"
)

SITE="$VENV/lib/python3.11/site-packages"
rsync -a --delete "$BUILD/pydiffvg/" "$SITE/pydiffvg/"
cp -f "$BUILD/build_cpu"/diffvg*.so "$SITE/"
python -c "import pydiffvg, torch; print('pydiffvg ok · torch', torch.__version__)"
echo "installed → $SITE"

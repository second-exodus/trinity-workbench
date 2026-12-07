#!/bin/sh
# Trinity launcher for macOS and Linux: double-click it, or start it with `sh trinity-setup.sh`.
# Steps: make sure Node.js and git exist, clone the engine into .trinity/ when it is not there
# yet (a freshly cloned project has none), then pass control to the engine's dropin.js.
# Running it twice does no harm: steps already done are skipped and no file gets overwritten.

here=$(dirname "$0")
cd "$here" || exit 1

dropin=.trinity/trinity-app/engine/dropin.js

need() {
  # $1 = command, $2 = where to get it
  command -v "$1" >/dev/null 2>&1 && return 0
  echo "Cannot find $1. Please install it ($2) and start this script once more."
  exit 1
}

need node "LTS release from https://nodejs.org"
need git "https://git-scm.com"

if [ ! -f "$dropin" ]; then
  echo "Trinity is not here yet - downloading it ..."
  if ! git clone -- "{{TRINITY_URL}}" .trinity; then
    echo "Download of Trinity failed - the git output above says why."
    exit 1
  fi
fi

exec node "$dropin" "$(pwd)" "$@"

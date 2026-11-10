#!/bin/sh
# Sumo_Runner dispatcher: run | prepare-network | build-demand. `exec` keeps the Python process
# as tini's child so SIGTERM reaches it.
set -eu

if [ -r /opt/simtj/sumo.env ]; then
  # shellcheck disable=SC1091
  . /opt/simtj/sumo.env
  export SUMO_HOME
fi

usage() {
  echo "usage: simtj-entrypoint {run|prepare-network|build-demand}" >&2
}

if [ "$#" -lt 1 ]; then
  usage
  exit 64
fi

command="$1"
shift
case "${command}" in
  run) exec python -m simtj_runner.task "$@" ;;
  prepare-network) exec python -m simtj_geoprep.task "$@" ;;
  build-demand) exec python -m simtj_demand.task "$@" ;;
  *)
    usage
    exit 64
    ;;
esac

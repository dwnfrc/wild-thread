#!/usr/bin/env bash
# make image-check: runs the release image (wild-thread:local, from make image) as docs/04_deployment-procedure.md,
# section 4 does, in the shared and the local mode, and goes through はじめる → コメント → 管理画面で見る with
# e2e/image.spec.ts. The image runs with no network at all, so anything it would fetch from outside (fonts, a package
# Bun installs on the fly) fails here; the spec's browser joins the image's own network to reach it on localhost.
set -euo pipefail

image=wild-thread:local
e2e=wild-thread-e2e:local
uid="$(id -u)"
gid="$(id -g)"
work="$(mktemp -d)"
shared=wild-thread-image-check-shared
local=wild-thread-image-check-local

cleanup() {
  docker rm -fv "$shared" "$local" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
# Left over from a run that was stopped halfway.
docker rm -fv "$shared" "$local" > /dev/null 2>&1 || true

wait_ready() {
  for _ in $(seq 1 60); do
    if docker exec "$1" bun --no-install -e \
      'fetch("http://localhost:4310/healthz").then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' \
      2> /dev/null; then
      return 0
    fi
    sleep 1
  done
  docker logs "$1" >&2
  echo "image-check: $1 did not answer /healthz" >&2
  return 1
}

run_spec() {
  docker run --rm --init --network "container:$1" --user "$uid:$gid" -v "$PWD:/app" -w /app \
    -e IMAGE_CHECK="$2" "$e2e" npx --no -- playwright test e2e/image.spec.ts
}

echo "image-check: shared"
docker run -d --name "$shared" --network none -e PUBLIC_URL=http://localhost:4310 "$image" > /dev/null
wait_ready "$shared"
run_spec "$shared" shared
# docs/05_operation-runbook.md, section 5.
docker exec "$shared" bun run backup

echo "image-check: local"
mkdir -p "$work/.wild-thread"
docker run -d --name "$local" --network none --user "$uid:$gid" -e WILD_THREAD_MODE=local \
  -v "$work/.wild-thread:/data" "$image" > /dev/null
wait_ready "$local"
run_spec "$local" local
# --user makes what the server writes into the working folder the user's own (docs/04, section 4).
if [ -n "$(find "$work/.wild-thread" ! -user "$uid" -print -quit)" ]; then
  find "$work/.wild-thread" ! -user "$uid" -ls >&2
  echo "image-check: files in .wild-thread are not the user's" >&2
  exit 1
fi
if [ -z "$(find "$work/.wild-thread/threads" -type f -print -quit 2> /dev/null)" ]; then
  echo "image-check: the local comment was not written to .wild-thread/threads" >&2
  exit 1
fi
echo "image-check: ok"

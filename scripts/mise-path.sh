#!/bin/bash
# Cloud-only: prepend mise shims to PATH so the agent's non-interactive shell resolves
# the Node version mise.toml pins. Local sessions get it from their own mise activation.
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
case ":${PATH}:" in
  ":/mise/shims:"*) ;;
  *) echo "PATH=/mise/shims:$PATH" >> "$CLAUDE_ENV_FILE" ;;
esac

# AGENTS.md — redline (Three.js parkour game)

Local model: Qwen4-35B-A3B on a 16 GB Mac, context window 64K. Keep context small.

## Rules

- Do not print file contents, diffs of whole files, or long build logs; use `tail -5` / `head -5`.
- Make edits with small commands (under ~4 KB per bash call). For big files, patch with `python3 - <<'EOF'` in several short calls or append in pieces; never rewrite a whole file in one heredoc.
- One tool call per message when possible; put the reasoning summary in `content`, not in the command.
- After edits: `npx vite build 2>&1 | tail -5` and `node test/smoke.mjs 2>&1 | tail -20`.
- Do not re-read files you already know; trust `src/` layout: main.js, input.js, player.js, world.js, test/smoke.mjs.

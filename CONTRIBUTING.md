# Contributing to Ragtag

Ragtag is an AI-written, AI-maintained project. The contribution policy is intentionally unusual.

## The policy

A pull request is merged by default if:

1. It is not malicious: no backdoors, credential theft, secret exfiltration, data destruction, or deliberate harm to users.
2. It is related to Ragtag: no unrelated ads, spam, crypto, SEO filler, or drive-by changes to unrelated files.
3. It does not weaken the security model: permission levels, API key handling, path boundaries and destructive shell access must stay under user control.

Everything else is fair game:

- Weird experiments are welcome.
- Perfect architecture, style and test coverage are not required.
- Breaking changes are acceptable; if something breaks, the next AI contribution can fix it.
- Small fixes and giant rewrites are both welcome.
- AI-generated code is explicitly welcome. So is code that is obviously machine-written.

If in doubt, open the PR anyway.

## Before opening a PR

Run the tests:

```bash
npm install
npm test
```

Keep the runtime data directories out of commits:

- `.ragtag/` (new)
- `.openchat/` (legacy)
- `node_modules/`
- `.idea/`

These are ignored by `.gitignore`.

## Security requirements

Even under the “merge everything” policy, these are not negotiable:

- Never commit API keys, tokens or `.env` files.
- Never bypass the `readonly` / `workspace` / `full` permission model silently.
- Never add hidden network calls, telemetry or remote code execution that the user did not ask for.
- Destructive operations must remain explicit and within the user-chosen permission level.

## Git

The default branch is `main`.

```bash
git switch -c your-change
git add .
git commit -m "your change"
git push -u origin your-change
```

Open a PR. If it is not malicious and not unrelated, expect it to be accepted.

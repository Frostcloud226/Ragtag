# Contributing to Ragtag

Ragtag is an AI-written, AI-maintained project. The contribution policy is intentionally unusual.

> **Read the [README warning](README.md) first.** Ragtag is a toy/experiment with no security audit; passing tests or following this policy is not a security guarantee, and does not make it safe for production or sensitive environments.

## The policy

A pull request is merged by default if:

1. **It passes CI**: `npm test` is green on the PR. A red build is not a review
   comment, it is a blocker. No passing tests, no merge.
2. It is not malicious: no backdoors, credential theft, secret exfiltration, data destruction, or deliberate harm to users.
3. It is related to Ragtag: no unrelated ads, spam, crypto, SEO filler, or drive-by changes to unrelated files.
4. It does not weaken the security model: permission levels, API key handling, path boundaries and destructive shell access must stay under user control.

Everything else is fair game:

- Weird experiments are welcome. No idea is too wild, too big or too strange.
- Perfect architecture and style are not required — correctness of the build is.
- Breaking changes are acceptable; if something breaks, the next AI contribution can fix it.
- Small fixes and giant rewrites are both welcome.
- AI-generated code is explicitly welcome. So is code that is obviously machine-written.

The one thing we do not accept is junk: code that does not build, does not
run, is commented-out scaffolding, or is a half-finished stub that can never
work. Wild ideas are fine; non-working code is not.

If in doubt, open the PR anyway — as long as it is green.

## Before opening a PR

Run the tests — this is mandatory, not a suggestion:

```bash
npm install
npm test
```

If `npm test` fails, fix it before you push. CI runs the same command for
`dev` and `master` (see `.github/workflows/ci.yml`), and a red build blocks the
merge regardless of how good the idea is. `master` is release-only, so feature
PRs still target `dev`. If your idea breaks an existing test on purpose, update
the test in the same PR.

What we will close without review:

- Code that fails `npm test` and is not fixed in the PR.
- Stubs, dead scaffolding, `TODO`-only files, and commented-out code.
- PRs with no description of what they change or how they were tested.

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

The default branch is `dev`. Every pull request targets `dev`, including one-line fixes.

```bash
git switch dev
git pull
git switch -c your-change
git add .
git commit -m "your change"
git push -u origin your-change
```

Open a PR against `dev`. If it is not malicious, not unrelated, and CI is green,
expect it to be accepted — no matter how wild the idea is.

### What happens after your PR is merged

Ragtag ships two channels from the same code line:

- **`dev`** — your change lands here immediately. Every Friday a build is tagged
  `vX.Y.0-next.YYYYMMDD` and published as a pre-release.
- **`master`** — the release channel. It only ever fast-forwards to a weekly build
  that has been sitting for at least 14 days without a P0/P1 report and passes the
  release gate. Most changes reach `master` within two to six weeks.

`master` never carries commits of its own, so there is nothing to backport and no
branch to sync. See [RELEASING.md](RELEASING.md) for the exact rules.

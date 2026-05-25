# OSS Launch Checklist

This checklist tracks what's needed to take Chirone from private to public.

## Pre-launch

### License

- [x] `LICENSE` file present (AGPL-3.0-only)
- [x] License badge in README
- [ ] Verify all dependencies are compatible with AGPL-3.0

### Credits and Attribution

- [x] `AUTHORS.md` with maintainers and lineage
- [x] `CREDITS.md` with prior work, inspiration, and dependencies
- [x] Origins section in README
- [x] Review attribution accuracy with GTL/GTL-web authors

### Repository Health

- [x] `CODE_OF_CONDUCT.md` (Contributor Covenant)
- [x] `CONTRIBUTING.md`
- [x] `SECURITY.md`
- [x] `SUPPORT.md`
- [x] `ROADMAP.md`
- [x] `CHANGELOG.md`
- [x] Pull request template
- [x] Issue templates (bug, feature, UX, glyph/font)
- [ ] Reviews from at least one other person

### Discussions and Community

- [x] Discussion templates (Ideas, Q&A, Show & Tell, RFC)
- [ ] Enable GitHub Discussions in repo settings
- [ ] Create initial welcome discussion post

### Issues and Labels

- [ ] Create and apply issue labels (bug, enhancement, ux, glyphs, docs, good first issue, help wanted)
- [ ] Triage existing issues and apply labels

### CI and Tooling

- [x] CI runs on PRs (release.yml covers web, lint, vuln, test)
- [x] Local dev commands documented in README and CONTRIBUTING.md
- [ ] Set up branch protection rules for `main`

### Screenshots and Visuals

- [ ] Add screenshots or GIFs to README showing the UI
- [ ] Consider a demo video or live instance link

### First Release

- [ ] Tag a first public release (e.g. v0.1.0)
- [ ] Publish release notes summarizing initial capabilities
- [ ] Verify binary artifacts are published

### Contributor Onboarding

- [ ] Add `good first issue` label to accessible starter issues
- [ ] Write a contribution guide with a walkthrough of the codebase (optional, link from CONTRIBUTING.md)

### Security

- [x] `SECURITY.md` with private reporting instructions
- [ ] Replace placeholder contact in `SECURITY.md` with real email/key
- [ ] Enable GitHub Security Advisories in repo settings
- [ ] Run a pre-launch security review

### Governance

- [ ] Decide on maintainer access and decision-making process
- [ ] Document governance model (or note it as BDFL / maintainer-led)

### Funding (Optional)

- [ ] Consider GitHub Sponsors or Open Collective
- [ ] Add `FUNDING.yml` if applicable

### Final Checks

- [ ] All placeholder `[TODO: ...]` markers resolved or intentionally left
- [ ] `git status` clean (no leftover artifacts)
- [ ] Tests pass locally (`task ci`)
- [ ] Build succeeds (`task build`)
- [ ] Make the repo public (or flip visibility)

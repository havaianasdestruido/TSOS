# 12 — Git history rules ("the guide is the log")

- One step = one commit; subject `step NN: <what and why in one line>`.
- Body: what changed, which `spec/` section it implements, how to run its test.
- Each commit builds and passes all tests so far (bisectable teaching history).
- No fix-up/squash noise on `main`: corrections are folded into the right step
  (`git rebase -i`) before publishing, so the history reads like a clean tutorial.
- Optional annotated tags `step-NN`, so `git checkout step-07` shows the OS at that
  point of the guide.
- `ROADMAP.md` is updated in the same commit that completes a step.
- Spec-only commits are allowed only at the start (`step 00`) or as `docs:` commits
  that never change behavior.

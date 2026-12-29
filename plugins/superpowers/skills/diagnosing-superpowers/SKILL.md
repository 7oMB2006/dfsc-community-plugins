---
name: diagnosing-superpowers
description: Use when a superpowers session went wrong and your human partner wants to know why — repeated work, ignored plans, stumbles, poor results, a skill that didn't fire, "it took too long", "why is it so expensive", "what is it doing" — or wants to build a bug report for the superpowers maintainers, for the current session or a past one identified by id or path, on any harness.
---

# Diagnosing Superpowers

## Overview

Pin down with your human partner what went wrong in a session, read the
transcripts on disk, and report what happened with evidence. You report;
you do not diagnose superpowers. Whoever triages the bundle or the issue
decides whether superpowers changes.

**Core principle:** Every finding cites `path:line`. No citation, no
finding. Every number comes from the transcript or from a command you ran,
never from memory.

## Workflow

Create a todo per step. Steps 6–8 run only on their stated condition.

1. **Problem intake.** Ask one question at a time until you can write a
   statement naming the session(s), the turn range if known, what your
   partner expected, what happened, and the observable they care about
   (wall-clock, tokens, repeated actions, one specific action). "It took
   too long" is a complaint, not a problem statement. Note whether the
   goal is a superpowers bug report.
2. **Locate candidates without reading content.** Resolve each session to
   verified absolute filesystem paths using
   `references/session-discovery.md`. Before consent, use only supplied
   identifiers and filesystem/session metadata: paths, ids, working
   directories, mtimes, sizes, and line/byte counts. Do not read transcript
   bodies or fields, including a first prompt, timestamp field, message
   type, or tool result. Enumerate candidate subagent transcripts and ask
   for a missing identifying fact when metadata cannot distinguish them.
   Create `~/.superpowers/diagnosing-superpowers/<session-id>/`, tell your
   partner the path, and fill the non-content parts of `templates/case.md`
   there. Mark disclosure and approval as pending.
3. **Disclose and obtain consent before content.** Before reading any
   transcript body or field, show your partner: every exact absolute path;
   the intended turn, line, or time range for each path; the data categories
   to be read; the controller model and provider; and each analyst subagent
   model and provider, with its dimension and range. Say whether each route
   is local, cloud, or unknown. Explain that local disk access and model
   processing are separate: approved excerpts enter model context, and a
   cloud provider receives them with model requests, so they may leave this
   machine. Not searching GitHub by default does not mean no network by
   default. If any model/provider is unknown, stop and ask whether to
   proceed; never read silently. Wait for explicit approval, then record
   the disclosed scope, routing, egress notice, and your partner's exact
   approval in the case file before analysis. A changed path, range, data
   category, or model/provider requires a new disclosure and approval.
4. **Triage.** Only after approval is recorded, confirm a past session by
   quoting its first prompt and timestamp, and list every candidate you
   rejected with the reason, or "none". Read only the approved region
   around the reported problem yourself. Then dispatch one analyst subagent
   per dimension in parallel, each given the case file path,
   `prompts/analyst-common.md`, and one dimension file from `prompts/`:
   `skill-timeline.md`, `plan-adherence.md`, `repeated-work.md`,
   `stumbles.md`, `quality-evidence.md`, `request-conflicts.md`,
   `cost-and-time.md`. Use only the model/provider and range disclosed for
   that analyst. Split a dimension by turn range when the transcript is
   long, disclosing the split before dispatch. Discard any returned finding
   without `path:line`.
5. **Report.** Fill every section of `templates/report.md` in order, write
   it to the workspace, show it, and give the path. Check what cited content
   actually proves and preserve the supporting case; a symlink alias is not a
   redundant copy.
6. **GitHub issues** — when report §7 says possible or likely, or your
   partner asks. Diagnosis does not actively search GitHub by default, but
   approved excerpts may already have left the machine in cloud model
   requests. Searching is a separate network call, and a symptom query can
   carry a project name, an error string, or a file path off this machine.
   Draft the search terms, redact them per
   `references/redaction-policy.md`, show your partner the exact query and
   say it goes to GitHub, and search only after they confirm. Then search
   open and closed issues per `references/github-issues.md`. Show matches
   and suggest adding the report to the closest. If none match, fill
   `templates/issue.md`, write it to the workspace, show the exact text,
   and create the issue only after approval. `gh` cannot attach files; if a
   bundle exists, give your partner its path to attach in the browser.
7. **Export** — only when your partner asks for a bundle; never build one
   unprompted. If the intake goal was a bug report, say once that a
   scrubbed bundle is available on request, then wait. Ask the redaction
   level, stating what each includes: skeleton (no tool-result bodies),
   evidence (bodies only for cited events), full. Build the bundle per
   `templates/bundle-README.md`. Before any subagent processes bundle or
   transcript content, disclose its model/provider routing and scope under
   step 3, then dispatch `prompts/scrub.md` and `prompts/scrub-audit.md`,
   repeating both until the audit returns CLEAN. Complete the bundle
   template's evidence check and reconciliation before showing the final
   scrub log, file list, and privacy and evidence outcomes. Archive
   (`zip -r` or `tar -czf`) only after approval. With the archive path,
   state what it contains, point at the scrub log for replacements, and
   say scrubbing can miss things: they must review every file before sharing.
8. **Similar sessions** — when asked. Turn confirmed findings into a
   signature. List candidates by mtime and size without reading their
   content. Any candidate path or range not already covered by the recorded
   consent needs a new disclosure and approval before
   `prompts/similar-session.md` reads it; include that subagent's
   model/provider in the disclosure. Then append report §9.

## Quick reference

All seven analysts always run. This table says which region to read
yourself in step 4 and which findings to lead with in the verdict.

| Complaint | Read first, lead with |
|---|---|
| "It took too long" | cost-and-time, stumbles |
| "Why did it do this extra work?" | repeated-work, plan-adherence |
| "Why is it so expensive?" | cost-and-time |
| "What the hell is it doing?" (still running) | skill-timeline; note in-progress in coverage |
| "It ignored the plan" | plan-adherence, compaction lines first |
| "Skill X never fired" | skill-timeline |

## Hard rules

- **Disclosure before content.** No transcript body or field is read until
  the step 3 disclosure names every absolute path, intended range, data
  category, controller model/provider, and analyst model/provider, and the
  case file records explicit approval. Metadata and size measurements are
  not consent to read content.
- **Model routing is part of consent.** Local disk access does not prove
  local model processing. Approved excerpts enter the controller's model
  context and each content-processing subagent's context; cloud providers
  receive them in model requests. Unknown routing means stop and ask.
- **Context safety.** One transcript line can be a megabyte. Follow
  `references/context-safety.md` on every session file, every time.
- **Read-only.** Never modify, move, or delete a session file.
- **Exact paths to subagents.** A subagent's "current session" is its
  own. Pass absolute paths and ids.
- **Human prompts only.** Hook output, system reminders, and tool results
  are not your partner's words. In a subagent transcript, "user" is the
  parent agent.
- **No superpowers diagnosis.** Report §7 states involvement and stops.
  Never name a defect in a skill or propose a change. Your partner
  pressing for a fix does not waive this; point at the issue step and
  mention that a bundle is available on request. No advice to your
  partner either.
- **Approval gates.** No transcript content before recorded scope and
  model-routing approval. No archive before your partner has seen the scrub
  log and file list. No issue or comment before they approve the exact
  text, and none with a placeholder summary.
- **Network needs a yes.** Local reading is the default; a search is not.
  Reading approved excerpts can itself cause model-provider egress, so no
  GitHub search by default does not mean no network by default. Before any
  issue search, show the exact redacted query and say it leaves this
  machine, then wait for confirmation. Partner silence is not a yes.
- **Intake before analysis.** Nothing in steps 2–8 starts until your
  partner has answered. If they are away, write the questions and stop.
  A statement you reconstructed for them is not an answer. An
  already-scoped request — one specific event, what is running now, or
  the analysis to run — is itself the statement: answer it, then ask.
  A whole-session "why" is a complaint.

## Red Flags

| Thought | Reality |
|---------|---------|
| "The problem is obvious, skip intake" | The problem statement scopes everything. Ask. |
| "They're away, so I'll reconstruct the statement" | You cannot reconstruct what they wanted. Write the questions and stop. |
| "I'll sweep everything now and ask at the end" | An unscoped sweep spends their budget on the wrong question. Ask first. |
| "I'll read the first prompt to decide what to disclose" | A first prompt is transcript content. Disclose paths, range, categories, and model routing before reading it. |
| "No GitHub search means no network" | Cloud model requests can carry approved excerpts off the machine. Disk access and provider egress are separate. |
| "I can infer the subagent model" | Unknown model/provider means stop and ask; never read or dispatch silently. |
| "They want a bug report, so I'll build the bundle now" | The bundle is their session data, packaged. Build it only when they ask for it. |
| "Small, targeted edit, no restructuring needed" | Not your call, however small. Report the evidence; the triager decides. |
| "The price per token is well known" | Numbers you did not compute from the transcript are invented. Cite or drop. |
| "Searching is read-only, so it needs no confirmation" | A query is content leaving the machine. Show the redacted terms and wait. |
| "The transcript is local, so the model request is local too" | A local file can be read by a cloud model. Disclose controller and subagent providers before content enters context. |

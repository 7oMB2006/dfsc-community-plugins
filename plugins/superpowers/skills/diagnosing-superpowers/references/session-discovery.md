# Discover the session history

Resolve the session your human partner named using the tools and information
available in this environment. Discovery has two phases. The first phase uses
metadata only; the second starts only after the disclosure-and-consent gate in
`SKILL.md` has been recorded in the case file.

## Phase 1: metadata-only candidate discovery

Before consent, use supplied session ids and paths, configured storage
locations, local help or documentation, and bounded filesystem metadata. You
may inspect directory entries, file sizes, mtimes, line counts, and byte
counts. Do not read or print transcript bodies or fields: not a first prompt,
timestamp, message type, role, tool call, tool result, usage counter, model
field, or embedded file content. Commands that extract fields or search for
content wait until Phase 2.

A supplied usable path does not need another search. Resolve every filesystem
source to a full absolute path, expanding home-directory shorthand and
variables. Use that same path in the case record and in the disclosure you
give your human partner.

Use the available session id, working directory, filesystem mtimes, sizes,
and other metadata to distinguish the requested session from children and
unrelated candidates. Recency alone is not confirmation. If metadata cannot distinguish
candidates, ask for a missing identifying fact; do not read candidate content
to decide. Enumerate candidate subagent transcripts by path and metadata.

Create the case directory and record the candidate absolute paths,
measurements, proposed per-path range, and unresolved identity questions.
Leave content-dependent fields blank and mark approval as pending.

## Disclosure and consent gate

Before Phase 2, disclose and obtain approval for:

- every exact absolute session path;
- the intended turn, line, or time range for each path;
- the data categories to be read, such as human prompts, assistant messages,
  tool calls and results, timestamps, usage counters, model/provider metadata,
  injected messages, and file content embedded in records;
- the controller model and provider;
- each analyst or other content-processing subagent model and provider, its
  task, and its range.

State whether each model route is local, cloud, or unknown. Local disk access
is separate from model-provider egress: approved excerpts enter model context,
and cloud providers receive them with model requests, so the excerpts may leave
the machine. Not actively searching GitHub by default does not mean there is no
network by default.

If any model/provider is unknown, stop and ask whether to proceed. Do not read
content or dispatch a content-processing subagent until the user explicitly
responds. Record the disclosure, routing, egress notice, any unknown routing,
and the user's exact approval in the case file before analysis.

## Phase 2: approved content discovery and verification

After approval, read only the approved paths, ranges, and data categories.
Confirm a past session's identity by quoting its first prompt and timestamp,
then record the supporting location and every rejected plausible candidate
with the reason, or "none". Do not read a rejected or newly discovered path
unless it was included in the approved scope.

Establish the record meanings needed for the investigation from the approved
records or documentation. Distinguish human messages from injected messages,
tool results, and a parent agent's dispatch. Match tool calls to their
results. Establish usage-counter semantics before calculating totals. Do not
infer a format from another harness or turn a missing field into a zero.

Record the exact sources, relevant field meanings, supporting record locations,
associated sessions, rejected plausible candidates, and unresolved information
in the case file. Subsequent readers use that record rather than repeating
discovery. If history is missing, inaccessible, or ambiguous, state the
specific limitation and ask for the missing path, export, or identifying
detail.

If analysis needs another path, a wider range, a new data category, or a
different model/provider, stop and obtain a new disclosure and approval before
reading or dispatching. Update the case file with the changed scope and
approval first.

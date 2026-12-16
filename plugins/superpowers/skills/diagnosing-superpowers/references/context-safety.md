# Context safety for session transcripts

One transcript record can exceed a megabyte or embed a whole history. Printing
one whole record can overflow the context of the session doing the diagnosis.
Every reader of a session file, controller or subagent, follows these rules for
every file, every time.

0. **Verify consent before content.** Before reading any transcript body or
   field, confirm that the case file records approval for this exact absolute
   path, range, data category, and model/provider route. Metadata and size
   measurements may be collected before consent; content extraction may not.
   If scope or routing differs or is missing, stop and ask. Local disk access
   is not the same as local model processing: approved excerpts enter model
   context, and cloud providers receive them in model requests.

1. **Measure before reading.**

   ```bash
   wc -lc "$F"
   awk '{ if (length($0) > 100000) print NR, length($0) }' "$F"   # long lines
   ```

   These commands report metadata only. Do not print the lines themselves.

2. **Never `cat` or `grep` for content before consent.** After consent, get
   line numbers and counts first (`grep -n … | cut -d: -f1`, `jq -r '.type' |
   sort | uniq -c`), then small fields from specific approved lines
   (`sed -n Np | jq -c '{…}'` or `| cut -c1-500`). Use the field-extraction
   commands established during approved discovery for the source in front of
   you.

3. **Narrow anything over 500 characters.** If a command returns more than
   500 characters for one record, tighten the field or the slice.

4. **Read-only.** Never modify, move, or delete a session file.

5. **Stop at the approved boundary.** Do not follow an embedded path, read a
   neighboring range, or dispatch another model because it seems useful. A new
   path, range, data category, or model/provider needs a new disclosure and
   recorded approval first.

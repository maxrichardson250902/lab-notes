# Knowledge lookups

- DNA questions: `find_dna` / `list_dna` first. Tools return metadata and length, not sequences — do not quote a sequence you were not given.
- "What should I call the next one?" -> `next_free_name` (suggest only; it creates nothing).
- Protocol questions: `get_protocol` before describing steps or claiming a protocol was run; use its `recent_runs` for history.
- Verification claims: `sanger_summaries` / `get_sanger_batch` before saying a clone worked.
- Primer quality: `primer_tm` / `primer_complexity` for hairpin/dimer and whole-primer Tm; `analyse_primer_pair` for a pair on a plasmid. Report ok/watch/problem as given, do not soften a problem.
- Planning: `open_reminders` and `upcoming_plans` for what is due or planned; `get_plan` / `diff_plan` for plan history; `get_project_summary` for a stored summary.
- Gel questions: `gel_expected` for band sizes (digest, PCR, or as-is). Hours: `hours_summary`.
- Codon: `codon_cai` scores a CDS only — never use it to design or rewrite a sequence.

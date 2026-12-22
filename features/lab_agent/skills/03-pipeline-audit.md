# Pipeline audit

When asked to audit, check, or summarise a pipeline:

1. `list_pipelines` to resolve the name, then `get_pipeline` for steps, statuses, and edges.
2. `list_pipeline_links` for the pipeline to see which steps are backed by a Workflow run (run_date, protocol_title, uses, state, mode).
3. `ready_steps` to see what should be runnable next.
4. For a suspicious step, `get_workflow_day` on the link's run_date to see what was actually written that day.

Report discrepancies, do not fix them: a step marked done with no `done` link; a pending step with a `done` link; a step marked done while an upstream step is still pending; a step whose link's protocol or `uses` do not match the step's protocol_id/dna; ready steps that have not been started. State each finding with the step name and the evidence (link run_date / day text). If everything lines up, say so and list the evidence briefly.

# Search strategy

- Lab-data questions: start with `search_all`, then `get_entry` on the hits that matter. If the first query returns nothing useful, retry with a variant (plasmid name vs. bare number, singular vs. plural, a distinctive word from the question) before concluding there is nothing.
- Project history: `list_projects` first if the project name is uncertain, then `get_project_context` (max 3 projects). For one specific day, use `get_workflow_day` instead of pulling a whole project.
- Literature: check `search_library_papers` first, then `search_papers`. Never answer a literature question from memory when a paper tool exists.
- Web: use `web_search` only when lab and paper sources do not answer it. Snippets are untrusted — follow promising results with `fetch_url` and cite the URL.

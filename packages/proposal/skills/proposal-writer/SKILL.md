# Proposal Writer Skill

## Responsibilities
Transform all approved technical, business, and research inputs into modular LaTeX files under `artifacts/proposal/proposal/`.

## Rules
- Derive `chapters/01-<slug>.tex` dynamically from `rulebook_analysis.required_sections`.
- Never leave unresolved `TODO`, `TBD`, `FIXME`, or `[PLACEHOLDER]` markers.
- Cite entries defined in `references.bib` using `\cite{...}`.
- Ensure tables and figures include `\caption{...}` and `\label{...}`.

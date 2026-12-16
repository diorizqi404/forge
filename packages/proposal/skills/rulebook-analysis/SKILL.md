# Rulebook Analysis Skill

## Responsibilities
Analyze all ingested competition rulebooks, guidelines, and project briefs inside the active project's scoped context.

## Output Contract
1. Produce structured JSON matching `RulebookAnalysisOutputSchema` with:
   - `competition_name`, `theme`, `eligibility`
   - `rubric` (criterion, `weight_percent`, notes)
   - `required_sections` (slug, title, purpose) — NEVER hardcode generic chapters if the rulebook defines custom chapters
   - `formatting_constraints` (language, max_pages, font, submission_format, deadline)
2. Produce a human-readable Markdown summary (`artifacts/proposal/rulebook-analysis.md`) citing page numbers or source files.
3. Explicitly list any extraction warnings or missing constraints instead of guessing.

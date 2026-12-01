# GitHub Issues

Track issues and specs in `490273789/obsidian-study-studio`. Use `gh` from the repository root; verify the target with `gh repo view --json nameWithOwner` before creating the first issue in a session.

- View ticket: `gh issue view <number> --json number,title,body,labels,comments`.
- Create spec/ticket: `gh issue create --title "..." --body-file <file>`.
- Link child tickets with GitHub sub-issues (fallback: `Part of #<parent>` at top of child ticket).
- Record blockers with GitHub issue dependencies (fallback: `Blocked by: #<number>` at top of blocked ticket; start only once blockers close).
- When closing with an explanation, post the comment before closing.
- For triage label mappings, see [Triage labels](triage-labels.md).

PRs as a request surface: no.

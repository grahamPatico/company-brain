# Sample templates for brain render

Two sample templates for `brain render` (SPEC-0020, still a draft). Copy them into your own `ledger/templates/` folder and change the fact ids to yours.

- `templates/product-sheet.md` starts with front matter, so the generated marker goes after it, and puts a fact's short value in a table.
- `templates/support-answer.md` puts in the whole claim and the value.

Each template needs a surface record that names it, for example:

```yaml
template: product-sheet.md
output: docs/product-sheet.md
cites:
  - FACT-0001
```

Then run `brain render`, and `brain render --check` in CI. Rendering writes local files only; publishing a rendered file anywhere stays a person's call.

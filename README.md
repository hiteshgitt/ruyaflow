# RuyaFlow

Evidence-driven website delivery OS for web agencies, by RuyaLab. See `CLAUDE.md` for the stack
and product rules, `docs/PRD.txt` for the spec and `docs/ROADMAP.md` for status.

## Local development

```bash
pnpm install
pnpm db:up                 # Postgres 18 + Mailpit (docker compose)
cp .env.example .env.local # then fill in values
pnpm db:migrate && pnpm db:seed
pnpm dev -p 3010
```

## Deploy

Production runs at https://ruyaflow.ruyalab.com — see `docs/DEPLOY.md`.

# Crepuscular's Villa,
Enjoy Life Styles.

## Cloudflare & Email Setup

- **Cloudflare Pages Project:** `crepus-villa` (`https://crepus.asia`)
- **D1 Database:** Binding `DB` → database `db` (`e3dfa794-4fcd-4b15-9222-c53b74af6f47`). Canonical schema and indexes live in [`db/schema.sql`](./db/schema.sql).
- **Environment Secrets:** Copy [`.dev.vars.example`](./.dev.vars.example) to `.dev.vars` for local development (never commit `.dev.vars`), and configure the same keys in Cloudflare Pages Environment Variables (both **Production** and **Preview**):
  - `ADMIN_PASSWORD`: Admin session signing secret / password.
  - `RESEND_API_KEY`: Sending-only Resend API key for `crepus.asia` (used by [`src/lib/email.js`](./src/lib/email.js)).

## License & Copyright

- **Source Code**: Distributable under the [MIT License](./LICENSE). Feel free to use the code structure for your own site.
- **Content & Design**: All articles, graphics, personal branding, and design assets are © 2026 Cyril / Crepuscular's Villa. All rights reserved.
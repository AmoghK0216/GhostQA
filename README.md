# GhostQA

GhostQA is a local-first agentic AI application for software testing on authorized targets.

The current scaffold displays a local status page. From a checkout with Node.js 24.22.0 and npm 11.19.1, run:

```sh
npm ci
npm run build
npm start
```

Open the local URL printed by the server. Stop the server before running `npm run verify -- M01`, which starts its own instance.

Copy `.env.example` to `.env.local` for future machine-specific configuration. Keep credentials and API keys in local configuration. The scaffold does not require credentials.

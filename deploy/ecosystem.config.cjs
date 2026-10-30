// PM2 process file. Run from the app directory after `pnpm build`:
//   pm2 start deploy/ecosystem.config.cjs && pm2 save
// Secrets come from .env.production.local on the server (never committed).
module.exports = {
  apps: [
    {
      name: "ruyaflow",
      cwd: __dirname + "/..",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3010 -H 127.0.0.1",
      env: { NODE_ENV: "production" },
      max_memory_restart: "1G",
      kill_timeout: 10000,
    },
  ],
};

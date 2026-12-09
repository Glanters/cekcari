const fs = require('node:fs')
const path = require('node:path')

const cwd = path.join(__dirname, 'build')
const env = { NODE_ENV: 'production', ENV_PATH: '../' }

// Folder berisi binary OpenSERP dan config.yaml-nya (DEPLOY.md langkah 6). Boleh diganti lewat
// variabel lingkungan OPENSERP_DIR saat menjalankan pm2.
const openSerpDir = process.env.OPENSERP_DIR || '/opt/openserp'
// Alamat dan port harus sama dengan OPENSERP_URL di .env. Hanya localhost: OpenSERP tidak memakai kunci akses.
const openSerpHost = '127.0.0.1'
const openSerpPort = 7000

// Proses OpenSERP hanya didaftarkan bila binary-nya ada, supaya server tanpa fitur hasil web
// tidak membuat PM2 mengulang proses yang selalu gagal.
const hasOpenSerp = fs.existsSync(path.join(openSerpDir, 'openserp'))

module.exports = {
    apps: [
        {
            name: 'cekcari-web',
            cwd,
            script: 'bin/server.js',
            env,
            exec_mode: 'fork',
            instances: 1,
            max_memory_restart: '512M',
            kill_timeout: 10_000,
            time: true,
        },
        {
            name: 'cekcari-queue',
            cwd,
            script: 'ace.js',
            args: 'queue:work',
            env,
            exec_mode: 'fork',
            instances: 1,
            max_memory_restart: '512M',
            kill_timeout: 60_000,
            exp_backoff_restart_delay: 1_000,
            time: true,
        },
        ...(hasOpenSerp
            ? [
                  {
                      name: 'cekcari-openserp',
                      cwd: openSerpDir,
                      script: './openserp',
                      args: `serve -a ${openSerpHost} -p ${openSerpPort}`,
                      // Binary Go, bukan skrip Node.
                      interpreter: 'none',
                      // Log sudah ditangani PM2 (pm2 logs); tanpa ini OpenSERP menulis logs.txt di foldernya.
                      env: { OPENSERP_APP_SAVE_LOG: 'false' },
                      exec_mode: 'fork',
                      instances: 1,
                      // Chromium tanpa layar memakan RAM; dimulai ulang bila membengkak.
                      max_memory_restart: '1G',
                      kill_timeout: 10_000,
                      exp_backoff_restart_delay: 1_000,
                      time: true,
                  },
              ]
            : []),
    ],
}

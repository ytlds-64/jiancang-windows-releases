import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function prepareMedia({ backend, windows }) {
  if (windows) {
    const python = process.env.JIANCANG_BUILD_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const staging = fileURLToPath(new URL('Prepare-Media-FFmpeg.py', import.meta.url));
    execFileSync(python, [staging, join(backend, 'vendor', 'media')], { stdio: 'inherit' });
  }
}

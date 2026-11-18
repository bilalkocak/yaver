// Turborepo algılama.
// Turbo 2.x varsayılan "strict env mode"da turbo.json'da tanımlanmayan ortam değişkenlerini alt sürece geçirmez
// (Next.js'te yalnızca NEXT_PUBLIC_* otomatik geçer). yaver'in env satırları bu yüzden uygulamaya ulaşmayabilir.

const LOOSE = /--env-mode[= ]loose\b/;

/**
 * @param command  kaydın başlatma komutu (örn. "yarn run dev:admin")
 * @param scripts  proje klasöründeki package.json script'leri (agent'ın klasör incelemesinden)
 * @param pm       paket yöneticisi (yarn | npm | pnpm | bun)
 * @returns null ya da { turboCmd, viaScript, task, filter, loose, bypass }
 */
export function analyzeTurbo(command, scripts = {}, pm = 'npm') {
  const cmd = String(command || '').trim();
  if (!cmd || LOOSE.test(cmd)) return null;

  let turboCmd = null;
  let viaScript = null;
  if (/(^|[\s;&|])(npx\s+|bunx\s+|pnpm\s+(exec\s+)?|yarn\s+)?turbo(\s|$)/.test(cmd)) {
    turboCmd = cmd;
  } else {
    const m = cmd.match(/^(yarn|npm|pnpm|bun)\s+(?:run\s+)?([\w:.@/-]+)/);
    const script = m && scripts[m[2]];
    if (script && /\bturbo\b/.test(script)) {
      turboCmd = script;
      viaScript = m[2];
    }
  }
  if (!turboCmd || LOOSE.test(turboCmd)) return null;

  const task = turboCmd.match(/\bturbo\s+(?:run\s+)?([\w:.-]+)/)?.[1] || null;
  const filter = turboCmd.match(/--filter[= ]([^\s]+)/)?.[1]?.replace(/^["']|["']$/g, '') || null;
  const tool = cmd.match(/^(yarn|npm|pnpm|bun)\b/)?.[1] || pm || 'npm';

  // npm, script'e argüman geçirmek için "--" ister
  const loose = viaScript && /^npm\s/.test(cmd) ? `${cmd} -- --env-mode=loose` : `${cmd} --env-mode=loose`;

  // Tek bir pakete filtreliyse turbo'yu atlayıp paketin kendi script'ini doğrudan çalıştır
  let bypass = null;
  if (task && filter && !/[*{}[\]]|\.\.\.|^\.|^!/.test(filter)) {
    bypass =
      tool === 'yarn'
        ? `yarn workspace ${filter} ${task}`
        : tool === 'pnpm'
          ? `pnpm --filter ${filter} ${task}`
          : tool === 'bun'
            ? `bun run --filter ${filter} ${task}`
            : `npm run ${task} -w ${filter}`;
  }
  return { turboCmd, viaScript, task, filter, loose, bypass };
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A VERSÃO NO AR (decisão do dono de 17/12/2026, "b sim"): o build grava em `dist/impressao.json` a impressão do código
// (`backend/scripts/impressao-do-codigo.js`, no `npm run build`) e a saúde da API (`/api/v1/health`) mostra. Para conferir
// um deploy: `node backend/scripts/impressao-do-codigo.js --git origin/main` dá a impressão do commit; a mesma na saúde =
// o código daquele commit está no ar. O Dokploy ainda não passa o commit ao build; quando passar, o commit entra aqui.
// Lida uma vez por processo (o arquivo não muda com o processo vivo). Sem o arquivo (teste, `nest start`): `null`.

export type VersaoDoBuild = { codigo: string | null; montadaEm: string | null };

export function lerVersaoDoBuild(arquivo: string = join(__dirname, '..', 'impressao.json')): VersaoDoBuild {
  try {
    const d = JSON.parse(readFileSync(arquivo, 'utf8'));
    const codigo = typeof d?.codigo === 'string' && /^[0-9a-f]{12}$/.test(d.codigo) ? d.codigo : null;
    const montadaEm = typeof d?.montadaEm === 'string' && !Number.isNaN(Date.parse(d.montadaEm)) ? d.montadaEm : null;
    return { codigo, montadaEm };
  } catch {
    return { codigo: null, montadaEm: null };
  }
}

let guardada: VersaoDoBuild | null = null;

/** A versão deste processo (lida na primeira vez que alguém pede). */
export function versaoDoBuild(): VersaoDoBuild {
  if (!guardada) guardada = lerVersaoDoBuild();
  return guardada;
}

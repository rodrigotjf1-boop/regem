import { comODestino, gravarAsRegras, lerAsRegras, regrasDeFabrica, vaiPara, type RegrasDosAvisos } from '../mister/regras-na-tela-da-area';
import { DE_FABRICA_NAS_FOTOS, type AvisarOGerente } from './camera.nomes';
import type { Executor } from './foto.comum';

// CHECKLIST & REGISTROS › FOTOS › AJUSTES › "AVISAR O GERENTE" (OL4): a mesma escolha de Mister › Avisos e relatórios, dita do jeito desta tela. O "a
// partir de quantas fotos" mora no número da regra do aviso.

const TIPOS = ['foto_certa', 'foto_outra', 'foto_semana'] as const;
type Regras = RegrasDosAvisos<(typeof TIPOS)[number]>;

export const avisarOGerente = (r: Regras): AvisarOGerente => (!vaiPara(r.foto_certa, 'gerente') ? 'semana' : r.foto_certa.parametro === 1 ? 'primeira' : 'terceira');

/** "Só no resumo" tira o gerente dos dois avisos do dia. Os outros destinos ficam como a empresa deixou. */
export function comAEscolha(r: Regras, e: AvisarOGerente): Regras {
  if (e === avisarOGerente(r)) return r;
  const noDia = e !== 'semana';
  const certa = comODestino(r.foto_certa, 'gerente', noDia);
  return {
    foto_certa: noDia ? { ...certa, parametro: e === 'primeira' ? 1 : DE_FABRICA_NAS_FOTOS } : certa,
    foto_outra: comODestino(r.foto_outra, 'gerente', noDia),
    foto_semana: noDia ? r.foto_semana : comODestino(r.foto_semana, 'gerente', true),
  };
}

export const AVISAR_DE_FABRICA: AvisarOGerente = avisarOGerente(regrasDeFabrica(TIPOS));
export const lerAvisarOGerente = async (ex: Executor, tenantId: string): Promise<AvisarOGerente> => avisarOGerente(await lerAsRegras(ex, tenantId, TIPOS));
/** A partir de quantas fotos com o mesmo ponto faltando o aviso sai. */
export const aPartirDeQuantas = async (ex: Executor, tenantId: string): Promise<number> => (await lerAsRegras(ex, tenantId, TIPOS)).foto_certa.parametro ?? DE_FABRICA_NAS_FOTOS;

export async function gravarAvisarOGerente(tx: Executor, u: { tenantId: string; colaboradorId?: string | null }, e: AvisarOGerente): Promise<{ antes: AvisarOGerente; vale: AvisarOGerente }> {
  const antes = await lerAsRegras(tx, u.tenantId, TIPOS, true);
  const depois = comAEscolha(antes, e);
  await gravarAsRegras(tx, u, antes, depois);
  return { antes: avisarOGerente(antes), vale: avisarOGerente(depois) };
}

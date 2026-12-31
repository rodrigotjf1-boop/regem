// SÓ PARA SPECS — o que os roteiros de tela desta pasta têm em comum: cada resposta é o que a porta da API devolveu de verdade, com os guardas e a
// conferência do corpo no meio (ERR-1919; `common/respostas-do-roteiro.teste-spec.ts`). Cada mundo começa do banco vazio.
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { ApiDasAvaliacoes, type Como } from './api-das-avaliacoes.teste-spec';
import { AGORA, type BancoDasAvaliacoes, type QuemMexe } from './banco-das-avaliacoes.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Mundo {
  banco: BancoDasAvaliacoes;
  api: ApiDasAvaliacoes;
  quem: QuemMexe;
  guardar: (nome: string, resposta: unknown) => void;
  certo: (nome: string, u: AuthUser, rota: string, como?: Como) => Promise<any>;
  recusa: (nome: string, code: string, u: AuthUser, rota: string, como?: Como) => Promise<any>;
  varias: (nome: string, u: AuthUser, rota: string, quais: ReadonlyArray<readonly [string, Como]>) => Promise<Record<string, any>>;
  passo: (u: AuthUser, rota: string, como?: Como) => Promise<any>;
}

/** O que a tela pede com cada filtro: a mesma consulta, com o limite dela. */
export const comLimite = (filtro: string, limite = 50): Como => ({ consulta: { ...Object.fromEntries(new URLSearchParams(filtro)), limite: String(limite) } });

/** Passa os mundos pela API e guarda (ou confere) o que ela devolveu. `frases`: quantas, no mínimo, a tela tem para mostrar. */
export async function passarOsMundos(
  banco: BancoDasAvaliacoes,
  { arquivo, mundos, areas, frases: noMinimo, nunca }: { arquivo: string; mundos: ReadonlyArray<(m: Mundo) => Promise<void>>; areas: Record<string, boolean>; frases: number; nunca?: RegExp },
): Promise<void> {
  const api = new ApiDasAvaliacoes(banco);
  await api.abrir();
  for (const nivel of ['warn', 'error', 'log'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
  const doRoteiro = respostasDoRoteiro(arquivo);
  const frases = new Set<string>();
  const guardar = (nome: string, resposta: unknown): void => {
    doRoteiro(nome, resposta);
    const colher = (v: unknown): void => {
      if (typeof v === 'string') frases.add(v);
      else if (v && typeof v === 'object') Object.values(v).forEach(colher);
    };
    colher(resposta);
  };
  const passo: Mundo['passo'] = async (u, rota, como) => {
    const { status, corpo } = await api.pedir(u, rota, como);
    expect([rota, status, corpo?.code ?? null]).toEqual([rota, 200, null]);
    return corpo;
  };
  const m: Omit<Mundo, 'quem'> = {
    banco, api, passo, guardar,
    certo: async (nome, u, rota, como) => {
      const corpo = await passo(u, rota, como);
      guardar(nome, corpo);
      return corpo;
    },
    recusa: async (nome, code, u, rota, como) => {
      const { status, corpo } = await api.pedir(u, rota, como);
      expect([nome, status < 400, corpo?.code]).toEqual([nome, false, code]);
      guardar(nome, { status, corpo });
      return corpo;
    },
    varias: async (nome, u, rota, quais) => {
      const lidas: Record<string, any> = {};
      for (const [chave, como] of quais) lidas[chave] = await passo(u, rota, como);
      guardar(nome, lidas);
      return lidas;
    },
  };
  const avisosAntes = process.env.MISTER_AVISOS_LIGADOS;
  process.env.MISTER_AVISOS_LIGADOS = '1';
  try {
    for (const mundo of mundos) {
      await banco.limpar();
      api.limpar();
      jest.setSystemTime(AGORA);
      delete process.env.GOOGLE_AVALIACOES;
      const quem = await banco.quemMexe();
      await comAsAreas(banco, [quem.gerente, quem.gerenteDoNorte, quem.supervisora], areas);
      await mundo({ ...m, quem });
    }
  } finally {
    delete process.env.GOOGLE_AVALIACOES;
    if (avisosAntes === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
    else process.env.MISTER_AVISOS_LIGADOS = avisosAntes;
    jest.restoreAllMocks();
    await api.fechar();
  }
  // O que a tela mostra: português simples, sem travessão, sem o dia como o banco guarda e sem nada de dentro.
  const ditas = [...frases].filter((t) => /\s/.test(t));
  expect(ditas.length).toBeGreaterThan(noMinimo);
  expect(ditas.filter((t) => /[—–]|undefined|null|NaN|\[object|\d{4}-\d{2}-\d{2}/.test(semSorteio(t)) || nunca?.test(t))).toEqual([]);
}

/** O gerente e a supervisão com estas áreas no perfil de acesso: a sessão relê as áreas do banco. */
async function comAsAreas(banco: BancoDasAvaliacoes, pessoas: AuthUser[], areas: Record<string, boolean>): Promise<void> {
  await banco.q(`update colaborador set perfil_acesso_id = null where tenant_id = $1`, [banco.T]);
  await banco.q(`delete from perfil_acesso where tenant_id = $1`, [banco.T]);
  const perfis = new Map<string, string>();
  for (const u of pessoas) {
    if (!perfis.has(u.categoria)) perfis.set(u.categoria, await banco.novo('perfil_acesso', { tenant_id: banco.T, nome: 'Perfil do teste', nivel: u.categoria, permissoes: JSON.stringify(areas) }));
    await banco.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, perfis.get(u.categoria)]);
    u.permissoes = areas as unknown as AuthUser['permissoes'];
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import type { Executor } from './fontes/comum';
import { PacoteMesService, type AoVivo } from './pacote-mes.service';
import { anotar, naVezDaEmpresa, O_REGEM } from './pacote.comum';
import type { Mudanca } from './pacote.correcao';
import { gravarMudancas, lerArquivos, lerMes, lerRetratos, marcarODia, type MesGuardado, type NovoArquivo } from './pacote.guardado';
import { PARTES, type ParteId } from './pacote.partes';
import { aMandar, type Historico, type Mudou } from './pacote.recebimento';
import { mudancasDesde, type DeAgora, type Linhas } from './pacote.retrato';

// O QUE MUDOU DEPOIS DO ENVIO (PC-9): o mês que já foi, lido de novo e comparado, linha por linha, com o que foi. A rotina do dia, a correção e o "mandar outro"
// passam por aqui.
//
//  • Nada entra calado num pacote que já foi: a diferença vira "Mudou depois", com o antes e o depois, e só sai na correção que o presidente manda.
//  • Não ter lido não é ter mudado (V153): a parte que ficou sem de onde sair, e o dia que a Secullum ainda não trouxe, continuam como estavam.

type ParteComparada = {
  id: ParteId; foi: Linhas; agora: DeAgora; mudancas: Mudanca[];
  /** A leitura de agora trouxe tudo: dela se faz arquivo. */
  inteira: boolean;
};
export type Comparado = {
  /** O mês como estava antes da leitura: se a versão dele andar, o que se leu não vale mais. */
  mes: MesGuardado;
  partes: ParteComparada[];
  /** As que foram e agora não têm de onde sair: delas não se sabe se mudou. */
  semLeitura: { id: ParteId; porque: string }[];
  vivo: AoVivo | null;
};
export type Refeitos = { partes: ParteId[]; arquivos: NovoArquivo[] };

export const mudancasDe = (c: Comparado): Mudanca[] => c.partes.flatMap((p) => p.mudancas);
/** Tudo o que está por mandar: o que se leu agora e, da parte que não se leu, o que já se sabia. */
export const porMandar = (c: Comparado, h: Pick<Historico, 'mudancas'>): (Mudanca | Mudou)[] =>
  [...mudancasDe(c), ...aMandar(h).filter((m) => !c.partes.some((p) => p.id === m.parte))];

@Injectable()
export class PacoteComparacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
  ) {}

  /** Só lê. `comArquivos`: a leitura serve também para refazer os arquivos que já se apagaram. */
  async comparar(tenantId: string, m: MesGuardado, o: { partes?: readonly ParteId[]; comArquivos?: boolean } = {}): Promise<Comparado> {
    // A parte que não foi a ninguém não guarda linhas, e não tem com o que comparar.
    const foram = (await lerRetratos(this.db, tenantId, m.id, o.partes)).filter((r) => r.linhas);
    if (!foram.length) return { mes: m, partes: [], semLeitura: [], vivo: null };
    const vivo = await this.mes.aoVivo({ tenantId, mes: m.mes, partes: foram.map((r) => r.id), comArquivos: o.comArquivos });
    const { ponto } = vivo.lido.fatos;
    const pelaMetade = new Set(ponto?.ligada ? ponto.fatos.pelaMetade : []);
    const c: Comparado = { mes: m, partes: [], semLeitura: [], vivo };
    for (const r of foram) {
      const composta = vivo.compostas.find((x) => x.id === r.id)!;
      if (!composta.ligada) {
        c.semLeitura.push({ id: r.id, porque: composta.vai[1] });
        continue;
      }
      const agora: DeAgora = { linhas: composta.linhas, pelaMetade: r.id === 'ponto' ? pelaMetade : new Set() };
      c.partes.push({ id: r.id, foi: r.linhas!, agora, mudancas: mudancasDesde(r.id, r.linhas!, agora), inteira: !agora.pelaMetade.size });
    }
    return c;
  }

  /**
   * O que a comparação achou passa a ser o que está por mandar. Falso: o mês mudou enquanto ela lia, e a próxima compara de novo. `dia`: a da rotina, uma por dia; a de outra
   * instância que chegou antes vale.
   */
  gravar(tenantId: string, c: Comparado, dia?: string): Promise<boolean> {
    return naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const m = await lerMes(tx, tenantId, c.mes.mes, true);
      if (m?.versao !== c.mes.versao || (dia && m.lidoDia === dia)) return false;
      const novas = await gravarMudancas(tx, tenantId, m.id, c.partes.map((p) => p.id), mudancasDe(c));
      if (novas.length) await anotar(tx, tenantId, O_REGEM, { acao: 'mudou', mesId: m.id, detalhe: { linhas: novas.length, partes: PARTES.filter((p) => novas.includes(p)) } });
      if (dia) await marcarODia(tx, tenantId, m.id, dia);
      return true;
    });
  }

  /** Destas partes, as que perderam o arquivo: o que tem dado da equipe se apaga quando os links vencem. */
  async apagadas(ex: Executor, tenantId: string, mesId: string, partes: readonly ParteId[] = PARTES): Promise<ParteId[]> {
    const arquivos = await lerArquivos(ex, tenantId, mesId, partes);
    return partes.filter((p) => arquivos.some((a) => a.parte === p && a.apagado));
  }
  /** Os arquivos destas partes, feitos de novo com a leitura da comparação. A que não se leu inteira continua sem: arquivo pela metade não se faz. */
  async refazer(c: Comparado, partes: readonly ParteId[]): Promise<Refeitos> {
    const inteiras = c.partes.filter((p) => p.inteira && partes.includes(p.id)).map((p) => p.id);
    return { partes: inteiras, arquivos: c.vivo && inteiras.length ? await this.mes.escrever(c.vivo.lido, c.vivo.compostas.filter((x) => inteiras.includes(x.id))) : [] };
  }
}

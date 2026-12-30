import type { LojaDoFiscal } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';
import { FiscalizacaoPeloMisterService } from '../fiscalizacao/fiscalizacao-pelo-mister.service';
import { pelaConversa } from '../fiscalizacao/pelo-mister-pg.teste-spec';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import type { AcaoDaFiscalizacao } from './mister-acoes-fiscalizacao';
import { type AreaDaProva, MisterDaSaude, type Passo } from './mister-da-saude.teste-spec';
import { FERRAMENTA_DA_FISCALIZACAO } from './mister-fiscalizacao-ferramentas';
import { MisterFiscalizacaoService } from './mister-fiscalizacao.service';
import { MisterLeitorService } from './mister-leitor.service';
import { MisterManutencaoFotosService } from './mister-manutencao-fotos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: o Mister de quando o fiscal chega (fase QF4) inteiro, da mensagem que chega à que sai, sobre a loja do protótipo. É a mesma conversa de prova da saúde e
// segurança, com os serviços de verdade desta área: a visita, os papéis, a pasta e o leitor de documentos.

export class MisterDoFiscal extends MisterDaSaude {
  constructor(private readonly l: LojaDoFiscal) {
    super({ db: l.db, auditoria: l.auditoria, T: l.T, q: l.q } as any);
  }

  protected override daArea(): AreaDaProva {
    const { l } = this;
    return {
      prontos: [[FiscalizacaoPeloMisterService, pelaConversa(l)], [LeitorService, l.leitor], [VencimentosService, l.vencimentos]],
      doMister: [MisterFiscalizacaoService, MisterManutencaoFotosService, MisterLeitorService],
      // O aviso do dia seguro e o da visita têm a prova deles em `fiscalizacao/avisos-pg.teste-spec.ts`.
      situacoes: async () => [],
    };
  }

  /** O que o Mister guardou sai, menos o PIN de quem aprova. O que é da loja fica. */
  async limparAConversa(): Promise<void> {
    const { q } = this.l;
    const tabelas = await q(`select tablename from pg_tables where schemaname = current_schema() and tablename like 'mister\\_%' and tablename <> 'mister_aprovacao'`);
    await q(`truncate ${tabelas.map((t) => t.tablename as string).join(', ')}`);
    await q(`delete from manutencao_foto_da_conversa where tenant_id = $1`, [this.l.T]);
    this.denovo();
  }

  propostas = (): Promise<Array<{ procedimento: string; situacao: string; parametros: any; resultado: any }>> =>
    this.l.q('select procedimento, situacao, parametros, resultado from mister_proposta where tenant_id = $1 order by criada_em, id', [this.l.T]);
  /** Em que tabelas do Mister ficou gravado um texto assim. */
  async ondeFicou(padrao: RegExp): Promise<string[]> {
    const { q } = this.l;
    const achadas: string[] = [];
    for (const { tablename: t } of await q(`select tablename from pg_tables where schemaname = current_schema() and tablename like 'mister\\_%' order by tablename`))
      if ((await q(`select 1 from ${t} x where to_jsonb(x)::text ~* $1 limit 1`, [padrao.source])).length) achadas.push(t);
    return achadas;
  }
}

export const diz = (frase: string): Passo => ({ diz: frase });
/** A IA lê a parte da tela. */
export const le = (assuntoDoFiscal: string, com: Record<string, unknown> = {}): Passo => ({ usa: FERRAMENTA_DA_FISCALIZACAO, com: { assuntoDoFiscal, loja: '', ...com } });
/** A IA propõe, com os campos que a pessoa não disse em branco, como a ferramenta manda. */
export const propoe = (acao: AcaoDaFiscalizacao, doFiscal: Record<string, string> = {}, loja = ''): Passo => ({
  usa: 'propor_acao',
  com: {
    acao, loja,
    doFiscal: { orgao: '', nomeDoFiscal: '', matricula: '', perguntou: '', foiEmbora: '', pediu: '', ate: '', papel: '', oQueFicouPronto: '', foto: '', compra: '', ...doFiscal },
  },
});
/** O que a IA diz que viu numa foto. */
export const viu = (resumo: string, tipo = 'foto'): Passo => diz(`TIPO: ${tipo}\nRESUMO: ${resumo}\nDESCRICAO: ${resumo}`);

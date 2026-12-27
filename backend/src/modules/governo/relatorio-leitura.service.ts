import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { raizDoCnpj } from '../../common/cnpj';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { mimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { medirOPapel } from '../vencimentos/leitor/leitura-em-passos';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import type { ArquivoEnviado } from '../vencimentos/vencimentos.service';
import { cadastroDaEmpresa } from './cadastro-da-empresa';
import { ultimaListaDoBc } from './caixas.leitura';
import { exigirDisponivel, exigirPresidente, lojasVisiveis, recusa } from './governo.comum';
import { NAO_E_CERTIDAO, porQueNaoLeu } from './leitura-da-certidao';
import {
  compararComAUltima, lerORelatorio, PAGINAS_DO_RELATORIO, pedidoDoRelatorio, quantosBancos, type EspecieDoItem, type ItemComparado,
} from './leitura-do-relatorio';

/** O que o relatório disse, para a pessoa conferir. É proposta: nada foi gravado, e o PDF não fica. */
export type RelatorioLido =
  | {
      situacao: 'lido';
      /** A lista inteira, como ficaria guardada. `conhecida` nula = não estava na última: só a pessoa sabe. */
      itens: ItemComparado[];
      /** O que este arquivo traz: contas, dívidas ou as duas. */
      traz: EspecieDoItem[];
      /** Só do que veio neste arquivo. */
      contas: number;
      bancos: number;
      dividas: number;
      /** `false` = nunca houve lista, e não há com o que comparar. */
      temAnterior: boolean;
      /** A parte que este arquivo não traz e fica como estava na última lista; `null` = nenhuma. */
      continua: EspecieDoItem | null;
      encerradas: number;
      semLer: number;
      /** O CNPJ escrito no relatório é o da empresa. Falso = ele não mostra, ou o cadastro não tem. */
      cnpjConferido: boolean;
    }
  | { situacao: 'nao_serve' | 'sem_leitura'; motivo: string };

const NAO_SERVE = {
  outro: (motivo: string | null) => `Este arquivo não parece ser o relatório do Banco Central${motivo ? `: ${motivo.replace(/[.\s]+$/, '')}` : ''}. Nada foi guardado.`,
  dePessoa: 'Este relatório é de um CPF, não da empresa. Não copiei nada dele. No Registrato, escolha a empresa antes de pedir.',
  soChaves: 'Este é o relatório das chaves Pix, e delas eu não guardo nada. Mande o de contas e o de empréstimos.',
  outraEmpresa: (cnpj: string) => `Este relatório é do CNPJ ${cnpj}, que não é o da empresa. Nada foi guardado.`,
};

/**
 * LER O RELATÓRIO DO BANCO CENTRAL que o presidente mandou (CG-11). O Regem não entra no Registrato: quem baixa o PDF é a pessoa. Daqui sai
 * a lista (o banco, o tipo e desde quando), comparada com a última; quem guarda é `CaixasService.relatorio`, com o sim dela.
 */
@Injectable()
export class RelatorioLeituraService {
  private readonly logger = new Logger(RelatorioLeituraService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: VencimentoLeituraService,
  ) {}

  async ler(u: AuthUser, arquivo: ArquivoEnviado | undefined, agora = new Date(), opcoes = { conferirTeto: true }): Promise<RelatorioLido> {
    exigirDisponivel();
    exigirPresidente(u);
    const bytes = arquivo?.buffer;
    const mime = bytes?.length ? mimeDoPapel(bytes) : null;
    if (!bytes || !mime) throw recusa('O arquivo não é PDF nem foto (JPG, PNG ou WebP).', 'ARQUIVO_INVALIDO');
    const parou = (situacao: 'nao_serve' | 'sem_leitura', motivo: string): RelatorioLido => ({ situacao, motivo });

    // Papel de saúde para aqui, sem IA nenhuma, como em Vencimentos.
    const medido = medirOPapel(bytes, mime);
    if (medido.saude) return parou('nao_serve', NAO_E_CERTIDAO.saude);
    if (medido.problema === 'cifrado') return parou('sem_leitura', porQueNaoLeu('cifrado'));
    if (medido.paginas > PAGINAS_DO_RELATORIO)
      return parou('sem_leitura', `O relatório tem ${medido.paginas} páginas, e eu leio até ${PAGINAS_DO_RELATORIO} de uma vez.`);
    const r = await this.leitura.chamar({ tenantId: u.tenantId, unidadeId: null }, pedidoDoRelatorio(bytes, mime, this.leitura.prazoMs), opcoes);
    if ('motivo' in r) return parou('sem_leitura', porQueNaoLeu(r.motivo));
    const lida = lerORelatorio(r.texto, dataNoFuso(agora));
    if (!lida) {
      this.logger.warn('a leitura do relatório do Banco Central voltou fora do formato');
      return parou('sem_leitura', porQueNaoLeu());
    }
    if (lida.especie === 'saude') return parou('nao_serve', NAO_E_CERTIDAO.saude);
    if (lida.especie === 'de_pessoa') return parou('nao_serve', NAO_SERVE.dePessoa);
    if (lida.especie === 'outro') return parou('nao_serve', NAO_SERVE.outro(lida.motivo));
    if (!lida.traz.length) return parou('nao_serve', NAO_SERVE.soChaves);

    const cadastro = await cadastroDaEmpresa(this.db, u.tenantId);
    const lojas = await lojasVisiveis(this.db, u, null, agora);
    const raizes = new Set([cadastro.cnpj, ...lojas.map((l) => cadastro.cnpjDaLoja(l.id))].flatMap((c) => (c ? [raizDoCnpj(c)] : [])));
    if (lida.cnpj && raizes.size && !raizes.has(raizDoCnpj(lida.cnpj))) return parou('nao_serve', NAO_SERVE.outraEmpresa(lida.cnpj));

    const ultima = await ultimaListaDoBc(this.db, u.tenantId);
    const contas = lida.itens.filter((i) => i.especie === 'conta');
    return {
      situacao: 'lido',
      itens: compararComAUltima(lida.itens, lida.traz, ultima.itens),
      traz: lida.traz,
      contas: contas.length,
      bancos: quantosBancos(contas),
      dividas: lida.itens.length - contas.length,
      temAnterior: ultima.dia !== null,
      continua: ultima.itens.find((i) => !lida.traz.includes(i.especie))?.especie ?? null,
      encerradas: lida.encerradas,
      semLer: lida.semLer,
      cnpjConferido: !!lida.cnpj && raizes.size > 0,
    };
  }
}

import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import type { Categoria } from '../contas-a-pagar/contas.regras';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { diasDeCobranca } from './contas-do-contrato';
import { lerContratos, lojasDaPessoa } from './contratos.banco';
import type { Contrato } from './data-que-vale';

/** Um contrato que cobra todo mês, com os dias em que ele cobra no período. */
export interface ContratoNoCaixa {
  id: string;
  /** Nula: vale para todas as lojas. */
  lojaId: string | null;
  fornecedorId: string | null;
  nome: string;
  comQuem: string | null;
  /** O grupo dele em Contas a pagar, para achar a conta que já é a dele. */
  categoria: Categoria | null;
  centavos: number;
  dias: string[];
}
export interface ContratosNoCaixa {
  contratos: ContratoNoCaixa[];
  /** Cobram todo mês, e falta dizer o valor ou o dia. */
  incompletos: Pick<ContratoNoCaixa, 'lojaId' | 'fornecedorId' | 'nome' | 'comQuem' | 'categoria'>[];
}

const CATEGORIA: Partial<Record<Contrato['tipo'], Categoria>> = { aluguel: 'aluguel', seguro: 'seguro' };
/** A cobrança do sábado de Carnaval ainda vai sair: o caixa a passa ao dia de banco seguinte. */
const DIAS_SEM_BANCO = 6;
/** A marca, o emprestado e a proposta não cobram por mês. */
const COBRAM: ReadonlySet<Contrato['tipo']> = new Set(['aluguel', 'seguro', 'servico']);

/**
 * O QUE OS CONTRATOS PESAM NO CAIXA dos próximos dias (CX-4): o aluguel, o seguro e o serviço de todo mês, com o valor e o dia que o papel diz ou a
 * pessoa escreveu. Só diz em que dias cada um cobra: tirar o que já é conta a pagar é do caixa, que é quem as lê. Desligada a chave dos contratos,
 * não acrescenta nada. É da empresa inteira, e só o caixa, que é do presidente, o chama.
 */
@Injectable()
export class ContratosNoCaixaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitor: LeitorService,
  ) {}

  async ler(tenantId: string, o: { hoje: string; ate: string; agora?: Date }): Promise<ContratosNoCaixa> {
    const r: ContratosNoCaixa = { contratos: [], incompletos: [] };
    if (!contratosDaLojaLigado()) return r;
    const presidente = { tenantId, categoria: 'presidente' } as AuthUser;
    for (const c of await lerContratos(this.db, this.leitor, presidente, await lojasDaPessoa(this.db, presidente, null, o.agora))) {
      if (!COBRAM.has(c.tipo)) continue;
      const dele = { lojaId: c.lojaId, fornecedorId: c.fornecedorId, nome: c.nome, comQuem: c.comQuem, categoria: c.ramo === 'internet' ? 'internet' as const : (CATEGORIA[c.tipo] ?? null) };
      if (c.valorCentavos && c.diaDoMes) {
        // O seguro para na última parcela. O aluguel sem prazo novo segue valendo, e continua cobrando.
        const fim = c.tipo === 'seguro' ? (c.pagaAte ?? c.acabaEm ?? o.ate) : o.ate;
        const dias = diasDeCobranca(c, somarDias(o.hoje, -DIAS_SEM_BANCO), fim < o.ate ? fim : o.ate);
        if (dias.length) r.contratos.push({ id: c.id, centavos: c.valorCentavos, dias, ...dele });
      } else if (c.tipo !== 'seguro') {
        // O seguro pago de uma vez não tem parcela: não é falta.
        r.incompletos.push(dele);
      }
    }
    return r;
  }
}

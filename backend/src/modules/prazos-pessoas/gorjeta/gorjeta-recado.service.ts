import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso } from '../../../common/data';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { comoChamar } from '../../fiscal-conferencia/fiscal-conferencia.telas';
import { mesEscrito } from '../../pacote-contador/pacote.textos';
import { MandarRecadoDaGorjetaDto, RecadoDaGorjetaDto, type AssuntoDaGorjeta } from '../dto/gorjeta.dto';
import {
  anotar, conflito, empresaEContador, exigirDisponivel, exigirPresidente, linkParaOContador, naoAchei, naVezDaEmpresa, oQueVe, recusa, versaoDe, type Contador, type Executor,
} from '../prazos-pessoas.comum';
import { lerLojas } from '../prazos-pessoas.leitura';
import { PrazosPessoasPinService } from '../prazos-pessoas-pin.service';
import { oQueFaltaNoCadastro, type RecadoNaTela } from '../prazos-pessoas-recado.service';
import { CADASTRO_DO_CONTADOR, deFora, emReais, plural } from '../textos';
import { doMesmoToque, gravarEvento, toqueDe } from './gorjeta.gravacao';
import { lerFechados, type Fechamento } from './gorjeta.leitura';

// AS DUAS PERGUNTAS À CONTABILIDADE: qual é a regra da divisão, e se a gorjeta do mês fechado entrou na folha. Como nos outros recados dos
// prazos, a pessoa lê, muda se quiser e confirma com o PIN; o WhatsApp dela abre com o texto, e o Regem guarda só o assunto e o dia.

export type RecadoDaGorjeta = Omit<RecadoNaTela, 'assunto'> & { assunto: AssuntoDaGorjeta };
type Alvo = Pick<RecadoDaGorjetaDto, 'assunto' | 'loja' | 'mes'>;
interface Pronto {
  naTela: RecadoDaGorjeta;
  contador: Contador | null;
}

const NOME: Readonly<Record<AssuntoDaGorjeta, string>> = { regra: 'Perguntou à contabilidade qual é a regra da gorjeta', folha: 'Perguntou à contabilidade se a gorjeta entrou na folha' };

/** A mensagem pronta. `loja` nula: a empresa tem uma só, e não precisa do nome. */
export function textoDaPergunta(o: { assunto: AssuntoDaGorjeta; contador: string | null; loja: string | null; f: Pick<Fechamento, 'mes' | 'dividido' | 'pessoas'> | null }): string {
  const quem = o.contador ? comoChamar(deFora(o.contador)) : null;
  const da = o.loja ? ` da ${deFora(o.loja)}` : '';
  const pergunta = o.f
    ? `A gorjeta de ${mesEscrito(o.f.mes)} de ${o.f.mes.slice(0, 4)}${da} entrou na folha? São ${emReais(o.f.dividido)} para ${plural(o.f.pessoas, 'pessoa', 'pessoas')}, e ela conta para férias, 13º, FGTS e INSS.`
    : `Qual é a regra de divisão da gorjeta${da || ' que a loja segue'}: a da convenção, um acordo nosso ou o contrato? E fica alguma parte na loja para os encargos?`;
  return `Olá${quem ? `, ${quem}` : ''}. ${pergunta}`;
}

@Injectable()
export class GorjetaRecadoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pins: PrazosPessoasPinService,
  ) {}

  /** A mensagem pronta e quem recebe. Não manda e não grava. */
  async ver(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<RecadoDaGorjeta> {
    exigirDisponivel();
    exigirPresidente(u);
    return (await this.preparar(this.db, u, unidade, lerPelaPorta(RecadoDaGorjetaDto, consulta), agora)).naTela;
  }

  async mandar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ feito: true; repetido: boolean; whatsapp: string }> {
    exigirDisponivel();
    exigirPresidente(u);
    const { pin, pedido, versao, texto, ...alvo } = lerPelaPorta(MandarRecadoDaGorjetaDto, corpo);
    const mensagem = texto.trim();
    if (!mensagem) throw recusa('Escreva a mensagem.', 'TEXTO_FALTA');
    const toque = toqueDe('perguntou', [alvo.assunto, alvo.loja.toLowerCase(), alvo.mes ?? null]);
    if (!(await doMesmoToque(this.db, u, pedido, toque))) {
      await this.conferir(this.db, u, unidade, alvo, versao, agora);
      await this.pins.conferir(u, `gorjeta:recado:${alvo.assunto}`, pin);
    }
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      if (await doMesmoToque(tx, u, pedido, toque)) return true;
      const { contador } = await this.conferir(tx, u, unidade, alvo, versao, agora);
      const { assunto, mes, loja } = alvo;
      await gravarEvento(tx, u, { loja, mes: assunto === 'folha' ? mes! : null, acao: 'perguntou', detalhe: { assunto }, pedido, toque, soPresidente: true }, agora);
      await anotar(this.auditoria, tx, u, 'recado', { assunto: NOME[assunto], para: contador!.nome }, { unidadeId: loja, soPresidente: true });
      return false;
    });
    const { contador } = await empresaEContador(this.db, u.tenantId);
    return { feito: true, repetido, whatsapp: linkParaOContador(contador, mensagem) };
  }

  // ─── Por dentro ────────────────────────────────────────────────────────

  /** O recado de agora, se é o mesmo que a pessoa leu: a mensagem pronta e o contato (V125, V141). */
  private async conferir(ex: Executor, u: AuthUser, unidade: string | null, alvo: Alvo, versao: string, agora: Date): Promise<Pronto> {
    const r = await this.preparar(ex, u, unidade, alvo, agora);
    if (r.naTela.versao !== versao) throw conflito('O recado mudou depois que você abriu. Nada foi mandado: confira de novo.', 'RECADO_MUDOU', { recado: r.naTela });
    if (r.naTela.falta) throw conflito(`${r.naTela.falta.titulo}. ${r.naTela.falta.texto}`, r.contador ? 'SEM_WHATSAPP' : 'SEM_CONTADOR');
    return r;
  }

  private async preparar(ex: Executor, u: AuthUser, unidade: string | null, { assunto, loja, mes }: Alvo, agora: Date): Promise<Pronto> {
    const v = await oQueVe(ex, u, unidade);
    if (!v.ajustes.prepararRecado) throw conflito('O recado à contabilidade está desligado nos ajustes.', 'RECADO_DESLIGADO');
    if (assunto === 'regra' && mes) throw recusa('A pergunta da regra não é de um mês.', 'CORPO_INVALIDO');
    if (mes && mes >= dataNoFuso(agora).slice(0, 7)) throw recusa('mes: um mês que já acabou.', 'CORPO_INVALIDO');
    const id = loja.toLowerCase();
    const { todas } = await lerLojas(ex, u.tenantId, agora);
    const dela = todas.find((l) => l.id === id && (!v.unidade || v.unidade === id));
    if (!dela) throw naoAchei('Esta loja não está aqui. Atualize a tela.', 'LOJA_NAO_ENCONTRADA');

    const f = assunto === 'folha' ? ((await lerFechados(ex, u.tenantId, mes!)).fechados.get(id) ?? null) : null;
    if (assunto === 'folha' && !f) throw conflito('Este mês não está fechado. Feche antes de perguntar.', 'MES_NAO_FECHADO');
    const { contador } = await empresaEContador(ex, u.tenantId);
    const texto = textoDaPergunta({ assunto, contador: contador?.nome ?? null, loja: todas.length > 1 ? dela.nome : null, f });
    return {
      contador,
      naTela: {
        assunto, texto, versao: versaoDe(['recado-da-gorjeta', assunto, texto, contador?.nome ?? null, contador?.whatsapp ?? null]), titulo: 'Perguntar à contabilidade?',
        para: contador?.nome ?? null, falta: oQueFaltaNoCadastro(contador), cadastro: CADASTRO_DO_CONTADOR,
        porQuePin: 'O recado vai em nome da loja. Por isso pede o PIN.', confirmar: 'Mandar',
      },
    };
  }
}

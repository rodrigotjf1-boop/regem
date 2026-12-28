import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { campoDaSaida } from './antes-de-desligar';
import { MandarRecadoDto, RecadoDto } from './dto/prazos-pessoas.dto';
import { doMesmoToque, gravarEvento, linhaDoEvento, pedidoUsado, type NovoEvento } from './eventos.gravacao';
import type { Topo } from './gaveta-do-prazo';
import {
  anotar, conflito, empresaEContador, exigirDisponivel, exigirPresidente, idDaPessoa, linkParaOContador, naoAchei, naVezDaEmpresa, oQueVe, recusa, versaoDe, type Contador,
  type Executor,
} from './prazos-pessoas.comum';
import { PrazosPessoasPinService } from './prazos-pessoas-pin.service';
import { abrirPrazo, lerODia, PrazosPessoasService, type GavetaDoPrazo } from './prazos-pessoas.service';
import { ehDaGaveta, recadoDoPrazo } from './recado-do-prazo';
import { levaNomeDePessoa, NOME_DO_RECADO, textoDoRecado, tituloDoRecado, type AssuntoDoRecado, type Recado } from './recados';
import { CADASTRO_DO_CONTADOR, diaBr } from './textos';

// O RECADO À CONTABILIDADE. O Regem escreve a mensagem com as datas e os números; a pessoa lê, muda se quiser e confirma com o PIN de
// aprovação; o WhatsApp dela abre com o texto e o número do cadastro. O Regem não manda nada sozinho e não guarda o que saiu: no histórico
// ficam o assunto, quem e quando. Só o presidente (DP-5).

export interface RecadoNaTela {
  assunto: AssuntoDoRecado;
  /** Do que a pessoa está vendo: a mensagem pronta e quem recebe. */
  versao: string;
  /** "Cobrar a contabilidade?" */
  titulo: string;
  /** O nome de quem recebe, do cadastro. */
  para: string | null;
  /** Por que não dá para mandar agora: falta o contador, ou o WhatsApp dele. */
  falta: Topo | null;
  cadastro: OndeFica;
  texto: string;
  porQuePin: string;
  confirmar: string;
}
export interface RecadoMandado {
  feito: true;
  repetido: boolean;
  /** O endereço que abre o WhatsApp de quem pediu, com a mensagem e o número do cadastro. */
  whatsapp: string;
  /** O prazo como ficou. Nula na conta da saída e na convenção, que não são linhas da lista. */
  gaveta: GavetaDoPrazo | null;
}

type Alvo = Pick<RecadoDto, 'assunto' | 'de' | 'dia'>;
/** De quem é o recado, e o que ele diz agora. */
interface Montado {
  recado: Recado;
  evento: Pick<NovoEvento, 'tipo' | 'chave' | 'colaboradorId' | 'convencaoId' | 'soPresidente'>;
  hoje: string;
  quem: string | null;
  unidadeId: string | null;
}
interface Pronto extends Montado {
  contador: Contador | null;
  naTela: RecadoNaTela;
}

/** O prazo saiu da lista, ou o recado não cabe mais nele. Quem pega diz como ele está agora, fora da transação. */
class NaoCabeMais extends Error {}

@Injectable()
export class PrazosPessoasRecadoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly prazos: PrazosPessoasService,
    private readonly pins: PrazosPessoasPinService,
  ) {}

  /** A mensagem pronta e quem recebe. Não manda e não grava. */
  async ver(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<RecadoNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const alvo = lerPelaPorta(RecadoDto, consulta);
    return this.comAGaveta(u, unidade, alvo, agora, async () => (await this.preparar(this.db, u, unidade, alvo, agora)).naTela);
  }

  async mandar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<RecadoMandado> {
    exigirDisponivel();
    exigirPresidente(u);
    const { pin, pedido, versao, texto, ...alvo } = lerPelaPorta(MandarRecadoDto, corpo);
    const mensagem = texto.trim();
    if (!mensagem) throw recusa('Escreva a mensagem.', 'TEXTO_FALTA');
    return this.registrar(u, unidade, alvo, { pin, pedido, versao, mensagem }, agora);
  }

  /** O recado como está pronto, de quem já confirmou com o PIN de aprovação na página do Mister. As conferências são as mesmas (V169). */
  async mandarAutorizado(u: AuthUser, unidade: string | null, alvo: Alvo, { versao, pedido }: { versao: string; pedido: string }, agora = new Date()): Promise<RecadoMandado> {
    exigirDisponivel();
    exigirPresidente(u);
    return this.registrar(u, unidade, alvo, { pedido, versao }, agora);
  }

  // ─── Por dentro ────────────────────────────────────────────────────────────────

  /** `mensagem`: o que a pessoa escreveu na tela; sem ela, vai a pronta. `pin`: só quem ainda não o confirmou. */
  private async registrar(
    u: AuthUser, unidade: string | null, alvo: Alvo, { pin, pedido, versao, ...dito }: { pin?: string; pedido: string; versao: string; mensagem?: string }, agora: Date,
  ): Promise<RecadoMandado> {
    return this.comAGaveta(u, unidade, alvo, agora, async () => {
      let { mensagem } = dito;
      if (pin !== undefined && !(await this.oMesmoToque(this.db, u, alvo, pedido))) {
        // Tudo o que impede, antes de gastar uma tentativa do PIN.
        await this.conferir(this.db, u, unidade, alvo, versao, agora);
        await this.pins.conferir(u, `recado:${alvo.assunto}:${alvo.de ?? SEM_CONVENCAO}`, pin);
      }
      const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        if (await this.oMesmoToque(tx, u, alvo, pedido)) return true;
        const { evento, hoje, quem, unidadeId, contador, naTela } = await this.conferir(tx, u, unidade, alvo, versao, agora);
        mensagem ??= naTela.texto;
        await gravarEvento(tx, u, { ...evento, acao: 'recado', assunto: alvo.assunto, dia: hoje, pedido });
        await anotar(
          this.auditoria, tx, u, 'recado', { assunto: NOME_DO_RECADO[alvo.assunto], quem, para: contador!.nome },
          { colaboradorId: evento.colaboradorId, unidadeId, soPresidente: evento.soPresidente },
        );
        return false;
      });
      mensagem ??= (await this.preparar(this.db, u, unidade, alvo, agora)).naTela.texto;
      const { contador } = await empresaEContador(this.db, u.tenantId);
      return {
        feito: true, repetido, whatsapp: linkParaOContador(contador, mensagem),
        gaveta: ehDaGaveta(alvo.assunto) ? await this.prazos.gavetaOuNada(u, unidade, alvo.de!, agora) : null,
      };
    });
  }

  private async comAGaveta<R>(u: AuthUser, unidade: string | null, alvo: Alvo, agora: Date, fn: () => Promise<R>): Promise<R> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof NaoCabeMais)) throw e;
      throw conflito(e.message, 'PRAZO_MUDOU', { gaveta: await this.prazos.gavetaOuNada(u, unidade, String(alvo.de ?? ''), agora) });
    }
  }

  /** O recado de agora, se é o mesmo que a pessoa leu: a mensagem pronta e o contato (V125, V141). */
  private async conferir(ex: Executor, u: AuthUser, unidade: string | null, alvo: Alvo, versao: string, agora: Date): Promise<Pronto> {
    const r = await this.preparar(ex, u, unidade, alvo, agora);
    if (r.naTela.versao !== versao) throw conflito('O recado mudou depois que você abriu. Nada foi mandado: confira de novo.', 'RECADO_MUDOU', { recado: r.naTela });
    if (r.naTela.falta) throw conflito(`${r.naTela.falta.titulo}. ${r.naTela.falta.texto}`, r.contador ? 'SEM_WHATSAPP' : 'SEM_CONTADOR');
    return r;
  }

  private async preparar(ex: Executor, u: AuthUser, unidade: string | null, alvo: Alvo, agora: Date): Promise<Pronto> {
    const m = await this.montar(ex, u, unidade, alvo, agora);
    const { contador } = await empresaEContador(ex, u.tenantId);
    const texto = textoDoRecado(m.recado, contador?.nome ?? null, m.hoje);
    const { assunto } = alvo;
    return {
      ...m, contador,
      naTela: {
        assunto, versao: versaoDe(['recado', assunto, texto, contador?.nome ?? null, contador?.whatsapp ?? null]), titulo: tituloDoRecado(m.recado),
        para: contador?.nome ?? null, falta: oQueFaltaNoCadastro(contador), cadastro: CADASTRO_DO_CONTADOR, texto,
        porQuePin: levaNomeDePessoa(assunto) ? 'Vai o nome de uma pessoa da equipe. Por isso pede o PIN.' : 'O recado vai em nome da loja. Por isso pede o PIN.',
        confirmar: 'Mandar',
      },
    };
  }

  private async montar(ex: Executor, u: AuthUser, unidade: string | null, { assunto, de, dia }: Alvo, agora: Date): Promise<Montado> {
    const visao = await oQueVe(ex, u, unidade);
    if (!visao.ajustes.prepararRecado) throw conflito('O recado à contabilidade está desligado nos ajustes.', 'RECADO_DESLIGADO');
    if (assunto !== 'custo' && dia) throw recusa('Este recado não pede um dia.', 'CORPO_INVALIDO');

    if (assunto === 'convencao') {
      const { convencoes, hoje } = await lerODia(ex, visao, agora, []);
      const c = de ? convencoes.find((x) => x.id === de) : null;
      if (de && !c) throw naoAchei('Esta convenção não está mais aqui. Atualize a tela.', 'CONVENCAO_NAO_ENCONTRADA');
      return {
        recado: { assunto, atual: c?.nome ?? null }, hoje, quem: null, unidadeId: null,
        evento: { tipo: 'convencao', chave: `convencao:${c?.id ?? SEM_CONVENCAO}`, convencaoId: c?.id ?? null },
      };
    }
    if (assunto === 'custo') {
      const id = idDaPessoa(de);
      const { equipe } = await lerODia(ex, visao, agora, [id]);
      const x = equipe.pessoas.find((y) => y.p.id === id && !y.p.saiuEm);
      if (!x) throw naoAchei('Esta pessoa já saiu ou não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
      const { rotulo, min, max } = campoDaSaida(x.loja.hoje);
      if (!dia) throw recusa(`${rotulo}: escolha o dia.`, 'DIA_FALTA');
      if (dia < min || dia > max) throw recusa(`${rotulo}: escolha um dia de ${diaBr(min)} a ${diaBr(max)}.`, 'DIA_FORA');
      return {
        recado: { assunto, pessoa: x.p.nome, dia }, hoje: x.loja.hoje, quem: x.p.nome, unidadeId: x.loja.id,
        evento: { tipo: 'saida', chave: `saida:${id}`, colaboradorId: id, soPresidente: true },
      };
    }
    const a = await abrirPrazo(ex, u, visao, de ?? '', agora);
    if (!a) throw new NaoCabeMais('Este prazo não está mais na lista.');
    if (!a.corpo.acoes.some((x) => x.chave === `recado_${assunto}`)) throw new NaoCabeMais('Este prazo mudou, e o recado não cabe mais nele.');
    const { l, contexto } = a;
    return {
      recado: recadoDoPrazo(assunto, l, contexto), hoje: contexto.hoje, quem: l.quem, unidadeId: l.unidadeId,
      evento: { tipo: l.tipo, chave: l.chave, colaboradorId: l.colaboradorId, soPresidente: l.tipo === 'piso' },
    };
  }

  /** O que este mesmo toque já mandou. O mesmo código com outro assunto, ou de outra pessoa, é recusado. */
  private async oMesmoToque(ex: Executor, u: AuthUser, { assunto, de }: Alvo, pedido: string): Promise<boolean> {
    const e = await doMesmoToque(ex, u, pedido);
    if (!e) return false;
    const linha = assunto === 'custo' ? `saida_${de}` : assunto === 'convencao' ? `convencao_${de ?? SEM_CONVENCAO}` : de;
    if (e.assunto !== assunto || linhaDoEvento(e) !== linha) throw pedidoUsado();
    return true;
  }
}

/** Sem convenção nenhuma guardada: a pergunta é qual é. */
const SEM_CONVENCAO = 'nenhuma';

export function oQueFaltaNoCadastro(c: Contador | null): Topo | null {
  if (!c) return { tom: 'ouro', titulo: 'Falta o contador', texto: `Cadastre em ${CADASTRO_DO_CONTADOR.texto}.` };
  return c.whatsapp ? null : { tom: 'ouro', titulo: `Falta o WhatsApp de ${c.nome}`, texto: `Complete em ${CADASTRO_DO_CONTADOR.texto}.` };
}

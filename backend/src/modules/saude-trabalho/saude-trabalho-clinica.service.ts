import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { linkDoEmail, linkDoWhatsapp } from '../compras/pedido-texto';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lojaParaOTrabalhador } from '../convocacao/link-do-trabalhador';
import { confirmouEscrevendo, fraseQueConfirma } from '../dados-da-loja/dados.regras';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { diaDaVolta } from '../ponto/afastamento';
import { ONDE } from '../prazos-pessoas/textos';
import { ausencias, ultimoExame } from './contas-da-saude';
import { diaParaPedir, mensagemParaAClinica, type ExameParaPedir, type QuemVai } from './dia-calmo';
import { MandarDto, MarcarDto } from './dto/saude-trabalho.dto';
import { nomes, ONDE_FICA } from './frases-da-saude';
import { conferirDia, pedidoUsado } from './gravacao-na-pessoa';
import { lerClinicas, type Clinica } from './saude-trabalho-ajustes.service';
import { lerFolgas, lerMovimento } from './saude-trabalho-clinica.leitura';
import {
  anotar, conflito, ehPresidente, exigirDisponivel, exigirQueGrave, exigirQueMexa, linhas, listaPg, naoAchei, naVezDaEmpresa, oQueVeDaPessoa, quemFaz, recusa, versaoDe,
  type Executor,
} from './saude-trabalho.comum';
import { lerEquipeDaSaude, type PessoaLida } from './saude-trabalho.leitura';

// MARCAR NA CLÍNICA (SST-6). O Regem escreve a mensagem, com o nome e a função de cada pessoa, e escolhe o dia. Quem pede confere, escreve
// "enviar" e o número, e o WhatsApp ou o e-mail dela abre com o texto e o contato da clínica: o Regem não manda nada sozinho. O CPF não vai.
// Fica anotado quem ia na mensagem, para que dia e quem pediu; o texto, não.

export interface PedidoNaTela {
  numero: number;
  versao: string;
  /** Nula: ninguém disse qual é a clínica desta loja. */
  clinica: { nome: string; porOnde: 'whatsapp' | 'email' } | null;
  /** Por que não dá para mandar agora, e a tela em que quem pede resolve. */
  falta: { texto: string; rota: string | null } | null;
  /** De quando a quando dá para pedir. */
  de: string;
  ate: string;
  dia: string;
  dica: string;
  mensagem: string;
  /** O que se escreve para mandar: "enviar 12". */
  confirma: string;
}
export interface PedidoMandado {
  feito: string;
  repetido: boolean;
  /** O endereço que abre o WhatsApp ou o e-mail de quem pediu, com a mensagem pronta. */
  abrir: string;
}

interface Montado {
  tela: PedidoNaTela;
  loja: string;
  quem: Array<{ x: PessoaLida; exame: ExameParaPedir }>;
  /** Nulo: falta a clínica. */
  abrir: string | null;
}

/** O exame que a pessoa precisa agora. Se o papel do último disse que não pode, é outro do mesmo tipo. */
function queExame({ conta: { antes }, p }: PessoaLida): ExameParaPedir {
  if (antes?.porque === 'voltar') return 'volta';
  if (antes?.porque === 'mudar' || antes?.porque === 'mudou') return 'mudanca';
  const tipo = antes ? ultimoExame(p)?.tipo : null;
  return tipo === 'volta' || tipo === 'mudanca' ? tipo : 'rotina';
}

@Injectable()
export class SaudeTrabalhoClinicaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A mensagem pronta, para conferir. Não manda e não grava. */
  async ver(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<PedidoNaTela> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { pessoas, dia } = lerPelaPorta(MarcarDto, consulta);
    return (await this.montar(this.db, u, unidade, pessoas.toLowerCase().split(','), dia ?? null, agora)).tela;
  }

  async mandar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<PedidoMandado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { pessoas, dia, confirmacao, versao, pedido } = lerPelaPorta(MandarDto, corpo);
    const ids = pessoas.map((x) => x.toLowerCase());
    return naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const jaMandada = await oMesmoToque(tx, u, pedido, ids, dia);
      const { tela, loja, quem, abrir } = await this.montar(tx, u, unidade, ids, dia, agora);
      if (jaMandada === null && tela.versao !== versao)
        throw conflito('A mensagem mudou depois que você abriu. Nada foi mandado: confira de novo.', 'PEDIDO_MUDOU', { pedido: tela });
      if (!abrir || !tela.clinica) throw conflito(tela.falta!.texto, 'SEM_CLINICA');
      const pronta = (numero: number, repetido: boolean): PedidoMandado => ({
        feito: `Mensagem ${numero} pronta. Falta você apertar enviar no ${tela.clinica!.porOnde === 'whatsapp' ? 'WhatsApp' : 'e-mail'}.`, repetido, abrir,
      });
      if (jaMandada !== null) return pronta(jaMandada, true);
      if (!confirmouEscrevendo('enviar', tela.numero, confirmacao)) throw recusa(`Para mandar, escreva: ${tela.confirma}`, 'FALTA_A_FRASE');
      const por = quemFaz(u);
      await tx.execute(sql`
        insert into sst_marcacao (tenant_id, numero, unidade_id, colaborador_id, exame, para_o_dia, clinica, por_onde, pedido, mandado_por, mandado_por_nome)
        select ${u.tenantId}::uuid, ${tela.numero}::int, ${loja}::uuid, x.id, x.exame, ${dia}::date, ${tela.clinica.nome}, ${tela.clinica.porOnde}, ${pedido}::uuid, ${por.id}::uuid, ${por.nome}
          from unnest(${listaPg(quem.map(({ x }) => x.p.id))}::uuid[], ${listaPg(quem.map(({ exame }) => exame))}::text[]) as x(id, exame)`);
      await anotar(
        this.auditoria, tx, u, 'marcar', { mensagem: tela.numero, clinica: tela.clinica.nome, pessoas: quem.map(({ x }) => x.p.nome).join(', '), dia },
        { colaboradorId: quem.length === 1 ? quem[0].x.p.id : null, unidadeId: loja },
      );
      return pronta(tela.numero, false);
    });
  }

  private async montar(ex: Executor, u: AuthUser, unidade: string | null, ids: readonly string[], escolhido: string | null, agora: Date): Promise<Montado> {
    const { pessoas } = await lerEquipeDaSaude(ex, oQueVeDaPessoa(u, unidade), agora, ids);
    if (pessoas.length !== ids.length)
      throw naoAchei(ids.length > 1 ? 'Alguém desta lista não está mais na equipe de hoje. Atualize a tela.' : 'Esta pessoa não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
    for (const x of pessoas) exigirQueMexa(u, { id: x.p.id, nivel: x.nivel });
    const semLoja = pessoas.filter((x) => !x.loja.id).map((x) => x.p.nome);
    if (semLoja.length) throw recusa(`Falta a loja de ${nomes(semLoja)}. Ponha em ${ONDE.colaboradores.texto}: cada loja tem a clínica dela.`, 'SEM_LOJA_NO_CADASTRO');
    if (new Set(pessoas.map((x) => x.loja.id)).size > 1) throw recusa('Cada loja tem a clínica dela. Marque uma loja por vez.', 'LOJAS_DIFERENTES');

    const [{ loja: daLoja }] = pessoas;
    const { hoje, feriados } = daLoja;
    const loja = daLoja.id!;
    const quem = pessoas.map((x) => ({ x, exame: queExame(x) }));
    const deFolga = await lerFolgas(ex, u.tenantId, ids, hoje);
    const vao = quem.map(({ x, exame }): QuemVai => {
      const { antes } = x.conta;
      const antesDe = antes?.dia ?? null;
      // Quem ainda está fora faz o exame antes de voltar: nem a folga nem a ausência contam para ele.
      const aindaFora = exame === 'volta' && antesDe !== null && antesDe > hoje;
      return {
        nome: x.p.nome, antesDe, valeAte: x.conta.exame?.valeAte ?? null, jaDevia: antes !== null && antes.dia === null,
        naoTrabalha: (dia) =>
          (x.sai !== null && dia > x.sai) || (!aindaFora && (deFolga(x.p.id, dia) || ausencias(x.p.afastamentos).some((a) => a.primeiroDia <= dia && dia < diaDaVolta(a)))),
      };
    });
    // O dia que a pessoa trocou não depende da venda: na hora de mandar, ela nem é lida.
    const d = diaParaPedir({ hoje, quem: vao, feriados, escolhido, movimento: escolhido ? null : await lerMovimento(ex, u.tenantId, loja, hoje) });
    if (escolhido) conferirDia(escolhido, d);

    const nomeDaLoja = await lojaParaOTrabalhador(ex, u.tenantId, loja);
    const mensagem = mensagemParaAClinica({
      loja: nomeDaLoja, dia: d.dia, antesDe: d.antesDe, hoje,
      quem: quem.map(({ x, exame }) => ({ nome: deFora(x.p.nome), funcao: deFora(x.p.funcao), exame, para: exame === 'mudanca' && x.conta.antes?.para ? deFora(x.conta.antes.para) : null })),
    });
    const [{ clinica }] = await lerClinicas(ex, u.tenantId, loja);
    const numero = await oProximoNumero(ex, u.tenantId);
    return {
      loja, quem, abrir: clinica && linkDaClinica(clinica, nomeDaLoja, mensagem),
      tela: {
        numero, versao: versaoDe([numero, pessoas.map((x) => x.p.id), d.dia, mensagem, clinica && [clinica.nome, clinica.telefone, clinica.email]]),
        clinica: clinica && { nome: clinica.nome, porOnde: clinica.telefone ? 'whatsapp' : 'email' }, falta: clinica ? null : faltaAClinica(u),
        de: d.de, ate: d.ate, dia: d.dia, dica: d.dica, mensagem, confirma: fraseQueConfirma('enviar', numero),
      },
    };
  }
}

/** O número da mensagem é da empresa, e quem vai na mesma mensagem tem o mesmo. */
async function oProximoNumero(ex: Executor, tenantId: string): Promise<number> {
  const [l] = linhas(await ex.execute(sql`select coalesce(max(numero), 0)::int + 1 as numero from sst_marcacao where tenant_id = ${tenantId}::uuid`));
  return Number(l.numero);
}

const linkDaClinica = (c: Clinica, loja: string, mensagem: string): string => (c.telefone ? linkDoWhatsapp(c.telefone, mensagem) : linkDoEmail(c.email!, `Exames: ${loja}`, mensagem));

const faltaAClinica = (u: AuthUser): PedidoNaTela['falta'] =>
  ehPresidente(u)
    ? { texto: `Falta a clínica desta loja. Ponha o nome e o contato em ${ONDE_FICA.ajustes.texto}.`, rota: ONDE_FICA.ajustes.rota }
    : { texto: `Falta a clínica desta loja. Quem põe é o presidente, em ${ONDE_FICA.ajustes.texto}.`, rota: null };

/** O número da mensagem que este mesmo toque já mandou, ou nulo. O toque de outra pessoa, ou com outro conteúdo, é recusado. */
async function oMesmoToque(tx: Executor, u: AuthUser, pedido: string, ids: readonly string[], dia: string): Promise<number | null> {
  const ja = linhas(
    await tx.execute(sql`
      select numero, colaborador_id::text as pessoa, to_char(para_o_dia, 'YYYY-MM-DD') as dia, mandado_por::text as por
        from sst_marcacao where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid`),
  );
  if (!ja.length) return null;
  const por = quemFaz(u).id;
  if (ja.length !== ids.length || !ja.every((l) => ids.includes(l.pessoa) && l.dia === dia && l.por === por)) throw pedidoUsado();
  return Number(ja[0].numero);
}

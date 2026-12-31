import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { diaBr } from '../compras-prontas/quanto-pedir.textos';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import type { Lugar } from '../lucro-do-prato/conta-do-prato';
import { NO_LUCRO, rotaDoLucro } from '../lucro-do-prato/lucro-na-conversa';
import { aRecusaEmTexto, type LucroPeloMisterService } from '../lucro-do-prato/lucro-pelo-mister.service';
import { MisterAcoesService } from './mister-acoes.service';
import { comprasPodeIrA, ehAvisoDasCompras, ehAvisoDoPrato, leitorDoEscopo } from './mister-avisos-compras';
import { fraseDaVolta } from './mister-avisos-fiscal';
import {
  acoesDasTaxas, ehAvisoDasTaxas, lerBotaoDoLucro, lerPratoASubir, ondeDoAviso, PREFIXO_DO_LUCRO, quandoVoltarNasTaxas, rotaDoAviso, saiuDosAvisos, taxasPodeIrA, type AcaoDoBotaoDoLucro,
} from './mister-avisos-taxas';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { TEXTOS_DO_LUCRO } from './mister-lucro';
import { MisterLucroService, servicoDoLucro } from './mister-lucro.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { noEndereco } from './mister-saude.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DO LUCRO, DAS TAXAS E DO CONSUMO (fase LP5; os avisos em `mister-avisos-taxas.ts` e, o do prato, em `mister-avisos-compras.ts`). Valem também em
// Mister › Para você.
//
//  • A pessoa é conferida AGORA: o perfil, a loja, e se o aviso continua aberto e ainda oferece aquilo.
//  • "Ver a mensagem" mostra a pergunta à operadora com os números de agora. Quem manda é a frase digitada.
//  • "Subir no iFood" relê o preço sugerido e vira o link do PIN, pela mesma ação da conversa (`mudar_preco`). Nenhum preço muda no toque.
//  • "Deixar assim" é o botão da tela: o prato para de pedir por uns dias, e o aviso fecha para todos.

export const TEXTOS_DO_TOQUE_DO_LUCRO = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  ver: (onde: string): string => `Está em ${onde}.`,
  semPreco: (prato: string | null): string => `Agora eu não tenho esse preço a sugerir${prato ? ` para ${prato}` : ''}: ou ele já mudou, ou a conta é outra. Veja como está em ${NO_LUCRO}.`,
  naTela: (prato: string): string => `Há mais de um "${prato}" no cadastro, e por aqui eu poderia mudar o errado. Mude o preço em ${NO_LUCRO}.`,
  naoDeu: (motivo: string): string => `Não deu: ${motivo}`,
  deixei: (quantos: number, ate: string): string =>
    `Combinado: ${quantos > 1 ? 'os preços ficam como estão. Na tela, eles voltam' : 'o preço fica como está. Na tela, ele volta'} a pedir a sua decisão em ${diaBr(ate)}.`,
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const T = TEXTOS_DO_TOQUE_DO_LUCRO;

/** Mostram ou mudam valor da empresa: no WhatsApp, esperam o PIN da sessão, quando a empresa o usa. */
const ESPERAM_O_PIN: readonly AcaoDoBotaoDoLucro[] = ['mensagem', 'subir', 'deixar'];
/** Como a ação do Mister chama cada lugar. */
const CANAL_DA_ACAO: Readonly<Record<Lugar, string>> = { balcao: 'balcao', cardapio: 'cardapio', ifood: 'ifood', '99food': '99' };

interface Aviso {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  chave: string;
  situacao: string;
  dados: any;
}

@Injectable()
export class MisterLucroToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterLucroToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly lucro: MisterLucroService,
    @Optional() private readonly acoes?: MisterAcoesService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_LUCRO, (id, quem) => this.tocou(id, quem));
  }

  async tocou(botaoId: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const b = lerBotaoDoLucro(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !(ehAvisoDasTaxas(a.tipo) || ehAvisoDasCompras(a.tipo))) return false;
    try {
      const area = servicoDoLucro(this.moduleRef);
      if (!area) return await this.dizer(quem, { texto: TEXTOS_DO_LUCRO.indisponivel });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(area, b.acao, a, e, quem, agora);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem, { texto: T.naoDeu(aRecusaEmTexto(err)) });
      this.logger.error(`o botão ${b.acao} do lucro não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private async fazer(area: LucroPeloMisterService, acao: AcaoDoBotaoDoLucro, a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const link = { titulo: 'Abrir no Regem', url: noEndereco(rotaDoAviso(a)) };
    if (acao === 'ver') return this.dizer(quem, { texto: T.ver(ondeDoAviso(a)), link });
    // O aviso fechou, ou o que ele oferecia mudou desde a mensagem.
    if (a.situacao !== 'aberto' || !oferece(a, acao)) return this.dizer(quem, { texto: saiuDosAvisos(a), link });
    if (acao === 'depois') return this.amanha(a, e, quem);
    // A tela já é a pessoa dentro do Regem.
    if (quem.wamid && ESPERAM_O_PIN.includes(acao) && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;
    if (acao === 'mensagem') return this.aMensagem(a, e, quem, agora);
    return acao === 'subir' ? this.subir(area, a, e, quem, agora) : this.deixar(area, a, e, quem, agora);
  }

  /** A pergunta à operadora, com o número e o que digitar. Sem contato no cadastro, o texto para a pessoa copiar. */
  private async aMensagem(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const x = await this.lucro.peloBotao(e, { loja: a.unidadeId!, mes: String(a.dados.mes), operadora: String(a.dados.vale) }, quem, agora.getTime());
    if (!x || x.que === 'mostrar') return true;
    const link = x.link ? { link: { titulo: x.link.rotulo, url: noEndereco(x.link.rota) } } : {};
    if (x.que === 'erro') return this.dizer(quem, { texto: String(x.dados.erro ?? T.falhou), ...link });
    await this.dizer(quem, { texto: String(x.dados.naoSaiDaqui ?? T.falhou), ...link });
    return this.dizer(quem, { texto: x.texto.texto }, { tenantId: e.tenantId, unidadeId: a.unidadeId, colaboradorId: e.colaboradorId, tipo: 'resposta', texto: x.texto.memoria });
  }

  /** O preço de agora, conferido pela ação da conversa, e o link do PIN. */
  private async subir(area: LucroPeloMisterService, a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const { prato, lugar } = lerPratoASubir(a.dados)!;
    const [p] = await area.precosSugeridos(aPessoa(e), a.unidadeId, [prato], agora);
    const link = { titulo: 'Abrir no Regem', url: noEndereco(rotaDoLucro(prato)) };
    if (!this.acoes || p?.preco?.lugar !== lugar) return this.dizer(quem, { texto: T.semPreco(p ? `"${p.nome}"` : null), link });
    const pedido = { acao: 'mudar_preco', produto: p.nome, canais: [CANAL_DA_ACAO[lugar]], precoNovo: p.preco.para / 100 };
    const loja = { atual: a.unidadeId, nome: e.lojas.find((l) => l.id === a.unidadeId)?.nome ?? '' };
    // A ação acha o produto pelo nome, como na conversa: com dois iguais, só o do aviso serve.
    const pronta = await this.acoes.preparar(e, pedido, loja);
    if ('erro' in pronta) return this.dizer(quem, { texto: pronta.erro, link });
    if (pronta.parametros.produtoId !== p.produtoId) return this.dizer(quem, { texto: T.naTela(p.nome), link });
    const r = await this.acoes.propor(e, pedido, loja);
    if (!r.ok || !r.proposta) return this.dizer(quem, { texto: String((r.dados as any)?.erro ?? T.falhou), link });
    await this.propostas.enviarLink(r.proposta.id, e.colaboradorId, quem.telefone, r.proposta.pergunta);
    return true;
  }

  private async deixar(area: LucroPeloMisterService, a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const quais = a.dados.quais as string[];
    const ate = await area.deixarAssim(aPessoa(e), quais, agora);
    if (!ate) return this.dizer(quem, { texto: T.falhou });
    // Fecha para todos, calado, como a resposta às compras: a volta seguinte já não acha estes pratos.
    await this.db.execute(sql`
      update mister_aviso
         set situacao = 'resolvido', resolvido_em = clock_timestamp(),
             dados = coalesce(dados, '{}'::jsonb) || ${JSON.stringify({ resposta: 'deixar', respondidoPor: e.colaboradorId })}::jsonb || jsonb_build_object('respondidoEm', clock_timestamp())
       where id = ${a.id}::uuid and tenant_id = ${a.tenantId}::uuid and situacao = 'aberto'`);
    return this.dizer(quem, { texto: T.deixei(quais.length, ate) });
  }

  /** "Me lembra amanhã": este aviso fica calado para esta pessoa até lá; se continuar aberto, ele volta. */
  private async amanha(a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.dizer(quem, { texto: T.falhou });
    const hoje = hojeISO();
    const v = quandoVoltarNasTaxas(hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.dizer(quem, { texto: fraseDaVolta(v, hoje) });
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<Aviso | null> {
    try {
      const [a] = linhas(await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao, coalesce(dados, '{}'::jsonb) as dados from mister_aviso
         where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`)) as Aviso[];
      return a ?? null;
    } catch (err) {
      if (semTabela(err)) return null;
      throw err;
    }
  }

  private async dizer(quem: QuemTocou, resposta: Resposta, guardar?: Parameters<MisterNumeroService['enviar']>[2]): Promise<true> {
    try {
      await this.numero.enviar(quem.telefone, resposta, guardar);
    } catch (err) {
      this.logger.warn(`a resposta do botão do lucro não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** O aviso ainda oferece isto? O do prato guarda de que prato fala; os outros, o assunto. */
function oferece(a: Aviso, acao: AcaoDoBotaoDoLucro): boolean {
  if (ehAvisoDasTaxas(a.tipo)) return acoesDasTaxas(a.dados).includes(acao);
  if (acao === 'subir') return !!lerPratoASubir(a.dados);
  return acao === 'deixar' && ehAvisoDoPrato(a.tipo) && Array.isArray(a.dados.quais) && a.dados.quais.length > 0;
}

/** A mesma régua da entrega, com o perfil e a loja de agora. O preço do prato é só do presidente, também no aviso do insumo, que o gerente recebe. */
const eDela = (a: Aviso, e: EscopoDoMister): boolean =>
  (ehAvisoDasTaxas(a.tipo) ? taxasPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa }) : e.nivel === 'presidente' && comprasPodeIrA(a, leitorDoEscopo(e))) &&
  (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));

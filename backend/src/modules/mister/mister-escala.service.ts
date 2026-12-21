import { HttpException, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { pode } from '../../auth/permissoes';
import { horaNoFuso, hojeISO, somarDias } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { MODOS_DA_MONTAGEM } from '../../common/montador-da-escala';
import { ehDia } from '../../common/regras-escala';
import { EscalaConsultaService, MAX_DIAS_DA_CONSULTA } from '../escala/escala-consulta.service';
import { EscalaConversaService } from '../escala/escala-conversa.service';
import { EscalaMontagemService } from '../escala/escala-montagem.service';
import { EscalaRegrasDaLojaService } from '../escala/escala-regras-da-loja.service';
import { acharPessoa, enderecoDoApp } from './link-de-conferencia';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  coberturaParaAIa,
  conferenciaParaAIa,
  escalaNoMister,
  FERRAMENTA_DAS_REGRAS_DA_ESCALA,
  FERRAMENTA_DE_MONTAR,
  montagemParaAIa,
  periodoParaAIa,
  PRAZO_DAS_REGRAS_MIN,
  PRAZO_DE_PUBLICAR_MIN,
  PROCEDIMENTO_DAS_REGRAS_DA_ESCALA,
  PROCEDIMENTO_DE_PUBLICAR,
  propostaDasRegras,
  publicada,
  regrasGuardadas,
  regrasParaAIa,
  restoDaLeitura,
  resumoDePublicar,
  TEXTOS_DA_ESCALA,
  textoDaLeitura,
  type FerramentaDaEscala,
} from './mister-escala';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { origemDe } from './mister-imagem-numeros';
import { comMotivo, MOTIVO_DO_QR, motivoDoPerfil } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { botoesDaProposta } from './mister-procedimentos';
import { MisterPropostasService, type PropostaPendente } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ESCALA PELO MISTER (fase E5; `mister-escala.ts`). Fala com os mesmos serviços da tela Escalas › Montar escala, como a pessoa: a
// permissão do perfil dela, a loja dela, as mesmas recusas. Nada muda na escala sem a pessoa: a regra espera o "Autorizar" e publicar
// espera o PIN. Na hora de fazer, o acesso é conferido de novo (V130).

const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });

/** A leitura das regras (até duas chamadas à IA) e a espera pelo montador, dentro do prazo de uma pergunta do Mister. */
const PRAZO_DA_LEITURA_NO_MISTER_MS = 35_000;
const ESPERA_DA_MONTAGEM_MS = 25_000;
const VOLTA_DA_ESPERA_MS = 1_000;

/** O motivo que o serviço da tela deu (a recusa dela, 4xx); erro de verdade não vira frase. */
function motivoDaTela(e: unknown): string | null {
  if (!(e instanceof HttpException) || e.getStatus() >= 500) return null;
  const r = e.getResponse() as any;
  const m = typeof r === 'string' ? r : r?.message;
  return typeof m === 'string' && m ? m : null;
}

/** A pessoa do Mister como o usuário das telas (a mesma categoria, a mesma loja e as mesmas permissões). */
const usuarioDaTela = (e: EscopoDoMister): AuthUser => ({
  tenantId: e.tenantId,
  colaboradorId: e.colaboradorId,
  categoria: e.nivel,
  unidadeId: e.presa,
  nome: e.nome,
  permissoes: e.permissoes,
});

const podeNaEscala = (e: EscopoDoMister, acao: 'ver' | 'criar') => e.nivel === 'presidente' || pode(e.permissoes, 'escalas', acao);

@Injectable()
export class MisterEscalaService implements OnModuleInit {
  private readonly logger = new Logger('MisterEscala');

  constructor(
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly consulta: EscalaConsultaService,
    private readonly regras: EscalaRegrasDaLojaService,
    private readonly conversa: EscalaConversaService,
    private readonly montagem: EscalaMontagemService,
    @Optional() private readonly numero?: MisterNumeroService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarEscala((nome, e, en, loja) => this.atender(nome, e, en, loja));
    this.propostas.registrarEscala((p) => this.executar(p));
  }

  /** As três ferramentas. Nunca lança: a recusa da tela vira a frase que volta à IA. */
  async atender(nome: FerramentaDaEscala, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!escalaNoMister()) return recusa(TEXTOS_DA_ESCALA.desligada);
    if (!podeNaEscala(e, 'ver')) return comMotivo('O perfil desta pessoa não vê a escala.', motivoDoPerfil('quem tem "Escalas" no perfil de acesso'));
    const lojaId = loja.atual ?? (e.lojaUnica ? (e.lojas[0]?.id ?? null) : null);
    if (!lojaId) return recusa(TEXTOS_DA_ESCALA.qualLoja);
    const faz = nome === FERRAMENTA_DE_MONTAR || (nome === FERRAMENTA_DAS_REGRAS_DA_ESCALA && String(en.pedido ?? '').trim() !== '');
    if (faz && !podeNaEscala(e, 'criar')) return comMotivo(TEXTOS_DA_ESCALA.semPermissao, motivoDoPerfil('o presidente, ou quem tem "criar" em Escalas no perfil de acesso'));
    try {
      if (nome === FERRAMENTA_DAS_REGRAS_DA_ESCALA) return faz ? await this.proporRegras(e, en, lojaId) : await this.listarRegras(e, lojaId);
      if (nome === FERRAMENTA_DE_MONTAR) return en.acao === 'publicar' ? await this.proporPublicar(e, lojaId) : await this.montar(e, en, lojaId);
      return await this.periodo(e, en, lojaId);
    } catch (err: any) {
      const motivo = motivoDaTela(err);
      if (motivo) return recusa(motivo);
      this.logger.error(`${nome} falhou: ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
      return recusa(nome === FERRAMENTA_DAS_REGRAS_DA_ESCALA && faz ? TEXTOS_DA_ESCALA.naoEntendeu : TEXTOS_DA_ESCALA.naoLeu);
    }
  }

  // ── Ler ──────────────────────────────────────────────────────────────────────────

  private async periodo(e: EscopoDoMister, en: Record<string, unknown>, lojaId: string): Promise<ResultadoDaFerramenta> {
    const hoje = hojeISO();
    const de = en.de === undefined || en.de === '' ? hoje : en.de;
    const quem = String(en.quem_faltou ?? '').trim();
    if (!ehDia(de)) return recusa('A data vai no formato AAAA-MM-DD.');
    if (de < somarDias(hoje, -400) || de > somarDias(hoje, 400)) return recusa('Esse período está longe demais de hoje.');
    if (quem) {
      const achada = acharPessoa(quem, await this.consulta.pessoas(e.tenantId, lojaId));
      if (achada.tipo === 'nenhum') return recusa(`Não achei "${quem.slice(0, 60)}" na escala desta loja. Confira o nome com a pessoa.`);
      if (achada.tipo === 'escolher') return recusa(`Há mais de uma pessoa com esse nome: ${achada.opcoes.join('; ')}. Pergunte qual.`);
      const r = await this.consulta.quemCobre(e.tenantId, lojaId, de, achada.pessoa.id);
      const dados = coberturaParaAIa(r.loja, r.turnos);
      const ofereceria = r.turnos.some((t) => t.naEscala && t.opcoes.intermitentes.length > 0);
      return { ok: true, dados, ...(ofereceria ? { abrir: [{ rotulo: 'Oferecer o turno', url: `${enderecoDoApp()}/escala` }] } : {}) };
    }
    const fim = en.ate === undefined || en.ate === '' ? de : en.ate;
    if (!ehDia(fim)) return recusa('A data vai no formato AAAA-MM-DD.');
    if (somarDias(de, MAX_DIAS_DA_CONSULTA - 1) < fim) return recusa(`Consulte até ${MAX_DIAS_DA_CONSULTA} dias de cada vez.`);
    const [lido, conferido] = await Promise.all([
      this.consulta.periodo(e.tenantId, lojaId, de, fim),
      en.conferir === true ? this.regras.conferir(e.tenantId, lojaId, de, fim) : Promise.resolve(null),
    ]);
    return { ok: true, dados: { ...periodoParaAIa(lido), ...(conferido ? { conferencia: conferenciaParaAIa(conferido) } : {}) } };
  }

  private async listarRegras(e: EscopoDoMister, lojaId: string): Promise<ResultadoDaFerramenta> {
    const r = await this.conversa.regrasQueValem(e.tenantId, lojaId);
    return { ok: true, dados: regrasParaAIa(r.loja, r.regras) };
  }

  // ── Guardar regras (o "Autorizar") ───────────────────────────────────────────────

  private async proporRegras(e: EscopoDoMister, en: Record<string, unknown>, lojaId: string): Promise<ResultadoDaFerramenta> {
    // Pela conexão por QR Code não há o botão "Autorizar" (antes da leitura, que custa).
    if (this.numero && (await this.numero.ler()).provedor === 'evolution' && !e.naTela) return comMotivo(TEXTOS_DAS_ACOES.semBotao, MOTIVO_DO_QR);
    const falas = origemDe(en.__origem).falas;
    const l = await this.conversa.entenderPeloMister(e.tenantId, lojaId, textoDaLeitura(String(en.pedido), falas[0] ?? null), falas, PRAZO_DA_LEITURA_NO_MISTER_MS);
    const proposta = propostaDasRegras(l, l.loja);
    const resto = restoDaLeitura(l);
    if (!proposta) return { ok: true, dados: { guardado: false, resposta: l.resposta, ...resto, siga: TEXTOS_DA_ESCALA.sigaSemRegras } };
    if ('erro' in proposta) return recusa(proposta.erro);
    const { resumo, corpo } = proposta;
    const prop = await this.gravar(e, lojaId, PROCEDIMENTO_DAS_REGRAS_DA_ESCALA, 'botao', { resumo, ...corpo }, PRAZO_DAS_REGRAS_MIN);
    if (!prop) return recusa(TEXTOS_DA_ESCALA.emAndamento);
    return {
      ok: true,
      dados: { oQueVouFazer: resumo, ...resto, siga: TEXTOS_DA_ESCALA.sigaDasRegras },
      mensagens: [{ texto: TEXTOS_DA_ESCALA.perguntaDasRegras(resumo), botoes: botoesDaProposta(prop.id) }],
    };
  }

  // ── Montar e publicar ────────────────────────────────────────────────────────────

  private async montar(e: EscopoDoMister, en: Record<string, unknown>, lojaId: string): Promise<ResultadoDaFerramenta> {
    if (!ehDia(en.de) || !ehDia(en.ate)) return recusa('Para montar, diga o primeiro e o último dia do período (AAAA-MM-DD).');
    const preparo = await this.montagem.preparo(e.tenantId, lojaId);
    const saem = new Set<string>();
    for (const dito of Array.isArray(en.pessoas_fora) ? en.pessoas_fora : []) {
      const achada = acharPessoa(dito, preparo.pessoas);
      if (achada.tipo === 'escolher') return recusa(`Há mais de uma pessoa com esse nome: ${achada.opcoes.join('; ')}. Pergunte qual fica de fora.`);
      if (achada.tipo === 'nenhum') return recusa(`Não achei "${String(dito).slice(0, 60)}" entre as pessoas que entram na montagem desta loja.`);
      saem.add(achada.pessoa.id);
    }
    const modo = en.modo === undefined || en.modo === '' ? 'menor_mudanca' : en.modo;
    if (!(MODOS_DA_MONTAGEM as readonly unknown[]).includes(modo)) return recusa(`O modo é um destes: ${MODOS_DA_MONTAGEM.join(', ')}.`);
    const pessoas = preparo.pessoas.filter((p) => !saem.has(p.id)).map((p) => p.id);
    const nova = await this.montagem.montar(usuarioDaTela(e), lojaId, { de: en.de, ate: en.ate, pessoas, modo, chave: randomUUID() });
    const ate = Date.now() + ESPERA_DA_MONTAGEM_MS;
    let v = await this.montagem.ver(e.tenantId, lojaId, nova.id);
    while (v.situacao === 'montando' && Date.now() < ate) {
      await new Promise((r) => setTimeout(r, VOLTA_DA_ESPERA_MS));
      v = await this.montagem.ver(e.tenantId, lojaId, nova.id);
    }
    return { ok: true, dados: montagemParaAIa(v), abrir: [{ rotulo: v.situacao === 'nao_cabe' ? 'Ver as saídas' : 'Ver a prévia', url: `${enderecoDoApp()}/escala/montar?montagem=${v.id}` }] };
  }

  private async proporPublicar(e: EscopoDoMister, lojaId: string): Promise<ResultadoDaFerramenta> {
    const id = await this.montagem.ultimaDaPessoa(e.tenantId, lojaId, e.colaboradorId);
    if (!id) return recusa(TEXTOS_DA_ESCALA.semMontagem);
    const v = await this.montagem.ver(e.tenantId, lojaId, id);
    const previa = v.previa;
    if (v.situacao !== 'pronta' || !previa) return { ok: true, dados: montagemParaAIa(v) };
    if (v.mudou) return recusa(v.textoDoMudou ?? 'A escala mudou depois desta montagem. Monte de novo.');
    const resumo = resumoDePublicar({ ...v, previa });
    const prop = await this.gravar(e, lojaId, PROCEDIMENTO_DE_PUBLICAR, 'pin', { resumo, montagemId: v.id }, PRAZO_DE_PUBLICAR_MIN);
    if (!prop) return recusa(TEXTOS_DA_ESCALA.emAndamento);
    const proposta: PropostaPendente = {
      id: prop.id,
      procedimento: PROCEDIMENTO_DE_PUBLICAR as unknown as PropostaPendente['procedimento'],
      nivel: 'pin',
      pergunta: TEXTOS_DA_ESCALA.link(resumo, horaNoFuso(new Date(prop.venceEm))),
      botoes: [],
    };
    return { ok: true, dados: { oQueVouFazer: resumo, siga: TEXTOS_DA_ESCALA.sigaDoPin }, proposta };
  }

  /** A proposta de quem pediu, presa à loja e ao que o "Vou fazer" mostrou (outro conteúdo = outra proposta, V125). */
  private gravar(e: EscopoDoMister, lojaId: string, procedimento: string, nivel: 'botao' | 'pin', parametros: Record<string, unknown>, prazoMin: number) {
    const marca = createHash('sha256').update(JSON.stringify(parametros)).digest('hex').slice(0, 32);
    const avisoId = uuidDeChave('mister:escala:', e.tenantId, ':', e.colaboradorId, ':', procedimento, ':', lojaId, ':', marca);
    return this.propostas.gravarDaConversa(e.tenantId, lojaId, avisoId, procedimento, nivel, { colaboradorId: e.colaboradorId, nivel: e.nivel, loja: lojaId, ...parametros }, prazoMin);
  }

  // ── Depois do "Autorizar" ou do PIN ──────────────────────────────────────────────

  /**
   * Faz o que a pessoa confirmou: só quem pediu, com o acesso de AGORA (o perfil, a loja). A recusa da tela (a regra que outra pessoa
   * mudou, a escala que mudou depois da montagem) vira "não deu", com o motivo, e nada fica pela metade.
   */
  async executar(p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }): Promise<{ feita: boolean; texto: string }> {
    const par = (p.parametros ?? {}) as Record<string, any>;
    const nao = (texto: string) => ({ feita: false, texto });
    if (!p.autorizadaPor || p.autorizadaPor !== String(par.colaboradorId ?? '')) return nao(TEXTOS_DA_ESCALA.soDeQuemPediu);
    if (!escalaNoMister()) return nao(TEXTOS_DA_ESCALA.foiDesligada);
    if (p.procedimento === PROCEDIMENTO_DE_PUBLICAR && p.nivel !== 'pin') return nao(TEXTOS_DA_ESCALA.pedeOPin);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    const lojaId = String(par.loja ?? '');
    if (!e || e.semLoja || !e.lojas.some((l) => l.id === lojaId) || !podeNaEscala(e, 'ver') || !podeNaEscala(e, 'criar')) return nao(TEXTOS_DA_ESCALA.acessoMudou);
    const user = usuarioDaTela(e);
    try {
      if (p.procedimento === PROCEDIMENTO_DE_PUBLICAR) {
        const loja = e.lojas.find((l) => l.id === lojaId)!;
        return { feita: true, texto: publicada(loja, await this.montagem.publicarComOPinConferido(user, lojaId, String(par.montagemId ?? ''), true)) };
      }
      return { feita: true, texto: regrasGuardadas(await this.regras.guardarConjunto(user, lojaId, { lojaId, regras: par.regras ?? [], pausar: par.pausar ?? [] }, true)) };
    } catch (err) {
      const motivo = motivoDaTela(err);
      if (!motivo) throw err; // a proposta fecha como "não deu", com o log de quem chamou
      return nao(`${motivo.charAt(0).toLowerCase()}${motivo.slice(1)}`);
    }
  }
}

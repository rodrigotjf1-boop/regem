// O QUE O MISTER LÊ DA COZINHA (fase S5): cada assunto da consulta `cozinha_e_alimentos` pelas leituras da tela, com o papel e a loja de quem
// pergunta. O que vai à IA, e o que fica só na tela, é de `mister-cozinha-consulta.ts`. Aqui não se grava nada.
import { HttpException } from '@nestjs/common';
import { folhaDoMes, nomeDoArquivo, pdfDaPlanilha } from '../cozinha/cozinha-planilha-pdf';
import type { AlimentosMisterService } from '../seguranca-alimentos/alimentos-mister.service';
import type { CasoPassouMal } from '../seguranca-alimentos/caso-tela';
import type { GavetaDoRecolhido } from '../seguranca-alimentos/recolhidos-tela';
import { enderecoDoApp } from './link-de-conferencia';
import type { LinkParaAbrir } from './mister-abrir';
import { ONDE_FICA_A_EQUIPE, TEXTOS_DA_COZINHA_NO_MISTER as T } from './mister-acoes-cozinha';
import {
  casosNaConversa, equipeNaConversa, gavetasParaAbrir, legendaDaPlanilha, LOJAS_NA_CONVERSA, medidasNaConversa, mensagemDoTextoPronto, mesNaConversa, pastaNaConversa, pratoNaConversa,
  prazosNaConversa, recolhidosNaConversa, recolhidosParaAbrir, UM_POR_LOJA, type ConsultaDaCozinha, type GavetaDaCozinha,
} from './mister-cozinha-consulta';
import { oPratoDito, type Erro } from './mister-cozinha-conversa';
import { aLojaDaConversa, nomesDasLojas, pessoaDaCozinha, umaLoja, unidadeDaPessoa, type Aqui } from './mister-cozinha.comum';
import type { EscopoDoMister, ResultadoDaFerramenta } from './mister-ferramentas.service';

type Dados = Record<string, unknown>;
export interface LidoDaCozinha {
  dados: Dados | Dados[];
  /** O que vai à pessoa depois da resposta, sem passar pela IA: o arquivo do mês e o texto do caso. */
  mensagens?: NonNullable<ResultadoDaFerramenta['mensagens']>;
  abrir?: LinkParaAbrir[];
}

/** Os casos abertos que esta pessoa alcança, do mais novo ao mais antigo. O que fechou no meio sai da lista. */
export async function casosParaMostrar(s: AlimentosMisterService, e: EscopoDoMister, lojaId: string | null, agora: number): Promise<CasoPassouMal[]> {
  const casos: CasoPassouMal[] = [];
  for (const { id } of await s.casosAbertos(e.tenantId, lojaId ? [lojaId] : null))
    try {
      casos.push(await s.casos.abrir(pessoaDaCozinha(e), unidadeDaPessoa(e), id, agora));
    } catch (err) {
      if (!(err instanceof HttpException) || err.getStatus() !== 404) throw err;
    }
  return casos;
}

export async function lerACozinha(s: AlimentosMisterService, e: EscopoDoMister, q: ConsultaDaCozinha, aqui: Aqui, agora: number): Promise<LidoDaCozinha | Erro> {
  const lojaId = aLojaDaConversa(e, aqui);
  switch (q.assunto) {
    case 'passou_mal':
      return osCasos(await casosParaMostrar(s, e, lojaId, agora), q.textoPronto);
    case 'prazos_da_etiqueta':
      return { dados: prazosNaConversa(await s.prazos.ler(e.tenantId, lojaId), e.lojas.find((l) => l.id === lojaId)?.nome ?? 'todas as lojas', q.procura) };
    case 'prato':
      return oPrato(s, e, q.procura, lojaId);
    default:
      if (!lojaId && e.lojas.length && UM_POR_LOJA.includes(q.assunto)) return deCadaLoja(s, e, q, agora);
  }
  const loja = await umaLoja(s, e, aqui);
  return 'erro' in loja ? loja : deUmaLoja(s, e, q, loja.id, true, agora);
}

function osCasos(casos: CasoPassouMal[], textoPronto: boolean): LidoDaCozinha {
  if (!textoPronto || !casos.length) return { dados: casosNaConversa(casos, false) };
  // O texto é do caso em que ninguém falou com o cliente ainda; já falaram em todos, do mais novo.
  const doTexto = casos.find((c) => !c.fazer.find((p) => p.passo === 'responder')?.feito) ?? casos[0];
  return {
    dados: casosNaConversa(casos, true),
    // Leva o nome do cliente: a memória da conversa guarda só que o texto foi mandado.
    mensagens: [{ texto: mensagemDoTextoPronto(doTexto, casos.length > 1), chave: 'texto-do-caso', memoria: 'O texto pronto para responder ao cliente que passou mal.' }],
  };
}

async function oPrato(s: AlimentosMisterService, e: EscopoDoMister, procura: string | null, lojaId: string | null): Promise<LidoDaCozinha | Erro> {
  if (!procura) return { erro: T.digaOPratoDaConsulta };
  const achado = oPratoDito(await s.pratos(e.tenantId, lojaId), procura, lojaId ? [] : nomesDasLojas(e));
  if (achado && 'erro' in achado) return achado;
  const lido = achado && (await s.prato(e.tenantId, achado));
  return lido ? { dados: pratoNaConversa(lido) } : { erro: T.naoAcheiOPrato(procura) };
}

/** O presidente que não disse a loja ouve um resumo de cada uma. De perto, só quando ele escolher. */
async function deCadaLoja(s: AlimentosMisterService, e: EscopoDoMister, q: ConsultaDaCozinha, agora: number): Promise<LidoDaCozinha> {
  const dados: Dados[] = [];
  for (const l of e.lojas.slice(0, LOJAS_NA_CONVERSA)) dados.push((await deUmaLoja(s, e, q, l.id, false, agora)).dados as Dados);
  const faltam = e.lojas.slice(LOJAS_NA_CONVERSA).map((l) => l.nome);
  if (faltam.length) dados.push({ lojasQueNaoLi: faltam, comoVer: 'Diga que faltam estas, e consulte de novo com a loja que a pessoa escolher.' });
  return { dados };
}

async function deUmaLoja(s: AlimentosMisterService, e: EscopoDoMister, q: ConsultaDaCozinha, loja: string, dePerto: boolean, agora: number): Promise<LidoDaCozinha> {
  const u = pessoaDaCozinha(e);
  switch (q.assunto) {
    case 'regra_nova':
      return { dados: equipeNaConversa(await s.equipe.aba(u, loja, loja, new Date(agora))) };
    case 'pasta':
      return {
        dados: pastaNaConversa(await s.equipe.aba(u, loja, loja, new Date(agora))),
        abrir: [{ rotulo: `A pasta do fiscal, em ${ONDE_FICA_A_EQUIPE}`, url: `${enderecoDoApp()}/docs?aba=equipe&loja=${loja}` }],
      };
    case 'recolhidos': {
      const lista = await s.recolhidos.lista(u, loja, loja, agora);
      const gavetas: GavetaDoRecolhido[] = [];
      for (const id of dePerto ? recolhidosParaAbrir(lista, q.procura) : []) gavetas.push(await s.recolhidos.abrir(u, loja, id, agora));
      return { dados: recolhidosNaConversa(lista, gavetas, q.procura) };
    }
    case 'mes': {
      const pedido = { lojaId: loja, ...(q.mes ? { mes: q.mes } : {}) };
      const p = await s.cozinha.planilha(u, loja, pedido, agora);
      if (!q.emPdf) return { dados: mesNaConversa(p, false) };
      const folha = folhaDoMes(await s.cozinha.mes(u, loja, pedido, agora), u.nome ?? null);
      return {
        dados: mesNaConversa(p, true),
        mensagens: [{ texto: legendaDaPlanilha(p), chave: `planilha:${loja}:${p.mes}`, documento: { pdf: await pdfDaPlanilha(folha), nome: nomeDoArquivo(folha) } }],
      };
    }
    default: {
      const aba = await s.cozinha.aba(u, loja, { lojaId: loja }, agora);
      const gavetas: GavetaDaCozinha[] = [];
      for (const id of dePerto ? gavetasParaAbrir(aba, q.procura) : []) gavetas.push(await s.cozinha.equipamento(u, loja, id, agora));
      return { dados: medidasNaConversa(aba, gavetas, q.procura) };
    }
  }
}

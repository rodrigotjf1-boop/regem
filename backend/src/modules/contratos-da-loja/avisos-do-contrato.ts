import { somarDias } from '../../common/data';
import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';
import { contaDaExclusividade } from './contas-do-contrato';
import type { AjusteDosContratos } from './contratos.comum';
import { oQueNaoAchei } from './contratos.gavetas';
import { gerenteVeOContrato, janelaDoAluguel, marcoDoContrato, MESES_COM_TAXA_EXTRA, momentoDoAluguel, proximaData } from './contratos.regras';
import { comMaiuscula, type DeFora, diaBr, emReais, falta, lembrarEm, mesEscrito, noDia, quando } from './contratos.textos';
import type { Contrato } from './data-que-vale';
import { DO_GERENTE, NOME_DO_RECADO, type RecadoDoContrato } from './recados.textos';

// O QUE OS CONTRATOS TÊM A AVISAR HOJE (CX-11; protótipo `mockups/regem-caixa-e-contratos.html`, "No celular"): os marcos de cada data, o certificado
// que falta, o boleto do mês do reajuste, a marca que a pessoa pediu para lembrar e o recado sem resposta. Puro: quem lê é o
// `ContratosParaAvisarService`, e quem escolhe a hora e manda é o Mister.
//
//  • `marco` é o que já foi dito: o mesmo nunca sai duas vezes.
//  • O título vai no modelo da Meta: nunca leva valor. E o que o gerente recebe não leva valor nenhum, nem no texto.
//  • O Regem não diz se a loja tem o direito de renovar, nem o que o seguro cobre: diz a data, e de quem é a resposta.

/**
 * `aluguel_prazo`: o prazo de pedir a renovação do aluguel (Lei 8.245/1991, art. 51) e o contrato que acabou. É um tipo à parte porque é o candidato
 * a aviso que não se desliga. Hoje ele sai COMUM, ligado de fábrica: entrar em `AVISOS_OBRIGATORIOS` (`mister/mister-travas.ts`) espera o sim escrito
 * do dono.
 */
export const TIPOS_DE_AVISO_DO_CONTRATO = ['aluguel_prazo', 'contrato_data'] as const;
export type TipoDeAvisoDoContrato = (typeof TIPOS_DE_AVISO_DO_CONTRATO)[number];

export const ONDE_FICAM_OS_CONTRATOS = 'Vencimentos › Contratos';

export interface AvisoDoContrato {
  contratoId: string;
  /** Nula: vale para todas as lojas. */
  lojaId: string | null;
  tipo: TipoDeAvisoDoContrato;
  marco: string;
  titulo: string;
  detalhe: string;
  /** O dia que decide. Nulo: não há um. */
  prazo: string | null;
  soPresidente: boolean;
  /** O que acontece se ninguém responder. */
  semResposta: string;
}

/** A data da marca que a pessoa pediu para lembrar fala por uma semana; o recado sem resposta, por um mês. */
const DIAS_DO_LEMBRETE = 7;
const DIAS_DA_COBRANCA = 30;

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** "Já escrevi as perguntas ao corretor: peça aqui, e eu mostro." */
const oferta = (qual: RecadoDoContrato): string => `Já escrevi ${NOME_DO_RECADO[qual]}: peça aqui, e eu mostro.`;
const naTela = `O contrato está em ${ONDE_FICAM_OS_CONTRATOS}.`;
const emParagrafos = (...L: readonly (string | null | undefined | false)[]): string => L.filter(Boolean).join('\n\n');

type Dito = { detalhe: string; semResposta: string };

function doAluguel(c: Contrato): Dito {
  const fim = c.acabaEm!;
  const { abre, fecha } = janelaDoAluguel(fim);
  const quemDiz = 'Se a loja tem esse direito, quem diz é o advogado, com o contrato na mão.';
  const pasta = `A pasta para ele está em ${ONDE_FICAM_OS_CONTRATOS}, com "Montar a pasta".`;
  switch (momentoDoAluguel(fim, c.hoje)) {
    case 'vencido':
      return {
        detalhe: emParagrafos(
          `O contrato venceu ${falta(fim, c.hoje)}. O aluguel continua, mas o dono do imóvel pode pedir a saída em 30 dias.`,
          `Um contrato novo resolve: quem combina é você. ${pasta}`,
        ),
        semResposta: 'a loja continua sem contrato, e o dono do imóvel pode pedir a saída em 30 dias',
      };
    case 'longe':
      return {
        detalhe: emParagrafos(
          `O contrato acaba em ${diaBr(fim)}. Para pedir a renovação na Justiça, a lei só dá seis meses: de ${diaBr(abre)} a ${diaBr(fecha)}. Depois, o direito de renovar pode ter passado.`,
          `${quemDiz} ${pasta}`,
        ),
        semResposta: `eu lembro de novo antes de ${diaBr(fecha)}, quando o prazo da renovação fecha`,
      };
    default:
      return {
        detalhe: emParagrafos(
          `O prazo de pedir a renovação na Justiça está aberto e fecha em ${diaBr(fecha)}, ${falta(fecha, c.hoje)}. Depois desse dia, o direito de renovar pode ter passado.`,
          `Fale com o advogado agora. ${quemDiz} ${pasta}`,
        ),
        semResposta: `o prazo da renovação fecha em ${diaBr(fecha)}`,
      };
  }
}

function doSeguro(c: Contrato, d: DeFora): Dito {
  const passou = c.acabaEm! < c.hoje;
  const s = d.seguro;
  const temMais = s && s.somadosCentavos !== null && s.acimaCentavos !== null && s.acimaCentavos > 0;
  const [naoAchei] = oQueNaoAchei(c);
  return {
    detalhe: emParagrafos(
      passou ? `O seguro venceu ${falta(c.acabaEm!, c.hoje)}. O seguro contra incêndio dos bens da empresa é obrigatório.` : null,
      temMais ? `Ele vai até ${emReais(s.somadosCentavos! - s.acimaCentavos!)} no incêndio, e a loja tem ${emReais(s.somadosCentavos!)} em equipamentos e estoque.` : null,
      naoAchei ? `Não achei nada escrito sobre ${minuscula(naoAchei)} Não achar não quer dizer que não esteja coberto.` : null,
      `Quem diz o que está coberto é o corretor. ${oferta('perguntas')}`,
      naTela,
    ),
    semResposta: passou ? 'a loja continua sem seguro' : `o seguro acaba em ${diaBr(c.acabaEm!)}`,
  };
}

/** O que cada um dos outros diz quando a data chega perto. Sem valor: o gerente também lê os da loja dele. */
function dosOutros(c: Contrato, dia: string): Dito {
  const passou = dia < c.hoje;
  switch (c.tipo) {
    case 'marca': {
      const comTaxa = somarMeses(dia, MESES_COM_TAXA_EXTRA);
      return passou
        ? {
            detalhe: emParagrafos(
              c.hoje <= comTaxa ? `Ainda dá para renovar até ${diaBr(comTaxa)}, com uma taxa a mais.` : 'O prazo de renovar com a taxa a mais também passou: pergunte ao advogado se ainda dá.',
              naTela,
            ),
            semResposta: 'outra pessoa pode pedir o nome',
          }
        : { detalhe: emParagrafos('Passado o prazo, outra pessoa pode pedir o nome. Quem renova é você, ou quem cuida da marca, no site do INPI.', naTela), semResposta: `o registro da marca acaba em ${diaBr(dia)}` };
    }
    case 'proposta': {
      const conta = c.dados.conta;
      const perde = conta ? contaDaExclusividade({ ...conta, menosComissaoCentesimos: c.dados.menosComissaoCentesimos ?? 0 }).diferencaCentavos < 0 : false;
      return {
        detalhe: emParagrafos(`Leia antes de assinar. Quem responde é você.${perde ? ' A conta que você guardou não fecha a seu favor.' : ''}`, `A resposta para copiar está em ${ONDE_FICAM_OS_CONTRATOS}.`),
        semResposta: `o prazo de responder acaba em ${diaBr(dia)}`,
      };
    }
    case 'emprestado':
      return {
        detalhe: emParagrafos('Antes de sair, tire foto de todos os lados. E só entregue com o papel da retirada, com o nome de quem levou.', oferta('devolver'), naTela),
        semResposta: 'ele continua com a loja, e se estragar por descuido a loja paga',
      };
    default:
      if (c.ramo === 'internet')
        return { detalhe: emParagrafos('Depois disso, trocar de internet não tem multa. Quem decide é o presidente.', naTela), semResposta: 'a internet continua como está' };
      if (c.ramo === 'seguranca')
        return {
          detalhe: emParagrafos('Só empresa com o certificado da Polícia Federal em dia pode ficar na porta.', oferta('certificado'), naTela),
          semResposta: `o certificado deixa de valer em ${diaBr(dia)}`,
        };
      return { detalhe: emParagrafos(passou ? 'Veja se o serviço continua, e em que condição.' : 'Veja se vale renovar.', naTela), semResposta: passou ? 'o serviço continua sem contrato em dia' : `o contrato acaba em ${diaBr(dia)}` };
  }
}

/** Tudo o que este contrato tem a avisar hoje, a data primeiro. O contrato que já acabou para a loja não avisa. */
export function avisosDoContrato(c: Contrato, d: DeFora, ajuste: AjusteDosContratos): AvisoDoContrato[] {
  if (c.encerradoEm) return [];
  const doGerente = gerenteVeOContrato(c);
  const L: AvisoDoContrato[] = [];
  const por = (marco: string, titulo: string, o: Dito, prazo: string | null, soPresidente = !doGerente, tipo: TipoDeAvisoDoContrato = 'contrato_data'): void => {
    L.push({ contratoId: c.id, lojaId: c.lojaId, tipo, marco, titulo: `${c.nome}: ${titulo}`, detalhe: o.detalhe, prazo, soPresidente, semResposta: o.semResposta });
  };
  const p = proximaData(c, c.hoje);
  const marco = marcoDoContrato(c, c.hoje, ajuste.primeiroAviso) ?? continuaVencido(c);
  if (marco && p.dia) {
    const dito = c.tipo === 'aluguel' ? doAluguel(c) : c.tipo === 'seguro' ? doSeguro(c, d) : dosOutros(c, p.dia);
    por(marco, minuscula(quando(p, c.hoje)), dito, p.dia >= c.hoje ? p.dia : null, !doGerente, c.tipo === 'aluguel' ? 'aluguel_prazo' : 'contrato_data');
  }
  if (p.falta === 'certificado')
    por(
      `certificado:${c.certificadoAte ?? 'nunca'}`, c.certificadoAte ? `o certificado venceu em ${diaBr(c.certificadoAte)}` : 'falta o certificado',
      { detalhe: emParagrafos('Só empresa com o certificado da Polícia Federal em dia pode ficar na porta.', oferta('certificado'), naTela), semResposta: 'a loja fica com uma empresa sem certificado na porta' }, null,
    );
  const lembrar = c.dados.lembrarEm;
  if (!marco && p.dia && lembrar && lembrar <= c.hoje && diasEntre(lembrar, c.hoje) < DIAS_DO_LEMBRETE)
    por(`lembrete:${lembrar}`, minuscula(quando(p, c.hoje)), { ...dosOutros(c, p.dia), detalhe: emParagrafos('Você pediu para lembrar.', dosOutros(c, p.dia).detalhe) }, p.dia);
  if (d.conferirBoleto)
    por(
      `reajuste:${c.hoje.slice(0, 7)}`, `confira o boleto de ${mesEscrito(c.hoje)}`,
      {
        detalhe: emParagrafos(
          `É o mês do reajuste${c.indice ? ` pelo ${c.indice}` : ''}. Com o boleto na mão, escreva em ${ONDE_FICAM_OS_CONTRATOS} quanto veio e o índice de 12 meses, e eu digo se a conta bate com o contrato.`,
        ),
        semResposta: 'o aluguel do ano fica com o valor que veio no boleto',
      },
      null,
    );
  for (const m of d.mandados ?? []) {
    const volta = lembrarEm(m.dia);
    if (m.respondeu || c.hoje < volta || c.hoje > somarDias(m.dia, DIAS_DA_COBRANCA)) continue;
    const qual = m.qual as RecadoDoContrato;
    por(
      `cobrar:${qual}:${m.dia}`, 'ainda não responderam',
      {
        detalhe: emParagrafos(
          `${comMaiuscula(NOME_DO_RECADO[qual])} foi ${noDia(m.dia, c.hoje)}, e não chegou resposta. Ligue, ou escreva você mesmo.`,
          `Se já responderam por outro lado, marque "Responderam" em ${ONDE_FICAM_OS_CONTRATOS}.`,
        ),
        semResposta: 'o recado fica sem resposta',
      },
      null, !(doGerente && DO_GERENTE.has(qual)),
    );
  }
  return L;
}

/**
 * O aluguel e o seguro que passaram do fim continuam pedindo, em vez de se calarem na segunda semana: sem eles, a loja está descoberta. Só o contrato
 * em que alguém já mexeu aqui: ligar a chave não faz ninguém receber aviso de cada papel velho guardado em Vencimentos.
 */
function continuaVencido(c: Contrato): string | null {
  const vale = (c.tipo === 'aluguel' || c.tipo === 'seguro') && c.versao > 0 && c.conferido && !!c.acabaEm && c.acabaEm < c.hoje;
  return vale ? `${c.tipo}:${c.acabaEm}:venceu` : null;
}

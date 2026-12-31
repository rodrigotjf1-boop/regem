import { somarDias } from '../../common/data';
import { ONDE_FICAM_AS_CAMPANHAS } from '../campanhas-com-teto/campanhas-na-conversa';
import { deFora } from '../governo/governo.textos';
import { ONDE_FICAM_AS_VAGAS } from '../vagas-em-ordem/vagas-na-conversa';
import { ehAvisoDasCampanhas } from './mister-avisos-campanhas';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import { ehAvisoDasVagas } from './mister-avisos-vagas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DAS CAMPANHAS E DAS VAGAS (CV5; protótipo `mockups/regem-campanhas-e-vagas.html`, "No celular"). Regras puras: quem trata o toque é o
// `MisterCampanhasVagasToquesService`, e os avisos vêm de `mister-avisos-campanhas.ts` e `mister-avisos-vagas.ts`.
//
//  • Nenhum botão manda campanha: "Ver a mensagem" a mostra inteira, com o que digitar, e o PIN vem depois.
//  • "Convidar" não convida: mostra quem, a mensagem e os horários, com o botão de confirmar da conversa.
//  • A verba do anúncio se muda no Liame. O Regem não pede nada a ele.

export const PREFIXO_DE_CAMPANHA_E_VAGA = 'cva:';
const DO_BOTAO = ['mensagem', 'agora_nao', 'liame', 'convidar', 'ver', 'depois'] as const;
export type ToqueDeCampanhaOuVaga = (typeof DO_BOTAO)[number];

type AvisoGravado = { tipo: string; dados?: any };
type Botao = { id: string; titulo: string };

const BOTAO = new RegExp(`^${PREFIXO_DE_CAMPANHA_E_VAGA}(${DO_BOTAO.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
export function lerToqueDeCampanhaOuVaga(id: string): { acao: ToqueDeCampanhaOuVaga; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as ToqueDeCampanhaOuVaga, aviso: m[2].toLowerCase() } : null;
}

export const ehDeCampanhaOuDeVaga = (a: AvisoGravado): boolean => ehAvisoDasCampanhas(a.tipo) || ehAvisoDasVagas(a.tipo);

/** O endereço do anúncio veio do Liame: só um `https`. */
export const linkDoAnuncio = (a: AvisoGravado): string | null => (/^https:\/\/\S{4,500}$/.test(String(a.dados?.link ?? '')) ? String(a.dados.link) : null);

/** O que cada aviso oferece, até três. O teto que chegou não oferece nada: ele se muda na tela, com o PIN. */
export function toquesDoAviso(a: AvisoGravado): readonly ToqueDeCampanhaOuVaga[] {
  if (a.tipo === 'campanha_proposta') return ['mensagem', 'agora_nao'];
  if (a.tipo === 'anuncio_verba') return linkDoAnuncio(a) ? ['liame', 'ver', 'depois'] : ['ver', 'depois'];
  if (!ehAvisoDasVagas(a.tipo)) return [];
  if (a.dados?.de !== 'espera') return ['ver'];
  return a.dados.convida === true ? ['convidar', 'ver', 'depois'] : ['ver', 'depois'];
}

function rotulo(a: AvisoGravado, acao: ToqueDeCampanhaOuVaga): string {
  switch (acao) {
    case 'mensagem': return 'Ver a mensagem';
    case 'agora_nao': return 'Agora não';
    case 'liame': return 'Abrir no Liame';
    case 'convidar': return 'Convidar';
    case 'depois': return 'Me lembra amanhã';
    default: return a.tipo === 'anuncio_verba' ? 'Ver a conta' : a.dados?.de === 'escolheu' ? 'Ver os horários' : 'Ver as fichas';
  }
}
export const botoesDeCampanhaEVaga = (a: { id: string; tipo: string; dados?: any }): Botao[] =>
  toquesDoAviso(a).map((acao) => ({ id: `${PREFIXO_DE_CAMPANHA_E_VAGA}${acao}:${a.id}`, titulo: rotulo(a, acao) }));

/** "Me lembra amanhã" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNasCampanhasEVagas = (id: string): boolean => id.startsWith(`${PREFIXO_DE_CAMPANHA_E_VAGA}depois:`);
export const quandoVoltarNasCampanhasEVagas = (hoje: string): { dia: string; hhmm: string } => ({ dia: somarDias(hoje, 1), hhmm: '09:30' });

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function campanhasEVagasPelaConexao<B extends { id: string }>(a: AvisoGravado, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  return semJanela && ehDeCampanhaOuDeVaga(a) && m.botoes.length ? { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] } : m;
}

export const ondeEstaOAviso = (a: AvisoGravado): { rotulo: string; rota: string } => (ehAvisoDasVagas(a.tipo) ? { rotulo: ONDE_FICAM_AS_VAGAS, rota: '/candidatos' } : { rotulo: ONDE_FICAM_AS_CAMPANHAS, rota: '/marketing' });
/** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": o caso também acaba sem ninguém ter feito nada. */
export const saiuDosAvisosDeCampanhaEVaga = (a: AvisoGravado): string => `Isto saiu dos avisos: já foi decidido, ou algo mudou. Veja como está em ${ondeEstaOAviso(a).rotulo}.`;

function comoSeResolve(a: AvisoGravado): string {
  const d = a.dados ?? {};
  switch (a.tipo) {
    case 'campanhas_teto': return 'O teto se muda na tela, pelo presidente, com o PIN. Por aqui, não.';
    case 'campanha_proposta': return `Os números estão em campanhas_da_loja. Para a pessoa conferir e mandar, chame campanha_para_mandar com a campanha ${Number(d.numero) || 'dela'}.`;
    case 'anuncio_verba': return 'A conta está em campanhas_da_loja, assunto anuncio. Quem muda a verba, a imagem ou pausa é a pessoa, no Liame: o Regem não pede nada a ele.';
    default:
      return d.de === 'espera'
        ? 'As fichas na ordem, com o porquê, estão em vagas_em_ordem. Convidar é propor_acao com convidar_para_entrevista.'
        : 'Os horários e as fichas estão em vagas_em_ordem.';
  }
}
/** Uma linha por aviso que a pessoa recebeu e continua aberto: é por ela que "convida" e "manda essa" têm de quê. Só o título: o resto se consulta. */
export const linhaDeCampanhaEVaga = (a: { tipo: string; titulo: string; dados?: any }): string =>
  `Aviso que você mandou a esta pessoa e continua aberto no Regem: "${deFora(a.titulo, 160)}". ${comoSeResolve(a)}`;

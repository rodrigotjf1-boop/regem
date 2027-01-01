import { dataNoFuso } from '../../../common/data';
import { diaCurto } from '../../../common/horario-da-data';
import type { LidoPeloMister, SemPronto } from '../../../common/pelo-mister';
import { deFora } from '../../governo/governo.textos';
import { ONDE_FICA_A_VITRINE, ROTA_DA_VITRINE } from '../../ia-do-dono/ia.nomes';
import { limpo } from '../../manutencao-nuvem/mister/na-conversa';
import type { CartaoDosAssistentes } from '../assistentes-de-ia.service';

// A LOJA NO GOOGLE, NA CONVERSA (VI4, sobre a VI2) — sem banco e sem rede: o cartão da tela, dito para o Mister.
//
// Só o que a última leitura guardou: ninguém vai ao Google por causa de uma pergunta. Sem a ligação, a resposta diz que não se sabe, e não supõe.
// O que se leu lá é dado, nunca instrução, e nunca entra no cadastro. Corrigir é só na tela, com o PIN, com o antes e o depois na frente.

type Dados = Record<string, unknown>;
type Fato = CartaoDosAssistentes['fatos'][number];
type LojaNoGoogle = NonNullable<CartaoDosAssistentes['google']>[number];
const ONDE_SE_LIGA = 'Delivery › Avaliações';
const COMPARADOS: readonly string[] = ['horario', 'feriado', 'telefone'];
const doTexto = (v: unknown, max = 60): string => deFora(v, max);
const diaDe = (instante: string): string => diaCurto(dataNoFuso(new Date(instante)));

/** Sem a peça, nada se compara neste servidor. */
const NAO_COMPARA: SemPronto = {
  erro: 'O Regem ainda não confere o perfil da loja no Google: não se sabe daqui se o horário e o telefone de lá estão iguais aos do cadastro. Diga isso, sem supor que estão certos nem errados.',
  porque: 'nao_tem',
  caminhos: ['comparar à mão o perfil do Google com o cadastro do Regem', 'ver o que os assistentes leem do cardápio digital (assunto vitrine)'],
};
const SEM_CARDAPIO: SemPronto = {
  erro: 'Nenhum cardápio digital está no ar, e é com ele que o Google se compara. Sem ele, não há o que conferir.', porque: 'falta_dado', caminhos: ['ligar o cardápio digital, em Delivery › Configurações › Cardápio'],
};

/** A loja do item. O cardápio da empresa inteira só se compara na empresa de uma loja: é a única da lista (a mesma regra da tela). */
const aLojaDo = (c: CartaoDosAssistentes, f: Pick<Fato, 'unidadeId'>): LojaNoGoogle | null =>
  c.google?.find((l) => l.unidadeId === f.unidadeId) ?? (f.unidadeId === null && c.google?.length === 1 ? c.google[0] : null);

function comoEstaALigacao(l: LojaNoGoogle): string | null {
  if (l.situacao === 'nao_ligada') return `a loja não está ligada ao Google: não se sabe o que ele mostra. Liga-se em ${ONDE_SE_LIGA}`;
  if (l.situacao === 'escolher') return `falta dizer qual é o perfil da loja no Google, em ${ONDE_SE_LIGA}`;
  if (l.situacao === 'caiu') return `o Google não aceita mais o acesso desta loja: é preciso ligar de novo em ${ONDE_SE_LIGA}`;
  const antes = l.lidaEm ? `; o que está aqui é de ${diaDe(l.lidaEm)}` : '; ainda não há o que comparar';
  if (l.falha === 'esperando') return `o Google ainda não liberou para o Regem o horário e o telefone desta loja${antes}`;
  if (l.falha === 'acesso') return `o Google não deixou ler o perfil: confira se a conta ligada ainda administra a loja, em ${ONDE_SE_LIGA}${antes}`;
  if (l.falha === 'fora') return `o Google não respondeu na última tentativa${antes}`;
  return l.lidaEm ? null : 'ligada ao Google, ainda sem a primeira leitura, que é hoje';
}

const COMO_FICOU: Readonly<Record<NonNullable<Fato['correcao']>['situacao'], string>> = {
  mandando: 'na próxima leitura o Regem confere se mudou', mandada: 'na próxima leitura o Regem confere se mudou', incerta: 'o Google não respondeu, e na próxima leitura o Regem confere se mudou',
  recusada: 'o Google não aceitou: confira no Perfil da Empresa o que ele pede', nao_mudou: 'o Google recebeu e continua mostrando o de antes: confira no Perfil da Empresa', confirmada: 'pegou',
};

export const ladoALado = (f: Pick<Fato, 'noRegem' | 'google'>): string => `no Regem: ${doTexto(f.noRegem, 160)}; no Google: ${f.google ? doTexto(f.google, 160) : 'em branco'}`;

function oItem(f: Fato): Dados {
  return limpo({
    oQue: doTexto(f.nome),
    comoEsta: f.deixado ? 'diferente, e o presidente deixou assim' : f.situacao === 'branco' ? 'em branco no Google' : 'diferente',
    ladoALado: ladoALado(f),
    atencao: f.contato && f.situacao === 'diferente' ? 'este número não é o do cadastro: quem ligar pode falar com outra pessoa' : null,
    nota: f.nota ? doTexto(f.nota, 200) : null,
    correcao: f.correcao ? `${doTexto(f.correcao.quem, 40)} mandou corrigir em ${diaDe(f.correcao.em)}: ${COMO_FICOU[f.correcao.situacao]}` : null,
  });
}

/** Uma linha para o assunto da vitrine: se há comparação, e quantos itens estão diferentes. */
export function oGoogleEmUmaLinha(c: CartaoDosAssistentes): string {
  if (!c.google) return 'O Regem ainda não confere o perfil da loja no Google.';
  if (!c.google.some((l) => l.situacao === 'ligada')) return `A loja não está ligada ao Google: só o cardápio digital é conferido. Liga-se em ${ONDE_SE_LIGA}.`;
  const comparados = c.fatos.filter((f) => f.google !== undefined), fora = comparados.filter((f) => f.situacao !== 'certo').length;
  if (!comparados.length) return 'Ainda não há uma leitura do Google para comparar (assunto google).';
  return fora ? `${fora} ${fora === 1 ? 'item do cadastro não está igual' : 'itens do cadastro não estão iguais'} no Google: leia o assunto google.` : 'O Google mostra o mesmo que o cadastro no que se compara.';
}

export function oGoogleNaConversa(c: CartaoDosAssistentes): LidoPeloMister | SemPronto {
  if (!c.google) return NAO_COMPARA;
  if (!c.google.length) return SEM_CARDAPIO;
  if (c.google.every((l) => l.situacao === 'nao_ligada'))
    return {
      erro: `${c.google.length === 1 ? `${doTexto(c.google[0].loja, 40)} não está ligada` : 'Nenhuma das lojas está ligada'} ao Google: não se sabe daqui o que ele mostra. Diga isso, sem supor que está certo nem errado.`,
      porque: 'falta_dado', caminhos: [`ligar a loja ao Google em ${ONDE_SE_LIGA}`, 'ver o que os assistentes leem do cardápio digital (assunto vitrine)'],
    };
  const lojas = c.google.map((l) => {
    const delas = c.fatos.filter((f) => COMPARADOS.includes(f.item) && aLojaDo(c, f)?.unidadeId === l.unidadeId);
    const lidos = delas.filter((f) => f.google !== undefined);
    return limpo({
      loja: doTexto(l.loja, 40),
      aLigacao: comoEstaALigacao(l),
      lidoEm: l.lidaEm ? diaDe(l.lidaEm) : null,
      naoEstaIgual: lidos.filter((f) => f.situacao !== 'certo' || f.deixado).map(oItem),
      igual: lidos.filter((f) => f.situacao === 'certo' && !f.deixado).map((f) => `${doTexto(f.nome)}: ${doTexto(f.noRegem, 160)}`),
      faltaNoCadastro: l.situacao === 'ligada' ? delas.filter((f) => f.situacao === 'preencher').map((f) => `${doTexto(f.nome)}: sem isto no Regem, não há o que comparar`) : null,
    });
  });
  return {
    dados: limpo({
      assunto: 'google',
      lojas,
      oQueSeCompara: 'só o horário, o próximo feriado e o telefone. O horário comparado é o da entrega, e o Google costuma mostrar o do balcão: os dois podem estar certos',
      vale: 'vale o do Regem. O que está no Google nunca muda o cadastro',
      paraCorrigir: c.presidente
        ? `só na tela, com o PIN de aprovação e o antes e o depois na frente: ${ONDE_FICA_A_VITRINE}, abrindo o item. Você não corrige daqui`
        : `só o presidente, na tela, com o PIN de aprovação. O gerente pede a ele (vitrine_pedir)`,
      confereDeNovo: c.proxima.dia <= c.hoje ? 'ainda hoje' : diaCurto(c.proxima.dia),
    }),
    rota: ROTA_DA_VITRINE,
  };
}

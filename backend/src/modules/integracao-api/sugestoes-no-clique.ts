import { ESCOPO_DAS_SUGESTOES, sugestoesDeForaLigadas } from '../../common/sugestoes-de-fora';
import type { AplicativoDoClique } from './autorizacao-clique.regras';

// OS AVISOS AO MISTER NO CLIQUE (mig 671, AG5): a permissão opcional que o Orzuni, o GoGeM, o RegeMBoard e o RegemCast podem pedir, no grupo "O que o
// <aplicativo> envia ao seu Regem", desligada. Cada um com a frase do que vai, do que nunca vai e do que acontece sem ela. Puro: só textos e a chave.
//
//  • Só com `SUGESTOES_DE_FORA=1`. Sem ela a permissão nem aparece, e o pedido que a traz segue sem ela: a tela de autorizar não pode parar porque um sistema
//    ficou pronto antes do outro.

type Textos = {
  /** O que a gravação faz, e o que não faz. */
  grava: string;
  vai: string;
  nuncaVai: string;
  motivo: string;
  semEla: string;
};

const TEXTOS: Record<string, Textos> = {
  orzuni: {
    grava: 'O Orzuni só conta o que viu. O item só volta ao ar depois do seu toque.',
    vai: 'o item que saiu do ar no iFood, desde quando e o motivo que o iFood deu.',
    nuncaVai: 'pedido, valor em reais, nome ou telefone de cliente, senha ou chave de acesso.',
    motivo: 'Para o Mister avisar que um item saiu do ar no iFood, com o botão de religar.',
    semEla: 'Desligado: o Mister não fica sabendo do item que saiu do ar. O resto funciona.',
  },
  gogem: {
    grava: 'O GoGeM só conta o que viu. O pedido de manutenção só é aberto depois do seu toque.',
    vai: 'qual totem parou, desde quando e por quê.',
    nuncaVai: 'venda, valor em reais, nome ou telefone de cliente, senha ou chave de acesso.',
    motivo: 'Para o Mister avisar que um totem parou com a loja aberta.',
    semEla: 'Desligado: o Mister não fica sabendo do totem parado. O resto funciona.',
  },
  regemboard: {
    grava: 'O RegeMBoard só conta o que viu. O pedido de manutenção só é aberto depois do seu toque.',
    vai: 'qual TV parou, desde quando e por quê.',
    nuncaVai: 'o que está passando na TV, preço, senha ou chave de acesso.',
    motivo: 'Para o Mister avisar que uma TV do cardápio parou com a loja aberta.',
    semEla: 'Desligado: o Mister não fica sabendo da TV parada. O resto funciona.',
  },
  regemcast: {
    grava: 'O RegemCast só conta que a campanha espera. Aprovar continua sendo no RegemCast.',
    vai: 'o nome da campanha que espera a sua aprovação, para quantas pessoas, o custo estimado e até quando.',
    nuncaVai: 'o texto da mensagem, o nome ou o telefone de quem recebe, senha ou chave de acesso.',
    motivo: 'Para o Mister avisar que uma campanha está esperando a sua aprovação.',
    semEla: 'Desligado: o Mister não fala da campanha que espera. O resto funciona.',
  },
};

/** Vale com e sem a permissão ligada. */
const SO_CONTA = ' Com os avisos ao Mister ligados, ele só conta o que viu: quem decide é você.';

/** O aplicativo como a loja o vê hoje: com a permissão dos avisos, ou, sem a chave, com ela deixada de lado no pedido. */
export function comOsAvisosAoMister(cliente: string, app: AplicativoDoClique): AplicativoDoClique {
  const t = Object.prototype.hasOwnProperty.call(TEXTOS, cliente) ? TEXTOS[cliente] : undefined;
  if (!t || app.parceiro) return app;
  const id = ESCOPO_DAS_SUGESTOES;
  if (!sugestoesDeForaLigadas()) return { ...app, deixaDeLado: [id] };
  const [primeiro, ...resto] = app.naoPode;
  return {
    ...app,
    opcionais: [...app.opcionais, id],
    motivos: { ...app.motivos, [id]: t.motivo },
    semElas: { ...app.semElas, [id]: t.semEla },
    gravam: { ...app.gravam, [id]: t.grava },
    oQueVai: { ...app.oQueVai, [id]: { vai: t.vai, nuncaVai: t.nuncaVai } },
    naoPode: [
      { ...primeiro, frase: primeiro.frase + SO_CONTA },
      ...resto.slice(0, -1),
      { rotulo: 'Falar pelo Mister', frase: `Quem escreve a você é o Mister do Regem, com as palavras dele. O ${app.nome} não manda mensagem pelo número do Mister.` },
      ...resto.slice(-1),
    ],
    naoPodeNoEmail: `${app.naoPodeNoEmail}${SO_CONTA}`,
  };
}

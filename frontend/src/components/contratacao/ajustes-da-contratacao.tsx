'use client';

import { useState } from 'react';
import { Ajustes, alterados, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { texto2 } from '@/components/ui/lista';
import { apiContratacao, dataCurta, LIMITE_DAS_REGRAS, type AjustesDaContratacao, type MudancaDosAjustes } from '@/lib/api-contratacao';
import { toast } from '@/lib/toast';
import { ListaDeAcordos } from './lista-de-acordos';
import { ListaDePisos } from './lista-de-pisos';

// PESSOAS › CONTRATAÇÃO › AJUSTES (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista", e a
// frente 1 do `docs/plano-contratacao-intermitente.md`; migs 580 e 581). No modelo de ajustes: a IA da pré-entrevista
// (as duas nascem desligadas, com o preço ao lado — CI-13), quem recebe o pedido de uma pessoa e a guarda (fixos), o piso
// de cada função e a convenção ou o acordo coletivo que a vaga CLT confere. Só o que mudou vai ao servidor (V16).
// Frente 2 (mig 584; protótipo, aba "Contrato e assinatura", grupo "Assinatura eletrônica" nos ajustes): assinar pela
// internet (desligado de fábrica; só o presidente liga, e só com a conta da DMS), quem assina pela loja, o prazo e o texto
// das regras da loja, cuja ciência vai no envelope. O servidor confere tudo de novo ao salvar.
// O desconto do vale-transporte (mig 600): de 0 a 6% do salário básico, 6 de fábrica (o da lei), por loja.

function precoAoLado(texto: string, preco: string) {
  return (
    <>
      {texto}
      <span className="mt-0.5 block font-semibold">{preco}</span>
    </>
  );
}

const PAPEL = { presidente: 'presidente', gerente: 'gerente' } as const;

/** O retrato dos valores como a tela edita (a seleção é texto: o assinante "" = o padrão, o prazo "7"). */
function valoresDe(d: AjustesDaContratacao): Valores {
  return {
    resumoIa: d.valores.resumoIa,
    atendenteIa: d.valores.atendenteIa,
    assinaturaEletronica: d.assinatura.eletronica,
    assinanteLojaId: d.assinatura.assinanteLojaId ?? '',
    assinaturaPrazoDias: String(d.assinatura.prazoDias),
    regrasLojaTexto: d.assinatura.regrasTexto ?? '',
    valeDescontoPct: String(d.valores.valeDescontoPct ?? 6),
    // Os dois que ficam para depois (CI-25): só mostram a chave desligada, nunca vão ao servidor.
    identidade: false,
    carimbo: false,
  };
}

export function AjustesDaContratacaoTela({ dados, aoSalvo }: { dados: AjustesDaContratacao; aoSalvo: (d: AjustesDaContratacao) => void }) {
  const salvos: Valores = valoresDe(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const a = dados.assinatura;
  const escolhidoSumiu = !!a.assinanteLojaId && a.assinanteNaoVale;
  const opcoesDoAssinante = [
    { v: '', rotulo: a.assinantePadrao ? `O padrão: ${a.assinantePadrao.nome} (presidente)` : 'O padrão: o presidente' },
    ...(escolhidoSumiu ? [{ v: a.assinanteLojaId as string, rotulo: 'Quem estava escolhido (não pode mais assinar)' }] : []),
    ...a.opcoesAssinante.map((p) => ({ v: p.id, rotulo: `${p.nome} (${PAPEL[p.papel]})` })),
  ];
  const textoDasRegras = String(valores.regrasLojaTexto ?? '');
  const erros = {
    regrasLojaTexto:
      textoDasRegras.length > LIMITE_DAS_REGRAS
        ? `O texto passa de ${LIMITE_DAS_REGRAS.toLocaleString('pt-BR')} letras (está com ${textoDasRegras.length.toLocaleString('pt-BR')}). Encurte para salvar.`
        : undefined,
  };

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'Pré-entrevista no WhatsApp',
      nota:
        'As mensagens da pré-entrevista dentro da janela de 24 horas entram nas 1.000 grátis por mês do número, que o delivery também gasta. Uma pré-entrevista usa de 12 a 20 delas (estimativa). Acabada a franquia, cada mensagem é cobrada.',
      itens: [
        {
          id: 'resumoIa',
          rotulo: 'Resumo da ficha pela IA',
          tipo: 'chave',
          ajuda: precoAoLado('A IA lê as respostas e escreve um resumo curto na ficha. Desligado: a ficha mostra as respostas como vieram.', 'menos de R$ 0,01 por ficha'),
          palavras: 'ia resumo ficha candidato preço',
        },
        {
          id: 'atendenteIa',
          rotulo: 'Atendente com IA na pré-entrevista',
          tipo: 'chave',
          ajuda: precoAoLado(
            'A IA entende respostas livres e dúvidas no meio das perguntas. Desligado: as perguntas fixas seguem pelos botões e listas, e a resposta livre vai para a ficha como veio.',
            'R$ 0,07 a R$ 0,12 por pré-entrevista',
          ),
          palavras: 'ia atendente whatsapp perguntas preço',
        },
        {
          id: 'quemRecebe',
          rotulo: 'Quem recebe o pedido de uma pessoa',
          tipo: 'livre',
          ajuda: 'Vai pelo Mister, fora da fila dos clientes. Fora do horário da equipe, o atendente diz quando vem a resposta.',
          palavras: 'mister gerente pessoa humano',
          desenhar: () => <span className="text-sm font-semibold">{dados.quemRecebe}</span>,
        },
        {
          id: 'guarda',
          rotulo: 'Guarda de quem não foi contratado',
          tipo: 'livre',
          ajuda: 'A conversa, 90 dias; o registro da decisão, 2 anos; o banco de talentos, 12 meses, com renovação.',
          palavras: 'lgpd prazo guarda apagar',
          desenhar: () => <span className={`text-sm font-semibold ${texto2}`}>fixo</span>,
        },
      ],
    },
    {
      titulo: 'Piso da função',
      nota: 'O menor salário do mês que a convenção ou o acordo coletivo garante a cada função. A vaga CLT não é publicada abaixo do piso que já vale.',
      itens: [
        {
          id: 'pisos',
          rotulo: 'Pisos cadastrados',
          tipo: 'livre',
          largo: true,
          palavras: 'piso salário função convenção',
          desenhar: () => <ListaDePisos />,
        },
      ],
    },
    {
      titulo: 'Convenção ou acordo coletivo',
      nota: 'O documento assinado da loja, em PDF. A vaga CLT 12x36 só é publicada com um que vale hoje e permite a 12x36.',
      itens: [
        {
          id: 'acordos',
          rotulo: 'Documentos enviados',
          tipo: 'livre',
          largo: true,
          palavras: 'convenção acordo coletivo 12x36 pdf sindicato',
          desenhar: () => <ListaDeAcordos />,
        },
      ],
    },
    {
      titulo: 'Assinatura eletrônica',
      nota: 'Desligada, o envelope sai para imprimir: as duas partes assinam no papel, e a loja anexa a cópia. Só o presidente liga e desliga.',
      itens: [
        {
          id: 'assinaturaEletronica',
          rotulo: 'Assinar pela internet',
          tipo: 'chave',
          ajuda: precoAoLado(
            'Contrato, declaração e termos assinados no celular, com o código de uso único pelo WhatsApp, pela ZapSign Equipe, um serviço de assinatura eletrônica. A conta é da DMS, a empresa que distribui o Regem: a loja não cria conta nem guarda chave de acesso.',
            'R$ 69,90 por mês · 20 documentos · R$ 2,50 cada documento a mais',
          ),
          palavras: 'assinatura eletrônica internet zapsign contrato whatsapp código preço',
          travado: !a.podeLigar
            ? 'Só o presidente liga e desliga.'
            : !a.contaDaDms && !a.eletronica
              ? 'A DMS ainda não ligou a conta da assinatura. Até lá, o envelope sai para imprimir.'
              : undefined,
        },
        {
          id: 'assinanteLojaId',
          rotulo: 'Quem assina pela loja',
          tipo: 'selecao',
          opcoes: opcoesDoAssinante,
          ajuda: escolhidoSumiu
            ? 'Quem estava escolhido saiu, mudou de cargo ou de loja. Escolha outra pessoa: até lá, o envelope do contrato não se monta.'
            : 'Um presidente da empresa ou o gerente desta loja. Assina depois da pessoa: no papel, à mão; pela internet, pelo botão "Assinar pela loja" da gaveta do contrato, com o código de uso único no próprio WhatsApp.',
          palavras: 'assinante presidente gerente assinar loja',
        },
        {
          id: 'assinaturaPrazoDias',
          rotulo: 'Prazo para assinar',
          tipo: 'selecao',
          opcoes: [
            { v: '3', rotulo: '3 dias' },
            { v: '7', rotulo: '7 dias' },
            { v: '15', rotulo: '15 dias' },
          ],
          ajuda: 'Depois dele, o envelope vence e pode ser mandado de novo.',
          palavras: 'prazo dias vencer assinatura',
        },
        {
          id: 'identidade',
          rotulo: 'Conferir a identidade no 1º contrato',
          tipo: 'chave',
          ajuda: precoAoLado(
            'Selfie com o documento e prova de vida, na página do provedor. Fica para o nível "tudo ligado". A biometria é dado sensível pela LGPD.',
            'R$ 5,00 por pessoa',
          ),
          palavras: 'identidade selfie biometria prova de vida',
          travado: 'Fica para depois.',
        },
        {
          id: 'carimbo',
          rotulo: 'Carimbo do tempo',
          tipo: 'chave',
          ajuda: 'A hora oficial atestada por terceiro. Fica para depois: o Serpro vende a quem tem o e-CNPJ, o certificado digital da empresa, sem preço público.',
          palavras: 'carimbo do tempo serpro hora oficial',
          travado: 'Fica para depois.',
        },
      ],
    },
    {
      titulo: 'Vale-transporte',
      nota:
        'Pela lei, quem usa o vale paga até 6% do salário básico, sem os adicionais, e a loja paga o resto (Decreto 10.854/2021, art. 114). A lei autoriza o desconto, não obriga: a loja pode descontar menos, e deve se a convenção ou o acordo coletivo mandar. Vale para as contas do dia do intermitente e para o vale do mês do CLT.',
      itens: [
        {
          id: 'valeDescontoPct',
          rotulo: 'Desconto do vale-transporte',
          tipo: 'selecao',
          opcoes: [6, 5, 4, 3, 2, 1, 0].map((p) => ({ v: String(p), rotulo: p === 6 ? '6% do salário básico (o da lei)' : p === 0 ? '0% (a loja não desconta)' : `${p}% do salário básico` })),
          ajuda: 'Mude se a loja quiser descontar menos, ou se a convenção ou o acordo coletivo mandar. A conta do dia já paga fica como foi paga.',
          palavras: 'vale transporte desconto 6% convenção salário folha',
        },
      ],
    },
    {
      titulo: 'Regulamento interno',
      nota: 'As regras da loja. O texto vai junto do contrato, e a pessoa assina que leu, entendeu e vai cumprir. Cada mudança vira uma versão nova, com a data do dia; o envelope já montado guarda a versão dele.',
      itens: [
        {
          id: 'regrasLojaTexto',
          rotulo: 'Texto do regulamento',
          tipo: 'area',
          opcional: true,
          placeholder: 'Ex.: horário de chegada, uniforme, uso do celular no salão, refeição no turno…',
          ajuda: a.regrasVersao
            ? `Versão de ${dataCurta(a.regrasVersao)}. Mudar o texto cria uma versão nova com a data de hoje.`
            : 'Sem texto, o contrato sai sem o regulamento.',
          palavras: 'regras da loja ciência regulamento interno regimento conduta',
        },
      ],
    },
  ];

  const salvar = async () => {
    const mudou = alterados(grupos, valores, salvos);
    if (!mudou.length || erros.regrasLojaTexto) return;
    // Só as chaves que mudaram, cada uma no formato que o servidor exige (V158): o prazo em número, o assinante "" = null.
    const corpo: MudancaDosAjustes = {};
    for (const k of mudou) {
      if (k === 'resumoIa' || k === 'atendenteIa' || k === 'assinaturaEletronica') corpo[k] = !!valores[k];
      else if (k === 'assinanteLojaId') corpo.assinanteLojaId = String(valores[k] ?? '') || null;
      else if (k === 'assinaturaPrazoDias') corpo.assinaturaPrazoDias = Number(valores[k]) as 3 | 7 | 15;
      else if (k === 'regrasLojaTexto') corpo.regrasLojaTexto = String(valores[k] ?? '');
      else if (k === 'valeDescontoPct') corpo.valeDescontoPct = Number(valores[k]);
    }
    if (!Object.keys(corpo).length) return;
    setSalvando(true);
    setErro('');
    try {
      const d = await apiContratacao.salvarAjustes(corpo);
      setValores(valoresDe(d));
      aoSalvo(d);
      if ('assinaturaEletronica' in corpo) {
        toast.success(
          d.assinatura.eletronica
            ? 'Assinatura pela internet ligada. O próximo envelope já sai pelo WhatsApp, com o código de uso único.'
            : 'Assinatura pela internet desligada. O próximo envelope sai para imprimir.',
        );
      } else if ('resumoIa' in corpo && d.valores.resumoIa) {
        toast.success('Salvo. O resumo pela IA vale para as próximas fichas desta loja. O gasto aparece no uso de IA da empresa.');
      } else if ('valeDescontoPct' in corpo) {
        toast.success(`Salvo. O desconto do vale-transporte nesta loja é de ${d.valores.valeDescontoPct}% do salário básico, nas próximas contas.`);
      } else if ('regrasLojaTexto' in corpo && d.assinatura.regrasVersao) {
        toast.success(`Salvo. O regulamento interno está na versão de ${dataCurta(d.assinatura.regrasVersao)}: os próximos envelopes levam esta.`);
      } else {
        toast.success('Salvo.');
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Ajustes
      id="contratacao-ajustes"
      titulo="Ajustes"
      grupos={grupos}
      valores={valores}
      salvos={salvos}
      aoMudar={(k: string, v: Valor) => setValores((x) => ({ ...x, [k]: v }))}
      aoSalvar={salvar}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
      }}
      salvando={salvando}
      erro={erro}
      erros={erros}
      antes={<p className={`text-sm ${texto2}`}>Loja: {dados.loja.nome}</p>}
    />
  );
}

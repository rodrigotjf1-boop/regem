'use client';

import { useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiAutorizacoes } from '@/lib/api-autorizacoes';
import { ajustesNaTela, corpoDosAjustes, DIAS_QUE_VALE, OFERECER_VEZES, type AjustesDasAutorizacoes as Gravados, type AjustesLidos } from '@/lib/autorizacoes';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';

// OS AJUSTES DAS AUTORIZAÇÕES (protótipo `mockups/regem-mister-autorizacoes.html`, "Ajustes"), só do presidente: em Mister › Avisos e relatórios.
// Só o que mudou vai à porta (V16). O que tem cadeado não se desliga: assinar com o PIN, os 90 dias, as duas falhas e o que nunca se autoriza.

const ID = 'autorizacoes-ajustes';
const NAO_LI = 'Não consegui ler os ajustes das autorizações agora.';
const cadeado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;
const escrito = (texto: string) => () => <span className="block text-sm font-semibold">{texto}</span>;

const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'Quando ele oferece',
    itens: [
      { id: 'oferecer', rotulo: 'Oferecer quando eu aprovar sempre a mesma coisa', ajuda: 'Desligado, só vale o que você der em "Dar uma autorização".', tipo: 'chave' },
      { id: 'oferecerVezes', rotulo: 'Depois de quantas vezes seguidas', ajuda: 'Uma falha ou um "não" recomeça a conta.', tipo: 'selecao', opcoes: OFERECER_VEZES.map((n) => ({ v: String(n), rotulo: `${n} vezes` })) },
      {
        id: 'agoraNao', rotulo: 'Se eu disser "agora não"', tipo: 'selecao', palavras: 'oferta recusar',
        opcoes: [{ v: '30', rotulo: 'Oferecer de novo em 30 dias' }, { v: '90', rotulo: 'Oferecer de novo em 90 dias' }, { v: '0', rotulo: 'Não oferecer mais' }],
      },
    ],
  },
  {
    titulo: 'Os avisos',
    itens: [
      {
        id: 'avisarAntes', rotulo: 'Avisar antes, quando dá tempo', ajuda: 'É o caso do plano de postagens. Aparece em "O que pede você".', tipo: 'selecao', palavras: 'véspera',
        opcoes: [{ v: '1', rotulo: 'Um dia antes' }, { v: '2', rotulo: 'Dois dias antes' }],
      },
      { id: 'contar', rotulo: 'Contar o que fez', tipo: 'selecao', palavras: 'WhatsApp', opcoes: [{ v: 'resumo', rotulo: 'No resumo do dia' }, { v: 'hora', rotulo: 'Na hora' }, { v: 'os_dois', rotulo: 'Na hora e no resumo' }] },
      { id: 'parou', rotulo: 'Avisar quando uma parar sozinha', ajuda: 'É um dos avisos desta tela. A parada aparece sempre em "O que pede você".', tipo: 'livre', desenhar: escrito('Liga e desliga nos avisos, acima') },
    ],
  },
  {
    titulo: 'Quem pode',
    itens: [
      { id: 'gerentePara', rotulo: 'O gerente pode parar as da loja dele', ajuda: 'Dar e renovar continua com você.', tipo: 'chave' },
      { id: 'dar', rotulo: 'Dar e renovar', tipo: 'livre', palavras: 'presidente PIN', desenhar: cadeado('Só o presidente, com o PIN') },
    ],
  },
  {
    titulo: 'O que não muda',
    itens: [
      { id: 'diasNova', rotulo: 'Por quantos dias vale uma nova', ajuda: 'Dá para mudar em cada uma, antes de assinar.', tipo: 'selecao', opcoes: DIAS_QUE_VALE.map((n) => ({ v: String(n), rotulo: `${n} dias` })) },
      { id: 'mais', rotulo: 'Mais de 90 dias', tipo: 'livre', desenhar: cadeado('Não dá') },
      { id: 'falhas', rotulo: 'Duas falhas seguidas', tipo: 'livre', desenhar: cadeado('Para sozinha') },
      { id: 'nunca', rotulo: 'Pagar, publicar e mandar dado para fora', tipo: 'livre', palavras: 'dinheiro cliente', desenhar: cadeado('Nunca') },
    ],
  },
];

export function AjustesDasAutorizacoes() {
  const { l, carregar, trocar } = useLeitura(apiAutorizacoes.ajustes, 0, NAO_LI);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes das autorizações
        </p>
        <SkeletonList rows={3} />
      </div>
    );
  // Fora do formato vale como falha: esta peça mora numa tela que é de todos, e não pode levá-la junto.
  if (l.tipo === 'erro' || !l.v?.valores)
    return (
      <Card className="p-4">
        <Falhou msg={l.tipo === 'erro' ? l.msg : NAO_LI} tentar={carregar} />
      </Card>
    );
  return (
    <Formulario
      dados={l.v}
      aoSalvar={async (corpo) => {
        const novos = await apiAutorizacoes.salvarAjustes(corpo);
        trocar(novos);
        return novos;
      }}
    />
  );
}

function Formulario({ dados, aoSalvar }: { dados: AjustesLidos; aoSalvar: (corpo: Partial<Gravados>) => Promise<AjustesLidos> }) {
  const salvos: Valores = ajustesNaTela(dados.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(GRUPOS, valores, salvos);
  // A barra sai com o botão tocado, e o foco vai ao título; quem já está em outro ajuste continua nele.
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    try {
      const enviados = valores;
      const novos = await aoSalvar(corpoDosAjustes(valores, mudaram));
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos.valores)));
      toast.success('Ajustes salvos.');
      irParaOTitulo();
    } catch (e) {
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Ajustes
      id={ID}
      titulo="Autorizações"
      grupos={GRUPOS}
      valores={valores}
      salvos={salvos}
      aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
      aoSalvar={() => void salvar()}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
        irParaOTitulo();
      }}
      salvando={salvando}
      erro={erro}
      somenteLer={!dados.podeMudar}
    />
  );
}

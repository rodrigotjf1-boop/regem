'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiLucro } from '@/lib/api-lucro';
import { LIMITES_DO_CUSTO, ajustesNaTela, corpoDosAjustes, type AjustesLidos } from '@/lib/lucro-do-prato';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { useLucroLigado } from './use-lucro-ligado';

// OS AJUSTES DO LUCRO DE CADA PRATO (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, "Ajustes"), só do presidente: em Mister › Avisos
// e relatórios, e pelo botão "Ajustes" da aba. Só o que mudou vai à porta (V16). O PIN para mudar preço e a volta por 30 dias não se desligam.

const ID = 'lucro-ajustes';
const cadeado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;

const gruposDe = (regioes: AjustesLidos['regioes']): GrupoDeAjustes[] => [
  {
    titulo: 'Lucro de cada prato',
    itens: [
      { id: 'avisarPrejuizo', rotulo: 'Avisar quando um prato der prejuízo', ajuda: 'No dia em que a nota de compra faz o custo dele subir. Vai pelo Mister.', tipo: 'chave' },
      {
        id: 'limiteCusto', rotulo: 'Avisar quando o custo do prato subir', ajuda: 'Conta na chegada da nota de compra.', tipo: 'selecao',
        opcoes: LIMITES_DO_CUSTO.map((n) => ({ v: String(n), rotulo: `${n}% ou mais` })),
      },
      { id: 'mostrarTipos', rotulo: 'Mostrar os quatro tipos de prato', ajuda: 'Desligado, a lista mostra só quem dá prejuízo e quem está sem o custo.', tipo: 'chave' },
      {
        id: 'inflacao', rotulo: 'Inflação de comer fora', ajuda: 'Para comparar com o seu reajuste. É a do IBGE, em 12 meses.', tipo: 'selecao', palavras: 'IPCA reajuste',
        opcoes: [{ v: 'cidade', rotulo: 'A da cidade da loja' }, { v: 'pais', rotulo: 'Média do país' }, ...regioes.map((r) => ({ v: r.codigo, rotulo: r.nome }))],
      },
      { id: 'mudar', rotulo: 'Mudar preço', tipo: 'livre', palavras: 'PIN', desenhar: cadeado('Só com o seu PIN') },
      { id: 'voltar', rotulo: 'Voltar ao preço de antes', tipo: 'livre', desenhar: cadeado('Por 30 dias') },
    ],
  },
  {
    titulo: 'Gerente',
    itens: [
      { id: 'gerenteVe', rotulo: 'O gerente vê quanto sobra dos pratos da loja dele', ajuda: 'Desligado, ele vê só o que falta fazer: a ficha sem custo e a nota a conferir.', tipo: 'chave' },
      { id: 'gerenteMuda', rotulo: 'O gerente muda o preço por aqui', tipo: 'livre', desenhar: cadeado('Só o presidente') },
    ],
  },
];

type DeFora = {
  /** Os ajustes mudam a conta da aba: ela relê. */
  aoSalvo?: () => void;
  /** Quantos estão por salvar: quem fecha a tela pergunta antes. */
  aoPender?: (quantos: number) => void;
};

export function AjustesDoLucro({ aoSalvo, aoPender }: DeFora) {
  const { l, carregar, trocar } = useLeitura(apiLucro.ajustes, 0, 'Não consegui ler os ajustes do lucro agora.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes do lucro
        </p>
        <SkeletonList rows={3} />
      </div>
    );
  // Fora do formato vale como falha: esta peça mora numa tela que é de todos, e não pode levá-la junto.
  if (l.tipo === 'erro' || !l.v?.valores)
    return (
      <Card className="p-4">
        <Falhou msg={l.tipo === 'erro' ? l.msg : 'Não consegui ler os ajustes do lucro agora.'} tentar={carregar} />
      </Card>
    );
  return (
    <Formulario
      dados={l.v}
      aoPender={aoPender}
      aoSalvar={async (corpo) => {
        const novos = await apiLucro.salvarAjustes(corpo);
        trocar(novos);
        aoSalvo?.();
        return novos;
      }}
    />
  );
}

function Formulario({ dados, aoSalvar, aoPender }: Pick<DeFora, 'aoPender'> & { dados: AjustesLidos; aoSalvar: (corpo: ReturnType<typeof corpoDosAjustes>) => Promise<AjustesLidos> }) {
  const grupos = useMemo(() => gruposDe(dados.regioes ?? []), [dados.regioes]);
  const salvos: Valores = ajustesNaTela(dados.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(grupos, valores, salvos);
  const pender = useRef(aoPender);
  pender.current = aoPender;
  // Antes de a tela ser pintada: quem fecha logo depois de mudar também é perguntado.
  useLayoutEffect(() => pender.current?.(mudaram.length), [mudaram.length]);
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
      titulo="Lucro e taxas"
      grupos={grupos}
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
    />
  );
}

/** Em Mister › Avisos e relatórios, abaixo dos avisos. Com o recurso desligado, a tela de lá é a de sempre. */
export function AjustesDoLucroNoMister() {
  return useLucroLigado() ? <AjustesDoLucro /> : null;
}

/** Pelo botão "Ajustes" da aba. Fechar com algo por salvar pergunta antes. */
export function GavetaDosAjustes({ aoSalvo, aoFechar, voltarPara }: { aoSalvo: () => void; aoFechar: () => void; voltarPara: string }) {
  const [pendentes, setPendentes] = useState(0);
  const [saindo, setSaindo] = useState(false);
  return (
    <>
      <Gaveta titulo="Ajustes" aoFechar={() => (pendentes ? setSaindo(true) : aoFechar())} voltarPara={voltarPara} media>
        <AjustesDoLucro aoSalvo={aoSalvo} aoPender={setPendentes} />
      </Gaveta>
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={aoFechar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.</p>
        </Dialogo>
      )}
    </>
  );
}

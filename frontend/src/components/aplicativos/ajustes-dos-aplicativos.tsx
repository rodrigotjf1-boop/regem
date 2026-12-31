'use client';

import { useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiAplicativos } from '@/lib/api-aplicativos';
import { ajustesNaTela, CONTESTAR_DE, CONTESTAR_LEMBRAR, corpoDosAjustes, LIMITES_DO_PRECO, VENDAS_DA_FOTO, type AjustesDosAplicativos as Gravados, type AjustesLidos } from '@/lib/lojas-nos-aplicativos';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { useAplicativosLigado } from './use-aplicativos-ligado';

// OS AJUSTES DE "ARRUMAR NOS APLICATIVOS" (protótipo `mockups/regem-lojas-nos-aplicativos.html`, "Ajustes"), só do presidente: em Mister ›
// Avisos e relatórios. Dizem o que o Regem confere e mostra na aba e em Atendimento › Mais › Cancelamentos para contestar. O PIN de cada mudança e o prato
// tirado de venda não se desligam.

const ID = 'aplicativos-ajustes';
const cadeado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;

const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'O que conferir',
    itens: [
      { id: 'lojaFechada', rotulo: 'Loja fechada na hora de abrir', ajuda: 'Avisa 5 minutos depois do horário.', tipo: 'chave', palavras: 'aberta pausada iFood 99' },
      { id: 'semEstoque', rotulo: 'Produto sem estoque e à venda', ajuda: 'E o que está pausado no Regem, e segue à venda no aplicativo.', tipo: 'chave' },
      { id: 'voltou', rotulo: 'Produto que voltou ao estoque e segue pausado', tipo: 'chave', palavras: 'religar' },
      { id: 'limitePreco', rotulo: 'Preço diferente do cadastro', tipo: 'selecao', opcoes: [...LIMITES_DO_PRECO] },
      { id: 'horario', rotulo: 'Horário diferente do da loja', ajuda: 'A semana e os dias especiais, no iFood.', tipo: 'chave', palavras: 'feriado' },
      { id: 'fotoVende', rotulo: 'Produto que vende bem e está sem foto', tipo: 'selecao', opcoes: [...VENDAS_DA_FOTO] },
    ],
  },
  {
    titulo: 'Quem confirma',
    itens: [
      { id: 'umToque', rotulo: 'Pausar ou religar um produto', tipo: 'livre', desenhar: cadeado('Um toque') },
      { id: 'comPin', rotulo: 'Preço, horário e foto', ajuda: 'Com a prévia do que o cliente vai ver.', tipo: 'livre', palavras: 'PIN', desenhar: cadeado('Seu PIN') },
      { id: 'lojaInteira', rotulo: 'Pausar a loja inteira', ajuda: 'Reabrir é com um toque.', tipo: 'livre', palavras: 'PIN', desenhar: cadeado('Seu PIN') },
    ],
  },
  {
    titulo: 'Cancelamentos para contestar',
    itens: [
      { id: 'contestarDe', rotulo: 'Avisar a partir de', ajuda: 'Os menores continuam na lista, em Atendimento.', tipo: 'selecao', palavras: 'contestação iFood 99 reembolso', opcoes: [...CONTESTAR_DE] },
      { id: 'contestarLembrar', rotulo: 'Lembrar antes do prazo', tipo: 'selecao', palavras: 'contestação', opcoes: [...CONTESTAR_LEMBRAR] },
      { id: 'contestarAcordo', rotulo: 'Avisar antes de aceitar um acordo', ajuda: 'Quem aceita não pode contestar depois.', tipo: 'chave', palavras: 'disputa iFood' },
      { id: 'contestar', rotulo: 'Contestar', ajuda: 'O Regem escreve o texto e mostra a prova.', tipo: 'livre', palavras: 'contestação', desenhar: cadeado('Sempre você, no Portal') },
    ],
  },
];
const NAO_LI = 'Não consegui ler os ajustes dos aplicativos agora.';

export function AjustesDosAplicativos() {
  const { l, carregar, trocar } = useLeitura(apiAplicativos.ajustes, 0, NAO_LI);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes dos aplicativos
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
        const novos = await apiAplicativos.salvarAjustes(corpo);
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
      titulo="Aplicativos"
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
    />
  );
}

/** Em Mister › Avisos e relatórios, abaixo dos avisos. Com o recurso desligado, a tela de lá é a de sempre. */
export function AjustesDosAplicativosNoMister() {
  return useAplicativosLigado() ? <AjustesDosAplicativos /> : null;
}

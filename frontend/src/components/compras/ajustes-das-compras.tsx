'use client';

import { useEffect, useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { getCategoria, handleApiError } from '@/lib/api';
import { apiCompras, perguntarPelasCompras } from '@/lib/api-compras-prontas';
import { OPCOES_DAS_ALTAS, OPCOES_DA_JANELA, OPCOES_DOS_PONTOS, ajustesNaTela, corpoDosAjustes, type AjustesLidos } from '@/lib/compras-prontas';
import { toast } from '@/lib/toast';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';

// CONFIGURAÇÕES › COMPRAS (protótipo `mockups/regem-compras-e-fornecedores.html`, "Ajustes"), só do presidente: o que a conta do pedido
// olha e quando a tela de Preços pede atenção. Nenhum destes ajustes manda nada a ninguém. Só o que mudou vai à porta (V16).

const ID = 'compras-ajustes';

const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'O pedido',
    itens: [
      { id: 'deixarPronto', rotulo: 'Deixar o pedido pronto', ajuda: 'Desligado, a tela só sugere o que está abaixo do mínimo, como sempre.', tipo: 'chave' },
      { id: 'janelaSemanas', rotulo: 'O consumo por dia sai de', ajuda: 'Compara cada dia da semana com o mesmo dia das semanas anteriores.', tipo: 'selecao', opcoes: OPCOES_DA_JANELA },
      { id: 'contarEventos', rotulo: 'Contar jogo e feriado', ajuda: 'Soma o que a loja vendeu a mais nos dias parecidos.', tipo: 'chave' },
      {
        id: 'fechar',
        rotulo: 'Fechar a compra',
        ajuda: 'Ele deixa pronto. Quem manda é a pessoa.',
        tipo: 'livre',
        desenhar: () => <span className="block text-sm font-semibold">🔒 Nunca fecha sozinho</span>,
      },
    ],
  },
  {
    titulo: 'Os preços',
    nota: 'O aviso aparece em Estoque › Preços, para quem vê valores.',
    itens: [
      { id: 'avisarAcimaPontos', rotulo: 'Avisar quando subir acima do mercado', ajuda: 'Em pontos: a alta da sua nota menos a do mercado.', tipo: 'selecao', opcoes: OPCOES_DOS_PONTOS },
      { id: 'altasSeguidas', rotulo: 'Avisar altas pequenas seguidas', ajuda: 'Nenhuma assusta sozinha, e juntas pesam.', tipo: 'selecao', opcoes: OPCOES_DAS_ALTAS },
    ],
  },
];

export function AjustesDasCompras() {
  // O perfil vem do token, que só existe no navegador: lido depois de montar.
  const [presidente, setPresidente] = useState<boolean | null>(null);
  useEffect(() => setPresidente(getCategoria() === 'presidente'), []);

  if (NO_SERVIDOR_DA_LOJA)
    return <EmptyState icon={ICONE} title="Os ajustes de compras ficam na nuvem" description="A conta do pedido e os preços saem do Regem na nuvem. Abra esta mesma tela por lá." />;
  if (presidente === null) return <Lendo />;
  if (!presidente) return <EmptyState icon={ICONE} title="Estes ajustes são do presidente" description="Você vê os pedidos prontos da sua loja em Estoque › Pedidos." />;
  return <DoPresidente />;
}

const ICONE = <PackageCheck className="h-6 w-6" aria-hidden="true" />;
const Lendo = () => (
  <div aria-busy="true">
    <p className="sr-only" role="status">Carregando os ajustes…</p>
    <SkeletonList rows={5} />
  </div>
);

/** Nulo = a chave está desligada, e a porta dos ajustes nem é chamada. A pergunta que falhou é falha, e não "desligado" (V37). */
const lerAjustes = async (): Promise<{ lidos: AjustesLidos | null }> => ({ lidos: (await perguntarPelasCompras()) ? await apiCompras.ajustes() : null });

function DoPresidente() {
  const leitura = useLeitura(lerAjustes, 'ajustes');
  const [gravados, setGravados] = useState<AjustesLidos | null>(null);
  if (leitura.carregando && !leitura.dados) return <Lendo />;
  return (
    <Parte leitura={leitura} oQue="os ajustes de compras">
      {({ lidos }) =>
        lidos ? (
          <Formulario dados={gravados ?? lidos} aoSalvo={setGravados} />
        ) : (
          <EmptyState icon={ICONE} title="O pedido pronto não está ligado nesta conta" description="Estoque › Pedidos funciona como sempre: você escolhe o produto e a quantidade." />
        )
      }
    </Parte>
  );
}

function Formulario({ dados, aoSalvo }: { dados: AjustesLidos; aoSalvo: (d: AjustesLidos) => void }) {
  const salvos: Valores = ajustesNaTela(dados.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(GRUPOS, valores, salvos);
  const irParaOTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setSalvando(true);
    setErro('');
    try {
      const novos = await apiCompras.salvarAjustes(corpoDosAjustes(valores, mudaram));
      aoSalvo(novos);
      setValores(ajustesNaTela(novos.valores));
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
      titulo="Ajustes de compras"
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

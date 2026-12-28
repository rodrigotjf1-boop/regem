'use client';

import { useEffect, useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { getCategoria, handleApiError } from '@/lib/api';
import { apiCompras, perguntarPelasCompras } from '@/lib/api-compras-prontas';
import {
  OPCOES_DAS_ALTAS, OPCOES_DA_JANELA, OPCOES_DE_COBRAR, OPCOES_DE_COTAR, OPCOES_DO_CANAL, OPCOES_DO_PRAZO, OPCOES_DO_TETO, OPCOES_DOS_PONTOS, ajustesNaTela, corpoDosAjustes,
  mudouOTeto, type AjustesLidos,
} from '@/lib/compras-prontas';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { DialogoDoTeto } from './dialogo-do-teto';
import { ModeloDaMeta } from './envio/modelo-da-meta';

// CONFIGURAÇÕES › COMPRAS (protótipo `mockups/regem-compras-e-fornecedores.html`, "Ajustes"), só do presidente: o que a conta do pedido
// olha, quem manda e até quanto, quando a tela de Preços pede atenção, o que se cobra na entrada da mercadoria e por onde a mensagem sai.
// Nenhum destes ajustes manda nada a fornecedor nenhum. Só o que mudou vai à porta (V16), e mudar o teto pede o PIN de aprovação.

const ID = 'compras-ajustes';
const cadeado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;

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
        desenhar: cadeado('Nunca fecha sozinho'),
      },
    ],
  },
  {
    titulo: 'Quem manda e quanto',
    itens: [
      {
        id: 'tetoDiaCentavos',
        rotulo: 'Teto de pedidos por dia, em cada loja',
        ajuda: 'Dentro dele, basta "enviar" e o número. Acima, pede também o PIN. Mudar o teto pede o PIN.',
        tipo: 'selecao',
        opcoes: OPCOES_DO_TETO,
      },
      { id: 'gerenteManda', rotulo: 'O gerente manda o da loja dele', ajuda: 'Só dentro do teto. Acima, o pedido espera por você.', tipo: 'chave' },
      { id: 'novo', rotulo: 'Fornecedor novo ou contato que mudou', ajuda: 'Vale para pedido, cotação e recado. A cobrança pede o PIN sempre.', tipo: 'livre', desenhar: cadeado('Sempre com o PIN') },
    ],
  },
  {
    titulo: 'Os preços',
    nota: 'O aviso aparece em Estoque › Preços, para quem vê valores.',
    itens: [
      { id: 'avisarAcimaPontos', rotulo: 'Avisar quando subir acima do mercado', ajuda: 'Em pontos: a alta da sua nota menos a do mercado.', tipo: 'selecao', opcoes: OPCOES_DOS_PONTOS },
      { id: 'altasSeguidas', rotulo: 'Avisar altas pequenas seguidas', ajuda: 'Nenhuma assusta sozinha, e juntas pesam.', tipo: 'selecao', opcoes: OPCOES_DAS_ALTAS },
      { id: 'cotarCom', rotulo: 'Cotar com', ajuda: 'Os já cadastrados para aquele insumo vêm primeiro.', tipo: 'selecao', opcoes: OPCOES_DE_COTAR },
    ],
  },
  {
    titulo: 'A entrada da mercadoria',
    itens: [
      { id: 'cobrarDeCentavos', rotulo: 'Cobrar diferença a partir de', ajuda: 'Abaixo disso, ela fica anotada e entra na próxima cobrança.', tipo: 'selecao', opcoes: OPCOES_DE_COBRAR },
      { id: 'pedirLicenca', rotulo: 'Pedir a licença ao fornecedor de alimento', ajuda: 'Ele pede uma vez, guarda e lembra 30 dias antes de vencer. Não trava a compra.', tipo: 'chave' },
      {
        id: 'destilado',
        rotulo: 'Destilado sem a chave da nota',
        ajuda: 'Com a nota, pede ainda a foto do lacre e do lote. Vale para o produto marcado em Estoque › Produtos. No servidor da loja, vale depois da atualização.',
        tipo: 'livre',
        palavras: 'bebida',
        desenhar: cadeado('Não entra no estoque'),
      },
    ],
  },
  {
    titulo: 'As mensagens',
    itens: [
      {
        id: 'mandarPor',
        rotulo: 'Mandar por',
        ajuda: 'O e-mail é grátis. Pelo WhatsApp da loja, a Meta cobra R$ 0,035 por aviso, e o vendedor precisa ter aceitado.',
        tipo: 'selecao',
        opcoes: OPCOES_DO_CANAL,
      },
      { id: 'responderEm', rotulo: 'Avisar se o fornecedor não responder em', ajuda: 'Quem liga é a pessoa. Ele não cobra resposta sozinho.', tipo: 'selecao', opcoes: OPCOES_DO_PRAZO },
      {
        id: 'modelo',
        rotulo: 'Modelo do WhatsApp',
        ajuda: 'A Meta aprova uma vez o texto que acompanha o pedido.',
        tipo: 'livre',
        palavras: 'Meta aprovar',
        desenhar: () => <ModeloDaMeta qual="pedido" />,
      },
      {
        id: 'modeloDaCobranca',
        rotulo: 'Modelo do WhatsApp para a cobrança',
        ajuda: 'O texto é outro, e a foto da conferência vai junto. A Meta aprova uma vez.',
        tipo: 'livre',
        palavras: 'Meta aprovar diferença',
        desenhar: () => <ModeloDaMeta qual="cobranca" />,
      },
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
  if (!presidente) return <EmptyState icon={ICONE} title="Estes ajustes são do presidente" description="Você vê os pedidos e as diferenças da sua loja em Estoque." />;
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
  const [comOPin, setComOPin] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(GRUPOS, valores, salvos);
  // A barra sai com o botão tocado, e o foco vai ao título; quem já está em outro ajuste continua nele.
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);
  const corpo = corpoDosAjustes(valores, mudaram);

  const gravar = async (pin?: string) => {
    const enviados = valores;
    const novos = await apiCompras.salvarAjustes(corpo, pin);
    aoSalvo(novos);
    // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
    setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos.valores)));
    setComOPin(false);
    toast.success('Ajustes salvos.');
    irParaOTitulo();
  };
  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    if (mudouOTeto(corpo)) return setComOPin(true);
    setSalvando(true);
    try {
      await gravar();
    } catch (e) {
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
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
      {comOPin && corpo.tetoDiaCentavos !== undefined && (
        <DialogoDoTeto de={dados.valores.tetoDiaCentavos} para={corpo.tetoDiaCentavos} outras={mudaram.length - 1} aoSalvar={gravar} aoFechar={() => setComOPin(false)} />
      )}
    </>
  );
}

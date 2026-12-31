'use client';

import { useEffect, useMemo, useState } from 'react';
import { LimiteDaDesculpa } from '@/components/atendimento/problemas/limite-da-desculpa';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { api, getCategoria, handleApiError } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { ajustesNaTela, AVISAR_ATE, corpoDosAjustes, QUEM_MANDA, TONS, type AjustesDasAvaliacoes as Lidos, type ValoresDosAjustes } from '@/lib/avaliacoes-ajustes';
import { emReais } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// OS AJUSTES DE "AVALIAÇÕES E CLIENTES" (protótipo `mockups/regem-avaliacoes-e-clientes.html`, "Ajustes"), só do presidente: em Mister › Avisos e
// relatórios. Publicar a resposta e o convite do Google não se ajustam. O limite da desculpa muda na janela dele, com o PIN.

const ID = 'avaliacoes-ajustes';
const NAO_LI = 'Não consegui ler os ajustes das avaliações agora.';
const fixo = (texto: string) => () => <span className="block break-words text-sm font-semibold">{texto}</span>;

function gruposDe({ valores, googleNoAr, limite, varias }: Lidos, aoMudarOLimite: () => void): GrupoDeAjustes[] {
  const v = limite.valores;
  const ate = (centavos: number | undefined) => fixo(centavos === undefined ? 'Ainda não definido' : `Até ${emReais(centavos)}`);
  return [
    {
      titulo: 'Avaliações',
      itens: [
        {
          id: 'lerIfood', rotulo: 'Ler as do iFood', ajuda: 'A cada 30 minutos.', tipo: 'chave',
          travado: valores.lerIfood === null ? 'O iFood não está ligado nesta empresa. Ligue em Delivery › Configurações › Integrações.' : undefined,
        },
        {
          id: 'lerGoogle', rotulo: 'Ler as do Google', tipo: 'chave', palavras: 'perfil',
          ajuda: googleNoAr ? 'Pede a sua autorização no Google. Desligado, nada novo chega de lá.' : 'Começa quando o Google liberar a leitura para o Regem, com a sua autorização.',
        },
        { id: 'avisarAte', rotulo: 'Avisar na hora', ajuda: 'Pelo Mister, quando a avaliação chega.', tipo: 'selecao', opcoes: AVISAR_ATE },
        { id: 'tom', rotulo: 'O tom da resposta', ajuda: 'Vale para as próximas que o Regem escrever.', tipo: 'selecao', opcoes: TONS },
        { id: 'publicar', rotulo: 'Publicar a resposta', tipo: 'livre', palavras: 'PIN', desenhar: fixo('🔒 Com o PIN') },
        { id: 'convite', rotulo: 'O convite do Google', tipo: 'livre', palavras: 'nota 5', desenhar: fixo('🔒 Para quem deu nota 5') },
      ],
    },
    {
      titulo: 'O limite da desculpa',
      nota: 'Conta o preço do cardápio. Passou do limite, sai só a desculpa.',
      itens: [
        { id: 'limiteCaso', rotulo: 'Por problema', tipo: 'livre', desenhar: ate(v?.caso) },
        { id: 'limiteCliente', rotulo: 'Por cliente', tipo: 'livre', desenhar: fixo(v ? `1 a cada ${v.diasPorCliente} dias` : 'Ainda não definido') },
        { id: 'limiteDia', rotulo: varias ? 'Por dia, em cada loja' : 'Por dia', tipo: 'livre', desenhar: ate(v?.dia) },
        { id: 'limiteMes', rotulo: varias ? 'Por mês, em todas as lojas' : 'Por mês', tipo: 'livre', desenhar: ate(v?.mes) },
      ],
      depois: (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={aoMudarOLimite}>
          {v ? 'Mudar o limite' : 'Definir o limite'}
        </Button>
      ),
    },
    {
      titulo: 'Quem manda a desculpa',
      itens: [
        { id: 'quemManda', rotulo: 'Com um toque', ajuda: 'Com um brinde junto, o PIN de quem manda.', tipo: 'selecao', palavras: 'gerente presidente', opcoes: QUEM_MANDA },
        { id: 'soConversaAberta', rotulo: 'Mandar só com a conversa aberta', ajuda: 'Depois de 24 horas, a mensagem é paga, e eu pergunto antes.', tipo: 'chave', palavras: 'WhatsApp' },
        { id: 'resumoSemanal', rotulo: 'Resumo de quem deu cada desculpa', ajuda: 'Toda segunda, para você.', tipo: 'chave', palavras: 'semana' },
      ],
    },
  ];
}

export function AjustesDasAvaliacoes() {
  const { l, carregar, trocar } = useLeitura(apiProblemas.ajustes, 0, NAO_LI);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes das avaliações
        </p>
        <SkeletonList rows={3} />
      </div>
    );
  // Fora do formato vale como falha: esta peça mora numa tela que é de todos, e não pode levá-la junto.
  if (l.tipo === 'erro' || !l.v?.valores || !l.v.limite)
    return (
      <Card className="p-4">
        <Falhou msg={l.tipo === 'erro' ? l.msg : NAO_LI} tentar={carregar} />
      </Card>
    );
  return (
    <Formulario
      dados={l.v}
      aoReler={carregar}
      aoSalvar={async (corpo) => {
        const novos = await apiProblemas.salvarAjustes(corpo);
        trocar(novos);
        return novos;
      }}
    />
  );
}

function Formulario({ dados, aoSalvar, aoReler }: { dados: Lidos; aoSalvar: (corpo: Partial<ValoresDosAjustes>) => Promise<Lidos>; aoReler: () => void }) {
  const [noLimite, setNoLimite] = useState(false);
  const grupos = useMemo(() => gruposDe(dados, () => setNoLimite(true)), [dados]);
  const salvos: Valores = ajustesNaTela(dados.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(grupos, valores, salvos);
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
    <>
      <Ajustes
        id={ID}
        titulo="Avaliações e clientes"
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
      {noLimite && (
        <LimiteDaDesculpa
          l={dados.limite}
          varias={dados.varias}
          voltarPara={`${ID}-titulo`}
          aoFechar={() => setNoLimite(false)}
          aoGravar={() => {
            setNoLimite(false);
            aoReler();
          }}
          aoReler={aoReler}
        />
      )}
    </>
  );
}

/** Em Mister › Avisos e relatórios, abaixo dos avisos. Com a peça desligada, sem resposta ou para quem não é o presidente, a tela de lá é a de sempre. */
export function AjustesDasAvaliacoesNoMister() {
  const [ligada, setLigada] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || getCategoria() !== 'presidente') return;
    let viva = true;
    void api
      .modulosMeus()
      .then((m: { avaliacoes_com_resposta?: boolean } | null) => viva && setLigada(m?.avaliacoes_com_resposta === true))
      .catch(() => undefined);
    return () => {
      viva = false;
    };
  }, []);
  return ligada ? <AjustesDasAvaliacoes /> : null;
}

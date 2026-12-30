'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Carregando } from '@/components/manutencao/pecas';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { ajustesNaTela, corpoDosAjustes, type AjustesDoSalao } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// OS AJUSTES DO SALÃO, de cada loja, pelo botão "Ajustes" da tela: o presidente muda, e o gerente vê. Só o que mudou vai à porta (V16). Mexer na
// conta do cliente não é um ajuste: não existe.

const ID = 'salao-ajustes';
const NAO_LEU = 'Não consegui ler os ajustes agora.';

function gruposDe(a: Pick<AjustesDoSalao, 'temVaranda' | 'lojaSemAviso'>, aoContar: (() => void) | null): GrupoDeAjustes[] {
  return [
    {
      titulo: 'As placas',
      itens: [
        {
          id: 'fotoMeses', rotulo: 'Pedir foto nova', ajuda: 'Depois de pintura ou reforma, ele pede antes.', tipo: 'selecao',
          opcoes: [{ v: '3', rotulo: 'A cada 3 meses' }, { v: '6', rotulo: 'A cada 6 meses' }],
        },
        { id: 'avisarPreco', rotulo: 'Avisar quando o preço mudar', ajuda: 'A lista da porta e o cardápio em braile ficam velhos.', tipo: 'chave' },
        ...(aoContar
          ? [{
              id: 'oQueFaz', rotulo: 'O que a loja faz', ajuda: 'É por aqui que eu sei quais placas valem para ela.', tipo: 'livre' as const, palavras: 'bebida música varanda lotação reforma',
              desenhar: () => (
                <Button type="button" size="sm" variant="outline" onClick={aoContar}>
                  Mudar
                </Button>
              ),
            }]
          : []),
      ],
    },
    {
      titulo: 'A conta do cliente',
      nota: a.lojaSemAviso ? `Na loja com servidor, o aviso aparece depois da versão ${a.lojaSemAviso} do Regem nele.` : undefined,
      itens: [
        { id: 'avisarNaComanda', rotulo: 'Avisar na hora, na comanda', ajuda: 'Quem lança vê o aviso. A venda não trava.', tipo: 'chave' },
        { id: 'mexer', rotulo: 'Mexer na conta do cliente', tipo: 'livre', desenhar: () => <span className="block text-sm font-semibold">🔒 Nunca</span> },
      ],
    },
    {
      titulo: 'A noite de show',
      itens: [
        {
          id: 'listaDaNoite', rotulo: 'Mostrar o que falta para o show', ajuda: 'No alto da tela do Salão.', tipo: 'selecao',
          opcoes: [{ v: 'vespera', rotulo: 'Na véspera' }, { v: 'dois_dias', rotulo: '2 dias antes' }],
        },
        {
          id: 'baixarSom', rotulo: 'Baixar o som', ajuda: 'O combinado da loja. A regra do barulho muda de rua para rua.', tipo: 'selecao',
          opcoes: ['21:00', '22:00', '23:00'].map((h) => ({ v: h, rotulo: `Às ${h}` })),
        },
        ...(a.temVaranda
          ? [{
              id: 'recolherVaranda', rotulo: 'Recolher a varanda', ajuda: 'Na capital paulista, até a 1h.', tipo: 'selecao' as const,
              opcoes: ['00:30', '00:45'].map((h) => ({ v: h, rotulo: `Às ${h}` })),
            }]
          : []),
      ],
    },
  ];
}

type DaTela = { aoSalvo: () => void; aoPender: (quantos: number) => void; aoContar: ((lojaId: string) => void) | null };

function AjustesDoSalaoDe({ lojaId, aoEscolher, ...resto }: DaTela & { lojaId: string; aoEscolher: (id: string) => void }) {
  const { l, carregar, trocar } = useLeitura(() => apiSalao.ajustes(lojaId), 0, NAO_LEU);
  if (l.tipo === 'lendo') return <Carregando texto="Lendo os ajustes" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return <Formulario dados={l.v} aoTrocar={trocar} aoEscolher={aoEscolher} {...resto} />;
}

function Formulario({ dados, aoTrocar, aoEscolher, aoSalvo, aoPender, aoContar }: DaTela & { dados: AjustesDoSalao; aoTrocar: (a: AjustesDoSalao) => void; aoEscolher: (id: string) => void }) {
  const loja = dados.loja.id;
  const grupos = useMemo(
    () => gruposDe({ temVaranda: dados.temVaranda, lojaSemAviso: dados.lojaSemAviso }, aoContar ? () => aoContar(loja) : null),
    [dados.temVaranda, dados.lojaSemAviso, aoContar, loja],
  );
  const salvos: Valores = ajustesNaTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = dados.podeMudar ? alterados(grupos, valores, salvos) : [];
  const pender = useRef(aoPender);
  pender.current = aoPender;
  // Antes de a tela ser pintada: quem fecha logo depois de mudar também é perguntado.
  useLayoutEffect(() => pender.current(mudaram.length), [mudaram.length]);
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    try {
      const enviados = valores;
      const novos = await apiSalao.mudarAjustes({ lojaId: loja, versao: dados.versao, ...corpoDosAjustes(valores, mudaram) });
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos)));
      aoTrocar(novos);
      toast.success('Ajustes salvos.');
      irParaOTitulo();
      aoSalvo();
    } catch (e) {
      const deAgora = e instanceof ApiError && e.code === 'MUDOU' ? (e.details as { ajustes?: AjustesDoSalao } | undefined)?.ajustes : undefined;
      // Outro presidente salvou antes: o que ele mudou entra na tela, e o que esta pessoa mudou continua por salvar.
      if (deAgora) {
        setValores((agora) => ({ ...ajustesNaTela(deAgora), ...Object.fromEntries(mudaram.map((chave) => [chave, agora[chave]])) }));
        aoTrocar(deAgora);
      }
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-4">
      {dados.lojas.length > 1 && <FiltroSelect id="salao-ajustes-loja" rotulo="Loja" opcoes={dados.lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={loja} aoMudar={aoEscolher} />}
      {!dados.podeMudar && <p className={`break-words text-sm ${texto2}`}>Estes ajustes são do presidente. Você cuida das placas, das noites e das cobranças da sua loja.</p>}
      <Ajustes
        id={ID}
        titulo={dados.lojas.length > 1 ? dados.loja.nome : 'Salão'}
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
        somenteLer={!dados.podeMudar}
      />
    </div>
  );
}

/** Fechar, trocar de loja ou abrir "O que a loja faz" com algo por salvar pergunta antes. */
export function GavetaDosAjustes({
  lojaInicial,
  aoSalvo,
  aoContar,
  aoFechar,
  voltarPara,
}: {
  /** A loja em que a gaveta abre: uma das que a pessoa vê. */
  lojaInicial: string;
  aoSalvo: () => void;
  /** Nulo para quem só vê. */
  aoContar: ((lojaId: string) => void) | null;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const [loja, setLoja] = useState(lojaInicial);
  const [pendentes, setPendentes] = useState(0);
  const [depois, setDepois] = useState<(() => void) | null>(null);
  const sair = (fazer: () => void) => (pendentes ? setDepois(() => fazer) : fazer());
  return (
    <>
      <Gaveta titulo="Ajustes" aoFechar={() => sair(aoFechar)} voltarPara={voltarPara} media>
        <AjustesDoSalaoDe
          key={loja}
          lojaId={loja}
          aoSalvo={aoSalvo}
          aoPender={setPendentes}
          aoEscolher={(id) => sair(() => setLoja(id))}
          aoContar={aoContar && ((id) => sair(() => aoContar(id)))}
        />
      </Gaveta>
      {depois && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setDepois(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setDepois(null)}>
                Continuar editando
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setDepois(null);
                  setPendentes(0);
                  depois();
                }}
              >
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

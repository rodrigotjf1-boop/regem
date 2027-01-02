'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiLixo } from '@/lib/api-o-lixo';
import { apiPreparo } from '@/lib/api-quanto-preparar';
import { ajustesDoLixoNaTela, corpoDosAjustesDoLixo, ESCOLHAS_DE_DIAS, type AjustesDoLixo } from '@/lib/o-lixo';
import {
  ajustesNaTela, corpoDosAjustes, emQueUnidade, FOLGA_DE_CADA, FOLGAS_EM_TUDO, HORAS_DA_LISTA, MINIMO, noCampo, O_QUE_RECEBE, PRESIDENTE_RECEBE, quantidadeEscrita, type AjustesLidos,
} from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { fixo } from '@/components/vencimentos/vista-dos-ajustes';
import { CampoQueSalva, Dica } from './pecas';

// OS AJUSTES DO QUANTO PREPARAR (só do presidente; o gerente lê que são dele): o que entra na conta e o que ninguém muda. Só o que mudou vai à
// porta (V16). O tamanho do pacote de cada insumo congelado se salva sozinho: é ele que põe o insumo em "Tirar do freezer". "Quem recebe" é a
// mesma escolha de Mister › Avisos e relatórios, dita do jeito desta tela. O grupo "O lixo" é de outra porta (`/lixo/ajustes`): se ela falhar, o
// resto continua.

const ID = 'preparo-ajustes';

const gruposDe = (congelados: AjustesLidos['congelados'], comLixo: boolean, aoGravar: () => void): GrupoDeAjustes[] => [
  {
    titulo: 'A lista',
    itens: [
      { id: 'prontaAs', rotulo: 'Pronta às', ajuda: 'Nesta hora a previsão do dia fica gravada, mesmo que ninguém tenha aberto a lista.', tipo: 'selecao', opcoes: HORAS_DA_LISTA.map((h) => ({ v: h, rotulo: h })) },
      { id: 'chuvaEDatas', rotulo: 'Contar com a chuva e as datas', ajuda: `Só o que a loja já viveu ${MINIMO} vezes ou mais.`, tipo: 'chave' },
      {
        id: 'folga', rotulo: 'Folga', ajuda: 'O que dura pouco e custa caro leva menos.', tipo: 'selecao',
        opcoes: [{ v: FOLGA_DE_CADA, rotulo: 'De cada item' }, ...FOLGAS_EM_TUDO.map((n) => ({ v: String(n), rotulo: `${n}% em tudo` }))],
      },
      { id: 'freezer', rotulo: 'Mostrar o que tirar do freezer', ajuda: 'O que o preparo de amanhã usa, em pacotes fechados.', tipo: 'chave' },
    ],
    depois: <OsPacotes congelados={congelados} aoGravar={aoGravar} />,
  },
  ...(comLixo ? [O_LIXO] : []),
  {
    titulo: 'Quem recebe',
    nota: 'Pelo WhatsApp, na conversa com o Mister. Aviso por aviso, você escolhe em Mister › Avisos e relatórios.',
    itens: [
      { id: 'gerenteRecebe', rotulo: 'O gerente de cada loja', ajuda: 'A lista, o aviso de que um item vai acabar, o lote que vence logo e a pergunta do fechamento.', palavras: 'whatsapp mister aviso', tipo: 'chave' },
      { id: 'presidenteRecebe', rotulo: 'Você', palavras: 'presidente whatsapp mister resumo', tipo: 'selecao', opcoes: PRESIDENTE_RECEBE.map((v) => ({ v, rotulo: O_QUE_RECEBE[v] })) },
    ],
  },
  {
    titulo: 'O que não muda',
    itens: [
      fixo('abrir', 'Abrir a ordem', 'Sempre uma pessoa'),
      fixo('venceu', 'O que venceu', 'Vai para o lixo'),
      fixo('minimo', `Menos de ${MINIMO} dias parecidos`, 'Ele diz "ainda não dá"'),
      fixo('quem', 'Quem errou', 'Ele não aponta'),
    ],
  },
];

const O_LIXO: GrupoDeAjustes = {
  titulo: 'O lixo',
  nota: 'A pergunta, as doações e o que está para vencer ficam em Estoque › Desperdício.',
  itens: [
    { id: 'lixoPerguntar', rotulo: 'Perguntar no fechamento o que sobrou', ajuda: 'Com o palpite preenchido, item por item. Aparece perto da hora em que a loja costuma fechar.', palavras: 'sobra lixo desperdício fim do dia', tipo: 'chave' },
    {
      id: 'lixoDiasAntes', rotulo: 'Avisar o que vence antes de ser usado', ajuda: 'Só o lote que, pelo ritmo, não deve acabar até a data.', palavras: 'validade lote vencer', tipo: 'selecao',
      opcoes: ESCOLHAS_DE_DIAS.map((n) => ({ v: String(n), rotulo: n === 1 ? '1 dia antes' : `${n} dias antes` })),
    },
    { id: 'lixoDoar', rotulo: 'Oferecer a doação', ajuda: 'Só para banco de alimentos ou entidade, e só o que está na validade.', palavras: 'doar doação', tipo: 'chave' },
    { id: 'lixoNaLoja', rotulo: 'Também no computador do Regem na loja', ajuda: 'A pergunta e a doação aparecem também para quem usa o Regem pela rede da loja, mesmo sem internet.', palavras: 'local offline rede', tipo: 'chave' },
  ],
};

/** O insumo que a loja compra congelado: com o tamanho do pacote, ele aparece na lista de tirar do freezer; vazio, não. */
function OsPacotes({ congelados, aoGravar }: { congelados: AjustesLidos['congelados']; aoGravar: () => void }) {
  const lojas = congelados.filter((l) => l.insumos.length);
  if (!lojas.length) return <Dica>Nenhuma ficha dos itens de preparo usa insumo do estoque ainda.</Dica>;
  return (
    <div className="space-y-4">
      <p className="break-words text-sm">
        <b className="block">O tamanho do pacote congelado</b>
        Escreva só no que a loja compra congelado. Vazio, o insumo não aparece em "Tirar do freezer".
      </p>
      {lojas.map((l) => (
        <section key={l.id} aria-label={l.nome} className="space-y-3">
          {congelados.length > 1 && <h4 className="break-words text-sm font-bold">{l.nome}</h4>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {l.insumos.map((i) => (
              <CampoQueSalva
                key={i.item}
                rotulo={congelados.length > 1 ? `${i.nome}, ${l.nome}` : i.nome}
                tipo="numero"
                sufixo={emQueUnidade(i.unidade)}
                gravado={noCampo(i.pacote)}
                ler={(t) => quantidadeEscrita(t, i.unidade)}
                aoSalvar={async (t) => {
                  const lido = t ? quantidadeEscrita(t, i.unidade) : null;
                  await apiPreparo.mudarItem({ loja: l.id, item: i.item, pacote: lido && 'valor' in lido ? lido.valor : null });
                  toast.success(t ? 'Pacote guardado.' : 'Fora da lista do freezer.');
                  aoGravar();
                }}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function AjustesDoPreparo({ aoPender }: { aoPender: (quantos: number) => void }) {
  const [vez, setVez] = useState(0);
  const { l, carregar, trocar } = useLeitura(apiPreparo.ajustes, vez, 'Não consegui ler os ajustes agora.');
  const lixo = useLeitura(apiLixo.ajustes, 0, 'Não consegui ler os ajustes do lixo agora.');
  if (l.tipo === 'lendo' || lixo.l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  if (!l.v.podeMudar)
    return (
      <Card className="p-8 text-center text-sm">
        <b className="block">Estes ajustes são do presidente</b>
        Você usa a lista, muda as quantidades, conta o que houve em cada dia e anota o que sobrou.
      </Card>
    );
  const { v } = l;
  const doLixo = lixo.l.tipo === 'ok' ? lixo.l.v : null;
  return (
    <div className="space-y-4">
      {lixo.l.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={lixo.l.msg} tentar={lixo.carregar} />
        </Card>
      )}
      <Formulario
        dados={v}
        lixo={doLixo?.valores ?? null}
        aoPender={aoPender}
        aoGravarPacote={() => setVez((x) => x + 1)}
        // Duas portas, uma de cada vez: se a segunda falhar, a primeira já está gravada, e só a outra fica por salvar.
        aoSalvar={async (valores, mudaram) => {
          const doPreparo = corpoDosAjustes(valores, mudaram);
          const novos = Object.keys(doPreparo).length ? (await apiPreparo.salvarAjustes(doPreparo)).valores : v.valores;
          if (novos !== v.valores) trocar({ ...v, valores: novos });
          const oLixo = corpoDosAjustesDoLixo(valores, mudaram);
          const novosDoLixo = doLixo && Object.keys(oLixo).length ? (await apiLixo.salvarAjustes(oLixo)).valores : doLixo?.valores;
          if (doLixo && novosDoLixo && novosDoLixo !== doLixo.valores) lixo.trocar({ ...doLixo, valores: novosDoLixo });
          return naTela(novos, novosDoLixo ?? null);
        }}
      />
    </div>
  );
}
const naTela = (doPreparo: AjustesLidos['valores'], doLixo: AjustesDoLixo | null): Valores => ({ ...ajustesNaTela(doPreparo), ...(doLixo ? ajustesDoLixoNaTela(doLixo) : {}) });

function Formulario({ dados, lixo, aoPender, aoGravarPacote, aoSalvar }: {
  dados: AjustesLidos;
  /** Nulo: a porta do lixo não respondeu, e o grupo não aparece. */
  lixo: AjustesDoLixo | null;
  aoPender: (quantos: number) => void;
  aoGravarPacote: () => void;
  aoSalvar: (valores: Valores, mudaram: readonly string[]) => Promise<Valores>;
}) {
  const gravarPacote = useRef(aoGravarPacote);
  gravarPacote.current = aoGravarPacote;
  const comLixo = lixo !== null;
  const grupos = useMemo(() => gruposDe(dados.congelados, comLixo, () => gravarPacote.current()), [dados.congelados, comLixo]);
  const salvos = naTela(dados.valores, lixo);
  const [escolhidos, setValores] = useState<Valores>(salvos);
  // O grupo do lixo que chega depois, num "Tentar de novo", entra com o que está gravado.
  const valores: Valores = { ...salvos, ...escolhidos };
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(grupos, valores, salvos);
  const pender = useRef(aoPender);
  pender.current = aoPender;
  // Antes de a tela ser pintada: quem troca de parte logo depois de mudar também é perguntado. Ao sair, nada fica por salvar.
  useLayoutEffect(() => pender.current(mudaram.length), [mudaram.length]);
  useLayoutEffect(() => () => pender.current(0), []);
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    try {
      const enviados = valores;
      const novos = await aoSalvar(valores, mudaram);
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, { ...salvos, ...agora }, novos));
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
      titulo="Ajustes"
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

/** Trocar de parte com ajuste por salvar pergunta antes. */
export function SairSemSalvar({ aoFicar, aoSair }: { aoFicar: () => void; aoSair: () => void }) {
  return (
    <Dialogo
      alerta
      titulo="Sair sem salvar?"
      aoFechar={aoFicar}
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial onClick={aoFicar}>
            Continuar editando
          </Button>
          <Button type="button" variant="destructive" onClick={aoSair}>
            Sair sem salvar
          </Button>
        </>
      }
    >
      <p className="text-sm">O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.</p>
    </Dialogo>
  );
}

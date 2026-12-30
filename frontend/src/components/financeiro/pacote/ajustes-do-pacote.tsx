'use client';

import { useEffect, useState } from 'react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import {
  COBRANCAS,
  corpoDosAjustes,
  DIAS_DE_MONTAR,
  PESSOAS_NO_MAXIMO,
  quandoFoi,
  REGIMES,
  VALIDADES,
  valoresDosAjustes,
  type AjustesGravados,
  type AjustesNaTela,
  type PessoaNaTela,
  type ValoresDosAjustes,
} from '@/lib/pacote-contador';
import { Quadro } from '@/components/conciliacao/quadro';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valor } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, useLeitura } from '../contas/leitura';
import { useEnvio } from './envio';
import { DO_CONTATO, GavetaDaPessoa, GavetaDoContatoNovo } from './pessoas';

// OS AJUSTES DO PACOTE, só do presidente, no modelo de Configurações: quem recebe (o contato muda com o PIN, numa gaveta), quando o mês se monta e se cobra, o que vai dentro
// dele, como o link abre e se as guias voltam por ele (PC-11). O que nunca vai aparece com cadeado.

const ID = 'pacote-ajustes';
const Cadeado = ({ children }: { children: React.ReactNode }) => <Selo quebrar>🔒 {children}</Selo>;

const doQue = (it: Ajuste, v: Valor | undefined): string => (it.tipo === 'chave' ? (v ? 'ligado' : 'desligado') : (it.opcoes?.find((o) => o.v === String(v))?.rotulo ?? String(v ?? '')));

function Salvar({ a, valores, mudaram, aoFechar, aoSalvar, aoTrocar }: {
  a: AjustesGravados;
  valores: ValoresDosAjustes;
  mudaram: readonly Ajuste[];
  aoFechar: () => void;
  aoSalvar: (a: AjustesGravados) => void;
  /** Outra pessoa salvou no meio: o "antes" de cada linha passa a ser o de agora. */
  aoTrocar: (a: AjustesGravados) => void;
}) {
  const antes = valoresDosAjustes(a);
  const e = useEnvio<{ frase: string; agora: AjustesGravados }>({
    aoFeito: (r) => aoSalvar(r.agora),
    aoReler: aoFechar,
    aoMudou: (agora) => {
      const dela = agora as AjustesGravados | undefined;
      if (typeof dela?.versao !== 'number') return false;
      aoTrocar(dela);
      return true;
    },
  });
  const enviar = () => {
    const mexidos = Object.fromEntries(mudaram.map((it) => [it.id, valores[it.id as keyof ValoresDosAjustes]])) as Partial<ValoresDosAjustes>;
    void e.mandar(() => apiPacote.mudarAjustes(corpoDosAjustes(a.versao, mexidos)).then((agora) => ({ frase: 'Ajustes salvos.', agora })));
  };
  return (
    <Quadro
      titulo={mudaram.length === 1 ? 'Salvar 1 alteração?' : `Salvar ${mudaram.length} alterações?`}
      botao="Salvar"
      pronto={mudaram.length > 0}
      envio={e}
      voltarPara={`${ID}-titulo`}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <ul className="list-disc space-y-1 pl-5">
        {mudaram.map((it) => {
          const campo = it.id as keyof ValoresDosAjustes;
          return (
            <li key={it.id} className="break-words">
              <b className="font-semibold">{it.rotulo}</b>: {doQue(it, antes[campo])} → {doQue(it, valores[campo])}
            </li>
          );
        })}
      </ul>
    </Quadro>
  );
}

function UmaPessoa({ pessoa, aoMudar }: { pessoa: PessoaNaTela; aoMudar: () => void }) {
  const { tom, texto } = DO_CONTATO[pessoa.situacao];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
      <Selo tom={tom} quebrar>
        {pessoa.situacao === 'conferido' && pessoa.conferidoEm ? `Conferido em ${quandoFoi(pessoa.conferidoEm, hojeNaLoja()).split(', às ')[0]}` : texto}
      </Selo>
      <Button type="button" size="sm" variant="outline" aria-label={`Mudar ${pessoa.nome}`} onClick={aoMudar}>
        Mudar
      </Button>
    </div>
  );
}

type Aberta = { qual: 'pessoa'; pessoa: PessoaNaTela } | { qual: 'nova' };

export function AjustesDoPacote({ aoPendentes }: { /** Quantas alterações ainda não foram salvas: a seção pergunta antes de trocar de parte. */ aoPendentes: (n: number) => void }) {
  const { l, carregar, trocar } = useLeitura<AjustesNaTela>(apiPacote.ajustes, 0, 'Não consegui ler os ajustes agora.');
  /** Só o que a pessoa mudou e não salvou, por cima do que está gravado. */
  const [mexidos, setMexidos] = useState<Partial<ValoresDosAjustes>>({});
  const [salvando, setSalvando] = useState(false);
  const [aberta, setAberta] = useState<Aberta | null>(null);
  const v = l.tipo === 'ok' ? l.v : null;
  const salvos = v ? valoresDosAjustes(v.ajustes) : null;
  const pendentes = salvos ? (Object.keys(mexidos) as (keyof ValoresDosAjustes)[]).filter((k) => mexidos[k] !== salvos[k]).length : 0;
  useEffect(() => {
    aoPendentes(pendentes);
    return () => aoPendentes(0);
  }, [aoPendentes, pendentes]);

  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes…
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  if (!v || !salvos) return <Falhou msg={l.tipo === 'erro' ? l.msg : ''} tentar={carregar} />;

  const valores = { ...salvos, ...mexidos };
  const ler = () => {
    setAberta(null);
    carregar();
  };
  const cabeMais = v.pessoas.length < PESSOAS_NO_MAXIMO;
  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'Quem recebe',
      itens: [
        ...v.pessoas.map(
          (p): Ajuste => ({
            id: `pessoa-${p.id}`,
            rotulo: p.nome,
            ajuda: `${p.recebe}. WhatsApp de final ${p.finalDoWhatsapp}, e-mail ${p.email}.`,
            tipo: 'livre',
            palavras: 'contador contabilidade contato e-mail whatsapp',
            desenhar: () => <UmaPessoa pessoa={p} aoMudar={() => setAberta({ qual: 'pessoa', pessoa: p })} />,
          }),
        ),
        {
          id: 'contato-novo',
          rotulo: 'Mandar para um contato novo',
          ajuda: cabeMais ? 'Vale depois que a pessoa digita os dois códigos.' : `O pacote vai para até ${PESSOAS_NO_MAXIMO} pessoas. Tire uma da lista antes.`,
          tipo: 'livre',
          palavras: 'contador contabilidade incluir pessoa pin',
          desenhar: () => (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
              <Cadeado>Sempre com o PIN</Cadeado>
              <Button type="button" size="sm" variant="outline" disabled={!cabeMais} onClick={() => setAberta({ qual: 'nova' })}>
                Escolher a pessoa
              </Button>
            </div>
          ),
        },
      ],
    },
    {
      titulo: 'Quando',
      itens: [
        { id: 'diaDeMontar', rotulo: 'Montar o pacote', ajuda: 'O mês anterior, às 7:00.', tipo: 'selecao', opcoes: DIAS_DE_MONTAR },
        { id: 'cobranca', rotulo: 'Cobrar o recibo', ajuda: 'Por e-mail, na mesma aprovação do mês. Depois, quem liga é você.', tipo: 'selecao', opcoes: COBRANCAS },
        { id: 'pedirGerencia', rotulo: 'Pedir à gerência o que falta da loja', ajuda: 'A batida sem saída, a volta de um afastamento, a contagem.', tipo: 'chave' },
      ],
    },
    {
      titulo: 'O que vai',
      itens: [
        { id: 'compra', rotulo: 'Notas de compra', ajuda: 'Os arquivos que o Regem buscou na SEFAZ.', tipo: 'chave' },
        { id: 'bebida', rotulo: 'Bebida de revenda', ajuda: 'A lista com o código fiscal e o valor vendido.', tipo: 'chave' },
        { id: 'extrato', rotulo: 'Extrato do banco', ajuda: 'Só o das contas da loja. O que está marcado como "não é da loja" não vai.', tipo: 'chave' },
        { id: 'ponto', rotulo: 'O ponto vai dentro do pacote', ajuda: 'Desligado, o ponto segue sozinho pelo WhatsApp, como hoje.', tipo: 'chave' },
        {
          id: 'regime',
          rotulo: 'Regime do Simples em 2026',
          ajuda: 'Só no regime de caixa a lista do vendido e não recebido entra na conta de dezembro. Pergunte à contabilidade.',
          tipo: 'selecao',
          opcoes: REGIMES,
          palavras: 'caixa competência a receber',
        },
        { id: 'nunca-saude', rotulo: 'Motivo de afastamento, exame e atestado', ajuda: 'Vão só as datas.', tipo: 'livre', desenhar: () => <Cadeado>Nunca vai</Cadeado> },
        { id: 'nunca-senha', rotulo: 'Senha, certificado e código do banco', ajuda: 'O contador usa os dele.', tipo: 'livre', desenhar: () => <Cadeado>Nunca vai</Cadeado> },
      ],
    },
    {
      titulo: 'O link',
      itens: [
        { id: 'validade', rotulo: 'Vale por', ajuda: 'Depois disso, a pessoa pede outro.', tipo: 'selecao', opcoes: VALIDADES },
        { id: 'guias', rotulo: 'Receber as guias pela página', ajuda: 'O imposto, o FGTS e os contracheques voltam por ela e entram para você conferir.', tipo: 'chave' },
        {
          id: 'codigo',
          rotulo: 'Código para abrir',
          ajuda: 'Vai pelo WhatsApp, e o link pelo e-mail. Quem pega um não abre com o outro.',
          tipo: 'livre',
          desenhar: () => <Cadeado>Sempre pede</Cadeado>,
        },
      ],
    },
  ];
  const itens = grupos.flatMap((g) => g.itens);
  const ids = alterados(grupos, valores, salvos);
  const trocarAjustes = (ajustes: AjustesGravados) => trocar({ ...v, ajustes });
  return (
    <div className="space-y-4">
      {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O que aparece é da leitura de antes.`} tentar={carregar} />}
      <Ajustes
        id={ID}
        titulo="Ajustes do pacote"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(k, x) => setMexidos((m) => ({ ...m, [k]: x }))}
        aoSalvar={() => setSalvando(true)}
        aoDescartar={() => setMexidos({})}
      />
      {v.mudou && (
        <p className={`break-words text-xs ${texto2}`}>
          A última mudança foi em {quandoFoi(v.mudou.em, hojeNaLoja())}
          {v.mudou.por ? `, por ${v.mudou.por}` : ''}.
        </p>
      )}
      {salvando && (
        <Salvar
          a={v.ajustes}
          valores={valores}
          mudaram={itens.filter((it) => ids.includes(it.id))}
          aoFechar={() => setSalvando(false)}
          aoSalvar={(a) => {
            trocarAjustes(a);
            setMexidos({});
            setSalvando(false);
          }}
          aoTrocar={trocarAjustes}
        />
      )}
      {aberta?.qual === 'nova' && <GavetaDoContatoNovo sugestao={v.sugestao} aoFechar={() => setAberta(null)} aoFeito={ler} />}
      {aberta?.qual === 'pessoa' && <GavetaDaPessoa key={aberta.pessoa.id} pessoa={aberta.pessoa} aoFechar={ler} aoFeito={ler} aoTrocar={(pessoa) => setAberta({ qual: 'pessoa', pessoa })} />}
    </div>
  );
}

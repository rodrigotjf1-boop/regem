'use client';

import { useMemo, useRef, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { emReais } from '@/lib/conciliacao';
import {
  ajustesNaTela, comALalamove, corpoDosAjustes, ESCOLHAS, ESPERAS, ONDE, servicoDe, situacaoDoServico, TETOS_DO_DIA, TETOS_DO_PEDIDO, type AjustesLidos, type IdDoServico, type ServicoNosAjustes,
} from '@/lib/entregador-de-fora';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Quadro } from '@/components/dados-da-loja/pecas';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { Linha, Linhas } from '@/components/preparo/pecas';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo } from '@/components/ui/lista';
import { fixo } from '@/components/vencimentos/vista-dos-ajustes';
import { Contratar, LigarALalamove } from './dialogos';
import { Ir, Lendo, NaoLeu, useEnvio } from './pecas';

// DELIVERY › CONFIGURAÇÕES › ENTREGADOR DE FORA (só do presidente; o gerente lê que são dele): quando propor, até quanto, os serviços de cada
// loja e o que ninguém muda. Só o que mudou vai à porta (V16). Ligar e desligar um serviço é na hora, com a pergunta antes.

const ID = 'defora-ajustes';
const emOpcoes = (valores: readonly number[], rotulo: (n: number) => string) => valores.map((n) => ({ v: String(n), rotulo: rotulo(n) }));
const ESCOLHA = { barato: 'O mais barato que chega a tempo', primeiro: 'O que chega primeiro' } as const;

/** Sem a Lalamove em loja nenhuma, não há o que escolher entre serviços: a tela não fala dela. */
const gruposDe = (servicos: (qual: IdDoServico) => React.ReactNode, lalamove: boolean): GrupoDeAjustes[] => [
  {
    titulo: 'Quando propor',
    itens: [
      {
        id: 'esperaMin', rotulo: 'Pedido pronto há', ajuda: 'Antes disso, o Regem espera alguém da casa voltar.', tipo: 'selecao',
        opcoes: emOpcoes(ESPERAS, (n) => (n ? `${n} minutos` : 'Assim que ficar pronto')),
      },
      ...(lalamove
        ? [{ id: 'juntar', rotulo: 'Juntar pedidos do mesmo bairro', ajuda: 'Só quando os dois chegam a tempo. Quem leva dois na mesma corrida é a Lalamove.', tipo: 'chave' as const }]
        : []),
      { id: 'oferecerPix', rotulo: 'Oferecer o Pix ao cliente', ajuda: 'O pedido a receber na porta não vai com o de fora. Pago no Pix, ele pode ir.', tipo: 'chave' },
    ],
  },
  {
    titulo: 'Até quanto',
    itens: [
      { id: 'tetoPedido', rotulo: 'Por pedido', ajuda: 'O que passa disso não sai, nem com o PIN.', tipo: 'selecao', opcoes: emOpcoes(TETOS_DO_PEDIDO, emReais) },
      { id: 'tetoDia', rotulo: 'Por dia, em cada loja', ajuda: 'O dia vira às 6h da manhã.', tipo: 'selecao', opcoes: emOpcoes(TETOS_DO_DIA, emReais) },
    ],
  },
  ...(lalamove
    ? [
        {
          titulo: 'Qual serviço',
          itens: [{ id: 'escolha', rotulo: 'Entre os que têm preço', ajuda: 'Acima do teto, nenhum dos dois sai.', tipo: 'selecao' as const, opcoes: ESCOLHAS.map((v) => ({ v, rotulo: ESCOLHA[v] })) }],
        },
      ]
    : []),
  {
    titulo: 'Os serviços',
    itens: [
      { id: 'servicos', rotulo: 'iFood Sob Demanda', ajuda: 'Sem mensalidade: a loja paga só por corrida, direto ao iFood.', tipo: 'livre', largo: true, palavras: 'contratar ligar desligar conferir', desenhar: () => servicos('ifood') },
      ...(lalamove
        ? [{ id: 'lalamove', rotulo: 'Lalamove', ajuda: 'Só nas 9 capitais onde ela atende. Cada corrida sai do saldo da loja na Lalamove.', tipo: 'livre' as const, largo: true, palavras: 'ligar desligar conferir', desenhar: () => servicos('lalamove') }]
        : []),
    ],
  },
  {
    titulo: 'O que não muda',
    itens: [
      fixo('aprovacao', 'Chamar sem aprovação', 'Nunca'),
      fixo('areceber', 'Pedido a receber na porta', 'Só com os da casa'),
      fixo('recebe', 'O que o serviço recebe', 'Endereço e contato'),
      fixo('canais', 'Pedido do iFood e da 99', 'Fica de fora'),
    ],
  },
];

export function AjustesDoDeFora() {
  const [vez, setVez] = useState(0);
  const { l, carregar, trocar } = useLeitura(apiDeFora.ajustes, vez, 'Não consegui ler os ajustes agora.');
  if (l.tipo === 'lendo') return <Lendo oQue="Carregando os ajustes" linhas={4} />;
  if (l.tipo === 'erro') return <NaoLeu msg={l.msg} tentar={carregar} />;
  if (!l.v.podeMudar)
    return (
      <Card className="space-y-3 p-8 text-center text-sm">
        <p>
          <b className="block">Estes ajustes são do presidente</b>
          Você pede uma corrida para a sua loja.
        </p>
        <Ir para={ONDE.quemLeva}>Quem leva?</Ir>
      </Card>
    );
  const { v } = l;
  return (
    <Formulario
      dados={v}
      aoReler={() => setVez((x) => x + 1)}
      aoSalvar={async (corpo) => {
        const { valores } = await apiDeFora.salvarAjustes(corpo);
        trocar({ ...v, valores });
        return valores;
      }}
    />
  );
}

function Formulario({ dados, aoReler, aoSalvar }: {
  dados: AjustesLidos;
  aoReler: () => void;
  aoSalvar: (corpo: ReturnType<typeof corpoDosAjustes>) => Promise<AjustesLidos['valores']>;
}) {
  const reler = useRef(aoReler);
  reler.current = aoReler;
  const grupos = useMemo(() => gruposDe((qual) => <OServico qual={qual} lojas={dados.lojas} aoMudar={() => reler.current()} />, comALalamove(dados.lojas).length > 0), [dados.lojas]);
  const salvos: Valores = ajustesNaTela(dados.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(grupos, valores, salvos);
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
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos)));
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
      titulo="Entregador de fora"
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

type Loja = AjustesLidos['lojas'][number];

const DO_BOTAO = { contratar: 'Como contratar', ligar: 'Ligar', conferir: 'Conferir de novo' } as const;
/** O nome do serviço no botão lido em voz alta: as duas listas têm as mesmas lojas. */
const NO_ROTULO = { ifood: '', lalamove: ' a Lalamove' } as const;

/** Um serviço em cada loja que o tem: o que ele respondeu por último, e o botão que cabe. */
function OServico({ qual, lojas, aoMudar }: { qual: IdDoServico; lojas: readonly Loja[]; aoMudar: () => void }) {
  const [aberto, setAberto] = useState<{ acao: 'ligar' | 'desligar'; loja: Loja } | null>(null);
  const fechar = () => setAberto(null);
  const daqui = lojas.flatMap((loja) => {
    const servico: ServicoNosAjustes | null = servicoDe(loja, qual);
    return servico ? [{ loja, servico }] : [];
  });
  const botao = (rotulo: string, acao: 'ligar' | 'desligar', loja: Loja) => (
    <Button type="button" size="sm" variant="outline" aria-label={`${rotulo}${NO_ROTULO[qual]}: ${loja.nome}`} onClick={() => setAberto({ acao, loja })}>
      {rotulo}
    </Button>
  );
  const Ligar = qual === 'ifood' ? Contratar : LigarALalamove;
  return (
    <div data-servicos={qual}>
      <Linhas>
        {daqui.map(({ loja, servico }) => {
          const s = situacaoDoServico(servico);
          return (
            <Linha key={loja.id} titulo={loja.nome} texto={servico.ligado && servico.resposta === 'pronto' ? servico.motivo : s.texto}>
              <span className="flex flex-wrap items-center gap-2">
                <Selo tom={s.tom}>{servico.ligado ? 'Ligado' : 'Não ligado'}</Selo>
                {s.botao && botao(DO_BOTAO[s.botao], 'ligar', loja)}
                {servico.ligado && botao('Desligar', 'desligar', loja)}
              </span>
            </Linha>
          );
        })}
      </Linhas>
      {aberto?.acao === 'ligar' && <Ligar loja={aberto.loja} aoMudar={aoMudar} aoFechar={fechar} />}
      {aberto?.acao === 'desligar' && <Desligar qual={qual} loja={aberto.loja} aoMudar={aoMudar} aoFechar={fechar} />}
    </div>
  );
}

const DESLIGAR = {
  ifood: { titulo: 'Desligar o iFood Sob Demanda', foi: 'O iFood Sob Demanda foi desligado', fica: 'O contrato com o iFood não muda.' },
  lalamove: { titulo: 'Desligar a Lalamove', foi: 'A Lalamove foi desligada', fica: 'A conta da loja na Lalamove não muda.' },
} as const;

function Desligar({ qual, loja, aoMudar, aoFechar }: { qual: IdDoServico; loja: Loja; aoMudar: () => void; aoFechar: () => void }) {
  const envio = useEnvio({ aoMudar, aoFechar });
  const t = DESLIGAR[qual];
  const temOutro = loja.servicos.some((s) => s.id !== qual && s.ligado);
  const desligar = () =>
    void envio.mandar(
      () => apiDeFora.desligarServico(loja.id, qual),
      () => {
        toast.success(`${t.foi}: ${loja.nome}.`);
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo={t.titulo} botao="Desligar" pronto perigo envio={envio} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={desligar}>
      <p className="break-words">{loja.nome}: o Regem deixa de pedir o preço {temOutro ? 'a este serviço e segue com o outro' : 'e de propor um de fora nesta loja'}.</p>
      <p className="break-words">A corrida que já foi chamada continua, e você acompanha em Delivery › Entregadores. {t.fica}</p>
    </Quadro>
  );
}

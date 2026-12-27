'use client';

import { useEffect, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { api, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Ajustes, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { NO_SERVIDOR_DA_LOJA, SoPelaNuvem } from '@/components/ui/so-pela-nuvem';
import { texto2 } from '@/components/ui/lista';
import {
  LIMITES_DO_TEMPO,
  corpoDosAjustes,
  errosDosAjustes,
  minimoQueVale,
  minutos,
  ajustesDosValores,
  prazoDaConta,
  valoresDosAjustes,
  type AjustesDaLoja,
  type FotoAgora,
  type RelatorioDaSombra,
  type TempoAgora,
  type ValoresDoTempo,
} from '@/lib/tempo-estimado';
import { CartaoDosNiveis } from './cartao-dos-niveis';
import { CartaoDaSombra } from './cartao-da-sombra';

// TEMPO ESTIMADO AUTOMÁTICO — Delivery › Configurações › Operação › "Tempo estimado automático" (F2b; protótipo
// `mockups/regem-tempo-estimado.html`, aba Ajustes, aprovado pelo dono em 06/12/2026). Só na NUVEM (como os ajustes do
// atendimento): o que o Regem já aprendeu desta loja (os seis níveis), o modo sombra das últimas 4 semanas e os ajustes da
// conta. Presidente e gerente mudam; a supervisão só vê. Publicar o prazo nos canais é a F3: as chaves aparecem travadas.

const PUBLICAR: { id: string; rotulo: string; ajuda: string }[] = [
  {
    id: 'publicarCardapio',
    rotulo: 'Cardápio e atendente (WhatsApp)',
    ajuda: 'O prazo de agora na vitrine, no checkout, na confirmação e nas respostas do atendente. Desligado, vale o tempo configurado.',
  },
  {
    id: 'publicarIfood',
    rotulo: 'iFood (pelo Orzuni)',
    ajuda: 'O Regem manda ao iFood o tempo de preparo de agora pelo Orzuni, e o iFood soma a parte dele. Desligado, o iFood estima sozinho.',
  },
  {
    id: 'publicar99',
    rotulo: '99',
    ajuda: 'A 99 ainda não recebe o tempo pelo Regem: quando a cozinha encher, o gerente recebe o aviso para ligar o Modo Ocupado no app da 99.',
  },
  {
    id: 'publicarAnotaai',
    rotulo: 'Anota Aí',
    ajuda: 'O Anota Aí ainda não recebe o tempo pelo Regem: quando a cozinha encher, o gerente recebe o aviso para ligar o Modo Ocupado no app do Anota Aí.',
  },
];
const PUBLICAR_TRAVADO = 'Chega na próxima etapa: por enquanto o Regem só calcula (modo sombra).';

const paraValores = (a: AjustesDaLoja): Valores => ({
  ...valoresDosAjustes(a.ajustes),
  ...Object.fromEntries(PUBLICAR.map((p) => [p.id, false])),
});
const doTempo = (v: Valores): ValoresDoTempo => ({
  margemMin: String(v.margemMin ?? ''),
  minimoMin: String(v.minimoMin ?? ''),
  maximoMin: String(v.maximoMin ?? ''),
  extraChuvaMin: String(v.extraChuvaMin ?? ''),
  avisoNoInicio: v.avisoNoInicio === true,
});

export function AjustesDoTempo() {
  const [perfil, setPerfil] = useState<'muda' | 've' | 'nao' | null>(null);
  const [estado, setEstado] = useState<'carregando' | 'pronto' | 'erro'>('carregando');
  const [resp, setResp] = useState<AjustesDaLoja | null>(null);
  const [valores, setValores] = useState<Valores>({});
  const [salvos, setSalvos] = useState<Valores>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [sombra, setSombra] = useState<RelatorioDaSombra | null>(null);
  const [sombraErro, setSombraErro] = useState(false);
  const [foto, setFoto] = useState<{ f: FotoAgora | null; chovendo: boolean } | null>(null);

  const ler = () => {
    setEstado('carregando');
    api
      .tempoAjustes()
      .then((r: AjustesDaLoja) => {
        setResp(r);
        setValores(paraValores(r));
        setSalvos(paraValores(r));
        setEstado('pronto');
      })
      .catch(() => setEstado('erro'));
  };
  const lerSombra = () => {
    setSombraErro(false);
    setSombra(null);
    api
      .tempoSombra()
      .then((r: RelatorioDaSombra) => setSombra(r))
      .catch(() => setSombraErro(true));
  };
  // "Como fica agora": a foto mais recente da loja (preparo e trajeto de agora). Sem ela, a conta diz que não tem medida.
  const lerFoto = () => {
    api
      .tempoAgora()
      .then((t: TempoAgora) => setFoto({ f: t.foto, chovendo: !!t.chuva }))
      .catch(() => setFoto({ f: null, chovendo: false }));
  };

  // A categoria só existe no navegador: lida depois de montar (o primeiro desenho é o mesmo do servidor — V35).
  useEffect(() => {
    const cat = getCategoria() ?? '';
    const p = ['presidente', 'gerente'].includes(cat) ? 'muda' : cat === 'supervisao' ? 've' : 'nao';
    setPerfil(p);
    if (p !== 'nao' && !NO_SERVIDOR_DA_LOJA) {
      ler();
      lerSombra();
      lerFoto();
    }
  }, []);

  const cabecalho = (conteudo: React.ReactNode) => (
    <section className="space-y-3" aria-labelledby="tempo-ajustes-topo">
      <div>
        <h2 id="tempo-ajustes-topo" className="font-display text-xl font-bold">
          Tempo estimado automático
        </h2>
        <p className={`text-sm ${texto2}`}>
          O Regem mede o preparo, a saída e o trajeto dos pedidos desta loja a cada 5 minutos e calcula o prazo de entrega de agora. Aqui
          você vê o que ele já aprendeu desta loja e ajusta a conta.
        </p>
      </div>
      {conteudo}
    </section>
  );

  if (NO_SERVIDOR_DA_LOJA) return cabecalho(<SoPelaNuvem />);
  if (perfil === null) return cabecalho(<p className={`text-sm ${texto2}`}>Carregando…</p>);
  if (perfil === 'nao') return cabecalho(<p className={`text-sm ${texto2}`}>Só presidente, gerente e supervisão veem o tempo estimado.</p>);
  if (estado === 'carregando') return cabecalho(<p className={`text-sm ${texto2}`} role="status">Carregando o tempo estimado…</p>);
  if (estado === 'erro' || !resp)
    return cabecalho(
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm" role="alert">
        <span>Não foi possível ler os ajustes do tempo estimado.</span>
        <Button type="button" size="sm" variant="outline" onClick={ler}>
          Tentar de novo
        </Button>
      </div>,
    );
  if (resp.escolhaALoja)
    return cabecalho(<p className={`rounded-lg border border-border px-4 py-3 text-sm ${texto2}`}>Escolha a loja no topo da tela: o tempo estimado é de cada loja.</p>);

  const v = doTempo(valores);
  const errosDoTempo = errosDosAjustes(v);
  const configurado = resp.configuradoMin;
  const padraoDoMinimo = minimoQueVale({ minimoMin: null }, configurado);
  const faltaCurva = resp.medidas.find((m) => m.chave === 'curva')?.falta ?? null;
  const avisoTravado = !resp.curvaPronta && !salvos.avisoNoInicio;
  const somenteLer = perfil !== 'muda';

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'Publicar o prazo automático',
      nota: 'Por enquanto o Regem só calcula (modo sombra) e o cliente vê o tempo configurado. Publicar chega na próxima etapa: tudo nasce desligado, só o presidente e o gerente ligam, e cada canal liga e desliga sozinho.',
      itens: PUBLICAR.map((p) => ({ id: p.id, rotulo: p.rotulo, tipo: 'chave' as const, ajuda: p.ajuda, travado: PUBLICAR_TRAVADO, palavras: 'publicar prazo canal' })),
    },
    {
      titulo: 'A conta',
      nota: 'Prazo = preparo + saída + trajeto de agora + margem, arredondado para cima de 5 em 5 min. O preparo e o trajeto são as medianas dos pedidos recentes (o pedido do meio), não a média: um pedido esquecido aberto não puxa o número.',
      itens: [
        {
          id: 'margemMin',
          rotulo: 'Margem',
          tipo: 'numero',
          sufixo: 'min',
          entrada: 'numeric',
          ajuda: `Somada ao tempo de agora: preparo + saída + trajeto. De ${LIMITES_DO_TEMPO.margemMin.min} a ${LIMITES_DO_TEMPO.margemMin.max} min; padrão ${resp.padrao.margemMin}.`,
          palavras: 'margem folga prazo',
        },
        {
          id: 'minimoMin',
          rotulo: 'Mínimo',
          tipo: 'numero',
          sufixo: 'min',
          opcional: true,
          placeholder: `padrão: ${padraoDoMinimo}`,
          ajuda:
            configurado != null
              ? `O prazo nunca fica abaixo disto. Vazio: o tempo configurado da loja (${configurado} min) − 10, nunca abaixo de 5.`
              : 'O prazo nunca fica abaixo disto. Vazio: 20 min (a loja ainda não tem o tempo de entrega configurado).',
          palavras: 'mínimo menor prazo',
        },
        {
          id: 'maximoMin',
          rotulo: 'Máximo',
          tipo: 'numero',
          sufixo: 'min',
          ajuda: `O prazo nunca passa disto. De ${LIMITES_DO_TEMPO.maximoMin.min} a ${LIMITES_DO_TEMPO.maximoMin.max} min; padrão ${resp.padrao.maximoMin}.`,
          palavras: 'máximo maior prazo',
        },
        {
          id: 'extraChuvaMin',
          rotulo: 'Extra da chuva',
          tipo: 'numero',
          sufixo: 'min a mais',
          ajuda: `Somado ao trajeto enquanto chove (o botão “Está chovendo” do painel vale 2 h). De ${LIMITES_DO_TEMPO.extraChuvaMin.min} a ${LIMITES_DO_TEMPO.extraChuvaMin.max} min; padrão ${resp.padrao.extraChuvaMin}. Se o trajeto medido já mostra a chuva, só entra a diferença.`,
          palavras: 'chuva extra trajeto',
        },
      ],
      depois: <ComoFicaAgora valores={v} erros={errosDoTempo} foto={foto} configuradoMin={configurado} extraSalvo={Number(salvos.extraChuvaMin)} />,
    },
    {
      titulo: 'Avisar o cliente no início quando a cozinha estiver cheia',
      itens: [
        {
          id: 'avisoNoInicio',
          rotulo: 'Avisar no início',
          tipo: 'chave',
          ajuda: 'Quando a cozinha encher (passar do ponto de virada desta loja), o cliente fica sabendo antes de fechar o pedido. Nasce desligado.',
          travado: avisoTravado ? `Liga quando a curva da carga estiver pronta${faltaCurva ? ` (${faltaCurva})` : ''}.` : undefined,
          palavras: 'aviso início cliente cozinha cheia',
        },
      ],
      depois: <PreviaDoAviso />,
    },
  ];

  async function salvar() {
    if (!resp || Object.keys(errosDoTempo).length) return;
    const corpo = corpoDosAjustes(v, resp.ajustes);
    if (!Object.keys(corpo).length) {
      setValores(salvos);
      return;
    }
    const enviados = valores;
    setSalvando(true);
    setErro('');
    try {
      const r = (await api.tempoAjustesSalvar(corpo)) as AjustesDaLoja;
      setResp(r);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, paraValores(r)));
      setSalvos(paraValores(r));
      toast.success('Ajustes do tempo estimado salvos. Valem na próxima conta (em até 5 min).');
      lerFoto();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'tente de novo');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-4">
      {cabecalho(null)}
      <CartaoDosNiveis medidas={resp.medidas} />
      <CartaoDaSombra relatorio={sombra} erro={sombraErro} aoTentarDeNovo={lerSombra} configuradoMin={configurado} />
      <Ajustes
        id="tempo-ajustes"
        titulo="Ajustes"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        erros={errosDoTempo}
        somenteLer={somenteLer}
        antes={
          somenteLer ? (
            <p className="rounded-lg border border-warn/50 bg-warn/10 px-4 py-2.5 text-sm">
              Você está vendo como supervisão: só o presidente e o gerente mudam estes ajustes.
            </p>
          ) : undefined
        }
        aoMudar={(k: string, val: Valor) => setValores((s) => ({ ...s, [k]: val }))}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
        }}
        salvando={salvando}
        erro={erro}
      />
    </div>
  );
}

/** "Como fica agora": a conta com o preparo e o trajeto da última foto e os valores da tela (a mesma conta do servidor — V74). */
function ComoFicaAgora({
  valores,
  erros,
  foto,
  configuradoMin,
  extraSalvo,
}: {
  valores: ValoresDoTempo;
  erros: Record<string, string | undefined>;
  foto: { f: FotoAgora | null; chovendo: boolean } | null;
  configuradoMin: number | null;
  extraSalvo: number;
}) {
  let texto: string;
  if (!foto) texto = 'Lendo o tempo de agora…';
  else if (!foto.f || foto.f.preparoMin == null || foto.f.trajetoMin == null)
    texto = 'Sem medida de agora: a conta aparece quando a loja tiver pedidos recentes com o preparo e o trajeto medidos.';
  else if (Object.values(erros).some(Boolean)) texto = 'Corrija o campo marcado para ver a conta.';
  else {
    const aj = ajustesDosValores(valores);
    const f = foto.f;
    const chovendo = foto.chovendo || f.chuva === 'sim';
    // O que o trajeto medido já mostra da chuva: o extra salvo menos o que a foto somou (a chuva não conta duas vezes).
    const lentidao = chovendo && f.chuvaExtraMin != null && Number.isFinite(extraSalvo) ? Math.max(0, extraSalvo - f.chuvaExtraMin) : 0;
    const chuva = chovendo ? Math.max(0, aj.extraChuvaMin - lentidao) : 0;
    const soma = f.preparoMin! + f.trajetoMin! + chuva + aj.margemMin;
    const prazo = prazoDaConta({ preparoMin: f.preparoMin!, trajetoMin: f.trajetoMin!, chovendo, ajustes: aj, configuradoMin, lentidaoNoTrajetoMin: lentidao });
    const minimo = minimoQueVale(aj, configuradoMin);
    const obs = prazo === aj.maximoMin && Math.ceil(soma / 5) * 5 > aj.maximoMin ? ' (o máximo)' : prazo === minimo && Math.ceil(soma / 5) * 5 < minimo ? ' (o mínimo)' : '';
    texto = `preparo ${minutos(f.preparoMin)} + trajeto ${minutos(f.trajetoMin)}${chuva > 0 ? ` + chuva ${minutos(chuva)}` : ''} + margem ${aj.margemMin} = ${minutos(soma)} → até ${prazo} min${obs}`;
  }
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-secondary px-3 py-2">
        <span className={`block text-xs ${texto2}`}>Como fica agora</span>
        <span className="block break-words font-mono text-sm font-bold" aria-live="polite">
          {texto}
        </span>
        <span className={`block text-xs ${texto2}`}>
          Arredondado para cima de 5 em 5 min e preso entre o mínimo e o máximo. Com chuva, o extra entra no trajeto.
        </span>
      </div>
      <p className="text-xs">
        <b>Sobe na hora, desce devagar.</b> O prazo sobe assim que a conta passa do anterior; desce só com duas leituras seguidas abaixo e
        15 min desde a última mudança. O pedido já feito guarda o prazo que recebeu.
      </p>
    </div>
  );
}

/** A prévia do aviso no início: o que o atendente do WhatsApp diz hoje (o cardápio e o checkout chegam com a publicação). */
function PreviaDoAviso() {
  return (
    <div className="space-y-2">
      <span className={`block text-xs ${texto2}`}>Prévia do texto</span>
      <p className="max-w-prose rounded-lg rounded-tl-none bg-ok/15 px-3 py-2 text-sm">
        Só para você saber: a cozinha está bem movimentada agora, e a estimativa de tempo é ajustada automaticamente de acordo com a quantidade
        de pedidos na cozinha.
      </p>
      <span className={`block text-xs ${texto2}`}>Onde aparece</span>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        <li>No atendente do WhatsApp, uma vez na conversa, quando o cliente começa a pedir ou pergunta o tempo.</li>
        <li>No cardápio e no checkout, quando a publicação do prazo chegar.</li>
      </ul>
      <p className={`text-xs ${texto2}`}>iFood e 99 não recebem mensagem do Regem ao cliente deles.</p>
    </div>
  );
}

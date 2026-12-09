'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { useRouter } from 'next/navigation';
import { Ban, KeyRound, Plus, Printer, RotateCcw, Settings2, Tv } from 'lucide-react';
import { api, getCategoria, getToken, getUnidadeAtual } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, distintos, semAcento, texto2, type Acao, type Situacao,
} from '@/components/ui/lista';
import { CodigoDePareamento, ReativarEquipamento, RevogarEquipamento, TokenDoEquipamento } from '@/components/equipamentos/equipamento-dialogos';
import { EquipamentoForm } from '@/components/equipamentos/equipamento-form';
import { FilaDeImpressao } from '@/components/equipamentos/fila-impressao';
import type { TotaisDaFila } from '@/lib/resumo-da-fila';
import { HistoricoEquipamentos } from '@/components/equipamentos/historico-equipamentos';
import { NovoPcComImpressora } from '@/components/equipamentos/novo-pc-impressora';
import { EquipamentosPorPc } from '@/components/equipamentos/por-pc';
import { FaixaDaPonteNosPcs } from '@/components/equipamentos/faixa-da-ponte-pcs';
import { TelaSenhasGaveta } from '@/components/senhas/tela-senhas-gaveta';
import {
  acoesDoEquipamento, agruparPorPc, avisoDaListaDesatualizada, avisoDaPresenca, avisoDosNomes, conexaoDe, ehGogem, estadoDaListaDeEquipamentos, ESTADO_NAO_LIDO,
  ligacaoDe, listaDepoisDaFalha, nomeDaUnidade, nomeDoSetorDaLista, opcoesPorId, presencaDepoisDaFalha, presencaDepoisDaLeitura, PRESENCA_AINDA_NAO_LIDA, seloDe,
  situacaoDe, tipoDe, valorNoFiltro, type AcaoDoEquipamento, type PresencaLida,
} from '@/components/equipamentos/equipamento';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Parte = 'equipamentos' | 'fila' | 'historico';
const ID_TITULO = 'equipamentos-titulo';
const motivo = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);

// Configurações → Equipamentos & apps (mockup `mockups/regem-configuracoes.html`). Três partes:
//  • Equipamentos — a lista (terminais, KDS, impressoras, servidor), com "Novo equipamento" e
//    "Configurar" na gaveta, o token e o código de pareamento em diálogos, e revogar com aviso.
//  • Fila de impressão — o que espera, o que falhou (reimprimir) e as impressas recentes.
//  • Histórico — quem mexeu no cadastro (auditoria).
export default function EquipamentosPage() {
  const router = useRouter();
  const [parte, setParte] = useState<Parte>('equipamentos');
  const [pode, setPode] = useState(false);
  const [lista, setLista] = useState<any[] | null>(null);
  const [erroLista, setErroLista] = useState('');
  const [relendo, setRelendo] = useState(false); // o "Tentar de novo" diz "Tentando…" enquanto relê (EDGE-R2-31)
  const [unidades, setUnidades] = useState<any[]>([]);
  const [setores, setSetores] = useState<any[]>([]);
  // "Não li" ≠ vazio (EDGE-R1-116): a falha da leitura dos nomes não apaga os da última leitura boa.
  const [unidadesLidas, setUnidadesLidas] = useState(false);
  const [erroUnidades, setErroUnidades] = useState(false);
  const [setoresLidos, setSetoresLidos] = useState(false);
  const [erroSetores, setErroSetores] = useState(false);
  // Estado de cada impressora (última impressão / sem responder); `null` = não deu para ler.
  const [estado, setEstado] = useState<Record<string, any> | null>(null);
  const [erroEstado, setErroEstado] = useState(false);
  const [estadoLidoEm, setEstadoLidoEm] = useState<Date | null>(null);
  const [avisosRota, setAvisosRota] = useState<any[]>([]);
  // As lojas com servidor da loja ligado (EDGE-R1-76): cada equipamento decide pela loja DELE, não pela empresa. Três estados
  // (EDGE-R3-12): ligada, desligada e DESCONHECIDA — a leitura que falha sem uma boa antes nunca vira "nenhum servidor".
  const [presenca, setPresenca] = useState<PresencaLida>(PRESENCA_AINDA_NAO_LIDA);
  const [relendoPresenca, setRelendoPresenca] = useState(false);
  const [categoria, setCategoria] = useState<string | null>(null);
  const [fila, setFila] = useState<any[] | null>(null);
  // Os totais REAIS da fila (IMP-R4-12): a lista traz o que pede ação inteiro e só o mais recente do histórico.
  const [totaisFila, setTotaisFila] = useState<TotaisDaFila | null>(null);
  const [erroFila, setErroFila] = useState('');

  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [filtroTipo, setFiltroTipo] = useState('');
  const [filtroUnidade, setFiltroUnidade] = useState('');
  const [filtroSetor, setFiltroSetor] = useState('');
  const [form, setForm] = useState<{ item: any | null } | null>(null);
  const [tokenNovo, setTokenNovo] = useState<{ nome: string; token: string; aviso: string } | null>(null);
  const [codigoDe, setCodigoDe] = useState<any | null>(null);
  const [telaAjustes, setTelaAjustes] = useState<any | null>(null); // tela de senhas: a gaveta "Ajustes da tela" (mig 337)
  // "Novo PC com impressora" (fase 2, 3A): estação + código + impressoras do Windows num fluxo só.
  const [novoPc, setNovoPc] = useState(false);
  const [revogando, setRevogando] = useState<any | null>(null);
  const [reativando, setReativando] = useState<any | null>(null);
  const [verAvisos, setVerAvisos] = useState(false);
  const [testando, setTestando] = useState<string | null>(null);
  // "Lista | Por PC" (conexão PC ↔ servidor): a escolha fica neste navegador — é preferência de tela.
  const [vista, setVista] = useState<'lista' | 'pc'>('lista');
  const [servidorRede, setServidorRede] = useState<{ ip?: string | null; maquina?: string | null } | null>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem('regem_equipamentos_vista') === 'pc') setVista('pc');
    } catch { /* sem armazenamento: começa na lista */ }
  }, []);
  const escolherVista = (v: 'lista' | 'pc') => {
    setVista(v);
    try {
      localStorage.setItem('regem_equipamentos_vista', v);
    } catch { /* só não lembra */ }
  };

  // SÓ A LEITURA MAIS NOVA DA FILA VALE (IMP-R3-09, auditoria da Impressão, rodada 3; V64): a página de teste pedida com a 1ª
  // leitura em voo — a 1ª voltava por último com o retrato vazio de antes e apagava a via com falha que a mais nova mostrou.
  const lerFilaUma = useRef(soAMaisNova()).current;
  const lerFila = useCallback(async () => {
    setErroFila('');
    await lerFilaUma(
      () => api.impressaoFila(true),
      (r: any) => {
        // O servidor antigo (sem os totais) devolve a lista.
        setFila(Array.isArray(r) ? r : (r?.itens ?? []));
        setTotaisFila(Array.isArray(r) ? null : (r?.totais ?? null));
      },
      (e) => setErroFila(motivo(e, 'Não foi possível carregar a fila de impressão.')),
    );
  }, [lerFilaUma]);
  // A falha da leitura NÃO apaga o estado (IMP-R1-25): fica a última leitura boa, com o aviso e a hora dela; sem nenhuma, as
  // impressoras saem "estado não lido" — antes o mapa virava vazio e a impressora sem papel passava a verde.
  // SÓ A LEITURA MAIS NOVA VALE (IMP-R2-16, auditoria de Impressão, 29/11/2026; V64): o teste de impressão dispara uma leitura
  // com a de antes ainda em voo — a de antes voltava por último com "pronta" e o selo da impressora SEM PAPEL voltava a verde.
  const lerEstadoUm = useRef(soAMaisNova()).current;
  const lerEstado = useCallback(() => {
    void lerEstadoUm(
      () => api.impressorasEstado(),
      (r: any) => {
        setEstado(Object.fromEntries(((r as any[]) ?? []).map((x) => [x.id, x])));
        setEstadoLidoEm(new Date());
        setErroEstado(false);
      },
      () => setErroEstado(true),
    );
  }, [lerEstadoUm]);
  // OS NOMES DAS UNIDADES E DOS SETORES (EDGE-R1-116, auditoria do Edge, PDF 345cb252, 07/12/2026; V37): a falha da leitura
  // virava catálogo vazio, todas as lojas viravam "Unidade fora da lista" e o filtro juntava os terminais de A e de B sem aviso.
  // Agora a falha guarda os nomes da última leitura boa, avisa e oferece "Tentar de novo"; o filtro é pelo ID. Só a leitura mais
  // nova de cada catálogo vale (V64).
  const lerUnidadesUma = useRef(soAMaisNova()).current;
  const lerSetoresUma = useRef(soAMaisNova()).current;
  const lerCatalogos = useCallback(() => {
    void lerUnidadesUma(
      () => api.unidades(),
      (u: any) => {
        setUnidades(Array.isArray(u) ? u : []);
        setUnidadesLidas(true);
        setErroUnidades(false);
      },
      () => setErroUnidades(true),
    );
    void lerSetoresUma(
      () => api.setores(),
      (s: any) => {
        setSetores(Array.isArray(s) ? s : []);
        setSetoresLidos(true);
        setErroSetores(false);
      },
      () => setErroSetores(true),
    );
  }, [lerUnidadesUma, lerSetoresUma]);
  // SÓ A LEITURA MAIS NOVA DA LISTA VALE (EDGE-R1-111, auditoria do Edge, PDF 345cb252, 07/12/2026; V64): duas edições seguidas
  // releem a lista; a releitura da 1ª voltava por último com o nome "Antigo" e desfazia na tela o "Renomeado" que já aparecia
  // salvo. Cada releitura descarta as que ainda estão no caminho (o sucesso e o erro delas).
  const lerListaUma = useRef(soAMaisNova()).current;
  // SÓ A LEITURA MAIS NOVA DE CADA APOIO VALE (EDGE-R2-29, auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V64): duas recargas
  // seguidas, cada uma lê a presença do servidor da loja; a da recarga VELHA chegava depois e apagava a faixa "servidor local
  // (edge) ativo" que a nova tinha posto. Cada leitura de apoio é presa à recarga que a disparou: a de uma recarga mais nova
  // descarta as que ainda estão no caminho (o sucesso e o erro delas). Os avisos de roteamento e o endereço do servidor também.
  const lerPresencaUma = useRef(soAMaisNova()).current;
  const lerAvisosUma = useRef(soAMaisNova()).current;
  const lerRedeUma = useRef(soAMaisNova()).current;
  // A PRESENÇA DO SERVIDOR DA LOJA (EDGE-R3-12, auditoria do Edge R3, PDF 6062b7b7, 09/12/2026; V37): a 1ª leitura que falhava
  // deixava a presença vazia — a TV da loja com servidor oferecia "Gerar código" e "Configurar", sem aviso. Agora a falha fica
  // marcada (com a última leitura boa, se houver), a tela avisa e o "Tentar de novo" relê SÓ a presença, pela mesma fila da
  // recarga (só a mais nova vale — V64).
  const lerPresenca = useCallback(() => {
    setRelendoPresenca(true);
    return lerPresencaUma(
      () => api.edgeAtivo(),
      (r: any) => setPresenca((p) => presencaDepoisDaLeitura(p, r)),
      (e) => setPresenca((p) => presencaDepoisDaFalha(p, e)),
      () => setRelendoPresenca(false),
    );
  }, [lerPresencaUma]);
  // A RELEITURA QUE FALHA NÃO ESCONDE A LISTA (EDGE-R2-31, auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V37): editar e a
  // releitura falhar trocava a lista inteira pela tela de erro. Agora a falha de passagem (rede, 408, 429, 5xx) guarda a última
  // lista — só para consulta, com o aviso e "Tentar de novo" —; a recusa do servidor (4xx) a esquece; o erro só sai com uma
  // leitura boa (a régua do `useLeitura`).
  const reload = useCallback(async () => {
    setRelendo(true);
    const leu = await lerListaUma(
      () => api.equipamentos(),
      (r: any) => {
        setLista((r as any[]) ?? []);
        setErroLista('');
      },
      (e) => {
        setLista((l) => listaDepoisDaFalha(l, e));
        setErroLista(motivo(e, 'Erro ao carregar'));
      },
      () => setRelendo(false),
    );
    if (!leu) return;
    // Apoio da tela: nomes das unidades e dos setores, estado das impressoras e avisos. Nenhum derruba a lista.
    lerCatalogos();
    // A falha da presença não apaga a faixa: fica a da última leitura boa, com o aviso; sem nenhuma, a presença fica desconhecida.
    void lerPresenca();
    void lerAvisosUma(() => api.avisosRoteamento(), (r: any) => setAvisosRota((r as any[]) ?? []), () => setAvisosRota([]));
    // No servidor da loja, o endereço dele para o grupo "Servidor da loja" (só gestão com a permissão).
    if (process.env.NEXT_PUBLIC_EDGE === '1') void lerRedeUma(() => api.edgeRede(), (r: any) => setServidorRede(r ?? null), () => setServidorRede(null));
    lerEstado();
    void lerFila();
  }, [lerListaUma, lerCatalogos, lerPresenca, lerAvisosUma, lerRedeUma, lerEstado, lerFila]);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    // O servidor só aceita presidente e gerente no cadastro de equipamentos (o suporte entra como eles).
    setPode(['presidente', 'gerente', 'suporte'].includes(getCategoria() ?? ''));
    setCategoria(getCategoria()); // o formulário oferece só os tipos que o servidor aceita deste perfil (EDGE-R1-72)
    void reload();
  }, [reload, router]);

  async function imprimirTeste(e: any) {
    if (testando) return;
    setTestando(e.id);
    try {
      const r: any = await api.impressoraTeste(e.id);
      // Com servidor local ativo, quem imprime é ele — e a resposta diz isso.
      // A etiquetadora recebe uma ETIQUETA de teste (IMP-R4-11) — o aviso diz qual saiu.
      toast.success(
        r?.edge
          ? r.aviso || 'Impressão gerenciada pelo servidor local.'
          : r?.etiqueta
            ? 'Etiqueta de teste enviada.'
            : 'Página de teste enviada. Se o servidor local estiver ativo, sai em segundos.',
      );
      lerEstado();
      void lerFila();
    } catch (err) {
      toast.error(motivo(err, 'Erro ao enviar teste'));
    } finally {
      setTestando(null);
    }
  }

  // A tela de erro inteira só quando ainda não há lista (EDGE-R2-31); com lista, ela fica — desatualizada, só para consulta.
  const estadoDaLista = estadoDaListaDeEquipamentos(lista, erroLista);
  if (estadoDaLista === 'erro')
    return (
      <Shell eyebrow="Configurações" title="Equipamentos & apps">
        <Card className="space-y-3 p-5 text-sm">
          <p role="alert">{erroLista}</p>
          <Button type="button" variant="outline" size="sm" disabled={relendo} onClick={() => void reload()}>{relendo ? 'Tentando…' : 'Tentar de novo'}</Button>
        </Card>
      </Shell>
    );
  if (!lista)
    return (
      <Shell eyebrow="Configurações" title="Equipamentos & apps">
        <SkeletonList rows={6} />
      </Shell>
    );
  const desatualizada = estadoDaLista === 'desatualizada';

  const est = estado ?? (erroEstado ? { [ESTADO_NAO_LIDO]: true } : {});
  // Na nuvem, o endereço de cada servidor da loja vem da saúde da batida (`servidor.rede` na linha dele) — o "Por PC" lê o do
  // servidor de cada cartão, já filtrado (EDGE-R1-64); no servidor da loja, `servidorRede` é o desta máquina.
  // O nome de cada loja e setor (EDGE-R1-116): sem o nome, o começo do ID distingue uma loja da outra; o filtro é pelo ID.
  const nomeDaLoja = (u: string | null) => nomeDaUnidade(u, unidades, unidadesLidas);
  const unidadeDe = (e: any) => nomeDaUnidade(e.unidadeId, unidades, unidadesLidas);
  const setorDe = (e: any) => nomeDoSetorDaLista(e.setorId, setores, setoresLidos);
  const avisoNomes = avisoDosNomes({ erroUnidades, unidadesLidas, erroSetores, setoresLidos });
  const SITUACOES: Situacao<any>[] = [
    { rotulo: 'Ativos', filtro: (e) => situacaoDe(e, est, lista) === 'ativo' },
    { rotulo: 'Precisam de atenção', filtro: (e) => situacaoDe(e, est, lista) === 'atencao', tom: 'aviso' },
    { rotulo: 'Nunca conectaram', filtro: (e) => situacaoDe(e, est, lista) === 'nunca', tom: 'aviso' },
    { rotulo: 'Sem responder', filtro: (e) => situacaoDe(e, est, lista) === 'mudo', tom: 'critico' },
    { rotulo: 'Revogados', filtro: (e) => situacaoDe(e, est, lista) === 'revogado' },
  ];
  const b = semAcento(busca);
  const base = lista.filter(
    (e) =>
      (!b || semAcento(e.nome).includes(b)) &&
      (!filtroTipo || tipoDe(e) === filtroTipo) &&
      (!filtroUnidade || valorNoFiltro(e.unidadeId) === filtroUnidade) &&
      (!filtroSetor || valorNoFiltro(e.setorId) === filtroSetor),
  );
  // Revogado não sai do banco (o NSR do ponto, as vendas, a auditoria e a fila apontam para ele), mas
  // sai do caminho: a 1ª ficha é "Em uso" e os revogados ficam só na ficha "Revogados" — a cada
  // reinstalação do servidor da loja sobra um, e a lista só crescia (pedido do dono, 16/10/2026).
  const emUso = (e: any) => situacaoDe(e, est, lista) !== 'revogado';
  const iRevogados = SITUACOES.length - 1;
  const vendoRevogados = sit === iRevogados;
  const linhas = sit < 0 ? base.filter(emUso) : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || filtroTipo || filtroUnidade || filtroSetor || sit >= 0);
  const limpar = () => { setBusca(''); setFiltroTipo(''); setFiltroUnidade(''); setFiltroSetor(''); setSit(-1); };
  const mudos = lista.filter((e) => situacaoDe(e, est, lista) === 'mudo').length;
  const totalEmUso = lista.filter(emUso).length;
  const guardados = lista.length - totalEmUso;
  const resumo = [
    mudos ? `${mudos} ${mudos === 1 ? 'equipamento sem responder' : 'equipamentos sem responder'}` : estado ? 'nenhuma impressora sem responder' : '',
    !vendoRevogados && guardados ? `${guardados} ${guardados === 1 ? 'revogado guardado' : 'revogados guardados'} — veja em “Revogados”` : '',
  ].filter(Boolean).join(' · ');
  // A presença da última leitura boa (sem nenhuma, `null`) — para a faixa "servidor ativo".
  const servidorAtivo = presenca.servidor;
  const avisoPresenca = NO_SERVIDOR_DA_LOJA ? null : avisoDaPresenca(presenca);
  // As lojas com servidor ligado, para a faixa (sem a lista por loja — servidor antigo ou batida sem loja —, a frase de sempre).
  const lojasComServidor =
    servidorAtivo?.ativo && Array.isArray(servidorAtivo.unidades) && !servidorAtivo.semUnidade && servidorAtivo.unidades.length
      ? servidorAtivo.unidades.map((u) => nomeDaLoja(u))
      : null;
  // Quais ações cada linha oferece: a regra em `acoesDoEquipamento` (equipamento.ts, conferida no `check:equipamentos`).
  //  • A lista desatualizada (a releitura falhou) é só para consulta: nada de configurar, revogar ou gerar código por ela.
  //  • Com servidor local NA LOJA DO EQUIPAMENTO, impressora, KDS, estação de impressão e tela de senhas são configurados nele: a
  //    nuvem recusa, então nem oferece (a estação pareia no servidor da loja — o código também sai lá). A loja sem servidor segue
  //    pela nuvem, mesmo que outra loja da empresa tenha o dela (EDGE-R1-76; a mesma regra do `edgeAtivo` com a loja). Com a
  //    presença DESCONHECIDA, essas ações esperam a leitura (EDGE-R3-12); imprimir teste e revogar seguem.
  //  • O contrário: o celular do app de atendimento (mig 353) e a ponte do chat (mig 366) se cadastram, pareiam e revogam só
  //    pela NUVEM. No servidor da loja eles só aparecem — o servidor recusa mexer, então a tela nem oferece.
  const ACOES: Record<AcaoDoEquipamento, Acao<any>> = {
    imprimir_teste: { rotulo: 'Imprimir teste', icone: Printer, aoClicar: (x: any) => void imprimirTeste(x), ocupada: (x: any) => testando === x.id },
    ajustes_da_tela: { rotulo: 'Ajustes da tela', icone: Tv, aoClicar: setTelaAjustes },
    gerar_codigo: { rotulo: 'Gerar código', icone: KeyRound, aoClicar: setCodigoDe },
    configurar: { rotulo: 'Configurar', icone: Settings2, aoClicar: (x: any) => setForm({ item: x }) },
    revogar: { rotulo: 'Revogar', icone: Ban, aoClicar: setRevogando, tom: 'perigo' },
    reativar: { rotulo: 'Reativar', icone: RotateCcw, aoClicar: setReativando },
  };
  const acoesDe = (e: any): Acao<any>[] =>
    acoesDoEquipamento(e, { pode, desatualizada, noServidorDaLoja: NO_SERVIDOR_DA_LOJA, presenca }).map((a) => ACOES[a]);

  return (
    <Shell eyebrow="Configurações" title="Equipamentos & apps">
      <div className="space-y-4">
        <Partes<Parte>
          rotulo="Partes de Equipamentos"
          ativa={parte}
          aoEscolher={setParte}
          partes={[
            { key: 'equipamentos', label: 'Equipamentos', conta: totalEmUso },
            { key: 'fila', label: 'Fila de impressão', conta: fila?.length ?? null },
            { key: 'historico', label: 'Histórico' },
          ]}
        />

        {parte === 'equipamentos' && (
          <section className="space-y-3" aria-labelledby={ID_TITULO}>
            <TituloLista id={ID_TITULO} titulo="Equipamentos" total={vendoRevogados ? guardados : totalEmUso} mostrando={linhas.length}
              um={vendoRevogados ? 'equipamento revogado' : 'equipamento em uso'} varios={vendoRevogados ? 'equipamentos revogados' : 'equipamentos em uso'}
              extra={resumo || undefined}>
              {pode && !desatualizada && <Button type="button" variant="outline" onClick={() => setNovoPc(true)}><Printer className="h-4 w-4" aria-hidden="true" /> Novo PC com impressora</Button>}
              {pode && !desatualizada && <Button type="button" onClick={() => setForm({ item: null })}><Plus className="h-4 w-4" aria-hidden="true" /> Novo equipamento</Button>}
            </TituloLista>
            {desatualizada && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                <span className="min-w-0">{avisoDaListaDesatualizada(erroLista)}</span>
                <Button type="button" variant="outline" size="sm" disabled={relendo} onClick={() => void reload()}>{relendo ? 'Tentando…' : 'Tentar de novo'}</Button>
              </div>
            )}
            <p className={`max-w-3xl text-sm ${texto2}`}>
              Registre os apps satélites (KDS, Terminal de Ponto e o app de atendimento no celular) que se conectam ao Regem. Cada aparelho
              recebe um token ou um código único usado no pareamento.
            </p>
            {avisoPresenca && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                <span className="min-w-0">{avisoPresenca}</span>
                <Button type="button" variant="outline" size="sm" disabled={relendoPresenca} onClick={() => void lerPresenca()}>{relendoPresenca ? 'Tentando…' : 'Tentar de novo'}</Button>
              </div>
            )}
            {servidorAtivo?.ativo && (
              <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="status">
                {lojasComServidor ? (
                  <>
                    {lojasComServidor.length === 1 ? 'A loja ' : 'As lojas '}
                    <strong>{lojasComServidor.join(', ')}</strong> {lojasComServidor.length === 1 ? 'tem' : 'têm'}{' '}
                    <strong>servidor local (edge) ativo</strong> — a configuração de impressão {lojasComServidor.length === 1 ? 'dela' : 'delas'} é
                    gerenciada por ele. Aqui na nuvem ela fica <strong>somente leitura</strong>; edite as impressoras, os KDS e a tela de senhas{' '}
                    {lojasComServidor.length === 1 ? 'dessa loja' : 'dessas lojas'}, e teste, no servidor local. As outras lojas seguem por aqui.
                  </>
                ) : (
                  <>
                    Esta loja tem <strong>servidor local (edge) ativo</strong> — a configuração de impressão é gerenciada por ele. Aqui na nuvem ela fica{' '}
                    <strong>somente leitura</strong>; edite as impressoras e os KDS, e teste, no servidor local da loja.
                  </>
                )}
              </p>
            )}
            {NO_SERVIDOR_DA_LOJA && lista.some((e) => e.tipo === 'atendimento' || e.tipo === 'ponte_chat') && (
              <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                O app de atendimento (celular) e a ponte do chat se cadastram, pareiam e revogam pela nuvem: abra esta mesma tela no Regem na
                nuvem. Aqui, no servidor da loja, eles só aparecem — e em qual PC a ponte está, com o papel e os logins dela, também só lá.
              </p>
            )}
            {/* A ponte do chat em ordem ou com aviso, por loja (peça 6 do protótipo de conexão) — vem com a lista, só na nuvem. */}
            <FaixaDaPonteNosPcs lista={lista} nomeDaLoja={(u) => (u ? nomeDaLoja(u) : 'Todas as lojas')} />
            {avisosRota.length > 0 && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
                <span>
                  <strong>{avisosRota.length} {avisosRota.length === 1 ? 'produto com setor' : 'produtos com setor'} que não existe na loja</strong> — a via de produção{' '}
                  {avisosRota.length === 1 ? 'dele' : 'deles'} sai na impressora padrão da loja.
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => setVerAvisos(true)}>Ver produtos</Button>
              </div>
            )}
            {/* Parear sem reinstalar, parte 2 (pedido do dono de 22/10/2026): o servidor novo não obriga a reinstalar os PCs. */}
            <p className="rounded-md border-l-4 border-input bg-secondary px-3 py-2 text-sm">
              <strong>Trocou o servidor da loja de máquina?</strong> Não reinstale os PCs nem cadastre os equipamentos de novo. Em cada PC
              com o ícone “Regem neste PC” perto do relógio, gere o código da estação dele (<strong>Gerar código</strong>, no Regem do servidor
              da loja, ou no ícone “Regem — servidor da loja”) e digite-o em <strong>Parear com codigo...</strong>, no ícone do PC ou no atalho
              “Regem - parear este PC”. Assim o PC volta a confiar no servidor novo. Se o navegador do PC ainda mostrar erro de certificado, ou
              se o PC não tem o ícone, rode o RegemEdgeSetup.exe nele, no modo Cliente.
            </p>

            <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Em uso', filtro: emUso }} />
            {erroEstado && (
              <p role="alert" className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                Não foi possível atualizar o estado das impressoras
                {estadoLidoEm
                  ? ` — mostrando a leitura das ${estadoLidoEm.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`
                  : ' — a situação delas está como "estado não lido".'}
              </p>
            )}
            {avisoNomes && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                <span className="min-w-0">{avisoNomes}</span>
                <Button type="button" variant="outline" size="sm" onClick={lerCatalogos}>Tentar de novo</Button>
              </div>
            )}
            <Filtros>
              <FiltroBusca id="equipamentos-busca" valor={busca} aoMudar={setBusca} placeholder="Nome do equipamento" />
              <FiltroSelect id="equipamentos-tipo" rotulo="Tipo" todos="Todos os tipos" opcoes={distintos(lista, tipoDe)} valor={filtroTipo} aoMudar={setFiltroTipo} />
              <FiltroSelect id="equipamentos-unidade" rotulo="Unidade" todos="Todas as unidades" opcoes={opcoesPorId(lista, (e) => e.unidadeId, nomeDaLoja)} valor={filtroUnidade} aoMudar={setFiltroUnidade} />
              <FiltroSelect id="equipamentos-setor" rotulo="Setor" todos="Todos os setores" opcoes={opcoesPorId(lista, (e) => e.setorId, (id) => nomeDoSetorDaLista(id, setores, setoresLidos), true)} valor={filtroSetor} aoMudar={setFiltroSetor} />
            </Filtros>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Forma de ver os equipamentos">
              <span className={`text-sm ${texto2}`}>Ver:</span>
              {(['lista', 'pc'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={vista === v}
                  onClick={() => escolherVista(v)}
                  className={`rounded-full border px-3 py-1 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    vista === v ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card hover:bg-secondary'
                  }`}
                >
                  {v === 'lista' ? 'Lista' : 'Por PC'}
                </button>
              ))}
            </div>

            {lista.length === 0 ? (
              <Vazio>Nenhum equipamento cadastrado ainda.</Vazio>
            ) : linhas.length === 0 && !filtrando ? (
              <Vazio>Nenhum equipamento em uso. Os revogados ficam guardados em “Revogados”, acima.</Vazio>
            ) : linhas.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : vista === 'pc' ? (
              <EquipamentosPorPc
                grupos={agruparPorPc(linhas, lista, servidorRede, nomeDaLoja)}
                estado={est}
                todos={lista}
                acoes={acoesDe}
              />
            ) : (
              <ListaDados
                legenda="Equipamentos"
                linhas={linhas}
                chave={(e) => e.id}
                nome={(e) => e.nome}
                colunas={[
                  {
                    titulo: 'Equipamento',
                    celula: (e) => (
                      <NomeComApoio nome={e.nome} apoio={[unidadeDe(e), setorDe(e)].filter(Boolean).join(' · ')}>
                        {ehGogem(e) && <Selo tom="info">Integração GoGeM</Selo>}
                        {e.padrao && <Selo>{e.tipo === 'terminal_ponto' ? 'REP-Software' : 'padrão'}</Selo>}
                      </NomeComApoio>
                    ),
                  },
                  { titulo: 'Tipo', celula: tipoDe },
                  { titulo: 'Ligação', celula: (e) => <span className="break-words">{ligacaoDe(e, lista)}</span> },
                  { titulo: 'Conexão', celula: (e) => <span className="break-words font-mono text-xs">{conexaoDe(e, est)}</span> },
                  { titulo: 'Situação', celula: (e) => { const s = seloDe(e, est, lista); return <Selo tom={s.tom}>{s.rotulo}</Selo>; } },
                ]}
                acoes={acoesDe}
              />
            )}
            {filtrando && linhas.length > 0 && (
              <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
            )}
          </section>
        )}

        {parte === 'fila' && (
          <FilaDeImpressao fila={fila} totais={totaisFila} erro={erroFila} impressoras={lista.filter((e) => e.tipo === 'impressora')} podeReimprimir recarregar={lerFila} />
        )}
        {parte === 'historico' && <HistoricoEquipamentos />}
      </div>

      {form && (
        <EquipamentoForm
          item={form.item}
          todos={lista}
          unidades={unidades}
          setores={setores}
          presenca={presenca}
          categoria={categoria}
          voltarPara={ID_TITULO}
          aoFechar={() => setForm(null)}
          aoCadastrar={(novo, aviso) => {
            setForm(null);
            // A estação, a tela de senhas e o celular do app de atendimento não usam token: pareiam pelo código (no ícone
            // "Regem neste PC" — no instalador só se o PC é novo; na TV, em /senhas; no celular, no app). O diálogo diz onde,
            // pelo que o servidor manda.
            if (['estacao_impressao', 'tela_senhas', 'atendimento', 'ponte_chat'].includes(novo.tipo)) setCodigoDe(novo);
            else setTokenNovo({ nome: novo.nome, token: novo.token, aviso });
            void reload();
          }}
          aoSalvar={() => { setForm(null); toast.success('Equipamento atualizado.'); void reload(); }}
          aoMudarLista={() => void reload()}
        />
      )}
      {tokenNovo && <TokenDoEquipamento nome={tokenNovo.nome} token={tokenNovo.token} aviso={tokenNovo.aviso} voltarPara={ID_TITULO} aoFechar={() => setTokenNovo(null)} />}
      {codigoDe && <CodigoDePareamento equipamento={codigoDe} inicial={codigoDe.inicial} voltarPara={ID_TITULO} aoFechar={() => setCodigoDe(null)} />}
      {telaAjustes && (
        <TelaSenhasGaveta equipamento={telaAjustes} voltarPara={ID_TITULO} aoFechar={() => setTelaAjustes(null)} aoSalvar={() => void reload()} />
      )}
      {novoPc && (
        <NovoPcComImpressora unidades={unidades} unidadeAtual={getUnidadeAtual()} todos={lista} presenca={presenca} voltarPara={ID_TITULO}
          aoFechar={() => { setNovoPc(false); void reload(); }} aoConcluir={() => void reload()} />
      )}
      {reativando && (
        <ReativarEquipamento equipamento={reativando} voltarPara={ID_TITULO} aoFechar={() => setReativando(null)}
          aoReativar={(r, prazo) => {
            setReativando(null);
            // PDV, salão e estação voltam com código novo: o PC pareia de novo.
            // O prazo pela duração (EDGE-R1-113), contado do PEDIDO que o diálogo mediu (EDGE-R2-30): nem o relógio do PC nem a
            // viagem da resposta decidem se o código venceu.
            if (r?.codigo)
              setCodigoDe({ ...r, inicial: { codigo: String(r.codigo), expiraEm: r.expiraEm, onde: r.onde ?? null, prazo } });
            void reload();
          }} />
      )}
      {revogando && <RevogarEquipamento equipamento={revogando} todos={lista} voltarPara={ID_TITULO} aoFechar={() => setRevogando(null)} aoRevogar={() => { setRevogando(null); void reload(); }} />}
      {verAvisos && (
        <Dialogo titulo="Produtos com setor que não existe na loja" aoFechar={() => setVerAvisos(false)} voltarPara={ID_TITULO} largura="lg"
          rodape={<Button type="button" data-foco-inicial onClick={() => setVerAvisos(false)}>Fechar</Button>}>
          <div className="space-y-3 text-sm">
            <p>A via de produção destes produtos sai na impressora padrão da loja. Crie o setor com o mesmo nome na loja para direcionar.</p>
            <ul className="space-y-1">
              {avisosRota.map((a: any) => (
                <li key={`${a.unidadeId}-${a.produtoId}`} className="rounded-md border border-border px-3 py-1.5">
                  <b>{a.produto}</b> <span className={texto2}>— {a.loja} · setor “{a.setor}”</span>
                </li>
              ))}
            </ul>
          </div>
        </Dialogo>
      )}
    </Shell>
  );
}

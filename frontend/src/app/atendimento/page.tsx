'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { BarChart3 } from 'lucide-react';
import { api, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta, useQuantosSobrepostos } from '@/components/ui/sobreposto';
import { FiltroBusca, FiltroSelect, Filtros, semAcento } from '@/components/ui/lista';
import { algarismosDaBusca, casaPeloNumero } from '@/lib/busca-de-conversa';
import { ChipDoCanal } from '@/components/atendimento/chip-do-canal';
import { DecidirCancelamento } from '@/components/atendimento/decidir-cancelamento';
import { DevolucaoPixDoCaso, ehCasoDaDevolucaoPix } from '@/components/atendimento/devolucao-pix-do-caso';
import { RetiradaDoCaso } from '@/components/atendimento/retirada-do-caso';
import { DisputaIfood } from '@/components/atendimento/disputa-ifood';
import { AvaliacaoIfood } from '@/components/atendimento/avaliacao-ifood';
import { Pedido99 } from '@/components/atendimento/pedido-99';
import { ResumoDoRobo, resumoCurto } from '@/components/atendimento/resumo-do-robo';
import { FotoDoCaso } from '@/components/atendimento/foto-do-caso';
import { ChatDoIfood } from '@/components/atendimento/chat-do-ifood';
import { FaixaDaPonte } from '@/components/atendimento/faixa-da-ponte';
import { FaixaDoAtendenteParado } from '@/components/agentes/faixas-dos-agentes';
import { PedidosDeDadosNoAtendimento } from '@/components/dados-da-loja/no-atendimento';
import { AlertaDoAdicionalPix } from '@/components/atendimento/alerta-do-adicional-pix';
import { ConversaDoCaso } from '@/components/atendimento/conversa-do-caso';
import { ChatDaPlataforma } from '@/components/atendimento/chat-da-plataforma';
import { ConversaDoInstagram } from '@/components/atendimento/conversa-do-instagram';
import { EnderecoDepoisQueSaiu } from '@/components/atendimento/endereco-depois-que-saiu';
import { AvisarOEntregador } from '@/components/atendimento/avisar-o-entregador';
import { ListaDeConversas } from '@/components/atendimento/lista-de-conversas';
import { ConversaDoRobo } from '@/components/atendimento/conversa-do-robo';
import { ConversaDoPedido } from '@/components/atendimento/conversa-do-pedido';
import { OQueAconteceu, type MarcaDoCaso } from '@/components/atendimento/o-que-aconteceu';
import { TestarAtendente } from '@/components/atendimento/testar-atendente';
import { ComentariosDoInstagram, ehSemComentarios } from '@/components/atendimento/comentarios-do-instagram';
import { BotaoDosCancelamentos } from '@/components/atendimento/cancelamentos/botao-dos-cancelamentos';
import { BotaoDeQuemTeveProblema } from '@/components/atendimento/problemas/botao-de-quem-teve-problema';
import { ComentarioDoCaso } from '@/components/atendimento/comentario-do-caso';
import { ConversaDoMessenger } from '@/components/atendimento/conversa-do-messenger';
import type { ListaDeComentarios } from '@/lib/comentarios-do-instagram';
import { enderecoDoCaso } from '@/lib/endereco-do-caso';
import { CartaoDoCliente } from '@/components/atendimento/cartao-do-cliente';
import { PremioDeDesculpas } from '@/components/atendimento/premio-de-desculpas';
import { SeloDoNivel } from '@/components/atendimento/selo-do-nivel';
import { PorQueDoNivel } from '@/components/atendimento/por-que-do-nivel';
import { PassouMalDoCaso } from '@/components/atendimento/passou-mal/painel';
import { SINAL_DO_PAINEL } from '@/lib/seguranca-alimentos';
import { HistoricoDaCor } from '@/components/atendimento/historico-da-cor';
import {
  CORES_DO_NIVEL,
  EMOJI_DO_NIVEL,
  NIVEIS,
  NOME_DO_NIVEL,
  alvoTexto,
  nivelDoCaso,
  passouDoAlvo,
  tempoDoAlvo,
  type Nivel,
  type TriagemDaLoja,
} from '@/lib/triagem';
import {
  CASO_DA_PLATAFORMA,
  CASO_DO_CHAT,
  ROTULO_DO_CANAL,
  ROTULO_DO_TIPO,
  STATUS_DO_PEDIDO,
  escaladoDe,
  fraseDoRoboNoCaso,
  hora,
  idDaConversa,
  recadoDe,
  responsavelDe,
  ROTULO_DO_ASSUNTO,
  relerFila,
  resumoDasConversas,
  tempoAte,
  tempoDesde,
  tituloDaConversa,
  tituloDoCaso,
  useFilaDeAtendimento,
  type CasoDaFila,
  type ConversaAgora,
} from '@/lib/atendimento';

// CENTRAL DE ATENDIMENTO — a tela "Atendimento" (Onda 1, PR 1b; protótipo `mockups/regem-central-atendimento.html`,
// aprovado pelo dono em 02/11/2026). Uma fila só com o que precisa de uma pessoa, na ordem do servidor (prazo vencendo,
// urgente, quem espera há mais tempo); o caso ao lado quando a peça tem espaço (≥ 900 px), numa gaveta por cima quando
// não tem — decide-se pelo espaço da área, não pela janela (ERR-219). A fila vem do alerta do Shell (uma leitura só).

// "Conversas agora" (ponte do chat, protótipo v3): as conversas do chat do iFood e da 99 sem caso aberto — só aparece com
// a ponte ligada (na nuvem; no servidor da loja a situação da ponte não vem).
// "Para a abertura" (mig 379, protótipo v10): os recados que o robô deixou fora do horário da equipe — só aparece quando há.
// "📋 Recados" (mig 381, protótipo v12): os recados para o responsável — o servidor só os manda a gerente e presidente.
// A TRIAGEM (Q2, protótipo `mockups/regem-triagem-atendimento.html`, aprovado em 01/12/2026): as situações passam a ser os
// NÍVEIS (com a contagem de cada um) e "Passou do alvo"; o prazo da plataforma virou sinal da triagem (TR-2) — "Com prazo" e
// "Na fila" saem. A cor vem decidida do servidor (`caso.triagem`).
type Sit = 'abertos' | 'n1' | 'n2' | 'n3' | 'n4' | 'n5' | 'alvo' | 'comigo' | 'aguardando' | 'conversas' | 'abertura' | 'responsavel' | 'resolvidos';
const SIT_DO_NIVEL: Record<Nivel, Sit> = { 1: 'n1', 2: 'n2', 3: 'n3', 4: 'n4', 5: 'n5' };
const SITUACOES: { k: Sit; rotulo: string; critico?: boolean; nivel?: Nivel }[] = [
  { k: 'abertos', rotulo: 'Abertos' },
  ...NIVEIS.map((n) => ({ k: SIT_DO_NIVEL[n], rotulo: NOME_DO_NIVEL[n], nivel: n })),
  { k: 'alvo', rotulo: 'Passou do alvo', critico: true },
  { k: 'comigo', rotulo: 'Comigo' },
  { k: 'aguardando', rotulo: 'Aguardando o cliente' },
  { k: 'conversas', rotulo: 'Conversas agora' },
  { k: 'abertura', rotulo: '🌙 Para a abertura' },
  { k: 'responsavel', rotulo: '📋 Recados' },
  { k: 'resolvidos', rotulo: 'Resolvidos hoje' },
];
/** Quem responde no chat da plataforma (e por isso pode assumir a conversa do robô): a gestão — o servidor confere. */
const GESTAO = ['presidente', 'gerente', 'supervisao'];

export default function AtendimentoPage() {
  // `eu` vem do servidor com a fila: marca "Comigo" e "você" (o servidor confere tudo de novo em cada ação).
  const { casos, contagens, lida, erro, eu, ponte, adicionaisPix, recados, paraOResponsavel, equipe, triagem } = useFilaDeAtendimento();
  const [sit, setSit] = useState<Sit>('abertos');
  // O perfil só depois de montar (V35): o botão dos Números é de gerente e presidente.
  const [categoria, setCategoria] = useState<string | null>(null);
  useEffect(() => setCategoria(getCategoria()), []);
  // "🧪 Testar o atendente" (F4, protótipo v13): a gaveta da conversa de teste — gerente e presidente (o servidor confere).
  const [testando, setTestando] = useState(false);
  // "💬 Comentários" (F6, protótipo v15): a gaveta dos comentários dos posts e o número dos sem resposta no botão.
  // `null` = o botão não aparece (sem o Instagram conectado, ou ainda não li); `reconectar` = falta a permissão.
  const [comentando, setComentando] = useState(false);
  const [comentarios, setComentarios] = useState<{ semResposta: number } | 'reconectar' | null>(null);
  const [busca, setBusca] = useState('');
  const [canal, setCanal] = useState('');
  const [tipo, setTipo] = useState('');
  const [quem, setQuem] = useState('');
  const [resolvidos, setResolvidos] = useState<CasoDaFila[] | null>(null);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [folha, setFolha] = useState(false); // o caso aberto por cima (tela estreita)
  const [agora, setAgora] = useState<number | null>(null); // hora só depois de montar (V35)
  const [duplo, setDuplo] = useState(true);
  const corpo = useRef<HTMLDivElement>(null);
  // "Conversas agora": a lista, se o robô do chat está ligado, a conversa aberta e se quem está na tela pode assumir.
  const [conversas, setConversas] = useState<ConversaAgora[] | null>(null);
  const [erroConversas, setErroConversas] = useState(false);
  const [roboResponde, setRoboResponde] = useState(false);
  // O WhatsApp em "Conversas agora": `null` = não entra para quem está na tela (não atende a caixa do WhatsApp).
  const [whatsapp, setWhatsapp] = useState<{ ligado: boolean; lida: boolean } | null>(null);
  // O Direct do Instagram em "Conversas agora" (mig 378): `null` = não entra para quem está na tela (não é da gestão).
  const [instagram, setInstagram] = useState<{ ligado: boolean } | null>(null);
  // O Messenger em "Conversas agora" (mig 386): igual ao Direct.
  const [messenger, setMessenger] = useState<{ ligado: boolean } | null>(null);
  const [conversaSel, setConversaSel] = useState<string | null>(null);
  const [podeAssumir, setPodeAssumir] = useState(false);
  const comPonte = ponte?.ligada === true;
  const comWhatsapp = whatsapp?.ligado === true;
  const comInstagram = instagram?.ligado === true;
  const comMessenger = messenger?.ligado === true;
  // A situação aparece com a ponte do chat ligada OU com o robô do WhatsApp, do Direct ou do Messenger ligado.
  const temConversas = comPonte || comWhatsapp || comInstagram || comMessenger;
  const naConversa = sit === 'conversas';

  useEffect(() => {
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 1000);
    void relerFila();
    // Vindo do sino (`?caso=…`): abre aquele caso.
    const caso = new URLSearchParams(window.location.search).get('caso');
    if (caso) {
      setSelecionado(caso);
      setFolha(true);
    }
    return () => clearInterval(t);
  }, []);

  // Duas colunas só quando a ÁREA tem espaço (ERR-219): mede a peça, não a janela.
  const [largura, setLargura] = useState<number | null>(null);
  useEffect(() => {
    const el = corpo.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setLargura(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Com um diálogo do caso aberto, o arranjo NÃO troca: trocar (coluna × gaveta) remonta o caso e o diálogo fecharia
  // sozinho — girar o tablet com o "Passar o caso" aberto (ERR-347). Fechado o diálogo, vale a largura de agora.
  const sobrepostos = useQuantosSobrepostos();
  const comDialogo = sobrepostos > (duplo ? 0 : folha ? 1 : 0);
  useEffect(() => {
    if (largura === null || comDialogo) return;
    setDuplo(largura >= 900);
  }, [largura, comDialogo]);
  // Com diálogo aberto o arranjo fica segurado e pode não caber (as duas colunas numa tela que estreitou): o fundo, atrás
  // do diálogo, é SEMPRE recortado — sem barra lateral (V45) até o diálogo fechar e a tela trocar de arranjo. Sempre, e
  // não só quando a largura medida já diz que não cabe: a medida chega um quadro DEPOIS da tela estreitar (o
  // ResizeObserver), e nesse quadro a barra aparecia (ERR-401). O diálogo é `fixed`: o recorte não o corta.
  const segurado = comDialogo;

  const lerResolvidos = useCallback(async () => {
    try {
      setResolvidos((await api.atendimentoResolvidos()) as CasoDaFila[]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não consegui ler os resolvidos de hoje.');
      setResolvidos([]);
    }
  }, []);
  useEffect(() => {
    if (sit === 'resolvidos') void lerResolvidos();
  }, [sit, lerResolvidos]);

  // Só a leitura mais nova vale (V64): a de 15 s e a que segue a fila podem se cruzar.
  const leituraDasConversas = useRef(0);
  const lerConversas = useCallback(async () => {
    const n = ++leituraDasConversas.current;
    try {
      const r: any = await api.atendimentoConversasAgora();
      if (n !== leituraDasConversas.current) return;
      setConversas(Array.isArray(r?.conversas) ? (r.conversas as ConversaAgora[]) : []);
      setRoboResponde(r?.roboResponde === true);
      setWhatsapp(r?.whatsapp && typeof r.whatsapp.ligado === 'boolean' ? { ligado: r.whatsapp.ligado, lida: r.whatsapp.lida !== false } : null);
      setInstagram(r?.instagram && typeof r.instagram.ligado === 'boolean' ? { ligado: r.instagram.ligado } : null);
      setMessenger(r?.messenger && typeof r.messenger.ligado === 'boolean' ? { ligado: r.messenger.ligado } : null);
      setErroConversas(false);
    } catch {
      // Falhou: o que já estava fica, marcado como "não li agora" — nunca vira "nenhuma conversa" (V37).
      if (n === leituraDasConversas.current) setErroConversas(true);
    }
  }, []);
  // Ao abrir e sempre que um caso do chat ou do WhatsApp abre ou fecha (a conversa sai daqui quando vira caso e volta quando
  // ele é resolvido); com a ponte ou o robô do WhatsApp ligados, a cada 15 s com a aba à vista. No servidor da loja a rota
  // pede à nuvem (V37) — a falha vira "não li", nunca "nenhuma conversa".
  const casosDasConversas = useMemo(
    () => casos.filter((c) => CASO_DO_CHAT.has(c.tipo) || c.canal === 'whatsapp' || c.canal === 'instagram' || c.canal === 'messenger').map((c) => c.id).join(','),
    [casos],
  );
  useEffect(() => {
    void lerConversas();
  }, [comPonte, casosDasConversas, lerConversas]);
  useEffect(() => {
    if (!temConversas) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void lerConversas();
    }, 15_000);
    return () => clearInterval(t);
  }, [temConversas, lerConversas]);
  // A ponte e o robô do WhatsApp desligados: a situação some e a tela volta para "Abertos".
  useEffect(() => {
    if (!temConversas && sit === 'conversas') setSit('abertos');
  }, [temConversas, sit]);
  // Os recados entraram na fila (a equipe começou): "Para a abertura" some e a tela volta para "Abertos".
  useEffect(() => {
    if (!recados.length && sit === 'abertura') setSit('abertos');
    if (!paraOResponsavel.length && sit === 'responsavel') setSit('abertos');
  }, [recados.length, paraOResponsavel.length, sit]);
  useEffect(() => setPodeAssumir(GESTAO.includes(getCategoria() ?? '')), []);

  const base = sit === 'resolvidos' ? resolvidos ?? [] : sit === 'abertura' ? recados : sit === 'responsavel' ? paraOResponsavel : casos;
  const responsaveis = useMemo(
    () => [...new Map(casos.filter((c) => c.responsavelId).map((c) => [c.responsavelId!, c.responsavelNome ?? 'Alguém'])).entries()],
    [casos],
  );
  const visiveis = useMemo(() => {
    const q = semAcento(busca.trim());
    const qd = algarismosDaBusca(busca);
    return base.filter((c) => {
      if (q && !semAcento(`${tituloDoCaso(c)} ${c.telefone ?? ''} ${c.pedidoNumero ?? ''} ${c.pedidoNaPlataforma ?? ''}`).includes(q) && !casaPeloNumero(c.telefone, qd))
        return false;
      if (canal && c.canal !== canal) return false;
      if (tipo && c.tipo !== tipo) return false;
      if (quem === '-' && c.responsavelId) return false;
      if (quem && quem !== '-' && c.responsavelId !== quem) return false;
      const doNivel = NIVEIS.find((n) => SIT_DO_NIVEL[n] === sit);
      if (doNivel) return nivelDoCaso(c) === doNivel;
      if (sit === 'alvo') return agora != null && passouDoAlvo(c, agora);
      if (sit === 'comigo') return !!eu && c.responsavelId === eu;
      if (sit === 'aguardando') return c.situacao === 'aguardando';
      return true;
    });
  }, [base, busca, canal, tipo, quem, sit, eu, agora]);

  const contagemDe = (k: Sit): number => {
    if (k === 'resolvidos') return contagens?.resolvidosHoje ?? 0;
    if (k === 'abertos') return casos.length;
    const doNivel = NIVEIS.find((n) => SIT_DO_NIVEL[n] === k);
    if (doNivel) return casos.filter((c) => nivelDoCaso(c) === doNivel).length;
    if (k === 'alvo') return agora == null ? 0 : casos.filter((c) => passouDoAlvo(c, agora)).length;
    if (k === 'comigo') return casos.filter((c) => eu && c.responsavelId === eu).length;
    if (k === 'conversas') return conversas?.length ?? 0;
    if (k === 'abertura') return recados.length;
    if (k === 'responsavel') return paraOResponsavel.length;
    return casos.filter((c) => c.situacao === 'aguardando').length;
  };
  const limpar = () => {
    setBusca('');
    setCanal('');
    setTipo('');
    setQuem('');
    setSit('abertos');
  };
  const irPara = (k: Sit) => {
    setSit(k);
    setFolha(false); // o que estava aberto por cima era da outra situação
  };

  // As conversas que passam na busca e no canal (motivo e "com quem" são de caso: nem aparecem nesta situação).
  const conversasVisiveis = useMemo(() => {
    const q = semAcento(busca.trim());
    const qd = algarismosDaBusca(busca);
    return (conversas ?? []).filter(
      (c) =>
        (!q || semAcento(`${tituloDaConversa(c)} ${c.telefone ?? ''}`).includes(q) || casaPeloNumero(c.telefone, qd)) &&
        (!canal || c.canal === canal),
    );
  }, [conversas, busca, canal]);
  const conversa = useMemo(() => (conversas ?? []).find((c) => idDaConversa(c) === conversaSel) ?? null, [conversas, conversaSel]);
  // A conversa aberta virou caso (ou saiu da última hora): na coluna da direita aparece a primeira da lista.
  const conversaNaColuna = conversa ?? conversasVisiveis[0] ?? null;
  const abrirConversa = (id: string) => {
    setConversaSel(id);
    if (!duplo) setFolha(true);
  };
  // Assumiu: a conversa virou caso com a pessoa — a tela vai para "Comigo" com ele aberto. Não deu (outra pessoa assumiu,
  // a conversa saiu do chat): relê as duas listas.
  const depoisDeAssumir = useCallback(
    async (casoId: string | null) => {
      await relerFila();
      void lerConversas();
      if (!casoId) return;
      setSit('comigo');
      setSelecionado(casoId);
      if (!duplo) setFolha(true);
    },
    [duplo, lerConversas],
  );

  const caso = useMemo(
    () => [...casos, ...(resolvidos ?? [])].find((c) => c.id === selecionado) ?? null,
    [casos, resolvidos, selecionado],
  );
  // O caso aberto saiu da lista (resolvido em outra tela): na coluna da direita aparece o primeiro da lista.
  const casoNaColuna = caso ?? visiveis[0] ?? null;

  const depoisDeMudar = useCallback(async () => {
    await relerFila();
    if (sit === 'resolvidos') await lerResolvidos();
  }, [sit, lerResolvidos]);

  const abrir = (id: string) => {
    setSelecionado(id);
    if (!duplo) setFolha(true);
  };

  const abrirVindoDoPedido = (id: string) => {
    limpar();
    setSelecionado(id);
    setFolha(true);
  };

  const total = contagens?.abertos ?? casos.length;
  const veNumeros = categoria === 'presidente' || categoria === 'gerente';

  // Os comentários (F6): gerente e presidente (o servidor confere). Lê o número dos sem resposta ao abrir, ao fechar a
  // gaveta e a cada 2 min com a aba à vista. Sem a conta com a permissão dos comentários (sem Instagram, ou conectado
  // antes dela — a lista diz `permitido: false`) o botão não aparece: o pedido de reconectar fica nos ajustes do Instagram.
  // Falha passageira não esconde o botão que já estava.
  const lerComentarios = useCallback(async () => {
    try {
      const r = (await api.atendimentoComentarios('sem-resposta')) as ListaDeComentarios;
      setComentarios(r?.permitido === false ? null : { semResposta: Number(r?.contagem?.semResposta ?? 0) });
    } catch (e) {
      if (ehSemComentarios(e)) setComentarios('reconectar');
    }
  }, []);
  useEffect(() => {
    if (!veNumeros) return;
    void lerComentarios();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void lerComentarios();
    }, 120_000);
    return () => clearInterval(t);
  }, [veNumeros, lerComentarios]);
  const contarComentarios = useCallback((n: number) => setComentarios({ semResposta: n }), []);
  const nComentarios = comentarios && comentarios !== 'reconectar' ? comentarios.semResposta : 0;
  const resumoConversas = conversas !== null ? resumoDasConversas(conversas, { comWhatsapp, comPonte, roboResponde, comInstagram, comMessenger }) : '';
  // TOPO COMPACTO (item 2 do checkpoint, protótipo v9 — pedido do dono: no PC o atendente via só metade do corpo): a
  // barra do Shell sem o título repetido, com os Números e o selo do teste grátis; uma linha com a contagem, o resumo, a
  // ponte e o chat do iFood (os detalhes a um clique; o que pede ação, logo abaixo); situações numa linha e filtros
  // numa linha. Nada muda no que a fila e o caso fazem.
  return (
    <Shell
      title="Atendimento"
      compacto
      actions={
        // Os Números do atendimento (item 8) e o teste do atendente (F4): só gerente e presidente — o servidor confere.
        veNumeros && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {comentarios !== null && (
              <button
                type="button"
                id="bt-comentarios"
                onClick={() => setComentando(true)}
                aria-label={comentarios === 'reconectar' ? 'Comentários do Instagram: precisa reconectar' : `Comentários do Instagram: ${nComentarios} sem resposta`}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span aria-hidden="true">💬</span>
                Comentários
                {comentarios === 'reconectar' ? (
                  <span aria-hidden="true" className="grid h-5 min-w-5 place-items-center rounded-full bg-warn/20 px-1.5 text-xs font-bold">
                    !
                  </span>
                ) : nComentarios > 0 ? (
                  <span aria-hidden="true" className="grid h-5 min-w-5 place-items-center rounded-full bg-warn/20 px-1.5 text-xs font-bold" data-conta-comentarios>
                    {nComentarios}
                  </span>
                ) : null}
              </button>
            )}
            <button
              type="button"
              id="bt-testar-atendente"
              onClick={() => setTestando(true)}
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true">🧪</span>
              Testar o atendente
            </button>
            <BotaoDosCancelamentos />
            <BotaoDeQuemTeveProblema />
            <Link
              href="/atendimento/numeros"
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BarChart3 className="h-4 w-4" aria-hidden="true" />
              Números do atendimento
            </Link>
          </div>
        )
      }
    >
      {testando && <TestarAtendente aoFechar={() => setTestando(false)} />}
      {comentando && (
        <ComentariosDoInstagram
          podeAgir={veNumeros}
          aoContar={contarComentarios}
          aoFechar={() => {
            setComentando(false);
            void lerComentarios();
          }}
          aoAbrirCaso={(id) => {
            setComentando(false);
            setSit('abertos');
            abrir(id);
          }}
        />
      )}
      <div className="space-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-topo-atendimento>
          <h2 className="whitespace-nowrap font-display text-xl font-bold">
            {total} {total === 1 ? 'caso aberto' : 'casos abertos'}
          </h2>
          <p className="min-w-0 flex-1 basis-72 text-sm text-secondary-foreground" role="status" aria-live="polite">
            {/* A triagem: o que pede atenção agora (Imediato e Muito urgente), o que passou do alvo e quem não tem ninguém. */}
            {lida ? `${resumoDaTriagem(casos, agora)} · ` : ''}
            {whatsapp ? 'a conversa inteira do WhatsApp fica em ' : 'o que o robô atende sozinho no WhatsApp fica em '}
            <Link href="/whatsapp" className="whitespace-nowrap font-semibold text-foreground underline underline-offset-2">
              Delivery › WhatsApp
            </Link>
          </p>

          {/* A ponte do chat do iFood e da 99 (mig 366): ligada = selo; sem sinal = o aviso logo abaixo. Vem com a fila. */}
          <FaixaDaPonte ponte={ponte} agora={agora} />

          {/* O chat oficial do iFood (PR 5): só aparece com o widget da distribuição e o iFood ligado na empresa. */}
          <ChatDoIfood />
        </div>

        <FaixaDoAtendenteParado />

        {/* Fora do horário da equipe (mig 379, protótipo v10): um aviso calmo — o robô segue; o recado espera a abertura. */}
        {equipe?.modo === 'loja' && !equipe.atendendo && (
          <p role="status" data-fora-do-horario className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-info/30 bg-info/10 px-3 py-2 text-sm text-foreground">
            <span className="whitespace-nowrap rounded-full bg-info/15 px-2 py-0.5 text-xs font-bold">🌙 Fora do horário da equipe</span>
            <span className="min-w-0 flex-1 basis-64 break-words">
              O robô segue atendendo. O que ele passaria para a equipe vira recado e entra na fila{' '}
              {equipe.voltaTexto ? `${equipe.voltaTexto}, quando a equipe começa` : 'quando a equipe começa'}, sem tocar nada agora.
            </span>
          </p>
        )}

        {/* "Segure o pedido" (mig 373): o robô pôs item num pedido já pago e espera o Pix. Fora da fila; vem com ela. */}
        <AlertaDoAdicionalPix alertas={adicionaisPix} agora={agora} />

        {/* Quem pediu os próprios dados pelo WhatsApp (mig 624): o mesmo pedido de Configurações › Dados e câmeras, com o mesmo prazo. */}
        <PedidosDeDadosNoAtendimento />

        <div className="flex flex-wrap gap-2" role="group" aria-label="Situação">
          {SITUACOES.filter((s) => (s.k !== 'conversas' || temConversas) && (s.k !== 'abertura' || recados.length > 0) && (s.k !== 'responsavel' || paraOResponsavel.length > 0)).map((s) => {
            const ligada = sit === s.k;
            return (
              <button
                key={s.k}
                type="button"
                aria-pressed={ligada}
                onClick={() => irPara(s.k)}
                className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  ligada ? 'border-foreground bg-foreground text-background' : 'border-input bg-card text-secondary-foreground hover:text-foreground'
                }`}
              >
                {s.nivel ? <span aria-hidden="true">{EMOJI_DO_NIVEL[s.nivel]}</span> : null}
                {s.rotulo}
                <span
                  className={`rounded-full px-2 py-px font-mono text-xs ${
                    ligada
                      ? 'bg-background/20 text-background'
                      : s.nivel
                        ? CORES_DO_NIVEL[s.nivel].contagem
                        : s.critico && contagemDe(s.k)
                          ? 'bg-destructive/15 text-foreground'
                          : 'bg-secondary text-foreground'
                  }`}
                >
                  {/* "Conversas agora" antes da 1ª leitura: "…", nunca 0 — não ter lido não é não ter conversa (V37). */}
                  {s.k === 'conversas' && conversas === null ? '…' : contagemDe(s.k)}
                </span>
              </button>
            );
          })}
        </div>

        <Filtros emLinha>
          <FiltroBusca id="busca-atendimento" valor={busca} aoMudar={setBusca} placeholder="Buscar cliente, pedido ou telefone" />
          <FiltroSelect
            id="filtro-canal"
            rotulo="Canal"
            valor={canal}
            aoMudar={setCanal}
            todos="Todos"
            opcoes={Object.entries(ROTULO_DO_CANAL).map(([v, rotulo]) => ({ v, rotulo }))}
          />
          {!naConversa && (
            <>
              <FiltroSelect
                id="filtro-motivo"
                rotulo="Motivo"
                valor={tipo}
                aoMudar={setTipo}
                todos="Todos"
                opcoes={Object.entries(ROTULO_DO_TIPO).map(([v, rotulo]) => ({ v, rotulo }))}
              />
              <FiltroSelect
                id="filtro-quem"
                rotulo="Com quem"
                valor={quem}
                aoMudar={setQuem}
                todos="Qualquer um"
                opcoes={[{ v: '-', rotulo: 'Ninguém ainda' }, ...responsaveis.map(([v, nome]) => ({ v, rotulo: v === eu ? `${nome} (você)` : nome }))]}
              />
            </>
          )}
        </Filtros>

        <div
          ref={corpo}
          className={`${duplo ? 'grid grid-cols-[minmax(300px,380px)_minmax(0,1fr)] items-start gap-4' : 'space-y-2'}${segurado ? ' overflow-hidden' : ''}`}
        >
          <section aria-labelledby="titulo-fila" className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-0.5">
              <h3 id="titulo-fila" className="font-display text-base font-bold">
                {sit === 'resolvidos' ? 'Resolvidos hoje' : naConversa ? 'Conversas agora' : 'Fila'}
              </h3>
              {naConversa ? (
                <span className="text-xs text-secondary-foreground">
                  {[comWhatsapp ? 'WhatsApp' : '', comInstagram ? 'Direct do Instagram' : '', comMessenger ? 'Messenger' : '', comPonte ? 'chat do iFood e da 99' : ''].filter(Boolean).join(', ')} · última hora · sem caso aberto
                  {/* De onde vêm as conversas e quantas o robô atende (antes no resumo do topo — protótipo v9). */}
                  {resumoConversas ? ` · ${resumoConversas}` : ''}
                </span>
              ) : (
                sit !== 'resolvidos' && (
                  <span className="text-xs text-secondary-foreground">Ordem: o nível e, dentro dele, quem espera há mais tempo</span>
                )
              )}
            </div>
            {naConversa ? (
              <ListaDeConversas
                conversas={conversas === null ? null : conversasVisiveis}
                erro={erroConversas}
                vazioPorFiltro={(conversas?.length ?? 0) > 0}
                roboResponde={roboResponde}
                comWhatsapp={comWhatsapp}
                erroWhatsapp={whatsapp?.lida === false}
                selecionada={duplo ? (conversaNaColuna ? idDaConversa(conversaNaColuna) : null) : conversaSel}
                agora={agora}
                aoAbrir={abrirConversa}
                aoLimpar={() => {
                  setBusca('');
                  setCanal('');
                }}
              />
            ) : (
              <ListaDaFila
                casos={visiveis}
                lida={sit === 'resolvidos' ? resolvidos !== null : lida}
                erro={sit !== 'resolvidos' && erro}
                vazioPorFiltro={base.length > 0}
                selecionado={duplo ? casoNaColuna?.id ?? null : selecionado}
                agora={agora}
                eu={eu}
                aoAbrir={abrir}
                aoLimpar={limpar}
                agrupar={sit !== 'resolvidos' && sit !== 'abertura' && sit !== 'responsavel'}
                triagemDaLoja={triagem}
              />
            )}
          </section>

          {duplo && naConversa && (
            <div className="min-w-0">
              {conversaNaColuna ? (
                <Card className="min-w-0">
                  <ConversaDoRobo
                    key={idDaConversa(conversaNaColuna)}
                    conversa={conversaNaColuna}
                    roboResponde={roboResponde}
                    podeAssumir={podeAssumir}
                    aoAssumir={depoisDeAssumir}
                  />
                </Card>
              ) : (
                <div className="rounded-lg border border-dashed border-input bg-card px-4 py-10 text-center text-sm text-secondary-foreground">
                  {conversas === null ? 'Carregando…' : 'Quando alguém escrever no chat do iFood ou da 99, a conversa abre aqui.'}
                </div>
              )}
            </div>
          )}
          {duplo && !naConversa && (
            <div className="min-w-0">
              {casoNaColuna ? (
                <Card className="min-w-0">
                  <Caso caso={casoNaColuna} agora={agora} eu={eu} aoMudar={depoisDeMudar} />
                </Card>
              ) : (
                <div className="rounded-lg border border-dashed border-input bg-card px-4 py-10 text-center text-sm text-secondary-foreground">
                  {lida ? 'Quando chegar um caso, ele abre aqui.' : 'Carregando…'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* `?pedido=`: a conversa do pedido do iFood e da 99, aberta pelo Painel do Delivery. */}
      <ConversaDoPedido aoAbrirCaso={abrirVindoDoPedido} />

      {!duplo && folha && naConversa && conversa && (
        <Gaveta titulo={tituloDaConversa(conversa)} media aoFechar={() => setFolha(false)} fecharNoFundo>
          <ConversaDoRobo
            key={idDaConversa(conversa)}
            conversa={conversa}
            roboResponde={roboResponde}
            podeAssumir={podeAssumir}
            aoAssumir={depoisDeAssumir}
            semTitulo
          />
        </Gaveta>
      )}
      {!duplo && folha && !naConversa && caso && (
        <Gaveta titulo={tituloDoCaso(caso)} media aoFechar={() => setFolha(false)} fecharNoFundo>
          <Caso caso={caso} agora={agora} eu={eu} aoMudar={depoisDeMudar} semTitulo />
        </Gaveta>
      )}
    </Shell>
  );
}

function ListaDaFila({
  casos,
  lida,
  erro,
  vazioPorFiltro,
  selecionado,
  agora,
  eu,
  aoAbrir,
  aoLimpar,
  agrupar = false,
  triagemDaLoja,
}: {
  casos: CasoDaFila[];
  lida: boolean;
  erro: boolean;
  vazioPorFiltro: boolean;
  selecionado: string | null;
  agora: number | null;
  eu: string | null;
  aoAbrir: (id: string) => void;
  aoLimpar: () => void;
  /** A triagem: a fila em grupos por nível (o cabeçalho com o alvo e quantos) — a ordem é a do servidor. */
  agrupar?: boolean;
  triagemDaLoja: TriagemDaLoja;
}) {
  if (erro && !casos.length) {
    return (
      <div className="rounded-lg border border-dashed border-input bg-card px-4 py-8 text-center text-sm" role="status">
        <p className="font-semibold">Não consegui ler a fila agora.</p>
        <p className="text-secondary-foreground">Os casos continuam guardados. Tento de novo em instantes.</p>
        <Button type="button" variant="outline" className="mt-3" onClick={() => void relerFila()}>
          Tentar agora
        </Button>
      </div>
    );
  }
  if (!lida) return <p className="px-1 py-6 text-center text-sm text-secondary-foreground">Carregando…</p>;
  if (!casos.length) {
    return vazioPorFiltro ? (
      <div className="rounded-lg border border-dashed border-input bg-card px-4 py-8 text-center text-sm" role="status">
        <p className="font-semibold">Nenhum caso com este filtro.</p>
        <Button type="button" variant="outline" className="mt-3" onClick={aoLimpar}>
          Limpar filtros
        </Button>
      </div>
    ) : (
      <div className="rounded-lg border border-dashed border-input bg-card px-4 py-8 text-center text-sm" role="status">
        <p className="text-2xl" aria-hidden="true">🎉</p>
        <p className="font-semibold">Ninguém esperando.</p>
        <p className="text-secondary-foreground">Quando alguém precisar de uma pessoa, o caso aparece aqui e o sino toca.</p>
      </div>
    );
  }
  const item = (c: CasoDaFila) => {
        const atual = selecionado === c.id;
        const prazo = c.prazoEm && agora ? tempoAte(c.prazoEm, agora) : '';
        const quem = c.responsavelId ? `com ${c.responsavelId === eu ? 'você' : c.responsavelNome ?? 'alguém'}` : 'ninguém pegou';
        const nivel = nivelDoCaso(c);
        const tempo = agora ? tempoDoAlvo(c, agora) : null;
        return (
          <li key={c.id}>
            <button
              type="button"
              aria-current={atual ? 'true' : undefined}
              onClick={() => aoAbrir(c.id)}
              className={`block w-full rounded-lg border border-l-4 border-border bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                CORES_DO_NIVEL[nivel].faixa
              } ${atual ? 'ring-1 ring-primary' : 'hover:border-secondary-foreground'}`}
            >
              {/* A triagem: o nível (o nome sempre escrito) e o tempo até o alvo na primeira linha (TR-1). */}
              {c.situacao !== 'resolvido' && (
                <span className="mb-1 flex flex-wrap items-center gap-1.5">
                  <SeloDoNivel nivel={nivel} />
                  {tempo && (
                    <span
                      className={`font-mono text-xs font-bold ${tempo.tom === 'passou' ? 'text-destructive' : tempo.tom === 'perto' ? 'text-warn' : 'text-secondary-foreground'}`}
                      data-tempo-alvo
                    >
                      {tempo.texto}
                    </span>
                  )}
                </span>
              )}
              <span className="flex flex-wrap items-center gap-1.5">
                <ChipDoCanal canal={c.canal} />
                <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold text-secondary-foreground">
                  {ROTULO_DO_TIPO[c.tipo] ?? 'Atendimento'}
                </span>
                {c.situacao === 'aguardando' && (
                  <span className="rounded-full bg-info/15 px-2 py-0.5 text-xs font-bold text-foreground">Aguardando o cliente</span>
                )}
                {/* O recado da noite (mig 379): esperando a abertura, ou já na fila com a hora em que chegou. */}
                {recadoDe(c) && (
                  <span className="rounded-full bg-info/15 px-2 py-0.5 text-xs font-bold text-foreground" data-recado>
                    {c.situacao === 'abertura'
                      ? `🌙 Entra na fila${recadoDe(c)?.ate ? ` às ${hora(recadoDe(c)?.ate)}` : ' na abertura'}`
                      : `🌙 Recado das ${hora(recadoDe(c)?.em)}`}
                  </span>
                )}
                {/* O recado para o responsável (mig 381): o assunto que não é pedido. */}
                {responsavelDe(c) && (
                  <span className="rounded-full bg-info/15 px-2 py-0.5 text-xs font-bold text-foreground" data-responsavel>
                    📋 {ROTULO_DO_ASSUNTO[responsavelDe(c)?.assunto ?? ''] ?? 'Recado'}
                  </span>
                )}
                {/* Ninguém pegou no tempo do ajuste (mig 353): o gerente foi avisado. */}
                {escaladoDe(c) && <span className="rounded-full bg-warn/15 px-2 py-0.5 text-xs font-bold text-foreground">⏰ Gerente avisado</span>}
                <span className="ml-auto flex items-center gap-2 font-mono text-sm font-bold">
                  {prazo && <span className={prazo === 'venceu' || (c.prazoEm && new Date(c.prazoEm).getTime() - (agora ?? 0) < 120_000) ? 'text-destructive' : 'text-foreground'}>{prazo}</span>}
                  {c.posicao ? <span>{c.posicao}º</span> : null}
                </span>
              </span>
              <span className="mt-1 block break-words font-bold">{tituloDoCaso(c)}</span>
              {(resumoCurto(c.detalhe?.robo) ?? c.mensagem) && (
                <span className="mt-0.5 line-clamp-2 block break-words text-sm text-secondary-foreground">{resumoCurto(c.detalhe?.robo) ?? c.mensagem}</span>
              )}
              <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-secondary-foreground">
                <span>
                  {c.situacao === 'resolvido'
                    ? `resolvido às ${hora(c.resolvidoEm)}${c.resolvidoPorNome ? ` por ${c.resolvidoPorNome}` : ''}`
                    : c.situacao === 'abertura'
                      ? `recebido às ${hora(recadoDe(c)?.em)} · o cliente sabe quando a equipe volta`
                      : c.situacao === 'responsavel'
                        ? `recado para o responsável · recebido às ${hora(responsavelDe(c)?.em ?? c.criadoEm)} · o robô segue na conversa`
                        : quem}
                </span>
                {c.situacao !== 'resolvido' && c.situacao !== 'abertura' && c.situacao !== 'responsavel' && agora && <span>esperando há {tempoDesde(c.criadoEm, agora)}</span>}
              </span>
              {/* O "por quê" curto do nível (o sinal mais urgente, a subida pela espera ou o que a IA disse). */}
              {c.situacao !== 'resolvido' && c.triagem?.porque && (
                <span className="mt-1 block break-words text-xs text-secondary-foreground">
                  <b className="text-foreground">Por quê:</b> {c.triagem.porque}
                </span>
              )}
            </button>
          </li>
        );
  };
  const aviso = erro ? <p className="text-xs text-destructive">Não consegui atualizar agora; mostrando a última leitura.</p> : null;
  if (!agrupar) {
    return (
      <div className="space-y-2">
        {aviso}
        <ul className="space-y-2" aria-label="Casos">
          {casos.map(item)}
        </ul>
      </div>
    );
  }
  // Em grupos por nível, na ordem do servidor (o nível e, dentro dele, quem espera há mais tempo).
  const grupos = NIVEIS.map((n) => [n, casos.filter((c) => nivelDoCaso(c) === n)] as const).filter(([, l]) => l.length);
  return (
    <div className="space-y-3">
      {aviso}
      {grupos.map(([n, lista]) => (
        <section key={`grupo-${n}`} aria-labelledby={`grupo-nivel-${n}`} className="space-y-2">
          <h4 id={`grupo-nivel-${n}`} className="flex flex-wrap items-center gap-2 px-0.5 text-xs text-secondary-foreground">
            <SeloDoNivel nivel={n} />
            <span>
              alvo: {alvoTexto(n, triagemDaLoja)} · {lista.length} {lista.length === 1 ? 'caso' : 'casos'}
            </span>
          </h4>
          <ul className="space-y-2" aria-label={`Casos ${NOME_DO_NIVEL[n]}`}>
            {lista.map(item)}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** O resumo do topo pela triagem: o que pede atenção agora (Imediato e Muito urgente), o que passou do alvo e sem ninguém. */
function resumoDaTriagem(casos: CasoDaFila[], agora: number | null): string {
  const pedem = casos.filter((c) => nivelDoCaso(c) <= 2).length;
  const passaram = agora == null ? 0 : casos.filter((c) => passouDoAlvo(c, agora)).length;
  const sem = casos.filter((c) => c.situacao === 'fila').length;
  return `${pedem} ${pedem === 1 ? 'pede' : 'pedem'} atenção agora (Imediato e Muito urgente) · ${passaram} ${passaram === 1 ? 'passou' : 'passaram'} do alvo · ${sem} sem ninguém`;
}

function Caso({
  caso: c,
  agora,
  eu,
  aoMudar,
  semTitulo = false,
}: {
  caso: CasoDaFila;
  agora: number | null;
  eu: string | null;
  aoMudar: () => Promise<void>;
  semTitulo?: boolean;
}) {
  const [passando, setPassando] = useState(false);
  const [resolvendo, setResolvendo] = useState(false);
  // "O que aconteceu?" no Resolver (Números do atendimento): só vai junto se a pessoa mexeu.
  const [marca, setMarca] = useState<{ marca: MarcaDoCaso; mexeu: boolean }>({ marca: null, mexeu: false });
  useEffect(() => {
    if (resolvendo) setMarca({ marca: null, mexeu: false }); // cada vez que o diálogo abre, começa do que está gravado
  }, [resolvendo, c.id]);
  const [enviando, setEnviando] = useState(false);
  const [podeResponder, setPodeResponder] = useState(false);
  // O rascunho que um bloco do caso leva ao campo da conversa ("Não dá: responder ao cliente"); `n` reaplica o mesmo texto.
  const [rascunho, setRascunho] = useState<{ texto: string; n: number } | null>(null);
  useEffect(() => setRascunho(null), [c.id]); // outro caso: o rascunho do anterior não vai junto
  const endereco = c.tipo === 'mudanca' ? enderecoDoCaso(c.detalhe) : null;
  // Quem responde pelo WhatsApp é a gestão (a caixa de conversas é de presidente, gerente e supervisão — o servidor confere).
  useEffect(() => setPodeResponder(['presidente', 'gerente', 'supervisao'].includes(getCategoria() ?? '')), []);
  const aberto = c.situacao !== 'resolvido';
  const meu = !!eu && c.responsavelId === eu;
  // O chat do iFood e da 99 pela ponte (Etapa 2): no caso que nasceu de uma mensagem no chat, sempre; na disputa e no pedido da
  // 99, com a ponte ligada (a conversa do mesmo pedido). Na fila do servidor da loja a situação da ponte não vem — só os do chat.
  const { ponte, triagem } = useFilaDeAtendimento();
  const daPlataforma = c.canal === 'ifood' || c.canal === '99food';
  const comChat = daPlataforma && (CASO_DO_CHAT.has(c.tipo) || (CASO_DA_PLATAFORMA.has(c.tipo) && ponte?.ligada === true));
  // "Passei mal" (mig 637): o painel do que fazer e do que a loja já sabe. `semPainel`: o caso em que ele disse que não vale (a peça está
  // desligada, a pessoa não alcança), e a tela fica a de sempre.
  const [semPainel, setSemPainel] = useState<string | null>(null);
  const passouMal = !!c.triagem?.sinais?.some((s) => s.codigo === SINAL_DO_PAINEL);

  async function fazer(fn: () => Promise<unknown>, ok: string) {
    if (enviando) return;
    setEnviando(true);
    try {
      await fn();
      toast.success(ok);
      await aoMudar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível concluir.');
      await aoMudar();
    } finally {
      setEnviando(false);
    }
  }
  const prazo = c.prazoEm && agora ? tempoAte(c.prazoEm, agora) : '';

  return (
    <article className="min-w-0" aria-label={tituloDoCaso(c)}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-1.5">
            {aberto && <SeloDoNivel nivel={nivelDoCaso(c)} />}
            <ChipDoCanal canal={c.canal} />
            <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold text-secondary-foreground">{ROTULO_DO_TIPO[c.tipo] ?? 'Atendimento'}</span>
          </div>
          {!semTitulo && <h3 className="mt-1 break-words font-display text-lg font-bold">{tituloDoCaso(c)}</h3>}
          <p className="break-words text-sm text-secondary-foreground">
            {c.telefone ? `${c.telefone} · ` : ''}
            {!aberto ? 'resolvido' : c.responsavelId ? `com ${meu ? 'você' : c.responsavelNome ?? 'alguém'}` : 'ninguém pegou ainda'}
          </p>
        </div>
        {aberto && c.tipo !== 'cancelamento' && (
          <div className="flex flex-wrap gap-2">
            {!meu && (
              <Button type="button" disabled={enviando || (!!c.responsavelId && !meu)} onClick={() => fazer(() => api.atendimentoPegar(c.id), 'O caso é seu.')}>
                Pegar para mim
              </Button>
            )}
            <Button type="button" variant="outline" disabled={enviando} onClick={() => setPassando(true)}>
              Passar
            </Button>
            {/* Disputa do iFood e pedido da 99 se resolvem pela resposta à plataforma (ou pelo prazo): "aguardar" e
                "resolver" à mão os esconderiam. */}
            {!CASO_DA_PLATAFORMA.has(c.tipo) && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={enviando}
                  aria-pressed={c.situacao === 'aguardando'}
                  onClick={() =>
                    fazer(
                      () => api.atendimentoAguardar(c.id, c.situacao !== 'aguardando'),
                      c.situacao === 'aguardando' ? 'O caso voltou para você.' : 'Aguardando o cliente: o caso volta quando ele responder.',
                    )
                  }
                >
                  {c.situacao === 'aguardando' ? 'Parar de aguardar' : 'Aguardar o cliente'}
                </Button>
                <Button type="button" className="bg-ok text-foreground hover:bg-ok/90" disabled={enviando} onClick={() => setResolvendo(true)}>
                  Resolver
                </Button>
              </>
            )}
          </div>
        )}
      </header>

      <div className="space-y-4 p-4">
        {/* A TRIAGEM (Q2): por que este nível — a IA, os sinais, a espera, a mudança à mão — com "Mudar o nível". */}
        {c.triagem && <PorQueDoNivel key={`por-que-${c.id}`} caso={c} agora={agora} triagemDaLoja={triagem} aoMudar={aoMudar} />}

        {passouMal && (
          <PassouMalDoCaso
            key={`passou-mal-${c.id}`}
            casoId={c.id}
            aoFicarDeFora={() => setSemPainel(c.id)}
            aoFalar={
              aberto && podeResponder && ((c.telefone && c.canal === 'whatsapp') || comChat) ? (texto) => setRascunho((r) => ({ texto, n: (r?.n ?? 0) + 1 })) : undefined
            }
          />
        )}

        {c.tipo === 'disputa' && c.detalhe?.disputa ? (
          <DisputaIfood caso={c} agora={agora} aoMudar={aoMudar} />
        ) : c.tipo === 'avaliacao' && c.detalhe?.avaliacao ? (
          <AvaliacaoIfood caso={c} aoMudar={aoMudar} />
        ) : (c.tipo === 'cancelamento_99' || c.tipo === 'reembolso_99') && c.detalhe?.pedido99 ? (
          <Pedido99 caso={c} agora={agora} aoMudar={aoMudar} />
        ) : (
          <>
            {prazo && aberto && (
              <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-4 py-3 ${prazo === 'venceu' ? 'border-destructive/40 bg-destructive/10' : 'border-warn/40 bg-warn/10'}`}>
                <span className="font-mono text-3xl font-bold leading-none">{prazo}</span>
                <span className="min-w-0 flex-1 basis-52 text-sm">
                  Até {hora(c.prazoEm)}{' '}
                  {c.detalhe?.mudancaPeloApp
                    ? 'para aceitar ou recusar no Gestor do iFood. Sem resposta, o pedido segue como estava.'
                    : 'para responder. Passado o prazo, a plataforma decide sozinha.'}
                </span>
              </div>
            )}

            {/* "O que a foto mostra" (mig 442, F5): a foto que a IA leu antes de o robô chamar a equipe. */}
            <FotoDoCaso foto={c.detalhe?.foto} />

            {/* O cartão do cliente (F6b do plano do perfil): só com o módulo "Perfil do cliente" ligado. */}
            <CartaoDoCliente casoId={c.id} />

            {/* O prêmio de desculpas do Clube (A1b): só com o gatilho "Depois de uma reclamação" ligado. */}
            {/* No "passei mal", com o painel na tela, não: dar um prêmio parece admitir, e quem decide isso é o dono. */}
            {(!passouMal || semPainel === c.id) && <PremioDeDesculpas casoId={c.id} />}

            {/* O resumo do robô (PR 4) no lugar do texto corrido; o texto inteiro (com o que foi somado depois) fica a um clique. */}
            {c.detalhe?.robo && resumoCurto(c.detalhe.robo) ? (
              <div>
                <ResumoDoRobo robo={c.detalhe.robo} />
                {c.mensagem && (
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-xs font-semibold text-secondary-foreground">Ver tudo o que o robô anotou</summary>
                    <p className="mt-1 whitespace-pre-line break-words">{c.mensagem}</p>
                  </details>
                )}
              </div>
            ) : c.tipo === 'chat' ? null : (
              <section className="rounded-lg border border-border bg-secondary/40 p-3">
                <h4 className="mb-1 font-display text-sm font-bold">O que o cliente precisa</h4>
                {c.mensagem ? (
                  <p className="whitespace-pre-line break-words text-sm">{c.mensagem}</p>
                ) : (
                  <p className="text-sm text-secondary-foreground">O caso chegou sem descrição.</p>
                )}
              </section>
            )}
          </>
        )}

        {c.tipo === 'cancelamento' && aberto && (
          <section className="space-y-2">
            <h4 className="font-display text-sm font-bold">Responder ao pedido de cancelamento</h4>
            <DecidirCancelamento caso={c} aoDecidir={() => void aoMudar()} />
          </section>
        )}

        {/* A retirada que ninguém buscou (mig 629): falar, ligar, esperar mais 10 minutos ou cancelar com o motivo que conta. */}
        {c.tipo === 'retirada' && aberto && c.pedidoId && (
          <RetiradaDoCaso
            key={`retirada-${c.id}`}
            caso={c}
            agora={agora ?? 0}
            aoMudar={aoMudar}
            aoFalar={c.telefone && c.canal === 'whatsapp' && podeResponder ? (texto) => setRascunho((r) => ({ texto, n: (r?.n ?? 0) + 1 })) : undefined}
          />
        )}

        {/* A devolução no Pix que não saiu (mig 557): conferir no banco, "Já devolvi à mão" e "Tentar de novo pelo Regem". */}
        {aberto && ehCasoDaDevolucaoPix(c) && <DevolucaoPixDoCaso key={`devolucao-pix-${c.id}`} casoId={c.id} aoMudar={aoMudar} />}

        {/* O endereço novo do pedido que já saiu (PR 3b-2): o robô anotou; a equipe muda e avisa o entregador. */}
        {endereco && (
          <EnderecoDepoisQueSaiu
            caso={c}
            endereco={endereco}
            aberto={aberto}
            aoMudar={aoMudar}
            aoResponder={
              c.telefone && c.canal === 'whatsapp' && aberto && podeResponder
                ? (texto) => setRascunho((r) => ({ texto, n: (r?.n ?? 0) + 1 }))
                : undefined
            }
          />
        )}

        {(c.pedidoNumero || c.pedidoNaPlataforma) && (
          <section className="rounded-lg border border-border p-3 text-sm">
            <h4 className="mb-1 font-display text-sm font-bold">Pedido ligado</h4>
            <p className="break-words">
              {c.canal === 'ifood' || c.canal === '99food'
                ? `${c.canal === 'ifood' ? 'iFood' : '99Food'} ${c.pedidoNaPlataforma ?? ''}${c.pedidoNumero ? ` · #${c.pedidoNumero} na loja` : ''}`
                : `#${c.pedidoNumero}`}
              {c.pedidoStatus ? ` · ${STATUS_DO_PEDIDO[c.pedidoStatus] ?? c.pedidoStatus}` : ''}
            </p>
            <Link href="/delivery" className="mt-1 inline-block font-semibold text-foreground underline underline-offset-2">
              Ver no painel do Delivery
            </Link>
          </section>
        )}

        {/* O entregador do pedido (mig 391): os avisos que ele recebeu no app, o que fez e "Avisar o entregador". */}
        {/* CHAVE ÚNICA por peça (ERR-514, 17/11/2026): as seis peças abaixo usavam a MESMA chave (`c.id`) e são irmãs — o
            React perdia a cópia antiga sem desmontá-la quando uma aparecia ou sumia: ela ficava na tela, congelada (as
            linhas "Too Many Requests" empilhadas), e o relógio dela seguia lendo o servidor até o 429. O `check:atendimento`
            reprova chave repetida aqui. */}
        {c.pedidoId && <AvisarOEntregador key={`entregador-${c.id}`} caso={c} aberto={aberto} />}

        {/* O chat do iFood e da 99 pela ponte (Etapa 2): a conversa do pedido e a resposta, que a ponte digita no chat. */}
        {comChat && <ChatDaPlataforma key={`chat-${c.id}`} caso={c} aberto={aberto} podeResponder={podeResponder} rascunho={rascunho} />}

        {/* O Instagram Direct (mig 377): a conversa e a resposta pela conta da loja, dentro da janela de 24 h. */}
        {c.tipo === 'instagram' && <ConversaDoInstagram key={`instagram-${c.id}`} caso={c} aberto={aberto} podeResponder={podeResponder} />}

        {/* O comentário no post (F6, mig 384): o post, o comentário e as ações — responder no post, no Direct, esconder. */}
        {c.tipo === 'instagram_comentario' && <ComentarioDoCaso key={`comentario-${c.id}`} caso={c} />}

        {/* O Messenger da página do Facebook (mig 386): a conversa e a resposta pela página, dentro da janela de 24 h. */}
        {c.tipo === 'messenger' && <ConversaDoMessenger key={`messenger-${c.id}`} caso={c} aberto={aberto} podeResponder={podeResponder} />}

        {/* A conversa dentro do caso (2B): quem responde pelo WhatsApp é a gestão — a caixa de conversas confere. */}
        {c.telefone && c.canal === 'whatsapp' && aberto && podeResponder && <ConversaDoCaso key={`whatsapp-${c.id}`} caso={c} rascunho={rascunho} />}
        {c.telefone && c.canal === 'whatsapp' && aberto && !podeResponder && (
          <section className="rounded-lg border border-border p-3 text-sm">
            <h4 className="mb-1 font-display text-sm font-bold">Conversa no WhatsApp</h4>
            <p className="text-secondary-foreground">Quem responde pelo WhatsApp é a gerência ou a supervisão.</p>
            <p className="mt-1 text-xs text-secondary-foreground">{fraseDoRoboNoCaso(c)}</p>
          </section>
        )}

        {/* O histórico da cor (TR-11): a chegada, a mudança de nível, a subida pela espera, o aviso ao gerente. */}
        {c.triagem?.historico?.length ? <HistoricoDaCor key={`cor-${c.id}`} historico={c.triagem.historico} /> : null}

        <section className="text-sm">
          <h4 className="mb-1 font-display text-sm font-bold">Histórico do caso</h4>
          <ol className="space-y-0.5 text-secondary-foreground">
            <li>
              <span className="font-mono">{hora(c.criadoEm)}</span> · chegou o caso
            </li>
            {c.pegoEm && c.responsavelId && (
              <li>
                <span className="font-mono">{hora(c.pegoEm)}</span> · com {meu ? 'você' : c.responsavelNome ?? 'alguém'}
              </li>
            )}
            {c.aguardandoDesde && (
              <li>
                <span className="font-mono">{hora(c.aguardandoDesde)}</span> · aguardando o cliente
              </li>
            )}
            {c.resolvidoEm && (
              <li>
                <span className="font-mono">{hora(c.resolvidoEm)}</span> · resolvido{c.resolvidoPorNome ? ` por ${c.resolvidoPorNome}` : ''}
                {c.decisao ? ` (cancelamento ${c.decisao})` : ''}
              </li>
            )}
          </ol>
        </section>
      </div>

      {passando && <PassarCaso caso={c} aoFechar={() => setPassando(false)} aoPassar={aoMudar} />}
      {resolvendo && (
        <Dialogo
          titulo="Resolver o caso"
          aoFechar={() => setResolvendo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setResolvendo(false)}>Voltar</Button>
              <Button
                type="button"
                className="bg-ok text-foreground hover:bg-ok/90"
                disabled={enviando}
                onClick={() => {
                  setResolvendo(false);
                  const vai = marca.mexeu ? marca.marca : null;
                  void fazer(() => api.resolverAtendimento(c.id, vai), vai ? 'Caso resolvido. O motivo entra nos Números do atendimento.' : 'Caso resolvido.');
                }}
              >
                Resolver
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {c.canal === 'whatsapp'
              ? 'A conversa volta para o robô. Se o cliente escrever de novo, o robô atende e abre outro caso quando precisar.'
              : c.tipo === 'chat'
                ? `O caso sai da fila. Se o cliente escrever de novo no chat ${c.canal === 'ifood' ? 'do iFood' : 'da 99'}, chega outro caso.`
                : c.tipo === 'instagram'
                  ? 'O caso sai da fila. Se o cliente escrever de novo no Direct, chega outro caso.'
                  : c.tipo === 'messenger'
                    ? 'O caso sai da fila. Se o cliente escrever de novo no Messenger, chega outro caso.'
                    : 'O caso sai da fila.'}
          </p>
          <div className="mt-3">
            <OQueAconteceu casoId={c.id} aoMudar={setMarca} />
          </div>
        </Dialogo>
      )}
    </article>
  );
}

function PassarCaso({ caso, aoFechar, aoPassar }: { caso: CasoDaFila; aoFechar: () => void; aoPassar: () => Promise<void> }) {
  // `presenca`: quem está no app de atendimento agora (mig 353, só na nuvem) — "disponível" ou "ocupado: caixa".
  const [equipe, setEquipe] = useState<
    { id: string; nome: string; eu: boolean; presenca?: { estado: string; motivo: string | null } | null }[] | null
  >(null);
  const [para, setPara] = useState<string>('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    api
      .atendimentoEquipe()
      .then((r: any) => setEquipe(Array.isArray(r) ? r : []))
      .catch((e) => {
        setEquipe([]);
        setErro(e instanceof Error ? e.message : 'Não consegui ler a equipe.');
      });
  }, []);
  async function passar() {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      await api.atendimentoPassar(caso.id, para === 'fila' ? null : para);
      toast.success(para === 'fila' ? 'O caso voltou para a fila.' : 'Caso passado.');
      aoFechar();
      await aoPassar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível passar o caso.');
    } finally {
      setEnviando(false);
    }
  }
  const opcoes = (equipe ?? []).filter((p) => p.id !== caso.responsavelId);
  return (
    <Dialogo
      titulo="Passar o caso"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>Voltar</Button>
          <Button type="button" disabled={!para || enviando} onClick={() => void passar()}>Passar</Button>
        </>
      }
    >
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-semibold">Para quem</legend>
        {equipe === null && <p className="text-sm text-secondary-foreground">Carregando a equipe…</p>}
        {caso.responsavelId && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
            <input type="radio" name="passar-para" value="fila" checked={para === 'fila'} onChange={() => setPara('fila')} />
            De volta para a fila (ninguém)
          </label>
        )}
        {opcoes.map((p) => (
          <label
            key={p.id}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10"
          >
            <input type="radio" name="passar-para" value={p.id} checked={para === p.id} onChange={() => setPara(p.id)} />
            <span className="min-w-0 break-words">
              {p.nome}
              {p.eu ? ' (você)' : ''}
              {p.presenca && (
                <span className="text-secondary-foreground">
                  {' · '}
                  {p.presenca.estado === 'disponivel' ? 'disponível' : `ocupado${p.presenca.motivo ? `: ${p.presenca.motivo}` : ''}`}
                </span>
              )}
            </span>
          </label>
        ))}
        {equipe !== null && !opcoes.length && <p className="text-sm text-secondary-foreground">Ninguém mais ativo nesta loja.</p>}
      </fieldset>
      {erro && <p className="mt-2 text-sm text-destructive" role="alert">{erro}</p>}
    </Dialogo>
  );
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, getCategoria, getColaboradorDaSessao, getPermissoes, getUnidadeAtual } from '@/lib/api';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu, sessaoDoNavegador } from '@/lib/intencao-pendente';
import { uuid } from '@/lib/uuid';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ModelosWhatsapp } from '@/components/delivery/modelos-whatsapp';
import { Automaticas } from '@/components/marketing/automaticas';
import { CustoDaCampanha } from '@/components/marketing/custo-da-campanha';
import { ClubeDeRecompra } from '@/components/marketing/clube/clube-de-recompra';
import { PremioDaCampanha } from '@/components/marketing/premio-da-campanha';
import { QuandoEnviar, type PreviaHabitual } from '@/components/marketing/quando-enviar';
import { HistoricoDeCampanhas } from '@/components/marketing/historico-de-campanhas';
import { ListaDeSaida } from '@/components/marketing/lista-de-saida';
import { AvisoDoTeto } from '@/components/marketing/teto/aviso-do-teto';
import { AbaDasPropostas } from '@/components/marketing/teto/propostas';
import { AbaDosResultados } from '@/components/marketing/teto/resultados';
import { CHAVE_DO_TETO } from '@/lib/campanhas-com-teto';
import {
  avisoDoCupom,
  codigoAoEscolherModelo,
  erroDaValidadeDoCupom,
  erroDoHorarioDaCampanha,
  erroDosDiasDeRecuperacao,
  faixaPassaDaMeiaNoite,
  validadeDoCupomNaLoja,
  type ConferenciaDoCupom,
} from '@/components/marketing/campanha-regras';

/** O nome da intenção de criar campanha nesta tela (a chave da criação sobrevive ao recarregar — PROMO-R1-36, V149). */
const INTENCAO_DA_CAMPANHA = 'campanha-marketing';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Delivery → Marketing: campanhas de WhatsApp (épico 2 provedores). Público segmentado,
// conteúdo com imagem+link, prévia do balão, agendamento, tipos prontos, cupom automático
// e lista de exclusão (opt-out). Disparo pelo número de marketing (anti-ban).

const SEGS = [
  { k: 'todos', t: 'Todos os clientes' },
  { k: 'mes', t: 'Pediram no mês' },
  { k: '30d', t: 'Últimos 30 dias' },
  { k: 'sem_30', t: '+30 dias sem pedir' },
  { k: 'sem_60', t: '+60 dias sem pedir' },
  { k: 'campeoes', t: 'Campeões (3+ no mês)' },
  { k: 'recuperacao', t: 'Recuperação (X dias)' },
  // Aniversariantes (Onda 3, mig 357): só quem tem a data valendo (informada há 30 dias ou mais) — a regra do servidor.
  { k: 'aniversario_semana', t: 'Aniversariantes desta semana' },
  { k: 'aniversario_mes', t: 'Aniversariantes do mês' },
  // Base importada (Clientes → Importar contatos → CSV da Anota Aí).
  { k: 'anotaai_ativo', t: 'Anota Aí · ativos' },
  { k: 'anotaai_inativo', t: 'Anota Aí · inativos' },
  { k: 'anotaai_potencial', t: 'Anota Aí · potenciais (não finalizaram)' },
  { k: 'importados', t: 'Todos os importados' },
];

// Tipos prontos: pré-preenchem mensagem e público (o lojista ajusta).
const TIPOS: { k: string; t: string; seg?: string; cupom?: boolean; msg: string }[] = [
  { k: 'avulsa', t: 'Livre', msg: '' },
  { k: 'frete_gratis', t: 'Frete grátis', cupom: true, seg: 'todos', msg: 'Hoje é FRETE GRÁTIS na [sua loja]! 🛵 Use o cupom {CUPOM} e peça agora: [link]' },
  { k: 'cupom', t: 'Cupom de desconto', cupom: true, seg: 'todos', msg: 'Presente pra você 🎁 {CUPOM} de desconto na [sua loja]. Peça: [link]' },
  { k: 'recuperacao', t: 'Recuperar cliente', seg: 'recuperacao', msg: 'Sentimos sua falta 😊 Que tal um pedido hoje? Veja as novidades: [link]' },
  { k: 'campeoes', t: 'Clientes campeões', seg: 'campeoes', msg: 'Você é cliente VIP! 🏆 Um mimo especial pra você: [link]' },
  // PROMO-R1-31: o Aniversário abre com os aniversariantes da semana (abria com o público que estava — "Todos os clientes").
  { k: 'aniversario', t: 'Aniversário', seg: 'aniversario_semana', msg: 'Feliz aniversário! 🎉 Comemore com um presente da [sua loja]: [link]' },
  { k: 'peca_de_novo', t: 'Peça de novo', seg: '30d', msg: 'Bateu vontade? 😋 Seu preferido está te esperando: [link]' },
  { k: 'vip', t: 'VIP / fidelidade', seg: 'campeoes', msg: 'Oferta exclusiva pra você, cliente VIP 💛 [link]' },
  { k: 'fim_de_semana', t: 'Fim de semana', seg: 'todos', msg: 'Fim de semana pede [sua loja]! 🍔 Confira: [link]' },
];

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// Comprime a imagem no navegador (máx 1080px, JPG q80) — leve para 500+ disparos.
async function comprimir(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = document.createElement('img');
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = url;
    });
    const escala = Math.min(1, 1080 / Math.max(img.width, img.height));
    const w = Math.round(img.width * escala);
    const h = Math.round(img.height * escala);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const blob: Blob = await new Promise((res) => canvas.toBlob((b) => res(b as Blob), 'image/jpeg', 0.8));
    return new File([blob], (file.name.replace(/\.\w+$/, '') || 'campanha') + '.jpg', { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function MarketingPage() {
  const [pode, setPode] = useState(false);
  const [podeExcluir, setPodeExcluir] = useState(false);
  // O histórico e a lista de SAIR moram nos componentes deles (em páginas, com erro próprio — PROMO-R1-55/56/40); a página só
  // pede ao histórico para ler de novo depois de criar.
  const [versaoHistorico, setVersaoHistorico] = useState(0);
  const [tplAnalytics, setTplAnalytics] = useState<Record<string, any>>({}); // desempenho Meta por modelo (por loja)
  const [novo, setNovo] = useState(false);

  // Builder
  const [tipo, setTipo] = useState('avulsa');
  const [seg, setSeg] = useState('todos');
  // O texto do campo, como digitado: −1, 0 e vazio mostram o erro no campo (PROMO-R1-18) — antes viravam "sem filtro".
  const [recDias, setRecDias] = useState('45');
  const [msg, setMsg] = useState('');
  const [msgB, setMsgB] = useState('');
  const [link, setLink] = useState('');
  const [imagemRef, setImagemRef] = useState<string | null>(null);
  const [subindoImg, setSubindoImg] = useState(false);
  // Campanha SEMPRE sai pelo número de MARKETING (é o papel de disparo) — sem toggle.
  const [intervalo, setIntervalo] = useState(30);
  const [tetoDia, setTetoDia] = useState('');
  const [tetoSemana, setTetoSemana] = useState('');
  const [tetoMes, setTetoMes] = useState('');
  const [agendada, setAgendada] = useState(false);
  const [dias, setDias] = useState<number[]>([]);
  const [horaInicio, setHoraInicio] = useState('');
  const [horaFim, setHoraFim] = useState('');
  const [criarCupom, setCriarCupom] = useState(true);
  const [cupomCodigo, setCupomCodigo] = useState('');
  // O código que a TELA gerou (PROMO-R1-32): trocar de modelo troca só esse; o que a pessoa digitou fica.
  const [cupomGerado, setCupomGerado] = useState<string | null>(null);
  const [cupomValor, setCupomValor] = useState('10');
  const [cupomDuracao, setCupomDuracao] = useState('7');
  // A conferência do cupom no servidor ANTES de criar (PROMO-R1-32/54): criar, usar o que existe ou a recusa com as diferenças.
  const [cupomConferido, setCupomConferido] = useState<ConferenciaDoCupom | null>(null);
  const [erroCupom, setErroCupom] = useState<string | null>(null);
  const [tentativaCupom, setTentativaCupom] = useState(0);
  // O prêmio surpresa do Clube (A1d, mig 477): todos os destinatários ganham.
  const [clubePremioId, setClubePremioId] = useState('');
  const [previa, setPrevia] = useState<number | null>(null);
  // A prévia que FALHOU (PROMO-R1-24): não é público zero — o erro, com "Tentar de novo".
  const [erroPrevia, setErroPrevia] = useState<string | null>(null);
  const [tentativaPrevia, setTentativaPrevia] = useState(0);
  // Quem ficou de fora por ter recebido uma oferta automática no intervalo das Automáticas (decisão do dono 3B).
  const [previaFora, setPreviaFora] = useState<{ n: number; dias: number } | null>(null);
  // O grupo de controle (F7 parte 3, mig 465): quantos ficam de fora da campanha (só com ele ligado).
  const [previaControle, setPreviaControle] = useState<number | null>(null);
  // "Quando enviar" (F7 parte 4b, mig 480): na hora habitual de cada cliente — só presidente e gerente com o módulo
  // "Perfil do cliente" ligado (o servidor confere de novo). Nasce "num horário fixo".
  const [perfilOk, setPerfilOk] = useState(false);
  const [habitual, setHabitual] = useState(false);
  const [previaHabitual, setPreviaHabitual] = useState<PreviaHabitual | null>(null);
  const naHora = perfilOk && habitual;
  const [enviando, setEnviando] = useState(false);
  const [testeNumero, setTesteNumero] = useState('');
  const [testando, setTestando] = useState(false);
  const [limite, setLimite] = useState<{ limite: number | null; usadoHoje: number; tier: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Abas + provedor + templates (para campanha na API oficial)
  const [aba, setAba] = useState<'campanhas' | 'modelos' | 'automaticas' | 'clube' | 'propostas' | 'resultados'>('campanhas');
  // Campanhas com teto (mig 650): as abas Propostas e Resultados só existem com a peça ligada. A tela abre em Propostas, menos para quem já
  // tocou em outra aba enquanto a resposta vinha.
  const [tetoOk, setTetoOk] = useState(false);
  const [aAbrir, setAAbrir] = useState<string | null>(null);
  const tocou = useRef(false);
  const naProposta = useRef(false);
  const [numeros, setNumeros] = useState<any>(null);
  const [templates, setTemplates] = useState<any[]>([]);
  const [templateNome, setTemplateNome] = useState('');
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({});

  const ehCupom = tipo === 'cupom' || tipo === 'frete_gratis';
  // As regras do cadastro que o servidor também confere (auditoria de Promoções R1): a tela aponta o campo antes de criar.
  const erroRecDias = seg === 'recuperacao' ? erroDosDiasDeRecuperacao(recDias) : null; // PROMO-R1-18
  const erroHorario = agendada ? erroDoHorarioDaCampanha(horaInicio, horaFim) : null; // PROMO-R1-17
  const erroCupomDuracao = ehCupom && criarCupom ? erroDaValidadeDoCupom(cupomDuracao) : null; // PROMO-R1-16
  const codigoDoCupom = cupomCodigo.trim().toUpperCase();
  const erroCupomCodigo = ehCupom && !codigoDoCupom ? 'Informe o código do cupom.' : null;
  const avisoCupom = ehCupom ? avisoDoCupom(cupomConferido) : null;
  // "Criar campanha" espera a conferência do cupom e trava na recusa (o servidor confere de novo, com a mesma decisão).
  const cupomPendente = ehCupom && !!codigoDoCupom && !erroCupomDuracao && (!cupomConferido || !!erroCupom || !!avisoCupom?.bloqueia);
  // Provedor do número escolhido (marketing→papel marketing; loja→principal).
  const provedorAtual: 'evolution' | 'cloud' =
    numeros?.marketing?.provedor ?? 'evolution';
  const ehCloud = provedorAtual === 'cloud';
  // Tetos precisam ser crescentes (dia ≤ semana ≤ mês); só compara os informados.
  const nDia = Number(tetoDia) || 0, nSem = Number(tetoSemana) || 0, nMes = Number(tetoMes) || 0;
  const tetoInvalido =
    (nDia > 0 && nSem > 0 && nDia > nSem) ||
    (nSem > 0 && nMes > 0 && nSem > nMes) ||
    (nDia > 0 && nMes > 0 && nDia > nMes);
  const templateSel = templates.find((t) => t.nome === templateNome);
  const templateVarsCount = templateSel ? (String(templateSel.corpo).match(/\{\{\d+\}\}/g) ?? []).length : 0;
  // Ao escolher um modelo, já preenche as variáveis: {{1}} = "nome" (primeiro nome do
  // cliente); as demais ficam vazias para o gestor definir. Evita mandar variáveis a menos
  // (erro 132000 da Meta) e faz a campanha personalizar por padrão.
  useEffect(() => {
    if (!templateSel) return;
    const n = (String(templateSel.corpo).match(/\{\{\d+\}\}/g) ?? []).length;
    const init: Record<string, string> = {};
    for (let i = 1; i <= n; i++) init[String(i)] = i === 1 ? 'nome' : '';
    setTemplateVars(init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateNome]);

  // Limite de envio da Meta (só faz sentido no número oficial). Carrega ao abrir o builder.
  useEffect(() => {
    if (!novo || !ehCloud) return;
    api.whatsappLimite().then((l: any) => setLimite(l)).catch(() => setLimite(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novo, ehCloud]);
  // Só faz sentido "Modelos (API oficial)" se a loja usa a API oficial em algum número.
  const temCloud = numeros?.principal?.provedor === 'cloud' || numeros?.marketing?.provedor === 'cloud';
  // Marketing só funciona com um número conectado — evita erro no disparo.
  const numeroConectado = !!(numeros?.principal?.vinculado || numeros?.marketing?.vinculado);
  // Na API oficial o modelo é PRÉ-REQUISITO → aba "Modelos" vem primeiro.
  // "Automáticas" (Onda 3): as mensagens que saem sozinhas, todo dia — depois das campanhas.
  const abasDeSempre = temCloud ? (['modelos', 'campanhas', 'automaticas', 'clube'] as const) : (['campanhas', 'automaticas', 'clube'] as const);
  const abas = tetoOk ? (['propostas', ...abasDeSempre, 'resultados'] as const) : abasDeSempre;
  const semModeloAprovado = temCloud && templates.length === 0;

  useEffect(() => {
    const cat = getCategoria();
    const perms = getPermissoes(); // objeto { chave: true }, não array
    setPode(cat === 'presidente' || cat === 'gerente' || !!perms?.delivery);
    setPodeExcluir(cat === 'presidente' || !!perms?.campanha_excluir);
    if (cat === 'presidente' || cat === 'gerente')
      api
        .modulosMeus()
        .then((m: any) => {
          setPerfilOk(m?.perfil_cliente === true);
          if (m?.[CHAVE_DO_TETO] !== true) return;
          setTetoOk(true);
          if (tocou.current) return;
          naProposta.current = true;
          setAba('propostas');
        })
        .catch(() => setPerfilOk(false));
    api.whatsappNumeros().then(setNumeros).catch(() => {});
    api
      .whatsappTemplatesLocais()
      .then((ts: any) => setTemplates((ts || []).filter((t: any) => t.status === 'aprovado')))
      .catch(() => {});
  }, []);

  // Abre em "Modelos" por padrão quando a loja é API oficial e ainda não tem modelo
  // aprovado (o modelo é pré-requisito p/ campanha). Roda uma vez, após carregar números.
  const abaAjustada = useRef(false);
  useEffect(() => {
    if (abaAjustada.current || !numeros) return;
    abaAjustada.current = true;
    if (temCloud && templates.length === 0 && !naProposta.current) setAba('modelos');
  }, [numeros, temCloud, templates.length]);

  // Desempenho dos modelos na Meta (só desta loja — backend filtra por tenant).
  useEffect(() => {
    if (!pode || !temCloud) return;
    api.whatsappTemplatesAnalytics().then((r: any) => setTplAnalytics(r?.porTemplate ?? {})).catch(() => {});
  }, [pode, temCloud]);

  // Recalcula o público quando o segmento muda (e, na hora habitual, quando muda a janela de horário).
  const janelaHabitual = naHora ? `${agendada ? horaInicio : ''}|${agendada ? horaFim : ''}` : '';
  useEffect(() => {
    if (!novo) return;
    let vivo = true;
    setPrevia(null);
    setErroPrevia(null);
    setPreviaFora(null);
    setPreviaControle(null);
    setPreviaHabitual(null);
    // Com os dias da Recuperação inválidos, não há público a calcular: o campo mostra o erro (PROMO-R1-18).
    if (seg === 'recuperacao' && erroDosDiasDeRecuperacao(recDias)) return;
    const [ini, fim] = janelaHabitual.split('|');
    api
      .crmCampanhaPrevia(seg, seg === 'recuperacao' ? Number(recDias) : undefined, naHora ? { horaInicio: ini || null, horaFim: fim || null } : null)
      .then((r: any) => {
        if (!vivo) return; // só a leitura mais nova vale (V64)
        setPrevia(r?.total ?? 0);
        setPreviaFora(r?.foraPorOferta > 0 ? { n: Number(r.foraPorOferta), dias: Number(r.intervaloOfertasDias) || 7 } : null);
        setPreviaControle(r?.foraPorControle > 0 ? Number(r.foraPorControle) : null);
        setPreviaHabitual(r?.habitual ?? null);
      })
      // A falha NÃO é público zero (PROMO-R1-24): fica o erro, com "Tentar de novo"; "Criar campanha" espera a prévia.
      .catch((e) => vivo && setErroPrevia(e instanceof Error && e.message ? e.message : 'sem resposta do servidor'));
    return () => {
      vivo = false;
    };
  }, [novo, seg, recDias, naHora, janelaHabitual, tentativaPrevia]);

  // O cupom conferido no servidor (PROMO-R1-32/54) — a mesma decisão do criar: o código que não existe (sem "Criar o cupom"), o
  // que não vale (desativado, vencido, esgotado) e o de um cupom com outros dados aparecem ANTES de confirmar; a tela nunca troca o
  // cupom calada. Espera a digitação parar; só a leitura mais nova vale (V64).
  useEffect(() => {
    setCupomConferido(null);
    setErroCupom(null);
    if (!novo || !ehCupom || !codigoDoCupom || erroCupomDuracao) return;
    let vivo = true;
    const t = setTimeout(() => {
      api
        .crmCampanhaCupom({
          tipo,
          codigo: codigoDoCupom,
          criar: criarCupom,
          valor: tipo !== 'frete_gratis' ? cupomValor : null,
          duracao: cupomDuracao,
        })
        .then((r: any) => {
          if (!vivo) return;
          // Fora do formato é FALHA (V37): sem a decisão, a tela não diz "pode criar" — pede "Tentar de novo".
          if (!r || !['nenhum', 'criar', 'usar', 'recusar'].includes(r.acao)) setErroCupom('resposta fora do formato esperado');
          else setCupomConferido(r as ConferenciaDoCupom);
        })
        .catch((e) => {
          if (!vivo) return;
          // A recusa da conferência (400: o desconto fora da regra) é a resposta — mostra como recusa; a falha de rede pede "Tentar de novo".
          if (respostaDecidiu(e)) setCupomConferido({ acao: 'recusar', cupom: null, recusa: { status: Number((e as ApiError).status), code: String((e as ApiError).code ?? ''), message: (e as Error).message, divergencias: [] } });
          else setErroCupom(e instanceof Error && e.message ? e.message : 'sem resposta do servidor');
        });
    }, 400);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [novo, ehCupom, tipo, codigoDoCupom, criarCupom, cupomValor, cupomDuracao, erroCupomDuracao, tentativaCupom]);

  function aplicarTipo(k: string) {
    const t = TIPOS.find((x) => x.k === k);
    if (!t) return;
    setTipo(k);
    if (t.seg) setSeg(t.seg);
    if (t.msg) setMsg(t.msg);
    // PROMO-R1-32: o código gerado pela tela (ou vazio) vira um novo; o digitado pela pessoa fica.
    if (t.cupom) {
      const c = codigoAoEscolherModelo(cupomCodigo, cupomGerado);
      setCupomCodigo(c.codigo);
      setCupomGerado(c.gerado);
    }
  }

  /** Abre "Nova campanha" sempre do começo (PROMO-R1-32: o código e o cupom da campanha anterior não ficam). */
  const esquecerAAbrir = useCallback(() => setAAbrir(null), []);

  function abrirNova() {
    tocou.current = true;
    resetar();
    setNovo(true);
  }

  async function subirImagem(f: File) {
    setSubindoImg(true);
    try {
      const c = await comprimir(f);
      const r: any = await api.upload(c);
      setImagemRef(r?.url ?? null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não consegui subir a imagem.');
    } finally {
      setSubindoImg(false);
    }
  }

  function toggleDia(d: number) {
    setDias((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));
  }

  async function criar() {
    // No oficial o conteúdo é o MODELO (o texto livre nem aparece); no grátis exige a mensagem.
    if (ehCloud && !templateNome) {
      toast.error('Selecione um modelo aprovado.');
      return;
    }
    if (!ehCloud && msg.trim().length < 3) {
      toast.error('Escreva a mensagem.');
      return;
    }
    const erroDoCampo = erroRecDias ?? erroHorario?.texto ?? erroCupomDuracao ?? erroCupomCodigo;
    if (erroDoCampo) {
      toast.error(erroDoCampo);
      return;
    }
    if (cupomPendente) {
      toast.error(avisoCupom?.bloqueia ? avisoCupom.texto : 'Espere a conferência do cupom.');
      return;
    }
    const corpo = {
      tipo,
      segmento: seg,
      recuperacaoDias: seg === 'recuperacao' ? Number(recDias) : undefined,
      // Cloud: guarda o texto do modelo (só para exibir na lista; ≤900 p/ o backend); o envio usa o template.
      mensagem: ehCloud ? (templateSel?.corpo ?? `[modelo ${templateNome}]`).slice(0, 900) : msg,
      mensagemB: !ehCloud ? msgB.trim() || null : null,
      link: link.trim() || null,
      imagemRef,
      instanciaTipo: 'marketing',
      intervaloSeg: intervalo,
      tetoDia: tetoDia ? Number(tetoDia) : null,
      tetoSemana: tetoSemana ? Number(tetoSemana) : null,
      tetoMes: tetoMes ? Number(tetoMes) : null,
      agendada,
      diasSemana: agendada && dias.length ? dias : null,
      horaInicio: agendada ? horaInicio || null : null,
      horaFim: agendada ? horaFim || null : null,
      criarCupom: ehCupom ? criarCupom : false,
      cupomCodigo: ehCupom ? codigoDoCupom : null,
      clubePremioId: clubePremioId || null,
      cupomTipo: tipo === 'frete_gratis' ? 'fretegratis' : 'percentual',
      cupomValor: ehCupom && criarCupom ? Number(cupomValor) || 0 : 0,
      cupomDuracaoDias: ehCupom && criarCupom && cupomDuracao ? Number(cupomDuracao) : null,
      templateNome: ehCloud ? templateNome : null,
      templateIdioma: ehCloud ? templateSel?.idioma || 'pt_BR' : null,
      templateVars: ehCloud ? templateVars : null,
      ...(naHora ? { envioHabitual: true } : {}),
    };
    // A CHAVE DA CRIAÇÃO (PROMO-R1-36, V149): a mesma até a resposta chegar, também depois de recarregar a página. O reenvio com
    // ela devolve a campanha que a 1ª tentativa criou (a resposta se perdeu); com outro conteúdo, o servidor diz que já criou (409).
    const armazem = sessaoDoNavegador();
    const chave = chaveDaIntencao(armazem, INTENCAO_DA_CAMPANHA, donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual()), corpo, uuid, {
      qualquerConteudo: true,
    });
    setEnviando(true);
    try {
      const r: any = await api.crmCampanhaCriar({ ...corpo, chave });
      liberarIntencao(armazem, INTENCAO_DA_CAMPANHA, chave);
      toast.success(
        r?.repetida
          ? `Esta campanha já tinha sido criada (a resposta anterior não chegou): ${r?.total ?? 0} contato(s). Nada foi criado de novo.`
          : `Campanha criada para ${r?.total ?? 0} contato(s) — ${recorte}${naHora ? '; cada um recebe perto da hora em que costuma pedir' : ''}.`,
      );
      setNovo(false);
      resetar();
      setVersaoHistorico((v) => v + 1);
    } catch (e) {
      if (respostaDecidiu(e)) liberarIntencao(armazem, INTENCAO_DA_CAMPANHA, chave);
      const erro = e instanceof ApiError ? e : null;
      // O cupom recusado no criar (outro o mudou desde a conferência): a tela mostra o gravado e as diferenças.
      const det = (erro?.details ?? null) as { cupom?: any; divergencias?: any[]; campanha?: any } | null;
      if (erro && String(erro.code ?? '').startsWith('CUPOM_'))
        setCupomConferido({ acao: 'recusar', cupom: det?.cupom ?? null, recusa: { status: erro.status, code: String(erro.code), message: erro.message, divergencias: det?.divergencias ?? [] } });
      // Já criada com esta chave (outro conteúdo): a lista mostra a gravada.
      if (erro?.code === 'CAMPANHA_JA_CRIADA') setVersaoHistorico((v) => v + 1);
      // A lei não deixa o texto (campanhas com teto): ela ficou segurada em Propostas, com o motivo e o que dá para mandar no lugar.
      const segurada = (erro?.details ?? null) as { id?: unknown } | null;
      if (erro?.code === 'CAMPANHA_SEGURADA' && tetoOk && typeof segurada?.id === 'string') {
        setAAbrir(segurada.id);
        setAba('propostas');
      }
      toast.error(e instanceof Error ? e.message : 'Não foi possível criar.');
    } finally {
      setEnviando(false);
    }
  }

  // Envia a MESMA mensagem/modelo para UM número, só para conferir antes de disparar.
  async function testar() {
    const tel = testeNumero.replace(/\D/g, '');
    if (tel.length < 10) {
      toast.error('Digite um número com DDD para o teste.');
      return;
    }
    if (!ehCloud && msg.trim().length < 3) {
      toast.error('Escreva a mensagem.');
      return;
    }
    if (ehCloud && !templateNome) {
      toast.error('Selecione um modelo aprovado para testar.');
      return;
    }
    setTestando(true);
    try {
      await api.crmCampanhaTeste({
        telefone: tel,
        instanciaTipo: 'marketing',
        mensagem: msg,
        link: link.trim() || null,
        imagemRef,
        cupomCodigo: ehCupom ? cupomCodigo.trim().toUpperCase() : null,
        templateNome: ehCloud ? templateNome : null,
        templateIdioma: ehCloud ? templateSel?.idioma || 'pt_BR' : null,
        templateVars: ehCloud ? templateVars : null,
      });
      toast.success(`Teste enviado para ${tel}. Confira o WhatsApp.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível enviar o teste.');
    } finally {
      setTestando(false);
    }
  }

  // O formulário do começo. PROMO-R1-32: o cupom também (o código, "Criar o cupom", o desconto e a validade) — antes ficavam os
  // da campanha anterior, e a "Nova campanha" de 10% saía com o código do frete grátis; e os dias da Recuperação, o modelo e o prêmio.
  function resetar() {
    setTipo('avulsa');
    setSeg('todos');
    setRecDias('45');
    setMsg('');
    setMsgB('');
    setLink('');
    setImagemRef(null);
    setTetoDia('');
    setTetoSemana('');
    setTetoMes('');
    setAgendada(false);
    setDias([]);
    setHoraInicio('');
    setHoraFim('');
    setHabitual(false);
    setCriarCupom(true);
    setCupomCodigo('');
    setCupomGerado(null);
    setCupomValor('10');
    setCupomDuracao('7');
    setCupomConferido(null);
    setErroCupom(null);
    setClubePremioId('');
    setTemplateNome('');
    setTemplateVars({});
  }

  // PROMO-R1-31: o recorte que a campanha vai alcançar, escrito ao lado do "Criar" e no aviso de criada.
  const rotuloDoPublico = SEGS.find((s) => s.k === seg)?.t ?? seg;
  const recorte = seg === 'recuperacao' ? `Recuperação: sem pedir há mais de ${recDias} dias` : rotuloDoPublico;

  const captionPreview = [msg.replace('{CUPOM}', cupomCodigo || 'CUPOM'), link].filter(Boolean).join('\n');

  return (
    <Shell>
      <div className="w-full space-y-4 p-4 lg:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-xl font-bold">Marketing</h1>
          {pode && aba === 'campanhas' && (
            <Button className="ml-auto" disabled={!numeroConectado} onClick={() => (novo ? setNovo(false) : abrirNova())}>
              {novo ? 'Fechar' : '＋ Nova campanha'}
            </Button>
          )}
        </div>

        {/* Abas (Modelos só quando a loja usa API oficial) */}
        <div className="flex flex-wrap gap-1 border-b border-border">
          {abas.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                tocou.current = true;
                setAba(k);
              }}
              aria-pressed={aba === k}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition ${
                aba === k
                  ? 'border-primary text-primary'
                  : 'border-transparent text-foreground/60 hover:text-foreground'
              }`}
            >
              {k === 'propostas' ? 'Propostas' : k === 'resultados' ? 'Resultados' : k === 'campanhas' ? 'Campanhas' : k === 'clube' ? 'Clube' : k === 'automaticas' ? (
                <>
                  Automáticas <span className="ml-1 rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-foreground">novo</span>
                </>
              ) : 'Modelos (API oficial)'}
            </button>
          ))}
        </div>

        {/* Como funciona / casos de uso */}
        <details className="rounded-xl border border-border bg-card p-4 text-sm shadow-sm">
          <summary className="cursor-pointer font-semibold text-foreground">Como funciona · casos de uso e boas práticas</summary>
          <div className="mt-3 space-y-2.5 text-[13px] leading-relaxed text-foreground/80">
            <p>
              O Regem é <strong className="text-foreground">Provedor de Tecnologia oficial da Meta (WhatsApp)</strong>. Você escolhe, por número, entre:
            </p>
            <p>
              <strong className="text-foreground">API Oficial (Meta)</strong> — mais segura e escalável para <strong>marketing</strong>. Iniciar conversa exige um{' '}
              <strong>modelo (template) aprovado</strong> e o <strong>opt-in</strong> do cliente; a Meta cobra as mensagens direto da conta da sua loja. É o caminho recomendado para disparos em volume.
            </p>
            <p>
              <strong className="text-foreground">Grátis (QR / Evolution)</strong> — sem custo por mensagem, mas <strong>não oficial</strong>: o número pode ser bloqueado pela Meta a qualquer momento. Use um <strong>número descartável</strong> para marketing, nunca o principal da loja.
            </p>
            <p>
              <strong className="text-foreground">Boas práticas:</strong> peça opt-in, respeite quem responde <strong>SAIR</strong> (entra na lista de exclusão automaticamente, com aviso de confirmação), mantenha <strong>1–3 mensagens por semana</strong>, e sempre identifique a loja. Isso protege a qualidade do número e evita bloqueios.
            </p>
            <div className="pt-1">
              <p className="mb-1 font-semibold text-foreground">Custos por mensagem (API Oficial)</p>
              <div className="overflow-x-auto">
                {/* As palavras quebram (com hífen quando dá): a 320 px a tabela cabia 7 px a mais e rolava para o lado (V45). */}
                <table className="w-full border-collapse text-[12px] hyphens-auto [overflow-wrap:anywhere]">
                  <caption className="sr-only">Custos estimados por categoria de mensagem no WhatsApp oficial da Meta</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-foreground">
                      <th className="py-1 pr-2 font-semibold">Categoria</th>
                      <th className="py-1 pr-2 font-semibold">Quando usar</th>
                      <th className="py-1 font-semibold">Custo aprox. (Brasil)</th>
                    </tr>
                  </thead>
                  <tbody className="align-top">
                    <tr className="border-b border-border/60">
                      <td className="py-1 pr-2 font-medium text-foreground">Marketing</td>
                      <td className="py-1 pr-2">Promoções, ofertas, cupom, reativação, carrossel</td>
                      <td className="py-1 font-mono">~R$ 0,32</td>
                    </tr>
                    <tr className="border-b border-border/60">
                      <td className="py-1 pr-2 font-medium text-foreground">Utilidade</td>
                      <td className="py-1 pr-2">Status de pedido, recibo, lembrete (ligado a uma transação)</td>
                      <td className="py-1 font-mono">~R$ 0,035</td>
                    </tr>
                    <tr className="border-b border-border/60">
                      <td className="py-1 pr-2 font-medium text-foreground">Autenticação</td>
                      <td className="py-1 pr-2">Código OTP / login</td>
                      <td className="py-1 font-mono">~R$ 0,035</td>
                    </tr>
                    <tr>
                      <td className="py-1 pr-2 font-medium text-foreground">Atendimento (cliente inicia, em 24h)</td>
                      <td className="py-1 pr-2">Atendimento e dúvidas depois que o cliente te chama</td>
                      <td className="py-1 font-mono">1.000 grátis por mês em cada número; depois ~R$ 0,035</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-1.5 text-[11px] text-foreground/60">
                ⚠️ Valores <strong>estimados</strong> (Brasil, preços da Meta desde 01/10/2026) — a Meta cobra a conta da sua loja (ou o parceiro por onde ela é
                cobrada) e os preços podem variar por categoria, país e política da Meta. Desde 01/10/2026 o <strong>atendimento</strong> também é cobrado depois
                de 1.000 mensagens por mês em cada número. O gasto da sua conta fica no menu WhatsApp, em <strong>Uso e gasto</strong> (presidente).
              </p>
            </div>
          </div>
        </details>

        {/* Aviso: sem número conectado, o disparo não funciona */}
        {pode && numeros && !numeroConectado && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[13px] text-amber-700">
            ⚠️ Nenhum número de WhatsApp conectado. Conecte em <strong>Delivery · Configurações · Robô</strong> antes de criar campanhas.
          </div>
        )}

        {tetoOk && aba === 'propostas' && (
          <AbaDasPropostas abrir={aAbrir} aoAberta={esquecerAAbrir} aoVerCampanhas={() => setAba('campanhas')} aoVerResultados={() => setAba('resultados')} />
        )}
        {tetoOk && aba === 'resultados' && <AbaDosResultados />}
        {tetoOk && (aba === 'campanhas' || aba === 'automaticas') && <AvisoDoTeto key={`${aba}-${versaoHistorico}`} aoVer={() => setAba('propostas')} />}

        {aba === 'modelos' && temCloud && <ModelosWhatsapp pode={pode} />}
        {aba === 'automaticas' && <Automaticas />}
        {/* O Clube de recompra (mig 471, fase A0 do docs/plano-clube-e-banner.md). */}
        {aba === 'clube' && <ClubeDeRecompra />}

        {/* Assistente */}
        {aba === 'campanhas' && novo && pode && (
          <Card className="space-y-4 p-4">
            {/* Tipo */}
            <div>
              <p className="mb-1 text-xs font-semibold text-foreground/70">Tipo de campanha</p>
              <div className="flex flex-wrap gap-2">
                {TIPOS.map((t) => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => aplicarTipo(t.k)}
                    aria-pressed={tipo === t.k}
                    className={`rounded-full border px-3 py-1 text-xs ${
                      tipo === t.k ? 'border-primary bg-primary/10 text-primary' : 'border-border'
                    }`}
                  >
                    {t.t}
                  </button>
                ))}
              </div>
            </div>

            {/* Público */}
            <div>
              <p className="mb-1 text-xs font-semibold text-foreground/70">Público</p>
              <div className="flex flex-wrap items-center gap-2">
                {SEGS.map((s) => (
                  <button
                    key={s.k}
                    type="button"
                    onClick={() => setSeg(s.k)}
                    aria-pressed={seg === s.k}
                    className={`rounded-full border px-3 py-1 text-xs ${
                      seg === s.k ? 'border-primary bg-primary/10 text-primary' : 'border-border'
                    }`}
                  >
                    {s.t}
                  </button>
                ))}
                {seg === 'recuperacao' && (
                  <label className="text-xs text-foreground/70">
                    há mais de{' '}
                    <input
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      value={recDias}
                      onChange={(e) => setRecDias(e.target.value)}
                      aria-invalid={!!erroRecDias}
                      aria-describedby={erroRecDias ? 'erro-rec-dias' : undefined}
                      className={`w-16 rounded-md border bg-background px-2 py-1 ${erroRecDias ? 'border-destructive' : 'border-border'}`}
                    />{' '}
                    dias
                  </label>
                )}
              </div>
              {erroRecDias && (
                <p id="erro-rec-dias" role="alert" className="mt-1 text-xs text-destructive">
                  {erroRecDias}
                </p>
              )}
              {!erroRecDias && erroPrevia ? (
                <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-xs">
                  <span className="min-w-0 flex-1 basis-48">Não deu para calcular o público agora ({erroPrevia}). A campanha só pode ser criada com o público calculado.</span>
                  <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => setTentativaPrevia((n) => n + 1)}>
                    Tentar de novo
                  </Button>
                </div>
              ) : !erroRecDias ? (
                <p className="mt-1 text-xs">
                  {previa == null ? 'calculando público…' : <><strong>{previa}</strong> destinatário(s) (exclui opt-out e lista de exclusão)</>}
                </p>
              ) : null}
              {previa != null && previaControle != null && (
                <p className="text-xs text-muted-foreground">
                  <strong>{previaControle}</strong> {previaControle === 1 ? 'fica de fora: está' : 'ficam de fora: estão'} no grupo de controle (10% fixos que não
                  recebem campanhas — o resultado compara com eles; Marketing › Automáticas).
                </p>
              )}
              {previa != null && previaFora && (
                <p className="mt-1 text-xs" data-previa-fora>
                  <strong>{previaFora.n}</strong> {previaFora.n === 1 ? 'fica de fora: recebeu' : 'ficam de fora: receberam'} uma oferta
                  automática nos últimos {previaFora.dias} dias (o intervalo de Marketing › Automáticas).
                </p>
              )}
              {/* G3 (gasto do WhatsApp oficial): o custo estimado na Meta antes de enviar — só na API oficial, com o modelo escolhido. */}
              {ehCloud && templateSel && <CustoDaCampanha mensagens={previa} categoria={templateSel.categoria} />}
            </div>

            {/* Conteúdo — no OFICIAL vem do modelo aprovado (texto travado pela Meta); no
                GRÁTIS (Evolution) é o texto livre abaixo. */}
            {ehCloud ? (
              <div className="space-y-1 rounded-lg border border-dashed border-border p-3">
                <p className="text-xs font-semibold text-foreground/70">Link do botão “Peça agora” (opcional)</p>
                <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Padrão: seu cardápio digital" />
                <p className="text-[11px] text-foreground/60">
                  O <strong>texto e a imagem</strong> vêm do <strong>modelo aprovado</strong> que você escolhe abaixo — na API oficial o texto é
                  travado pela Meta. Deixe o link vazio para levar o cliente ao seu cardápio.
                </p>
              </div>
            ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-foreground/70">Mensagem</p>
                <textarea
                  value={msg}
                  onChange={(e) => setMsg(e.target.value)}
                  rows={5}
                  maxLength={900}
                  placeholder="Escreva a mensagem… Use [link] e {CUPOM}. Inclua 'responda SAIR para não receber'."
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
                <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link (opcional) — ex.: cardápio/cupom" />
                {!ehCloud && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-foreground/70">Teste A/B — mensagem alternativa (opcional)</summary>
                    <textarea
                      value={msgB}
                      onChange={(e) => setMsgB(e.target.value)}
                      rows={4}
                      maxLength={900}
                      placeholder="Variante B: metade do público recebe esta versão. Deixe vazio para não testar."
                      className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                  </details>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => e.target.files?.[0] && subirImagem(e.target.files[0])}
                  />
                  <Button type="button" size="sm" variant="outline" disabled={subindoImg} onClick={() => fileRef.current?.click()}>
                    {subindoImg ? 'Enviando…' : imagemRef ? 'Trocar imagem' : '＋ Imagem'}
                  </Button>
                  {imagemRef && (
                    <button type="button" className="text-[11px] text-destructive underline" onClick={() => setImagemRef(null)}>
                      remover
                    </button>
                  )}
                  <span className="text-[11px] text-foreground/70">Ideal 1080×1350 (4:5). Comprimimos automático.</span>
                </div>
              </div>

              {/* Prévia do balão do WhatsApp */}
              <div>
                <p className="mb-1 text-xs font-semibold text-foreground/70">Prévia (como o cliente vê)</p>
                <div className="rounded-lg bg-[#e5ddd5] p-3">
                  <div className="ml-auto max-w-[85%] rounded-lg rounded-tr-none bg-[#dcf8c6] p-2 shadow">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {imagemRef && <img src={imagemRef} alt="prévia" className="mb-1 w-full rounded" />}
                    <p className="whitespace-pre-wrap break-words text-[13px] leading-snug text-[#111]">
                      {captionPreview || 'sua mensagem aparece aqui…'}
                    </p>
                    <span className="mt-1 block text-right text-[10px] text-[#667781]">agora ✓✓</span>
                  </div>
                </div>
              </div>
            </div>
            )}

            {/* Cupom automático */}
            {ehCupom && (
              <div className="rounded-lg border border-dashed border-border p-3">
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={criarCupom} onChange={(e) => setCriarCupom(e.target.checked)} />
                  Criar o cupom no Regem (se o código ainda não existir)
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <label className="text-xs">
                    <span className="mb-0.5 block text-foreground/70">Código</span>
                    <Input
                      value={cupomCodigo}
                      onChange={(e) => {
                        setCupomCodigo(e.target.value.toUpperCase());
                        setCupomGerado(null); // digitado pela pessoa: trocar de modelo não troca mais
                      }}
                      placeholder="PROMO10"
                      maxLength={40}
                      aria-invalid={!!erroCupomCodigo || !!avisoCupom?.bloqueia}
                      aria-describedby="cupom-conferencia"
                    />
                  </label>
                  {/* Sem "Criar o cupom", a campanha usa o cupom como ele está: o desconto e a validade são os dele. */}
                  {criarCupom && tipo !== 'frete_gratis' && (
                    <label className="text-xs">
                      <span className="mb-0.5 block text-foreground/70">Desconto (%)</span>
                      <Input type="number" value={cupomValor} onChange={(e) => setCupomValor(e.target.value)} />
                    </label>
                  )}
                  {criarCupom && (
                    <label className="text-xs">
                      <span className="mb-0.5 block text-foreground/70">Validade (dias)</span>
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={cupomDuracao}
                        onChange={(e) => setCupomDuracao(e.target.value)}
                        aria-invalid={!!erroCupomDuracao}
                        aria-describedby="cupom-validade-ate"
                      />
                    </label>
                  )}
                </div>
                {/* PROMO-R1-16: o último dia é contado do dia da loja (às 22h ainda é hoje), como o servidor grava. */}
                {criarCupom && (
                  <p id="cupom-validade-ate" className={`mt-1 text-[11px] ${erroCupomDuracao ? 'text-destructive' : 'text-foreground/70'}`} role={erroCupomDuracao ? 'alert' : undefined}>
                    {erroCupomDuracao ?? `Criado agora, o cupom vale até ${validadeDoCupomNaLoja(Number(cupomDuracao))}.`}
                  </p>
                )}
                {/* PROMO-R1-32/54: o que acontece com o cupom, conferido no servidor ANTES de criar (a mesma decisão do criar). */}
                <div id="cupom-conferencia" className="mt-1 text-[11px]" aria-live="polite">
                  {erroCupomCodigo ? (
                    <p role="alert" className="text-destructive">{erroCupomCodigo}</p>
                  ) : erroCupom ? (
                    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/10 px-2 py-1">
                      <span className="min-w-0 flex-1 basis-48">Não deu para conferir o cupom agora ({erroCupom}). A campanha só pode ser criada com o cupom conferido.</span>
                      <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => setTentativaCupom((n) => n + 1)}>
                        Tentar de novo
                      </Button>
                    </div>
                  ) : avisoCupom ? (
                    <div role={avisoCupom.bloqueia ? 'alert' : undefined} className={avisoCupom.bloqueia ? 'rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-foreground' : 'text-foreground/70'}>
                      <p>{avisoCupom.texto}</p>
                      {avisoCupom.diferencas.length > 0 && (
                        <ul className="mt-1 list-disc pl-4">
                          {avisoCupom.diferencas.map((d) => (
                            <li key={d}>{d}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : codigoDoCupom && !erroCupomDuracao ? (
                    <p className="text-foreground/60">Conferindo o cupom…</p>
                  ) : null}
                </div>
              </div>
            )}

            {/* O prêmio surpresa do Clube (A1d): só com o gatilho "Em disparo" ligado no Clube. */}
            <PremioDaCampanha valor={clubePremioId} aoMudar={setClubePremioId} />

            {/* Ritmo e limites de envio (anti-bloqueio) — sempre pelo número de Marketing */}
            <div className="rounded-lg border border-border p-3">
              <p className="text-xs font-semibold text-foreground/80">Ritmo e limites de envio (anti-bloqueio)</p>
              <p className="mt-0.5 text-[11px] text-foreground/60">
                Enviamos aos poucos para o número não ser marcado como spam. A <strong>pausa</strong> é o intervalo entre uma
                mensagem e a próxima. Os <strong>máximos</strong> limitam quantas mensagens saem por período — deixe vazio para
                sem limite. Os máximos devem ser <strong>crescentes</strong>: dia ≤ semana ≤ mês.
              </p>
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <label className="text-xs">
                  <span className="mb-1 block text-foreground/70">Pausa entre envios</span>
                  <div className="flex items-center gap-1">
                    <Input type="number" min={3} max={120} value={intervalo} onChange={(e) => setIntervalo(Number(e.target.value) || 30)} className="w-20" />
                    <span className="text-[11px] text-foreground/60">seg</span>
                  </div>
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-foreground/70">Máx. por dia</span>
                  <Input type="number" min={1} value={tetoDia} onChange={(e) => setTetoDia(e.target.value)} placeholder="sem limite" className="w-24" />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-foreground/70">Máx. por semana</span>
                  <Input type="number" min={1} value={tetoSemana} onChange={(e) => setTetoSemana(e.target.value)} placeholder="sem limite" className="w-28" />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-foreground/70">Máx. por mês</span>
                  <Input type="number" min={1} value={tetoMes} onChange={(e) => setTetoMes(e.target.value)} placeholder="sem limite" className="w-28" />
                </label>
              </div>
              {ehCloud && (
                <p className="mt-2 text-[11px] text-foreground/60">
                  💡 Na API oficial, o <strong>máximo por dia</strong> já é limitado automaticamente ao seu limite da Meta (a campanha se parcela sozinha).
                </p>
              )}
              {tetoInvalido && (
                <p className="mt-2 rounded-md bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                  Os máximos precisam ser crescentes: <strong>dia ≤ semana ≤ mês</strong>. Ajuste os valores.
                </p>
              )}
            </div>

            {/* API oficial (cloud): campanha por MODELO aprovado */}
            {ehCloud && (
              <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                <p className="text-xs font-semibold text-primary">
                  Número oficial (Meta) — escolha o MODELO aprovado que será enviado. O texto e a imagem são do próprio modelo.
                </p>
                {templates.length === 0 ? (
                  <p className="text-xs text-foreground/70">
                    Nenhum modelo <strong>aprovado</strong> ainda. Crie e aprove um na aba <strong>Modelos</strong>.
                  </p>
                ) : (
                  <>
                    <label className="block text-xs">
                      <span className="mb-0.5 block text-foreground/70">Modelo aprovado</span>
                      <select
                        value={templateNome}
                        onChange={(e) => {
                          setTemplateNome(e.target.value);
                          setTemplateVars({});
                        }}
                        className="w-full rounded-md border border-border bg-background px-2 py-2 text-sm"
                      >
                        <option value="">Selecione…</option>
                        {templates.map((t) => {
                          const cat = t.categoria === 'UTILITY' ? 'Utilidade' : t.categoria === 'AUTHENTICATION' ? 'Autenticação' : 'Marketing';
                          return <option key={t.id} value={t.nome}>{t.nome} · {cat}</option>;
                        })}
                      </select>
                    </label>
                    {templateSel && <p className="whitespace-pre-wrap text-xs text-foreground/70">{templateSel.corpo}</p>}
                    {templateVarsCount > 0 && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {Array.from({ length: templateVarsCount }, (_, i) => (
                          <label key={i} className="text-xs">
                            <span className="mb-0.5 block text-foreground/70">Variável {'{{'}{i + 1}{'}}'}</span>
                            <Input
                              value={templateVars[String(i + 1)] ?? ''}
                              onChange={(e) => setTemplateVars((v) => ({ ...v, [String(i + 1)]: e.target.value }))}
                              placeholder="nome (ou texto fixo)"
                            />
                          </label>
                        ))}
                        <p className="text-[11px] text-foreground/70 sm:col-span-2">
                          Digite <strong>nome</strong> para inserir o primeiro nome do cliente; qualquer outro texto é fixo.
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Quando enviar (F7 parte 4b): só com o perfil do cliente ligado. */}
            {perfilOk && <QuandoEnviar habitual={habitual} aoMudar={setHabitual} previa={previaHabitual} total={previa} />}

            {/* Agendamento */}
            <div className="rounded-lg border border-dashed border-border p-3">
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input type="checkbox" checked={agendada} onChange={(e) => setAgendada(e.target.checked)} />
                Agendar (dias e horário)
              </label>
              {agendada && (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <div className="flex gap-1">
                    {DIAS.map((d, i) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => toggleDia(i)}
                        aria-pressed={dias.includes(i)}
                        className={`h-7 w-9 rounded border text-[11px] ${dias.includes(i) ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <label className="text-xs text-foreground/70">
                    das{' '}
                    <input
                      type="time"
                      value={horaInicio}
                      onChange={(e) => setHoraInicio(e.target.value)}
                      aria-invalid={erroHorario?.campo === 'inicio'}
                      aria-describedby={erroHorario?.campo === 'inicio' ? 'erro-horario-campanha' : undefined}
                      className={`rounded-md border bg-background px-2 py-1 ${erroHorario?.campo === 'inicio' ? 'border-destructive' : 'border-border'}`}
                    />
                  </label>
                  <label className="text-xs text-foreground/70">
                    até{' '}
                    <input
                      type="time"
                      value={horaFim}
                      onChange={(e) => setHoraFim(e.target.value)}
                      aria-invalid={erroHorario?.campo === 'fim'}
                      aria-describedby={erroHorario?.campo === 'fim' ? 'erro-horario-campanha' : undefined}
                      className={`rounded-md border bg-background px-2 py-1 ${erroHorario?.campo === 'fim' ? 'border-destructive' : 'border-border'}`}
                    />
                  </label>
                  <span className="text-[11px] text-foreground/70">Os dois horários vazios = o dia todo, respeitando a pausa.</span>
                </div>
              )}
              {/* PROMO-R1-17: só o início ou só o fim é recusado (decisão do dono, 04/12/2026); a faixa que passa da meia-noite
                  tem a madrugada do dia em que começou. */}
              {agendada && erroHorario && (
                <p id="erro-horario-campanha" role="alert" className="mt-2 text-xs text-destructive">
                  {erroHorario.texto}
                </p>
              )}
              {agendada && !erroHorario && faixaPassaDaMeiaNoite(horaInicio, horaFim) && (
                <p className="mt-2 text-[11px] text-foreground/70">
                  A faixa passa da meia-noite: a madrugada conta para o dia em que ela começa (ex.: marcando sexta, manda de sexta {horaInicio} até sábado {horaFim}).
                </p>
              )}
            </div>

            <p className="rounded-md bg-warn/10 px-3 py-2 text-xs text-foreground/70">
              ⚠️ Disparo em massa pode marcar o número. Enviamos pausado, só para quem não optou por sair; a mensagem deve identificar a loja e incluir “responda SAIR”. Marketing em número Evolution tem risco alto — prefira um número descartável.
            </p>

            {/* Limite de envio da Meta (número oficial) — evita ultrapassar o tier */}
            {ehCloud && limite && (
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">
                    Limite de envio (Meta):{' '}
                    <span className="font-mono">
                      {limite.limite == null ? 'sem teto' : `${limite.limite.toLocaleString('pt-BR')} conversas / 24h`}
                    </span>
                  </p>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-foreground/70">
                    usado hoje: {limite.usadoHoje}
                  </span>
                </div>
                {limite.limite != null && previa != null && previa > Math.max(0, limite.limite - limite.usadoHoje) && (
                  <p className="mt-2 rounded-md bg-warn/10 px-3 py-2 text-xs text-foreground/80">
                    ⏳ Este público ({previa}) é maior que o disponível hoje ({Math.max(0, limite.limite - limite.usadoHoje)}).
                    Sem problema: enviamos até o limite por dia e continuamos nos próximos —{' '}
                    <strong>~{Math.ceil(previa / limite.limite)} dia(s)</strong>. Nada é perdido, e não estoura o limite.
                  </p>
                )}
                <details className="mt-2 text-xs text-foreground/70">
                  <summary className="cursor-pointer font-semibold text-foreground">Como aumentar o limite</summary>
                  <div className="mt-2 space-y-2">
                    <p>
                      Todo número novo começa em <strong>250 conversas iniciadas por dia</strong>. A Meta sobe o
                      limite sozinha (em algumas horas) quando a empresa está <strong>verificada</strong>, com{' '}
                      <strong>nome aprovado</strong>, boa <strong>qualidade</strong> (poucos bloqueios/denúncias) e
                      <strong> volume</strong> (≥1.000 conversas em 30 dias). O atendimento (cliente que fala primeiro)
                      não conta no limite.
                    </p>
                    <p className="text-foreground/80">
                      A <strong>verificação da empresa</strong> é o que destrava o salto de 250 — e é feita no cadastro
                      da Meta:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href="https://business.facebook.com/settings/security"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground"
                      >
                        Verificar minha empresa na Meta ↗
                      </a>
                      <a
                        href="https://business.facebook.com/wa/manage/phone-numbers/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground"
                      >
                        Aprovar nome do número ↗
                      </a>
                    </div>
                    <p className="text-[11px] text-foreground/60">
                      Abre no Gerenciador da Meta (Business Suite), já na tela certa. Faça login com a conta da loja.
                    </p>
                  </div>
                </details>
              </div>
            )}

            {/* Enviar teste para UM número antes de disparar para o público */}
            <div className="rounded-lg border border-dashed border-border bg-muted/20 p-3">
              <p className="text-xs font-semibold text-foreground">Enviar teste</p>
              <p className="mt-0.5 text-[11px] text-foreground/70">
                Manda esta mensagem/modelo só para um número (o seu), pelo mesmo número de marketing, pra você conferir antes de disparar para todos.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  value={testeNumero}
                  onChange={(e) => setTesteNumero(e.target.value)}
                  placeholder="Número com DDD (ex.: 5521999999999)"
                  className="min-w-[220px] flex-1 rounded-md border border-border bg-card px-3 py-2 text-sm outline-none"
                  inputMode="numeric"
                />
                <Button
                  variant="outline"
                  onClick={testar}
                  disabled={testando || testeNumero.replace(/\D/g, '').length < 10 || (ehCloud && !templateNome)}
                >
                  {testando ? 'Enviando…' : 'Enviar teste'}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* PROMO-R1-31: o recorte que vai receber, antes de confirmar. */}
              {previa != null && !erroPrevia && !erroRecDias && (
                <p className="mr-auto min-w-0 text-xs text-foreground/70" data-recorte>
                  Vai para: <strong className="text-foreground">{recorte}</strong> · {previa} destinatário(s)
                </p>
              )}
              <Button variant="outline" onClick={() => setNovo(false)}>Cancelar</Button>
              <Button
                onClick={criar}
                disabled={enviando || !previa || !!erroPrevia || !!erroRecDias || !!erroHorario || !!erroCupomDuracao || !!erroCupomCodigo || cupomPendente || tetoInvalido || (ehCloud && !templateNome)}
              >
                {enviando ? 'Criando…' : `Criar campanha (${previa ?? 0})`}
              </Button>
            </div>
          </Card>
        )}

        {aba === 'campanhas' && (<>
        {/* API oficial exige modelo aprovado ANTES da campanha */}
        {semModeloAprovado && (
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-3 text-[13px] text-foreground/80">
            📋 Sua loja usa a <strong>API oficial da Meta</strong>: crie e <strong>aprove um modelo</strong> antes de disparar campanhas.
            {' '}
            <button type="button" className="font-semibold text-primary underline" onClick={() => setAba('modelos')}>
              Ir para Modelos
            </button>
          </div>
        )}
        {/* O histórico de campanhas e a lista de quem pediu SAIR: em páginas, com o total do servidor e erro próprio
            (PROMO-R1-55, PROMO-R1-56, PROMO-R1-40). */}
        <HistoricoDeCampanhas pode={pode} podeExcluir={podeExcluir} tplAnalytics={tplAnalytics} versao={versaoHistorico} />
        {pode && <ListaDeSaida />}
        </>)}
      </div>
    </Shell>
  );
}

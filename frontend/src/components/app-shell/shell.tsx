'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Banknote,
  BarChart3,
  Bike,
  Boxes,
  Briefcase,
  Building2,
  ScanLine,
  Cctv,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Clock,
  Coins,
  Sparkles,
  CreditCard,
  ReceiptText,
  Route,
  FileText,
  Flame,
  FolderArchive,
  HardDrive,
  HandCoins,
  HardHat,
  Headset,
  Printer,
  History,
  LayoutDashboard,
  Lightbulb,
  ListChecks,
  type LucideIcon,
  MapPin,
  Megaphone,
  Menu,
  MessageCircle,
  MonitorSmartphone,
  Newspaper,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Landmark,
  Plug,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Star,
  Store,
  Thermometer,
  UserPlus,
  Users,
  Wallet,
  Wand2,
  Wrench,
} from 'lucide-react';
import { api, sair as deslogar, getCategoria, getPermissoes, getToken, guardarMe } from '@/lib/api';
import { cn } from '@/lib/utils';
import { RegemMark } from '@/components/brand/regem-mark';
import { BottomNav } from '@/components/app-shell/bottom-nav';
import { LicencaAviso, LicencaSelo, useLicencaStatus } from '@/components/licenca/licenca-aviso';
import { ModoOperacao } from '@/components/ui/modo-operacao';
import { ServidorOfflineAviso } from '@/components/ui/servidor-offline-aviso';
import { FaixaSemNuvem } from '@/components/ui/faixa-sem-nuvem';
import { AtualizacaoAviso } from '@/components/ui/atualizacao-aviso';
import { TotemAPagarAviso } from '@/components/pdv/totem-a-pagar-aviso';
import { TotemAPagarIcone } from '@/components/pdv/totem-a-pagar-icone';
import { ClienteChegouAviso } from '@/components/pdv/cliente-chegou-aviso';
import { AlertaDeAtendimento, SinoDoAtendimento } from '@/components/atendimento/alerta-de-atendimento';
import { ChipDeAvisos, FaixaDeAvisos, LeitorDeAvisos } from '@/components/mister/faixa-de-avisos';
import { FaixaDoMisterParado, LeitorDosAgentesParados } from '@/components/agentes/faixas-dos-agentes';
import { FaixaDoFeriado } from '@/components/delivery/faixa-do-feriado';
import { ChipDeCancelamentosPedidos } from '@/components/pdv/pedidos-de-cancelamento';
import { recusaPedido } from '@/lib/pedidos-de-cancelamento';
import { MedidasSobemSozinhas } from '@/components/cozinha/sobe-sozinha';
import { useUiPrefs } from '@/hooks/use-ui-prefs';
import { AccountMenu } from './account-menu';
import { UnidadeSeletor } from './unidade-seletor';

// Item de submenu (2º nível). `perm` = permissão do catálogo que libera o item;
// `modulo` = módulo que precisa estar CONTRATADO no plano (e ligado) para o item
// existir. São coisas diferentes: `perm` é o que o perfil pode, `modulo` é o que
// a loja comprou — por isso o módulo esconde o item até para o presidente.
type NavSub = {
  href: string;
  label: string;
  icon: LucideIcon;
  // Sem ela, quem decide é a gestão (`soGestao`), como nos itens de 1º nível.
  perm?: string;
  soPres?: boolean;
  // Só gerente e presidente (a tela tem valor em R$ — o servidor confere; aqui o menu só esconde).
  soGestao?: boolean;
  modulo?: string;
  // Sem o módulo, o item ainda aparece para a gestão (presidente e gerente): Gerenciamento de ponto, que é onde se liga e se
  // acompanha o ponto oficial da Secullum também sem o Terminal de ponto (PS-3, protótipo `mockups/regem-ponto-secullum.html`).
  semModuloParaGestao?: boolean;
  // Tela que só existe na nuvem: no servidor da loja o item nem aparece.
  soNuvem?: boolean;
  // Parte que nasce desligada: o item só aparece depois de `/modulos/meus` dizer que ela está ligada. Ao contrário do `modulo`,
  // não saber é não mostrar.
  soLigado?: string;
  // Outras rotas que fazem parte desta tela (ex.: o Mapa de calor abre de dentro dos relatórios).
  tambem?: string[];
};
// Nó de 1º nível: pode ser um link direto (href) e/ou um grupo com `children`.
type NavNode = {
  label: string;
  icon: LucideIcon;
  href?: string;
  perm?: string;
  // Só gerente e presidente (o servidor confere; aqui o menu só esconde).
  soGestao?: boolean;
  modulo?: string;
  children?: NavSub[];
  // Outras rotas que são a MESMA tela do menu (ex.: `/fichas` é uma aba do Estoque).
  tambem?: string[];
};

// Menu por PERMISSÃO (catálogo do perfil_acesso). Cada item aparece se o perfil
// tem a permissão (presidente sempre vê tudo). Estrutura = organização nova
// (14 grupos + submenus). Garçom e Bot ficam fora do menu (acessados à parte).
const NAV: NavNode[] = [
  { href: '/painel', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard' },
  {
    label: 'PDV · Balcão', icon: ShoppingCart,
    children: [
      { href: '/pdv', label: 'Balcão', icon: ShoppingCart, perm: 'pdv' },
      // A mesma permissão das rotas do servidor (`/delivery/retirada`, entregar, receber, avisar pronto, cancelar: todas
      // `@RequirePerm('delivery')`). Era `pedidos`: o operador com "Delivery" e sem "Pedidos · produção" não via o item, e o
      // com "Pedidos · produção" e sem "Delivery" via uma lista sempre vazia (ERR-1884, 22/12/2026).
      { href: '/pdv/retirada', label: 'Retirada / Encomendas', icon: PackageCheck, perm: 'delivery' },
      { href: '/mesas', label: 'Mesas e comandas', icon: ClipboardList, perm: 'mesas', modulo: 'mesas' },
      { href: '/cupons', label: 'Cupons', icon: ReceiptText, perm: 'cupons' },
    ],
  },
  {
    label: 'Delivery', icon: Bike,
    children: [
      { href: '/delivery', label: 'Painel', icon: Bike, perm: 'delivery' },
      // As vendas das entregas, para consultar e cancelar (pedido do dono, 02/01/2027); as do balcão estão em PDV · Balcão › Cupons.
      { href: '/delivery/cupons', label: 'Cupons', icon: ReceiptText, perm: 'delivery' },
      { href: '/delivery/mapa', label: 'Mapa ao vivo', icon: MapPin, perm: 'delivery' },
      { href: '/delivery/entregadores', label: 'Entregadores', icon: Bike, perm: 'delivery' },
      // Os pedidos do dia e do turno e as entregas por entregador (AE-15, protótipo `regem-acerto-entregador.html`): estava
      // fora do menu, só pelo "📊 Relatórios" do Painel. A mesma permissão das rotas do servidor.
      { href: '/delivery/relatorios', label: 'Relatórios de entrega', icon: BarChart3, perm: 'delivery' },
      { href: '/clientes', label: 'Clientes', icon: Users, perm: 'delivery' },
      // A nota do pedido pelo cliente (mig 453): a lista no modelo do Estoque. A mesma permissão da rota do servidor.
      { href: '/delivery/avaliacoes', label: 'Avaliações', icon: Star, perm: 'delivery' },
      { href: '/whatsapp', label: 'WhatsApp', icon: MessageCircle, perm: 'delivery', tambem: ['/whatsapp/gasto'] },
      { href: '/marketing', label: 'Marketing', icon: Megaphone, perm: 'delivery' },
      { href: '/catalogo', label: 'Gestão do catálogo', icon: Store, perm: 'delivery' },
      { href: '/pedidos', label: 'Pedidos · produção', icon: Flame, perm: 'pedidos' },
      { href: '/encomendas', label: 'Encomendas · agenda', icon: CalendarDays, perm: 'delivery' },
      { href: '/delivery/configuracoes', label: 'Configurações', icon: Settings, perm: 'delivery' },
    ],
  },
  // Central de atendimento (Onda 1, protótipo aprovado em 02/11/2026): a fila de tudo o que precisa de uma pessoa.
  // Mesma permissão das rotas do servidor (`pedidos`).
  { href: '/atendimento', label: 'Atendimento', icon: Headset, perm: 'pedidos' },
  {
    label: 'Tarefas', icon: ListChecks,
    children: [
      { href: '/meu-ponto', label: 'Meu ponto', icon: Clock, perm: 'meu_dia' },
      { href: '/meu-dia', label: 'Tarefas', icon: ListChecks, perm: 'meu_dia' },
      { href: '/ordens-producao', label: 'Pedidos de produção', icon: Flame, perm: 'producao_kds' },
      { href: '/manutencao', label: 'Manutenção', icon: Wrench, perm: 'manutencao' },
    ],
  },
  { href: '/escala', label: 'Escalas', icon: CalendarDays, perm: 'escalas', tambem: ['/escala/regras', '/escala/montar'] },
  { href: '/operacao', label: 'Estoque', icon: Boxes, perm: 'estoque', tambem: ['/fichas'] },
  // Permissão própria (não `estoque`): ligada na gestão; na execução, só quando o presidente
  // libera no perfil — mesma regra das rotas do ponto de baixa e do registro de desperdício.
  { href: '/ponto-baixa', label: 'Ponto de baixa (QR)', icon: ScanLine, perm: 'desperdicio' },
  { href: '/docs', label: 'Checklist & registros', icon: ClipboardList, perm: 'checklist' },
  // Os papéis da loja e os prazos (fase V1, VD-1; protótipo `mockups/regem-vencimentos.html`, mig 602): só presidente e
  // gerente (o servidor confere e não devolve ao gerente contrato, seguro, auto de infração nem papel de sócio — VD-2). Só
  // nuvem (VD-8): no servidor da loja o item fica, e a tela diz que precisa de internet.
  { href: '/vencimentos', label: 'Vencimentos', icon: CalendarClock, soGestao: true },
  { href: '/mural', label: 'Mural & clima', icon: Megaphone, perm: 'mural' },
  {
    label: 'Financeiro', icon: Wallet,
    children: [
      // As contas a pagar e a receber (a tela já existia sem item no menu — decisão 12 da versão 3 do Mister, 17/11/2026:
      // o "Ver nas contas a pagar" do boleto lançado por foto abre aqui). Mesma permissão da API (`financeiro`).
      { href: '/financeiro', label: 'Contas a pagar', icon: Banknote, perm: 'financeiro', soGestao: true },
      // Os tipos de sangria e o que saiu do caixa, agrupado (mig 640): presidente e gerente, só na nuvem.
      { href: '/financeiro/sangrias', label: 'Sangrias e gastos', icon: HandCoins, perm: 'financeiro', soGestao: true, soNuvem: true },
      // O gerente sem a permissão "financeiro" (o de fábrica) não vê o item de cima: a aba do pacote do contador, com o que falta da loja
      // dele, abre por aqui. O servidor só liga este item para ele (`modulo.service.ts`).
      { href: '/financeiro?pacote=mes', label: 'Pacote do contador', icon: FolderArchive, soGestao: true, soNuvem: true, soLigado: 'pacote_contador', tambem: ['/financeiro'] },
      // As contas de consumo da loja dele (mig 659), pelo mesmo motivo: sem "financeiro", o gerente chega nelas por aqui.
      { href: '/financeiro?consumo=contas', label: 'Contas de consumo', icon: Lightbulb, soGestao: true, soNuvem: true, soLigado: 'contas_consumo', tambem: ['/financeiro'] },
      // O extrato do banco (R1 da versão 8 do Mister, mig 499): só o presidente (V8-2, o servidor recusa) e só na nuvem.
      { href: '/financeiro/banco', label: 'Banco e repasses', icon: Landmark, perm: 'financeiro', soPres: true, soNuvem: true },
      { href: '/formas-pagamento', label: 'Formas de pagamento', icon: CreditCard, perm: 'formas_pagamento' },
      { href: '/notas', label: 'Notas fiscais', icon: ReceiptText, perm: 'fiscal' },
      { href: '/tef', label: 'TEF / maquininha', icon: CreditCard, perm: 'tef' },
      { href: '/fiscal-config', label: 'Configuração', icon: Coins, perm: 'fiscal_config' },
    ],
  },
  { href: '/cadastros', label: 'Cadastros', icon: Settings, perm: 'cadastros' },
  {
    // Pessoas (10/11/2026): o ponto gerencial e os candidatos da página de vagas (mig 389 — só na nuvem; a permissão
    // `candidatos` e o módulo "Vagas e candidatos" o servidor confere). Grupo sem item visível some sozinho.
    label: 'Pessoas', icon: Users,
    children: [
      { href: '/pessoas', label: 'Gerenciamento de ponto', icon: Users, perm: 'ponto_gerencial', modulo: 'terminal_ponto', semModuloParaGestao: true },
      { href: '/candidatos', label: 'Candidatos', icon: UserPlus, perm: 'candidatos', modulo: 'vagas', soNuvem: true },
      // Contratação (frente 1, migs 580 e 581; frente 2, migs 582 a 585): as Admissões (permissão `admissoes` e o módulo
      // "Contratação", que a página confere parte a parte) e os Ajustes (a pré-entrevista, o piso da função, a convenção
      // ou o acordo coletivo, a assinatura e o eSocial). A admissão nasce de um candidato, por isso o item segue a
      // permissão e o módulo dos candidatos. Presidente e gerente; o servidor confere tudo de novo.
      { href: '/contratacao', label: 'Contratação', icon: Briefcase, perm: 'candidatos', modulo: 'vagas', soNuvem: true, soGestao: true },
      // Os prazos de cada pessoa e a convenção do sindicato (mig 625, `mockups/regem-prazos-das-pessoas.html`). A gerência, se o presidente deixa.
      { href: '/prazos-pessoas', label: 'Prazos e sindicato', icon: CalendarClock, perm: 'ponto_gerencial', soNuvem: true, soGestao: true, soLigado: 'prazos_pessoas' },
      // O exame, os treinos e o equipamento de cada pessoa (mig 632, `mockups/regem-saude-e-seguranca.html`). A gerência vê a loja dela.
      { href: '/saude-trabalho', label: 'Saúde e segurança', icon: HardHat, perm: 'ponto_gerencial', soNuvem: true, soGestao: true, soLigado: 'saude_seguranca' },
    ],
  },
  {
    label: 'Configurações', icon: Settings,
    children: [
      { href: '/loja', label: 'Loja', icon: Store, perm: 'loja', soPres: true },
      { href: '/unidades', label: 'Unidades', icon: Building2, perm: 'unidades' },
      { href: '/producao-config', label: 'Produção & KDS', icon: Flame, perm: 'producao_kds', modulo: 'kds' },
      // A Rota da cozinha (onda 2 da auditoria do KDS, mig 410): a ordem das etapas, o "vai para" e a impressão de cada KDS.
      { href: '/rota-cozinha', label: 'Rota da cozinha', icon: Route, perm: 'producao_kds', modulo: 'kds' },
      { href: '/kds/alertas', label: 'Alertas do KDS', icon: Flame, perm: 'producao_kds', modulo: 'kds' },
      { href: '/direcionamento', label: 'Direcionamento do catálogo', icon: Flame, perm: 'producao_kds' },
      // Terminais de PDV e de ponto, KDS, impressoras e servidor local. Mesma permissão da API.
      { href: '/equipamentos', label: 'Equipamentos', icon: MonitorSmartphone, perm: 'servidor' },
      { href: '/impressao', label: 'Impressoras e cupons', icon: Printer, perm: 'impressoras' },
      // A rotina das medidas, as faixas e o tempo de guardar: o gerente cuida da loja dele. As medidas ficam em Checklist & registros.
      { href: '/config/cozinha', label: 'Cozinha e alimentos', icon: Thermometer, perm: 'checklist', soGestao: true },
      // O lembrete da agenda, a folga da equipe e quem vê quanto custou: só o presidente muda, e só ele vê o item. A página diz isso a quem
      // chegar pelo endereço.
      { href: '/config/manutencao', label: 'Manutenção', icon: Wrench, perm: 'manutencao', soPres: true },
      // Os ajustes do pedido pronto e do aviso de preço (compras prontas, mig 623).
      { href: '/compras-config', label: 'Compras', icon: PackageCheck, perm: 'estoque', soPres: true, soNuvem: true, soLigado: 'compras_prontas' },
      // O aviso, a clínica de cada loja e como a pessoa confirma (saúde e segurança, mig 632). A equipe fica em Pessoas.
      { href: '/config/saude', label: 'Saúde e segurança', icon: HardHat, perm: 'ponto_gerencial', soPres: true, soNuvem: true, soLigado: 'saude_seguranca' },
      // Ordens de produção fica só em Tarefas → "Pedidos de produção" (decisão do dono, 07/10/2026):
      // aparecia aqui de novo, com outro nome, apontando para a mesma tela.
      { href: '/wizard', label: 'Config. por ramo', icon: Wand2, perm: 'config_ramo' },
      { href: '/planos', label: 'Planos & assinatura', icon: CreditCard, perm: 'planos' },
      { href: '/config/acessos', label: 'Acessos & perfis', icon: ShieldCheck, perm: 'acessos' },
      // Quem lê os dados das lojas com a autorização do presidente (Liame…): ver e revogar.
      { href: '/integracoes', label: 'Aplicativos conectados', icon: Plug, perm: 'loja', soPres: true, soNuvem: true },
      // O do gerente, que só pede a ligação da IA dele: a marca só vem para ele, e com a porta aberta.
      { href: '/integracoes', label: 'Aplicativos conectados', icon: Plug, soGestao: true, soNuvem: true, soLigado: 'ia_do_dono' },
      // Quem pediu os dados, com o prazo (mig 624). O gerente entra só na parte dele, que o servidor separa; fica na nuvem.
      { href: '/dados-da-loja', label: 'Dados e câmeras', icon: Cctv, soGestao: true, soNuvem: true },
      { href: '/servidor', label: 'Servidor local', icon: HardDrive, perm: 'servidor' },
    ],
  },
  {
    label: 'Relatórios', icon: BarChart3,
    children: [
      { href: '/caixa/fechamentos', label: 'Turnos', icon: Wallet, perm: 'turnos' },
      { href: '/relatorios', label: 'Relatórios de vendas', icon: BarChart3, perm: 'relatorios_vendas', tambem: ['/relatorios/delivery'] },
      { href: '/vendas/remocoes', label: 'Cancelamentos de itens', icon: FileText, perm: 'cancelamentos' },
      // Os Números do atendimento (item 8 da Central): placar, reclamações por motivo e produto, quanto custou.
      { href: '/atendimento/numeros', label: 'Atendimento', icon: Headset, perm: 'pedidos', soGestao: true },
      // O boletim do Pulso (mig 494): a permissão diz quem vê; a "chave" `noticias_ramo` de /modulos/meus, o ramo que tem boletim.
      { href: '/noticias-do-ramo', label: 'Notícias do ramo', icon: Newspaper, perm: 'noticias_ramo', modulo: 'noticias_ramo' },
    ],
  },
  { href: '/auditoria', label: 'Auditoria', icon: History, perm: 'auditoria' },
  // Mister (protótipo aprovado em 13/11/2026): o administrador virtual. Só com o módulo ligado (ele nasce desligado) e a
  // mesma permissão da Visão C&O — as rotas `ia/*` do servidor são do presidente.
  // O Mister é do presidente e do gerente (cada um liga o próprio WhatsApp); a chave de IA, lá dentro, só do presidente.
  { href: '/mister', label: 'Mister', icon: Sparkles, soGestao: true, modulo: 'mister' },
  { href: '/diretoria', label: 'Visão C&O', icon: Building2, perm: 'visao_co' },
];

// Visibilidade por permissão: presidente vê tudo; senão checa o toggle do catálogo
// (para chaves CRUD como `estoque`, considera o `.ver`).
function temPerm(perm: string | undefined, perms: any, isPres: boolean): boolean {
  if (!perm) return true;
  if (isPres) return true;
  const v = perms?.[perm];
  return v && typeof v === 'object' ? !!v.ver : !!v;
}

// Visibilidade por MÓDULO: o que a loja não contratou (ou o presidente desligou)
// não aparece para ninguém — nem para o presidente, porque não é questão de
// permissão, é algo que a empresa não tem. Enquanto a lista não chegou (null),
// não escondemos nada, para o menu não "piscar" no carregamento.
function temModulo(modulo: string | undefined, modulos: Record<string, boolean> | null): boolean {
  if (!modulo || !modulos) return true;
  return modulos[modulo] !== false;
}

export function Shell({
  title,
  eyebrow,
  eyebrowTone = 'primary',
  actions,
  children,
  fill = false,
  compacto = false,
  alturaCheia = false,
}: {
  title?: string;
  eyebrow?: string;
  eyebrowTone?: 'primary' | 'ink'; // 'ink' = cor do texto (preto), não o dourado
  actions?: React.ReactNode;
  children: React.ReactNode;
  // fill: tela sem topbar, ocupando 100% da altura (a própria página controla o
  // scroll interno). Usado no Painel de controle do Delivery. No mobile, o menu
  // fica acessível por um hambúrguer flutuante.
  fill?: boolean;
  // compacto: tela de OPERAÇÃO, em que o corpo precisa da altura (o Atendimento — protótipo da Central v9): o teste
  // grátis vira um selo na barra do topo (o bloqueio continua na faixa) e o conteúdo começa mais perto da barra.
  compacto?: boolean;
  // alturaCheia: mantém a barra do topo e o conteúdo ocupa o resto da janela, em qualquer largura, sem rolar a página: cada
  // região da tela rola por dentro (o Atendimento). Diferente do fill, vale também no celular, acima da barra de baixo.
  alturaCheia?: boolean;
}) {
  const licenca = useLicencaStatus();
  const path = usePathname();
  const router = useRouter();
  const { prefs, set, toggleColapso } = useUiPrefs();
  const [open, setOpen] = useState(false); // drawer (mobile)
  const [rel, setRel] = useState('');
  const [cat, setCat] = useState('');
  const [gruposAbertos, setGruposAbertos] = useState<Record<string, boolean>>({}); // acordeão do menu
  // Módulos do plano contratado ∩ liga/desliga do presidente. null = ainda não
  // carregou (não escondemos nada até saber, para o menu não piscar).
  const [modulos, setModulos] = useState<Record<string, boolean> | null>(null);
  // Permissões: lidas em estado (não no render). Ler o localStorage direto no
  // corpo do render causava hydration mismatch — no SSR vinha null (menu vazio),
  // no cliente vinha o pacote (menu cheio), e o HTML não batia.
  const [perms, setPerms] = useState<any>(null);
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    setCat(getCategoria() ?? '');
    setPerms(getPermissoes());
    // Sessão de SUPORTE: as permissões são impostas pelo SERVIDOR e, por segurança,
    // NÃO vão no token — então getPermissoes() (que lê o JWT) vem vazio e o menu ficava
    // VAZIO. Busca a verdade no /auth/me (o Bearer de suporte devolve o pacote correto).
    if (getCategoria() === 'suporte') {
      api.get('/auth/me').then((me: any) => {
        if (me?.perm) { guardarMe(me); setPerms(me.perm); } // cacheia p/ os gates das páginas também
      }).catch(() => {});
    }
    // Falha silenciosa de propósito: se não conseguir ler os módulos, o menu
    // continua completo — melhor mostrar demais do que trancar o gestor fora.
    api.modulosMeus().then(setModulos).catch(() => setModulos(null));
    const fmt = () =>
      setRel(
        new Date().toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      );
    fmt();
    const t = setInterval(fmt, 30000);
    return () => clearInterval(t);
  }, [router]);

  // Atalho [ alterna o recolhimento (fora de campos de texto).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '[' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable)
        return;
      e.preventDefault();
      toggleColapso();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleColapso]);

  // Drawer (mobile): Esc fecha + foco preso enquanto aberto.
  useEffect(() => {
    if (!open) return;
    const aside = asideRef.current;
    const foco = () =>
      aside?.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
    foco()?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (e.key !== 'Tab' || !aside) return;
      const foca = Array.from(
        aside.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((n) => n.offsetParent !== null);
      if (foca.length === 0) return;
      const primeiro = foca[0];
      const ultimo = foca[foca.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  async function sair() {
    await deslogar(); // nuvem: apaga o cookie httpOnly no servidor + limpa local
    router.replace('/entrar');
  }

  const colapsado = prefs.sidebar === 'collapsed';

  const burger = (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="shell-burger rounded-md border border-border bg-card p-2"
      aria-label="Abrir menu"
      aria-expanded={open ? 'true' : 'false'}
    >
      <Menu className="h-5 w-5" />
    </button>
  );

  return (
    <div
      className="shell app-light bg-background font-sans text-foreground"
      data-side={prefs.side}
      data-collapsed={colapsado}
      data-open={open}
    >
      <aside
        ref={asideRef}
        className="shell-aside flex flex-col bg-[#0F2230] text-[#DCE7EE]"
        aria-label="Navegação principal"
      >
        <div className="shell-brand flex items-center gap-2.5 border-b border-white/10 px-5 py-4">
          <RegemMark className="h-8 w-8 flex-none text-white" />
          <div className="shell-brand-text">
            <p className="font-display text-base font-extrabold tracking-wide text-white">
              Regem
            </p>
            <p className="text-[10px] uppercase tracking-[.14em] text-[#7A99AC]">
              Controle total
            </p>
          </div>
        </div>

        <nav className="scroll-fino flex-1 overflow-y-auto p-2.5">
          {(() => {
            const isPres = cat === 'presidente';
            const Item = (it: NavSub | NavNode, sub?: boolean) => {
              const href = (it as NavSub).href;
              const active = path === href || !!(it as NavNode).tambem?.includes(path ?? '');
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setOpen(false)}
                  title={it.label}
                  aria-label={it.label}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'shell-navlink mb-0.5 flex items-center gap-3 rounded-lg py-2.5 text-sm font-medium transition-colors',
                    sub ? 'px-3 pl-9' : 'px-3',
                    active
                      ? 'bg-primary/25 text-white shadow-[inset_2px_0_0_hsl(var(--primary))]'
                      : 'text-[#B9CBD7] hover:bg-white/5 hover:text-white',
                  )}
                >
                  <it.icon className="h-4 w-4 flex-none" />
                  <span className="shell-label truncate">{it.label}</span>
                </Link>
              );
            };
            return NAV.map((node) => {
              // Folha: link direto.
              if (node.href) {
                return temPerm(node.perm, perms, isPres) && temModulo(node.modulo, modulos) && (!node.soGestao || isPres || cat === 'gerente') ? Item(node) : null;
              }
              // Grupo: acordeão (clica no pai → expande/recolhe a lista).
              const kids = (node.children ?? []).filter(
                (c) =>
                  temPerm(c.perm, perms, isPres) &&
                  // módulo desligado (ou fora do plano) some do menu — o filtro existia e não era chamado
                  (temModulo(c.modulo, modulos) || (!!c.semModuloParaGestao && (isPres || cat === 'gerente'))) &&
                  (!c.soPres || isPres) &&
                  (!c.soGestao || isPres || cat === 'gerente') &&
                  (!c.soNuvem || process.env.NEXT_PUBLIC_EDGE !== '1') &&
                  (!c.soLigado || modulos?.[c.soLigado] === true),
              );
              if (kids.length === 0) return null;
              const temAtivo = kids.some((c) => c.href === path || !!c.tambem?.includes(path ?? ''));
              const aberto = gruposAbertos[node.label] ?? temAtivo; // abre sozinho na tela ativa
              return (
                <div key={node.label}>
                  <button
                    type="button"
                    aria-expanded={aberto}
                    onClick={() => setGruposAbertos((s) => ({ ...s, [node.label]: !aberto }))}
                    className={cn(
                      'shell-navlink mb-0.5 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                      temAtivo
                        ? 'text-white'
                        : 'text-[#B9CBD7] hover:bg-white/5 hover:text-white',
                    )}
                  >
                    <node.icon className="h-4 w-4 flex-none" />
                    <span className="shell-label flex-1 truncate text-left">{node.label}</span>
                    <ChevronDown
                      className={cn(
                        'shell-label h-4 w-4 flex-none transition-transform',
                        aberto ? '' : '-rotate-90',
                      )}
                    />
                  </button>
                  {aberto && kids.map((c) => Item(c, true))}
                </div>
              );
            });
          })()}
        </nav>

        <button
          type="button"
          onClick={toggleColapso}
          aria-expanded={colapsado ? 'false' : 'true'}
          aria-label={colapsado ? 'Expandir menu' : 'Recolher menu'}
          title={colapsado ? 'Expandir menu ([)' : 'Recolher menu ([)'}
          className="shell-collapse-btn mx-2.5 items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-[#7A99AC] hover:bg-white/5 hover:text-white"
        >
          {colapsado ? (
            <PanelLeftOpen className="h-4 w-4 flex-none" />
          ) : (
            <PanelLeftClose className="h-4 w-4 flex-none" />
          )}
          <span className="shell-label">Recolher</span>
        </button>

        <AccountMenu cat={cat} prefs={prefs} onSet={set} onSair={sair} />
      </aside>

      {open && (
        <button
          type="button"
          aria-label="Fechar menu"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-black/40"
        />
      )}

      <div className="shell-content min-w-0">
        <LicencaAviso status={licenca} compacto={compacto} />
        <ServidorOfflineAviso />
        <AtualizacaoAviso />
        {/* Só nas telas do PDV e só para quem pode cobrar o pedido na Retirada. */}
        <TotemAPagarAviso habilitado={temPerm('delivery', perms, cat === 'presidente')} />
        {/* "Cheguei" na retirada (mig 354): o aviso do cliente que chegou, em qualquer tela — a mesma permissão da Retirada. */}
        <ClienteChegouAviso habilitado={!!cat && temPerm('delivery', perms, cat === 'presidente')} />
        {/* O alerta da central de atendimento vale em TODAS as telas (som e aviso de caso novo), com ou sem topo. */}
        <AlertaDeAtendimento ativo={!!cat && temPerm('pedidos', perms, cat === 'presidente')} />
        {/* Os avisos do Mister na tela da loja (F1.4): para todos que estão logados; o servidor filtra a loja e o módulo. */}
        <LeitorDeAvisos ativo={!!cat} />
        {/* A temperatura anotada sem conexão fica guardada neste aparelho e sobe de qualquer tela, sem ninguém voltar à cozinha. */}
        {!!cat && temPerm('checklist', perms, cat === 'presidente') && <MedidasSobemSozinhas />}
        {/* O Mister e o atendente parados (hub da DMS): a gestão em toda tela; os outros perfis, só em Atendimento. */}
        <LeitorDosAgentesParados ativo={cat === 'presidente' || cat === 'gerente' || (!!cat && path === '/atendimento')} />
        {!fill && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-5 py-2">
            {prefs.side === 'left' && burger}
            <div>
              {eyebrow && (
                <p className={`font-display text-[10px] font-bold uppercase tracking-[.18em] ${eyebrowTone === 'ink' ? 'text-foreground' : 'text-primary'}`}>
                  {eyebrow}
                </p>
              )}
              {title && (
                <h1 className="font-display text-xl font-extrabold tracking-tight">
                  {title}
                </h1>
              )}
            </div>
            {/* flex-wrap: na tela estreita, os botões da barra quebram a linha em vez de passar da largura (V45). */}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {compacto && <LicencaSelo status={licenca} />}
              <UnidadeSeletor />
              <ModoOperacao className="!py-1 !px-2" />
              <span className="hidden items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 font-mono text-xs text-muted-foreground sm:inline-flex">
                <Clock className="h-3.5 w-3.5" /> {rel}
              </span>
              {/* O totem em dinheiro a pagar (16/11/2026): só nas telas do PDV — o ícone some fora delas e sem pedido. */}
              {!!cat && temPerm('delivery', perms, cat === 'presidente') && <TotemAPagarIcone />}
              {!!cat && temPerm('pedidos', perms, cat === 'presidente') && <SinoDoAtendimento />}
              {/* Os cancelamentos de venda pedidos por quem não cancela sozinho: só para quem responde (mig 626). */}
              {recusaPedido(cat) && temPerm('cupons', perms, cat === 'presidente') && <ChipDeCancelamentosPedidos />}
              {!!cat && <ChipDeAvisos />}
              {actions}
              {prefs.side === 'right' && burger}
            </div>
          </div>
        )}
        {!fill && !!cat && <FaixaSemNuvem />}
        {!fill && !!cat && <FaixaDeAvisos />}
        {!fill && (cat === 'presidente' || cat === 'gerente') && temModulo('mister', modulos) && <FaixaDoMisterParado />}
        {/* O feriado sem resposta (H2a dos dias especiais): 10 dias antes, só para quem pode mudar o horário (as rotas
            `cardapio/dias-especiais` gravam com presidente e gerente e a permissão da loja). */}
        {!fill && (cat === 'presidente' || cat === 'gerente') && temPerm('loja', perms, cat === 'presidente') && <FaixaDoFeriado ativo />}
        {/* Modo fill (sem topbar): hambúrguer flutuante p/ o menu no mobile
            (some no desktop via .shell-burger). */}
        {fill && (
          <div className="pointer-events-none fixed left-2 top-2 z-40 [&>*]:pointer-events-auto">
            {burger}
          </div>
        )}
        {cat === 'suporte' && (
          <div className="sticky top-0 z-30 flex items-center gap-2 bg-amber-500 px-4 py-1.5 text-center text-xs font-semibold text-black">
            <span aria-hidden>🛠️</span>
            <span className="flex-1">MODO SUPORTE — acesso técnico da distribuição · todas as ações são auditadas e visíveis para a loja</span>
          </div>
        )}
        <main className={fill ? 'main-fill' : alturaCheia ? 'main-cheia' : compacto ? 'px-5 pb-16 pt-3' : 'px-5 py-5 pb-16'}>{children}</main>
      </div>

      {/* Navegação-topo no rodapé (Material 3) — só no mobile (<860px);
          no desktop a sidebar/drawer cobre a navegação. */}
      <BottomNav />
    </div>
  );
}
